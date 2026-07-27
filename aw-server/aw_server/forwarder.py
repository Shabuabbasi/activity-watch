import json
import logging
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from typing import Any, Dict
from urllib.error import URLError
from urllib.request import Request, urlopen

from aw_core.models import Event

logger = logging.getLogger(__name__)

_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="backend-forwarder")
_pending_requests = BoundedSemaphore(value=100)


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
        with urlopen(request, timeout=10):
            pass
    except (OSError, URLError) as error:
        logger.warning("Failed to send ActivityWatch event to backend: %s", error)
