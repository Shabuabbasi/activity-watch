"""Enterprise API client.

Every user decision (Continue Working / Start Break / idle confirmation / Resume
Work) goes through a persistent queue so a decision taken while the network is down
is still delivered after a reconnect or an agent restart. The server independently
enforces the popup countdown, so a delayed or lost reply degrades gracefully rather
than losing the state transition.
"""

from __future__ import annotations

import json
import logging
import os
import random
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from time import monotonic
from typing import Any, Deque, Dict, Optional

from . import __version__

logger = logging.getLogger(__name__)

AGENT_VERSION = "sterlings-idle-agent/{}".format(__version__)
USER_AGENT = AGENT_VERSION

PATH_STATE = "/api/idle/state"
PATH_CONTINUE = "/api/idle/continue"
PATH_CONFIRM = "/api/idle/confirm"
PATH_BREAK_START = "/api/breaks/start"
PATH_BREAK_RESUME = "/api/breaks/resume"
PATH_CURRENT = "/api/idle/current"

KIND_CONTINUE = "continue"
KIND_CONFIRM = "confirm"
KIND_BREAK_START = "break_start"
KIND_BREAK_RESUME = "break_resume"

_DECISION_PATHS = {
    KIND_CONTINUE: PATH_CONTINUE,
    KIND_CONFIRM: PATH_CONFIRM,
    KIND_BREAK_START: PATH_BREAK_START,
    KIND_BREAK_RESUME: PATH_BREAK_RESUME,
}

# A request the server rejected as malformed will never succeed on a retry.
_PERMANENT_STATUSES = frozenset({400, 409, 413, 422})

_MAX_ERROR_BODY_BYTES = 2048


def format_timestamp(value: datetime) -> str:
    """RFC 3339 in UTC with millisecond precision; the API validates the offset."""
    utc = value.astimezone(timezone.utc)
    return "{}.{:03d}Z".format(utc.strftime("%Y-%m-%dT%H:%M:%S"), utc.microsecond // 1000)


class ApiError(Exception):
    def __init__(
        self,
        message: str,
        *,
        status: Optional[int] = None,
        retryable: bool = True,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.retryable = retryable


def explain_status(status: Optional[int], hostname: Optional[str]) -> str:
    """Actionable operator guidance for the HTTP failures the agent expects."""
    if status == 401:
        return (
            "the API rejected credentials; sign in again on the desktop agent "
            "(or check STERLINGS_AGENT_TOKEN if using the legacy shared secret)"
        )
    if status == 404:
        return (
            "hostname {!r} is not a known device yet; sign in on the desktop agent "
            "so the device is auto-bound to your employee account".format(hostname)
        )
    if status == 429:
        return "the API is rate limiting this device; slowing down"
    if status is not None and status >= 500:
        return "the API reported a server error"
    return ""


class Backoff:
    """Exponential backoff with full jitter and a monotonic ready-at gate."""

    def __init__(
        self,
        *,
        base: float = 5.0,
        factor: float = 2.0,
        maximum: float = 300.0,
        jitter: float = 0.3,
    ) -> None:
        self._base = base
        self._factor = factor
        self._maximum = maximum
        self._jitter = jitter
        self._failures = 0
        self._ready_at = 0.0

    @property
    def failures(self) -> int:
        return self._failures

    def ready(self) -> bool:
        return monotonic() >= self._ready_at

    def remaining(self) -> float:
        return max(0.0, self._ready_at - monotonic())

    def succeeded(self) -> None:
        self._failures = 0
        self._ready_at = 0.0

    def failed(self) -> float:
        """Record a failure and return the delay before the next attempt."""
        delay = min(self._maximum, self._base * (self._factor ** self._failures))
        delay += random.uniform(0.0, delay * self._jitter)
        self._failures += 1
        self._ready_at = monotonic() + delay
        return delay


@dataclass
class Decision:
    """A user decision awaiting delivery."""

    kind: str
    payload: Dict[str, Any]
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    attempts: int = 0

    def to_json(self) -> Dict[str, Any]:
        return {
            "kind": self.kind,
            "payload": self.payload,
            "createdAt": format_timestamp(self.created_at),
            "attempts": self.attempts,
        }

    @classmethod
    def from_json(cls, data: Dict[str, Any]) -> Optional["Decision"]:
        kind = data.get("kind")
        payload = data.get("payload")
        if kind not in _DECISION_PATHS or not isinstance(payload, dict):
            return None
        created = data.get("createdAt")
        timestamp: Optional[datetime] = None
        if isinstance(created, str):
            text = created[:-1] + "+00:00" if created.endswith(("Z", "z")) else created
            try:
                parsed = datetime.fromisoformat(text)
            except ValueError:
                parsed = None
            if parsed is not None:
                timestamp = (
                    parsed.replace(tzinfo=timezone.utc)
                    if parsed.tzinfo is None
                    else parsed.astimezone(timezone.utc)
                )
        attempts = data.get("attempts")
        return cls(
            kind=kind,
            payload=payload,
            created_at=timestamp or datetime.now(timezone.utc),
            attempts=attempts if isinstance(attempts, int) and attempts >= 0 else 0,
        )


class DecisionQueue:
    """FIFO queue of decisions, mirrored to a JSONL file so restarts keep them."""

    def __init__(
        self,
        path: Path,
        *,
        max_entries: int = 200,
        max_age_seconds: float = 3600.0,
        max_bytes: int = 262_144,
    ) -> None:
        self._path = path
        self._max_entries = max_entries
        self._max_age = timedelta(seconds=max_age_seconds)
        self._max_bytes = max_bytes
        self._items: Deque[Decision] = deque()
        self._load()

    def __len__(self) -> int:
        return len(self._items)

    def _load(self) -> None:
        try:
            raw = self._path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return
        except OSError as exc:
            logger.warning("Cannot read decision queue %s: %s", self._path, exc)
            return

        recovered = 0
        for line in raw.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            try:
                parsed = json.loads(stripped)
            except ValueError:
                continue
            if not isinstance(parsed, dict):
                continue
            decision = Decision.from_json(parsed)
            if decision is not None:
                self._items.append(decision)
                recovered += 1
        if recovered:
            logger.info("Recovered %d queued decision(s) from %s", recovered, self._path)
            self.prune()

    def _persist(self) -> None:
        if not self._items:
            try:
                self._path.unlink()
            except FileNotFoundError:
                pass
            except OSError as exc:
                logger.warning("Cannot remove empty decision queue %s: %s", self._path, exc)
            return

        while True:
            body = "".join(
                json.dumps(item.to_json(), separators=(",", ":")) + "\n" for item in self._items
            )
            encoded = body.encode("utf-8")
            if len(encoded) <= self._max_bytes or len(self._items) <= 1:
                break
            dropped = self._items.popleft()
            logger.warning("Decision queue exceeded %d bytes, dropped %s", self._max_bytes, dropped.kind)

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
            logger.warning("Cannot persist decision queue %s: %s", self._path, exc)

    def add(self, decision: Decision) -> None:
        self._items.append(decision)
        while len(self._items) > self._max_entries:
            dropped = self._items.popleft()
            logger.warning("Decision queue full, dropped oldest entry (%s)", dropped.kind)
        self._persist()

    def peek(self) -> Optional[Decision]:
        return self._items[0] if self._items else None

    def pop(self) -> None:
        if self._items:
            self._items.popleft()
            self._persist()

    def touch(self) -> None:
        """Persist in-place mutations such as an incremented attempt counter."""
        self._persist()

    def prune(self, now: Optional[datetime] = None) -> int:
        """Drop decisions the server has certainly resolved on its own."""
        moment = now or datetime.now(timezone.utc)
        dropped = 0
        while self._items and moment - self._items[0].created_at > self._max_age:
            stale = self._items.popleft()
            dropped += 1
            logger.warning(
                "Dropping stale queued decision %s from %s (older than %s)",
                stale.kind,
                format_timestamp(stale.created_at),
                self._max_age,
            )
        if dropped:
            self._persist()
        return dropped


class EnterpriseApiClient:
    """HTTP client for the fixed agent REST contract."""

    def __init__(
        self,
        base_url: str,
        *,
        token: Optional[str] = None,
        bearer_token: Optional[str] = None,
        timeout: float = 10.0,
        queue: Optional[DecisionQueue] = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._token = token
        self._bearer_token = bearer_token
        self._timeout = timeout
        self._queue = queue
        self._flush_backoff = Backoff()

    def set_bearer_token(self, token: Optional[str]) -> None:
        self._bearer_token = token

    @property
    def base_url(self) -> str:
        return self._base_url

    @property
    def pending_decisions(self) -> int:
        return len(self._queue) if self._queue else 0

    def _request(
        self,
        method: str,
        path: str,
        *,
        body: Optional[Dict[str, Any]] = None,
        query: Optional[Dict[str, Any]] = None,
    ) -> Any:
        url = self._base_url + path
        if query:
            url += "?" + urllib.parse.urlencode(query)
        data = json.dumps(body).encode("utf-8") if body is not None else None

        request = urllib.request.Request(url, data=data, method=method)
        request.add_header("Accept", "application/json")
        request.add_header("User-Agent", USER_AGENT)
        if data is not None:
            request.add_header("Content-Type", "application/json")
        if self._bearer_token:
            request.add_header("Authorization", "Bearer {}".format(self._bearer_token))
        elif self._token:
            request.add_header("X-Agent-Token", self._token)

        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as response:
                raw = response.read()
        except urllib.error.HTTPError as exc:
            raise self._http_error(method, path, exc) from None
        except OSError as exc:
            raise ApiError("{} {} failed: {}".format(method, path, exc), retryable=True) from None

        if not raw:
            return None
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise ApiError(
                "{} {} returned invalid JSON: {}".format(method, path, exc), retryable=True
            ) from None

    def _http_error(self, method: str, path: str, exc: urllib.error.HTTPError) -> ApiError:
        status = exc.code
        detail = ""
        try:
            payload = json.loads(exc.read(_MAX_ERROR_BODY_BYTES).decode("utf-8", errors="replace"))
            if isinstance(payload, dict) and isinstance(payload.get("error"), str):
                detail = payload["error"]
        except (OSError, ValueError):
            detail = ""
        message = "{} {} returned HTTP {}".format(method, path, status)
        if detail:
            message += ": " + detail
        return ApiError(message, status=status, retryable=status not in _PERMANENT_STATUSES)

    def report_state(
        self,
        *,
        hostname: str,
        last_input_at: Optional[datetime] = None,
        idle_seconds: Optional[float] = None,
        foreground: Optional[Dict[str, Optional[str]]] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"hostname": hostname, "agentVersion": AGENT_VERSION}
        if last_input_at is not None:
            payload["lastInputAt"] = format_timestamp(last_input_at)
        if idle_seconds is not None:
            payload["idleSeconds"] = round(max(0.0, idle_seconds), 3)
        if foreground and any(value for value in foreground.values()):
            payload["foreground"] = foreground

        view = self._request("POST", PATH_STATE, body=payload)
        if not isinstance(view, dict):
            raise ApiError("POST {} did not return an object".format(PATH_STATE), retryable=True)
        return view

    def get_current(self, hostname: str) -> Dict[str, Any]:
        view = self._request("GET", PATH_CURRENT, query={"hostname": hostname})
        if not isinstance(view, dict):
            raise ApiError("GET {} did not return an object".format(PATH_CURRENT), retryable=True)
        return view

    def _send_decision(self, decision: Decision) -> Optional[Dict[str, Any]]:
        path = _DECISION_PATHS.get(decision.kind)
        if path is None:
            raise ApiError("Unknown decision kind {!r}".format(decision.kind), retryable=False)
        response = self._request("POST", path, body=decision.payload)
        if isinstance(response, dict) and response.get("ignored"):
            # A stale nonce: the server already resolved this popup. Still a success.
            logger.info("Server ignored stale %s reply for nonce %s", decision.kind, decision.payload.get("nonce"))
        return response if isinstance(response, dict) else None

    def submit_decision(self, decision: Decision) -> bool:
        """Queue a decision and try to deliver it (and anything queued before it)."""
        if self._queue is None:
            try:
                self._send_decision(decision)
            except ApiError as exc:
                logger.warning("Dropping %s decision, no queue configured: %s", decision.kind, exc)
                return False
            return True
        self._queue.add(decision)
        return self.flush(force=True)

    def flush(self, *, force: bool = False) -> bool:
        """Deliver queued decisions in order. Returns True when the queue is empty."""
        if self._queue is None or len(self._queue) == 0:
            return True
        if not force and not self._flush_backoff.ready():
            return False

        self._queue.prune()

        while True:
            decision = self._queue.peek()
            if decision is None:
                self._flush_backoff.succeeded()
                return True
            try:
                self._send_decision(decision)
            except ApiError as exc:
                if not exc.retryable:
                    logger.error("Discarding unacceptable %s decision: %s", decision.kind, exc)
                    self._queue.pop()
                    continue
                decision.attempts += 1
                self._queue.touch()
                delay = self._flush_backoff.failed()
                hint = explain_status(exc.status, decision.payload.get("hostname"))
                logger.warning(
                    "Delivery of %s decision failed (attempt %d): %s%s; retrying in %.1fs",
                    decision.kind,
                    decision.attempts,
                    exc,
                    "; " + hint if hint else "",
                    delay,
                )
                return False
            logger.info(
                "Delivered %s decision%s",
                decision.kind,
                " after {} retries".format(decision.attempts) if decision.attempts else "",
            )
            self._queue.pop()
