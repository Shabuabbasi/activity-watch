import json
import logging
import os
import ssl
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import BoundedSemaphore
from typing import Any, Dict, Optional
from urllib.error import URLError
from urllib.request import Request, urlopen

from aw_core.models import Event

logger = logging.getLogger(__name__)

_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="backend-forwarder")
# Sized for short bursts (window + AFK) without dropping under normal office load.
_pending_requests = BoundedSemaphore(value=500)
_ssl_context: Optional[ssl.SSLContext] = None

# Written by the Sterlings idle/auth agent after employee login. Optional — legacy
# installs without a login still forward hostname-only events.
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


def send_heartbeat(url: str, bucket_id: str, event: Event) -> None:
    """Queue a heartbeat for delivery to the dashboard backend.

    The request is dispatched on a background thread so an unavailable backend
    never delays or blocks local ActivityWatch event storage.
    """
    if not url:
        return

    if not _pending_requests.acquire(blocking=False):
        logger.warning("Backend queue is full; dropping event from bucket %s", bucket_id)
        return

    payload: Dict[str, Any] = {
        "source": "activitywatch",
        "bucket_id": bucket_id,
        "event": event.to_json_dict(),
    }

    identity = _load_identity()
    if identity.get("employeeId"):
        payload["employeeId"] = identity["employeeId"]
    if identity.get("deviceId"):
        payload["deviceId"] = identity["deviceId"]
    if identity.get("sessionId"):
        payload["sessionId"] = identity["sessionId"]

    headers = {
        "Content-Type": "application/json",
        "User-Agent": "SterlingsWorks-ActivityWatch/1.0",
    }
    access_token = identity.get("accessToken")
    if isinstance(access_token, str) and access_token:
        headers["Authorization"] = "Bearer {}".format(access_token)

    # Optional shared secret (matches server AGENT_TOKEN / REQUIRE_INGEST_AUTH).
    agent_token = (
        os.environ.get("STERLINGS_AGENT_TOKEN")
        or os.environ.get("AGENT_TOKEN")
        or ""
    ).strip()
    if agent_token:
        headers["X-Agent-Token"] = agent_token

    future = _executor.submit(_post_event, url, payload, headers)
    future.add_done_callback(_release_request_slot)


def _release_request_slot(_future) -> None:
    _pending_requests.release()


def _post_event(url: str, payload: Dict[str, Any], headers: Dict[str, str]) -> None:
    # Cloudflare blocks Python-urllib's default User-Agent (error 1010).
    request = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urlopen(request, timeout=10, context=_get_ssl_context()):
            pass
    except (OSError, URLError) as error:
        logger.warning("Failed to send ActivityWatch event to backend: %s", error)
