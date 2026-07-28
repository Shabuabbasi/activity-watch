import json
import logging
import ssl
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from typing import Any, Dict, Optional
from urllib.error import URLError
from urllib.request import Request, urlopen

from aw_core.models import Event

logger = logging.getLogger(__name__)

_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="backend-forwarder")
_pending_requests = BoundedSemaphore(value=100)
_ssl_context: Optional[ssl.SSLContext] = None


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
    future = _executor.submit(_post_event, url, payload)
    future.add_done_callback(_release_request_slot)


def _release_request_slot(_future) -> None:
    _pending_requests.release()


def _post_event(url: str, payload: Dict[str, Any]) -> None:
    # Cloudflare blocks Python-urllib's default User-Agent (error 1010).
    request = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "User-Agent": "SterlingsWorks-ActivityWatch/1.0",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=10, context=_get_ssl_context()):
            pass
    except (OSError, URLError) as error:
        logger.warning("Failed to send ActivityWatch event to backend: %s", error)
