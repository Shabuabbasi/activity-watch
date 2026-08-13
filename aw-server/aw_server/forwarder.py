import json
import logging
import os
import random
import ssl
import tempfile
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import BoundedSemaphore
from typing import Any, Deque, Dict, Optional
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from aw_core.dirs import get_data_dir
from aw_core.models import Event

logger = logging.getLogger(__name__)

_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="backend-forwarder")
# Sized for short bursts (window + AFK) without dropping under normal office load.
_pending_requests = BoundedSemaphore(value=500)
_ssl_context: Optional[ssl.SSLContext] = None

# Written by the Sterlings idle/auth agent after employee login. Required for
# dashboard ingest: without a signed-in employee (accessToken), heartbeats stay
# local only and are never queued for the backend.
_IDENTITY_ENV = "STERLINGS_IDENTITY_FILE"
_DEFAULT_IDENTITY_PATHS = (
    # macOS (matches enterprise-agent state_dir)
    Path.home() / "Library" / "Application Support" / "SterlingsWorks" / "forwarder-identity.json",
    # Linux
    Path.home() / ".config" / "sterlingsworks" / "forwarder-identity.json",
    # Windows (%APPDATA%)
    Path(os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming"))
    / "SterlingsWorks"
    / "forwarder-identity.json",
)


def _get_ssl_context() -> ssl.SSLContext:
    """Build an SSL context that works inside the PyInstaller macOS bundle.

    Frozen Python often cannot see macOS system CA roots, which surfaces as
    CERTIFICATE_VERIFY_FAILED when posting to the dashboard over HTTPS.
    Prefer certifi's CA bundle when available.
    """
    global _ssl_context
    if _ssl_context is not None:
        return _ssl_context

    cafile = None
    try:
        import certifi

        cafile = certifi.where()
    except Exception:
        cafile = None

    if cafile:
        _ssl_context = ssl.create_default_context(cafile=cafile)
    else:
        _ssl_context = ssl.create_default_context()
    return _ssl_context


def _load_identity() -> Dict[str, Any]:
    candidates = []
    env_path = os.environ.get(_IDENTITY_ENV)
    if env_path:
        candidates.append(Path(env_path))
    candidates.extend(_DEFAULT_IDENTITY_PATHS)

    for path in candidates:
        try:
            raw = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            continue
        except OSError as error:
            logger.debug("Cannot read identity file %s: %s", path, error)
            continue
        try:
            parsed = json.loads(raw)
        except ValueError:
            continue
        if isinstance(parsed, dict) and parsed.get("accessToken"):
            return parsed
    return {}


def _build_headers() -> Dict[str, str]:
    """Resolved fresh on every send attempt (not cached in a queued item) so a
    retry picks up a token the idle agent refreshed after re-authenticating."""
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "SterlingsWorks-ActivityWatch/1.0",
    }
    identity = _load_identity()
    access_token = identity.get("accessToken")
    if isinstance(access_token, str) and access_token:
        headers["Authorization"] = "Bearer {}".format(access_token)

    # Optional shared secret (matches server AGENT_TOKEN / REQUIRE_INGEST_AUTH).
    agent_token = (
        os.environ.get("STERLINGS_AGENT_TOKEN") or os.environ.get("AGENT_TOKEN") or ""
    ).strip()
    if agent_token:
        headers["X-Agent-Token"] = agent_token
    return headers


# --- Durable retry queue -----------------------------------------------------
#
# A backend outage must not silently lose events. The first send attempt still
# happens on a background thread so it never delays local ActivityWatch
# storage, but if it fails (or the backend is already known to be down) the
# event is persisted to a JSONL-backed FIFO queue and retried with exponential
# backoff until the backend recovers. This mirrors the desktop idle agent's
# DecisionQueue (enterprise-agent/sterlings_idle_agent/api.py): same atomic
# temp-file-then-rename persistence, same entry/age/byte retention limits, same
# backoff shape — so aw-server and the idle agent degrade the same way under
# an outage and both survive a process restart with the backlog intact.
#
# Duplicates: the backend's /api/events/ingest upsert is keyed on
# (bucketId, eventTimestamp), so re-sending an event that actually succeeded
# earlier (e.g. the response was lost) is a harmless no-op server-side rather
# than a duplicate row — we don't need a separate client-side dedup step.

_QUEUE_PATH = Path(get_data_dir("aw-server")) / "backend-queue.jsonl"
_QUEUE_MAX_ENTRIES = 5000
_QUEUE_MAX_AGE_SECONDS = 3 * 24 * 60 * 60  # 3 days: long enough for a holiday weekend
_QUEUE_MAX_BYTES = 8 * 1024 * 1024  # bound worst-case disk usage
# Statuses the backend will never accept no matter how many times we retry
# (malformed/duplicate/too-large) — same set the idle agent treats as
# permanent in sterlings_idle_agent/api.py's _PERMANENT_STATUSES.
_PERMANENT_STATUSES = frozenset({400, 409, 413, 422})


class _EventQueue:
    """FIFO queue of pending forwarder payloads, durable across restarts."""

    def __init__(
        self,
        path: Path,
        *,
        max_entries: int = _QUEUE_MAX_ENTRIES,
        max_age_seconds: float = _QUEUE_MAX_AGE_SECONDS,
        max_bytes: int = _QUEUE_MAX_BYTES,
    ) -> None:
        self._path = path
        self._max_entries = max_entries
        self._max_age = max_age_seconds
        self._max_bytes = max_bytes
        self._lock = threading.Lock()
        self._items: Deque[Dict[str, Any]] = deque()
        self._load()

    def _load(self) -> None:
        try:
            raw = self._path.read_text(encoding="utf-8")
        except OSError:
            return
        recovered = 0
        for line in raw.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            try:
                item = json.loads(stripped)
            except ValueError:
                continue
            if isinstance(item, dict) and isinstance(item.get("payload"), dict):
                self._items.append(item)
                recovered += 1
        if recovered:
            logger.info("Recovered %d queued backend event(s) from %s", recovered, self._path)

    def _persist(self) -> None:
        if not self._items:
            try:
                self._path.unlink()
            except FileNotFoundError:
                pass
            except OSError as exc:
                logger.warning("Cannot remove empty backend queue %s: %s", self._path, exc)
            return

        while True:
            body = "".join(json.dumps(item, separators=(",", ":")) + "\n" for item in self._items)
            encoded = body.encode("utf-8")
            if len(encoded) <= self._max_bytes or len(self._items) <= 1:
                break
            dropped = self._items.popleft()
            logger.warning(
                "Backend queue exceeded %d bytes; dropped oldest queued event (bucket %s)",
                self._max_bytes,
                dropped.get("payload", {}).get("bucket_id"),
            )

        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self._path.parent),
                prefix=self._path.name + ".",
                suffix=".tmp",
                delete=False,
            ) as handle:
                handle.write(encoded.decode("utf-8"))
                handle.flush()
                os.fsync(handle.fileno())
                temp_name = handle.name
            os.replace(temp_name, str(self._path))
        except OSError as exc:
            logger.warning("Cannot persist backend queue %s: %s", self._path, exc)

    def _prune(self) -> None:
        now = time.time()
        dropped = 0
        while self._items and now - self._items[0].get("createdAt", now) > self._max_age:
            self._items.popleft()
            dropped += 1
        if dropped:
            logger.warning("Dropped %d queued backend event(s) older than %ds", dropped, self._max_age)

    def add(self, payload: Dict[str, Any]) -> None:
        with self._lock:
            self._prune()
            self._items.append({"payload": payload, "createdAt": time.time(), "attempts": 0})
            while len(self._items) > self._max_entries:
                dropped = self._items.popleft()
                logger.warning(
                    "Backend queue full (%d); dropped oldest queued event (bucket %s)",
                    self._max_entries,
                    dropped.get("payload", {}).get("bucket_id"),
                )
            self._persist()

    def peek(self) -> Optional[Dict[str, Any]]:
        with self._lock:
            self._prune()
            return dict(self._items[0]) if self._items else None

    def pop(self) -> None:
        with self._lock:
            if self._items:
                self._items.popleft()
                self._persist()

    def record_attempt(self) -> None:
        with self._lock:
            if self._items:
                self._items[0]["attempts"] = self._items[0].get("attempts", 0) + 1
                self._persist()

    def clear(self) -> int:
        """Drop every queued payload (e.g. on logout). Returns how many were removed."""
        with self._lock:
            dropped = len(self._items)
            if not dropped:
                return 0
            self._items.clear()
            self._persist()
            return dropped

    def __len__(self) -> int:
        with self._lock:
            return len(self._items)


def _employee_access_token(identity: Optional[Dict[str, Any]] = None) -> Optional[str]:
    """Return the signed-in employee's access token, or None if nobody is logged in."""
    data = identity if identity is not None else _load_identity()
    token = data.get("accessToken") if isinstance(data, dict) else None
    return token if isinstance(token, str) and token.strip() else None


def _same_employee(payload: Dict[str, Any], identity: Dict[str, Any]) -> bool:
    """Queued events must belong to the currently signed-in employee.

    Headers are rebuilt at send time from the live identity file, so a backlog
    from User A must never be uploaded under User B's Bearer after a switch.
    """
    queued = payload.get("employeeId")
    current = identity.get("employeeId")
    if not isinstance(queued, str) or not queued.strip():
        return False
    if not isinstance(current, str) or not current.strip():
        return False
    return queued.strip() == current.strip()


class _Backoff:
    """Exponential backoff with full jitter — same shape as the idle agent's
    Backoff (enterprise-agent/sterlings_idle_agent/api.py) so both components
    back off from an unreachable backend the same way."""

    def __init__(self, base: float = 5.0, factor: float = 2.0, maximum: float = 300.0, jitter: float = 0.3) -> None:
        self._base = base
        self._factor = factor
        self._maximum = maximum
        self._jitter = jitter
        self._failures = 0
        self._ready_at = 0.0
        self._lock = threading.Lock()

    @property
    def failures(self) -> int:
        return self._failures

    def ready(self) -> bool:
        return time.monotonic() >= self._ready_at

    def remaining(self) -> float:
        return max(0.0, self._ready_at - time.monotonic())

    def succeeded(self) -> None:
        with self._lock:
            self._failures = 0
            self._ready_at = 0.0

    def failed(self) -> float:
        with self._lock:
            delay = min(self._maximum, self._base * (self._factor**self._failures))
            delay += random.uniform(0.0, delay * self._jitter)
            self._failures += 1
            self._ready_at = time.monotonic() + delay
            return delay


def _post_event_sync(url: str, payload: Dict[str, Any]) -> str:
    """Send one payload and classify the outcome: "ok", "permanent" (the
    backend will never accept this event, drop it), "retry" (network/server
    issue, keep it queued), or "skip_auth" (no signed-in employee right now)."""
    identity = _load_identity()
    if not _employee_access_token(identity):
        return "skip_auth"
    if not _same_employee(payload, identity):
        # Stale backlog from a previous login — never attribute under the new Bearer.
        return "permanent"

    request = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=_build_headers(),
        method="POST",
    )
    try:
        with urlopen(request, timeout=10, context=_get_ssl_context()):
            return "ok"
    except HTTPError as error:
        if error.code in _PERMANENT_STATUSES:
            return "permanent"
        logger.warning("Backend rejected event with HTTP %s; will retry", error.code)
        return "retry"
    except (OSError, URLError) as error:
        logger.debug("Backend unreachable: %s", error)
        return "retry"


_queue = _EventQueue(_QUEUE_PATH)
_backoff = _Backoff()
_flush_thread: Optional[threading.Thread] = None
_flush_thread_lock = threading.Lock()
_shutdown = threading.Event()


def _ensure_flush_thread(url: str) -> None:
    global _flush_thread
    with _flush_thread_lock:
        if _flush_thread is not None and _flush_thread.is_alive():
            return
        _flush_thread = threading.Thread(
            target=_flush_loop, args=(url,), name="backend-forwarder-flush", daemon=True
        )
        _flush_thread.start()


def _flush_loop(url: str) -> None:
    """Drains the durable queue in order, one event at a time, backing off on
    failure and recovering automatically once the backend responds again."""
    while not _shutdown.is_set():
        item = _queue.peek()
        if item is None:
            if _shutdown.wait(1.0):
                return
            continue

        # Logout (or never signed in): discard the backlog so a later login
        # cannot upload another employee's queued heartbeats under a new Bearer.
        if not _employee_access_token():
            dropped = _queue.clear()
            if dropped:
                logger.info(
                    "No signed-in employee; discarded %d queued backend event(s)",
                    dropped,
                )
            if _shutdown.wait(1.0):
                return
            continue

        if not _backoff.ready():
            if _shutdown.wait(min(1.0, _backoff.remaining())):
                return
            continue

        outcome = _post_event_sync(url, item["payload"])
        if outcome == "skip_auth":
            dropped = _queue.clear()
            if dropped:
                logger.info(
                    "Employee signed out during flush; discarded %d queued backend event(s)",
                    dropped,
                )
            continue
        if outcome in ("ok", "permanent"):
            if outcome == "permanent":
                logger.error(
                    "Dropping unrecoverable queued event (bucket %s): wrong employee or backend rejected it",
                    item["payload"].get("bucket_id"),
                )
            _backoff.succeeded()
            _queue.pop()
        else:
            _queue.record_attempt()
            delay = _backoff.failed()
            logger.warning(
                "Backend still unreachable; retrying in %.1fs (%d event(s) queued)", delay, len(_queue)
            )


def _try_fast_path(url: str, payload: Dict[str, Any], bucket_id: str) -> None:
    outcome = _post_event_sync(url, payload)
    if outcome == "ok":
        return
    if outcome == "skip_auth":
        # Signed out before the async send finished — do not queue for later login.
        logger.debug("Skipping backend queue for bucket %s: employee signed out", bucket_id)
        return
    if outcome == "permanent":
        logger.error("Backend rejected event as malformed (bucket %s); dropping", bucket_id)
        return
    # Network/server error: hand off to the durable queue instead of losing it,
    # and let the backoff-driven flush loop take over retries from here.
    logger.warning("Failed to send ActivityWatch event to backend; queuing for retry (bucket %s)", bucket_id)
    _backoff.failed()
    _queue.add(payload)
    _ensure_flush_thread(url)


def send_heartbeat(url: str, bucket_id: str, event: Event) -> None:
    """Queue a heartbeat for delivery to the dashboard backend.

    Requires a signed-in employee (forwarder-identity.json with accessToken).
    Without one, the event stays in local ActivityWatch storage only — it is
    not sent and not added to the durable backend queue.

    The first attempt is dispatched on a background thread so an unavailable
    backend never delays or blocks local ActivityWatch event storage. If that
    attempt fails — or the backend is already known to be down from a prior
    failure — the event is persisted to a durable on-disk queue and retried
    with backoff until it is delivered or the queue's retention limits (age /
    entry count / byte size) are hit.
    """
    if not url:
        return

    identity = _load_identity()
    if not _employee_access_token(identity):
        logger.debug(
            "Skipping backend forward for bucket %s: no signed-in employee",
            bucket_id,
        )
        return

    payload: Dict[str, Any] = {
        "source": "activitywatch",
        "bucket_id": bucket_id,
        "event": event.to_json_dict(),
    }

    if identity.get("employeeId"):
        payload["employeeId"] = identity["employeeId"]
    if identity.get("deviceId"):
        payload["deviceId"] = identity["deviceId"]
    if identity.get("sessionId"):
        payload["sessionId"] = identity["sessionId"]

    # Refuse to enqueue without employeeId: flush uses it to prevent cross-user
    # attribution after a later login.
    if not payload.get("employeeId"):
        logger.debug(
            "Skipping backend forward for bucket %s: identity missing employeeId",
            bucket_id,
        )
        return

    # A known outage, or an existing backlog (to preserve delivery order):
    # go straight to the durable queue instead of piling up more one-shot
    # connection attempts that are already known to be doomed.
    if not _backoff.ready() or len(_queue) > 0:
        _queue.add(payload)
        _ensure_flush_thread(url)
        return

    if not _pending_requests.acquire(blocking=False):
        logger.warning("Backend send pool is full; queuing event from bucket %s for retry", bucket_id)
        _queue.add(payload)
        _ensure_flush_thread(url)
        return

    future = _executor.submit(_try_fast_path, url, payload, bucket_id)
    future.add_done_callback(_release_request_slot)


def _release_request_slot(_future) -> None:
    _pending_requests.release()
