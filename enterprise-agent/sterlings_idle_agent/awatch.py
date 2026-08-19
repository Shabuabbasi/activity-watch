"""Read-only client for the local ActivityWatch server, plus an OS idle fallback.

Only GET requests are ever issued: the agent is a consumer of ActivityWatch data
and must never mutate the local bucket store. When aw-server cannot be reached the
agent falls back to the platform's own idle timer (macOS HIDIdleTime) so a
heartbeat still carries a usable last-input signal.
"""

from __future__ import annotations

import json
import logging
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from enum import Enum
from time import monotonic
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

BUCKET_CACHE_TTL_SECONDS = 60.0
# A browser tab URL is only meaningful while the tab is actually in front.
WEB_URL_MAX_AGE_SECONDS = 300.0
MAX_IDLE_SECONDS = 86_400.0

# Field limits accepted by POST /api/idle/state.
MAX_APP_CHARS = 300
MAX_TITLE_CHARS = 1000
MAX_URL_CHARS = 2000

_PLACEHOLDER_HOSTNAMES = frozenset({"", "unknown", "localhost", "none", "null"})

_AFK_CLIENT = "aw-watcher-afk"
_WINDOW_CLIENT = "aw-watcher-window"
_WEB_CLIENT_PREFIX = "aw-watcher-web"
_AFK_TYPE = "afkstatus"
_WINDOW_TYPE = "currentwindow"
_WEB_TYPE = "web.tab.current"

_HID_IDLE_PATTERN = re.compile(r'"HIDIdleTime"\s*=\s*(\d+)')
_HID_IDLE_TIMEOUT_SECONDS = 5.0
_NANOSECONDS_PER_SECOND = 1_000_000_000.0


class AwUnavailable(Exception):
    """The local aw-server could not be queried."""


class IdleSource(str, Enum):
    ACTIVITYWATCH = "activitywatch"
    HID = "hid"
    NONE = "none"


@dataclass(frozen=True)
class Foreground:
    app: Optional[str] = None
    title: Optional[str] = None
    url: Optional[str] = None

    def is_empty(self) -> bool:
        return not (self.app or self.title or self.url)

    def to_payload(self) -> Dict[str, Optional[str]]:
        return {"app": self.app, "title": self.title, "url": self.url}


@dataclass(frozen=True)
class LocalSignals:
    """Everything the agent learned about this machine in one heartbeat."""

    hostname: Optional[str] = None
    last_input_at: Optional[datetime] = None
    idle_seconds: Optional[float] = None
    foreground: Foreground = Foreground()
    source: IdleSource = IdleSource.NONE
    aw_reachable: bool = False


@dataclass(frozen=True)
class BucketSet:
    hostname: Optional[str] = None
    afk: Optional[str] = None
    window: Optional[str] = None
    web: Tuple[str, ...] = ()


def parse_timestamp(value: Any) -> Optional[datetime]:
    """Parse an ActivityWatch timestamp. Naive values are treated as UTC."""
    if not isinstance(value, str) or not value:
        return None
    text = value.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        logger.debug("Unparseable timestamp %r", value)
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def macos_hid_idle_seconds(timeout: float = _HID_IDLE_TIMEOUT_SECONDS) -> Optional[float]:
    """Seconds since the last HID event according to the macOS I/O registry."""
    if sys.platform != "darwin":
        return None
    try:
        completed = subprocess.run(
            ["ioreg", "-c", "IOHIDSystem"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        logger.debug("ioreg idle probe failed: %s", exc)
        return None
    if completed.returncode != 0:
        logger.debug("ioreg exited with %s", completed.returncode)
        return None

    text = completed.stdout.decode("utf-8", errors="replace")
    values = [int(match) for match in _HID_IDLE_PATTERN.findall(text)]
    if not values:
        return None
    return min(values) / _NANOSECONDS_PER_SECOND


def _normalize_hostname(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if candidate.lower() in _PLACEHOLDER_HOSTNAMES:
        return None
    return candidate


def _hostname_from_bucket(bucket: Dict[str, Any], bucket_id: str) -> Optional[str]:
    direct = _normalize_hostname(bucket.get("hostname"))
    if direct:
        return direct
    # Bucket ids are "{client}_{hostname}"; recover the suffix when the field is unset.
    client = bucket.get("client")
    if isinstance(client, str) and client and bucket_id.startswith(client + "_"):
        return _normalize_hostname(bucket_id[len(client) + 1 :])
    return None


def _bucket_sort_key(bucket: Dict[str, Any]) -> datetime:
    updated = parse_timestamp(bucket.get("last_updated")) or parse_timestamp(bucket.get("created"))
    return updated or datetime.min.replace(tzinfo=timezone.utc)


def select_buckets(payload: Dict[str, Any]) -> BucketSet:
    """Pick the AFK, window and web buckets to read, newest-updated wins."""
    afk: List[Dict[str, Any]] = []
    window: List[Dict[str, Any]] = []
    web: List[Dict[str, Any]] = []

    for key, raw in payload.items():
        if not isinstance(raw, dict):
            continue
        bucket = dict(raw)
        bucket["id"] = bucket.get("id") or key
        client = bucket.get("client") if isinstance(bucket.get("client"), str) else ""
        bucket_type = bucket.get("type") if isinstance(bucket.get("type"), str) else ""

        if client == _AFK_CLIENT or bucket_type == _AFK_TYPE:
            afk.append(bucket)
        elif client == _WINDOW_CLIENT or bucket_type == _WINDOW_TYPE:
            window.append(bucket)
        elif client.startswith(_WEB_CLIENT_PREFIX) or bucket_type == _WEB_TYPE:
            web.append(bucket)

    afk.sort(key=_bucket_sort_key, reverse=True)
    window.sort(key=_bucket_sort_key, reverse=True)
    web.sort(key=_bucket_sort_key, reverse=True)

    hostname: Optional[str] = None
    for candidate in (*afk, *window, *web):
        hostname = _hostname_from_bucket(candidate, str(candidate["id"]))
        if hostname:
            break

    return BucketSet(
        hostname=hostname,
        afk=str(afk[0]["id"]) if afk else None,
        window=str(window[0]["id"]) if window else None,
        web=tuple(str(bucket["id"]) for bucket in web),
    )


def last_input_from_afk(event: Dict[str, Any], now: datetime) -> Optional[datetime]:
    """Derive the last input moment from the newest AFK event.

    A `not-afk` period is still growing, so input happened at its far end. An `afk`
    period starts the moment input stopped, so its start is the last input.
    """
    timestamp = parse_timestamp(event.get("timestamp"))
    if timestamp is None:
        return None
    status = (event.get("data") or {}).get("status")
    if status == "not-afk":
        try:
            duration = float(event.get("duration") or 0.0)
        except (TypeError, ValueError):
            duration = 0.0
        candidate = timestamp + timedelta(seconds=max(0.0, duration))
    elif status == "afk":
        candidate = timestamp
    else:
        logger.debug("Unexpected AFK status %r", status)
        return None
    # Clock skew or a just-extended period can put the far end slightly ahead of now.
    return min(candidate, now)


class AwClient:
    """Minimal read-only aw-server REST client."""

    def __init__(self, base_url: str, timeout: float = 4.0) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        # aw-server is always local; a configured HTTP proxy must not intercept it.
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self._buckets: Optional[BucketSet] = None
        self._buckets_expiry = 0.0

    @property
    def base_url(self) -> str:
        return self._base_url

    def _get_json(self, path: str, query: Optional[Dict[str, Any]] = None) -> Any:
        url = self._base_url + path
        if query:
            url += "?" + urllib.parse.urlencode(query)
        request = urllib.request.Request(url, method="GET")
        request.add_header("Accept", "application/json")
        try:
            with self._opener.open(request, timeout=self._timeout) as response:
                raw = response.read()
        except urllib.error.HTTPError as exc:
            raise AwUnavailable("GET {} returned HTTP {}".format(path, exc.code)) from None
        except OSError as exc:
            raise AwUnavailable("GET {} failed: {}".format(path, exc)) from None
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise AwUnavailable("GET {} returned invalid JSON: {}".format(path, exc)) from None

    def buckets(self) -> BucketSet:
        """Discovered buckets, cached briefly so every heartbeat is a single request."""
        if self._buckets is not None and monotonic() < self._buckets_expiry:
            return self._buckets
        payload = self._get_json("/api/0/buckets/")
        if not isinstance(payload, dict):
            raise AwUnavailable("bucket listing was not a JSON object")
        selected = select_buckets(payload)
        self._buckets = selected
        self._buckets_expiry = monotonic() + BUCKET_CACHE_TTL_SECONDS
        return selected

    def invalidate_buckets(self) -> None:
        self._buckets = None
        self._buckets_expiry = 0.0

    def latest_event(self, bucket_id: str) -> Optional[Dict[str, Any]]:
        path = "/api/0/buckets/{}/events".format(urllib.parse.quote(bucket_id, safe=""))
        payload = self._get_json(path, {"limit": 1})
        if not isinstance(payload, list) or not payload:
            return None
        newest = payload[0]
        return newest if isinstance(newest, dict) else None

    def snapshot(self, now: Optional[datetime] = None) -> LocalSignals:
        """Collect the local signals for one heartbeat. Never raises."""
        moment = now or datetime.now(timezone.utc)
        try:
            buckets = self.buckets()
        except AwUnavailable as exc:
            self.invalidate_buckets()
            logger.warning("ActivityWatch at %s is unreachable (%s)", self._base_url, exc)
            return self._fallback_signals(moment)

        last_input = self._read_last_input(buckets, moment)
        foreground = self._read_foreground(buckets, moment)
        source = IdleSource.ACTIVITYWATCH if last_input is not None else IdleSource.NONE
        last_input, source = _apply_hid_if_newer(last_input, source, moment)

        return LocalSignals(
            hostname=buckets.hostname,
            last_input_at=last_input,
            idle_seconds=_idle_seconds(last_input, moment),
            foreground=foreground,
            source=source,
            aw_reachable=True,
        )

    def _fallback_signals(self, now: datetime) -> LocalSignals:
        hid_idle = macos_hid_idle_seconds()
        if hid_idle is None:
            return LocalSignals(aw_reachable=False, source=IdleSource.NONE)
        last_input = now - timedelta(seconds=hid_idle)
        return LocalSignals(
            last_input_at=last_input,
            idle_seconds=_idle_seconds(last_input, now),
            source=IdleSource.HID,
            aw_reachable=False,
        )

    def _read_last_input(self, buckets: BucketSet, now: datetime) -> Optional[datetime]:
        if not buckets.afk:
            logger.debug("No AFK bucket found in aw-server")
            return None
        try:
            event = self.latest_event(buckets.afk)
        except AwUnavailable as exc:
            logger.warning("Cannot read AFK bucket %s: %s", buckets.afk, exc)
            self.invalidate_buckets()
            return None
        if event is None:
            logger.debug("AFK bucket %s has no events yet", buckets.afk)
            return None
        return last_input_from_afk(event, now)

    def _read_foreground(self, buckets: BucketSet, now: datetime) -> Foreground:
        app: Optional[str] = None
        title: Optional[str] = None
        url: Optional[str] = None

        if buckets.window:
            try:
                event = self.latest_event(buckets.window)
            except AwUnavailable as exc:
                logger.warning("Cannot read window bucket %s: %s", buckets.window, exc)
                self.invalidate_buckets()
                event = None
            if event:
                data = event.get("data") or {}
                app = _clean_text(data.get("app"), MAX_APP_CHARS)
                title = _clean_text(data.get("title"), MAX_TITLE_CHARS)

        for bucket_id in buckets.web:
            try:
                event = self.latest_event(bucket_id)
            except AwUnavailable as exc:
                logger.debug("Cannot read web bucket %s: %s", bucket_id, exc)
                continue
            if not event:
                continue
            timestamp = parse_timestamp(event.get("timestamp"))
            if timestamp is None or (now - timestamp).total_seconds() > WEB_URL_MAX_AGE_SECONDS:
                continue
            data = event.get("data") or {}
            candidate = _clean_text(data.get("url"), MAX_URL_CHARS)
            if candidate:
                url = candidate
                title = title or _clean_text(data.get("title"), MAX_TITLE_CHARS)
                break

        return Foreground(app=app, title=title, url=url)


def _clean_text(value: Any, limit: int) -> Optional[str]:
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    if not stripped:
        return None
    return stripped[:limit]


def _apply_hid_if_newer(
    last_input: Optional[datetime], source: IdleSource, moment: datetime
) -> Tuple[Optional[datetime], IdleSource]:
    """Keyboard/mouse always beats a stale AFK event.

    A long `not-afk` or leftover `afk` pulse can keep last-input in the past while
    the employee is already typing. HIDIdleTime is the actual input clock.
    """
    hid_idle = macos_hid_idle_seconds()
    if hid_idle is None:
        return last_input, source
    hid_last = moment - timedelta(seconds=hid_idle)
    if last_input is None or hid_last > last_input:
        return hid_last, IdleSource.HID
    return last_input, source


def _idle_seconds(last_input: Optional[datetime], now: datetime) -> Optional[float]:
    if last_input is None:
        return None
    seconds = (now - last_input).total_seconds()
    return min(max(seconds, 0.0), MAX_IDLE_SECONDS)
