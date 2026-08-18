"""Agent configuration.

Precedence, lowest to highest: built-in defaults, JSON config file, environment
variables, command line flags. The config file lives next to the agent's runtime
state (lock file, offline queue, cached hostname) in a per-user directory so the
agent needs no root privileges and no shared writable location.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Dict, Mapping, Optional
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

APP_DIR_NAME = "SterlingsWorks"
CONFIG_FILE_NAME = "idle-agent.json"
QUEUE_FILE_NAME = "decision-queue.jsonl"
LOCK_FILE_NAME = "idle-agent.lock"
STATE_FILE_NAME = "agent-state.json"

DEFAULT_API_URL = "http://localhost:4000"
DEFAULT_AW_URL = "http://localhost:5600"
DEFAULT_DASHBOARD_URL = "https://activity.sterlingstech.com"
LOCAL_DASHBOARD_URL = "http://localhost:5173"
DEFAULT_LOG_LEVEL = "INFO"

# Used until the API reports its own policy.heartbeatSeconds.
DEFAULT_HEARTBEAT_SECONDS = 10.0
MIN_HEARTBEAT_SECONDS = 2.0
MAX_HEARTBEAT_SECONDS = 600.0

DEFAULT_API_TIMEOUT_SECONDS = 10.0
DEFAULT_AW_TIMEOUT_SECONDS = 4.0

DEFAULT_QUEUE_MAX_ENTRIES = 200
DEFAULT_QUEUE_MAX_AGE_SECONDS = 3600.0
DEFAULT_QUEUE_MAX_BYTES = 262_144

DEFAULT_RESUME_REOFFER_SECONDS = 300.0

# Safety net only: if the agent stays resident (it does), an in-memory DECLINED
# state already stops the popup from reappearing for the life of the process.
# This cooldown only matters across a process restart (reboot, crash, manual
# `launchctl kickstart`) so a fresh process does not immediately re-nag right
# after one. It never applies to the manual "Sign in" status-menu action.
DEFAULT_REAUTH_DECLINE_COOLDOWN_SECONDS = 8 * 3600.0

ENV_API_URL = "STERLINGS_API_URL"
ENV_AGENT_TOKEN = "STERLINGS_AGENT_TOKEN"
ENV_AW_URL = "STERLINGS_AW_URL"
ENV_HOSTNAME = "STERLINGS_HOSTNAME"
ENV_LOG_LEVEL = "STERLINGS_LOG_LEVEL"

_LOG_LEVELS = frozenset({"CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG"})


def state_dir() -> Path:
    """Per-user directory holding the config file and runtime state."""
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_DIR_NAME
    if sys.platform.startswith("win"):
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / APP_DIR_NAME
    base = os.environ.get("XDG_CONFIG_HOME") or str(Path.home() / ".config")
    return Path(base) / "sterlingsworks"


def default_config_path() -> Path:
    return state_dir() / CONFIG_FILE_NAME


def normalize_url(value: str, *, default: str) -> str:
    candidate = (value or "").strip().rstrip("/")
    if not candidate:
        return default
    # Collapse accidental double schemes from a pasted URL
    # (e.g. https://https://api.example.com).
    changed = True
    while changed:
        changed = False
        lowered = candidate.lower()
        for prefix, replacement in (
            ("https://https://", "https://"),
            ("http://http://", "http://"),
            ("https://http://", "http://"),
            ("http://https://", "https://"),
        ):
            if lowered.startswith(prefix):
                candidate = replacement + candidate[len(prefix) :]
                changed = True
                break
    if "://" not in candidate:
        candidate = "http://" + candidate
    return candidate


def _is_local_api_url(url: str) -> bool:
    lowered = (url or "").lower()
    return "localhost:4000" in lowered or "127.0.0.1:4000" in lowered


def _is_loopback_url(url: str) -> bool:
    candidate = (url or "").strip()
    if not candidate:
        return False
    parsed = urlparse(candidate if "://" in candidate else "http://" + candidate)
    host = (parsed.hostname or "").lower()
    return host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".localhost")


def derive_dashboard_url(api_url: str, explicit: Optional[str] = None) -> str:
    """Choose the employee dashboard URL for Open Dashboard.

    A leftover localhost dashboard from a previous local install must not
    survive once apiUrl points at the live API.
    """
    api = (api_url or "").strip().rstrip("/")
    explicit_clean = (explicit or "").strip().rstrip("/")
    local_api = _is_local_api_url(api)

    if explicit_clean and not (_is_loopback_url(explicit_clean) and not local_api):
        return explicit_clean

    if local_api:
        return LOCAL_DASHBOARD_URL

    parsed = urlparse(api if "://" in api else "https://" + api)
    host = parsed.hostname or ""
    scheme = parsed.scheme or "https"
    if host.startswith("api-"):
        return "{}://{}".format(scheme, host[len("api-") :])
    if host.startswith("api."):
        return "{}://{}".format(scheme, host[len("api.") :])
    return DEFAULT_DASHBOARD_URL


def normalize_log_level(value: Optional[str], *, default: str = DEFAULT_LOG_LEVEL) -> str:
    candidate = (value or "").strip().upper()
    if candidate in _LOG_LEVELS:
        return candidate
    if candidate:
        logger.warning("Ignoring unknown log level %r, using %s", value, default)
    return default


@dataclass(frozen=True)
class AgentConfig:
    api_url: str = DEFAULT_API_URL
    aw_url: str = DEFAULT_AW_URL
    dashboard_url: str = ""
    agent_token: Optional[str] = None
    # None means "use the hostname ActivityWatch reports".
    hostname: Optional[str] = None
    # None means "use the heartbeat interval the API asks for".
    interval: Optional[float] = None
    log_level: str = DEFAULT_LOG_LEVEL
    popup_enabled: bool = True
    api_timeout: float = DEFAULT_API_TIMEOUT_SECONDS
    aw_timeout: float = DEFAULT_AW_TIMEOUT_SECONDS
    queue_max_entries: int = DEFAULT_QUEUE_MAX_ENTRIES
    queue_max_age_seconds: float = DEFAULT_QUEUE_MAX_AGE_SECONDS
    queue_max_bytes: int = DEFAULT_QUEUE_MAX_BYTES
    resume_reoffer_seconds: float = DEFAULT_RESUME_REOFFER_SECONDS
    reauth_decline_cooldown_seconds: float = DEFAULT_REAUTH_DECLINE_COOLDOWN_SECONDS
    config_path: Path = field(default_factory=default_config_path)
    data_dir: Path = field(default_factory=state_dir)

    @property
    def queue_path(self) -> Path:
        return self.data_dir / QUEUE_FILE_NAME

    @property
    def lock_path(self) -> Path:
        return self.data_dir / LOCK_FILE_NAME

    @property
    def state_path(self) -> Path:
        return self.data_dir / STATE_FILE_NAME

    def redacted(self) -> Dict[str, Any]:
        """Loggable view of the configuration with the shared secret masked."""
        return {
            "apiUrl": self.api_url,
            "awUrl": self.aw_url,
            "dashboardUrl": self.dashboard_url,
            "agentToken": "set" if self.agent_token else "unset",
            "hostname": self.hostname or "auto",
            "interval": self.interval if self.interval else "server",
            "logLevel": self.log_level,
            "popupEnabled": self.popup_enabled,
            "reauthDeclineCooldownSeconds": self.reauth_decline_cooldown_seconds,
            "dataDir": str(self.data_dir),
        }


def _coerce_float(value: Any, *, name: str, minimum: float, maximum: float) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        logger.warning("Ignoring non-numeric value %r for %s", value, name)
        return None
    if not minimum <= number <= maximum:
        clamped = min(max(number, minimum), maximum)
        logger.warning("Clamping %s from %s to %s", name, number, clamped)
        return clamped
    return number


def _coerce_int(value: Any, *, name: str, minimum: int, maximum: int) -> Optional[int]:
    number = _coerce_float(value, name=name, minimum=float(minimum), maximum=float(maximum))
    return None if number is None else int(number)


def _coerce_bool(value: Any, *, name: str) -> Optional[bool]:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"1", "true", "yes", "on"}:
            return True
        if lowered in {"0", "false", "no", "off"}:
            return False
    logger.warning("Ignoring non-boolean value %r for %s", value, name)
    return None


def _coerce_str(value: Any, *, name: str) -> Optional[str]:
    if value is None:
        return None
    if not isinstance(value, str):
        logger.warning("Ignoring non-string value %r for %s", value, name)
        return None
    stripped = value.strip()
    return stripped or None


def _read_config_file(path: Path) -> Dict[str, Any]:
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    except OSError as exc:
        logger.warning("Cannot read config file %s: %s", path, exc)
        return {}
    try:
        parsed = json.loads(raw)
    except ValueError as exc:
        logger.warning("Config file %s is not valid JSON (%s); using defaults", path, exc)
        return {}
    if not isinstance(parsed, dict):
        logger.warning("Config file %s must contain a JSON object; using defaults", path)
        return {}
    return parsed


def _apply_file(config: AgentConfig, data: Mapping[str, Any]) -> AgentConfig:
    updates: Dict[str, Any] = {}

    if "apiUrl" in data:
        updates["api_url"] = normalize_url(str(data["apiUrl"]), default=config.api_url)
    if "awUrl" in data:
        updates["aw_url"] = normalize_url(str(data["awUrl"]), default=config.aw_url)
    if "dashboardUrl" in data:
        updates["dashboard_url"] = normalize_url(
            str(data["dashboardUrl"]), default=config.dashboard_url
        )
    if "agentToken" in data:
        updates["agent_token"] = _coerce_str(data["agentToken"], name="agentToken")
    if "hostname" in data:
        updates["hostname"] = _coerce_str(data["hostname"], name="hostname")
    if "logLevel" in data:
        updates["log_level"] = normalize_log_level(
            _coerce_str(data["logLevel"], name="logLevel"), default=config.log_level
        )

    numbers = (
        ("intervalSeconds", "interval", MIN_HEARTBEAT_SECONDS, MAX_HEARTBEAT_SECONDS),
        ("apiTimeoutSeconds", "api_timeout", 1.0, 120.0),
        ("awTimeoutSeconds", "aw_timeout", 0.5, 60.0),
        ("queueMaxAgeSeconds", "queue_max_age_seconds", 60.0, 86400.0),
        ("resumeReofferSeconds", "resume_reoffer_seconds", 30.0, 86400.0),
        ("reauthDeclineCooldownSeconds", "reauth_decline_cooldown_seconds", 0.0, 86400.0),
    )
    for key, field_name, minimum, maximum in numbers:
        if key in data:
            value = _coerce_float(data[key], name=key, minimum=minimum, maximum=maximum)
            if value is not None:
                updates[field_name] = value

    integers = (
        ("queueMaxEntries", "queue_max_entries", 1, 100_000),
        ("queueMaxBytes", "queue_max_bytes", 4_096, 16_777_216),
    )
    for key, field_name, int_min, int_max in integers:
        if key in data:
            value = _coerce_int(data[key], name=key, minimum=int_min, maximum=int_max)
            if value is not None:
                updates[field_name] = value

    if "popupEnabled" in data:
        flag = _coerce_bool(data["popupEnabled"], name="popupEnabled")
        if flag is not None:
            updates["popup_enabled"] = flag

    return replace(config, **updates) if updates else config


def _apply_env(config: AgentConfig, env: Mapping[str, str]) -> AgentConfig:
    updates: Dict[str, Any] = {}

    api_url = env.get(ENV_API_URL)
    if api_url:
        updates["api_url"] = normalize_url(api_url, default=config.api_url)

    aw_url = env.get(ENV_AW_URL)
    if aw_url:
        updates["aw_url"] = normalize_url(aw_url, default=config.aw_url)

    if ENV_AGENT_TOKEN in env:
        updates["agent_token"] = _coerce_str(env[ENV_AGENT_TOKEN], name=ENV_AGENT_TOKEN)

    hostname = env.get(ENV_HOSTNAME)
    if hostname:
        updates["hostname"] = hostname.strip() or None

    log_level = env.get(ENV_LOG_LEVEL)
    if log_level:
        updates["log_level"] = normalize_log_level(log_level, default=config.log_level)

    return replace(config, **updates) if updates else config


def _apply_overrides(config: AgentConfig, overrides: Mapping[str, Any]) -> AgentConfig:
    updates: Dict[str, Any] = {}

    api_url = overrides.get("api_url")
    if api_url:
        updates["api_url"] = normalize_url(str(api_url), default=config.api_url)

    aw_url = overrides.get("aw_url")
    if aw_url:
        updates["aw_url"] = normalize_url(str(aw_url), default=config.aw_url)

    agent_token = overrides.get("agent_token")
    if agent_token is not None:
        updates["agent_token"] = _coerce_str(str(agent_token), name="--agent-token")

    hostname = overrides.get("hostname")
    if hostname:
        updates["hostname"] = str(hostname).strip() or None

    interval = overrides.get("interval")
    if interval is not None:
        value = _coerce_float(
            interval,
            name="--interval",
            minimum=MIN_HEARTBEAT_SECONDS,
            maximum=MAX_HEARTBEAT_SECONDS,
        )
        if value is not None:
            updates["interval"] = value

    log_level = overrides.get("log_level")
    if log_level:
        updates["log_level"] = normalize_log_level(str(log_level), default=config.log_level)

    return replace(config, **updates) if updates else config


def load_config(
    *,
    config_path: Optional[str] = None,
    overrides: Optional[Mapping[str, Any]] = None,
    env: Optional[Mapping[str, str]] = None,
) -> AgentConfig:
    """Build the effective configuration and make sure its directory exists."""
    path = Path(config_path).expanduser() if config_path else default_config_path()
    directory = path.parent if config_path else state_dir()

    config = AgentConfig(config_path=path, data_dir=directory)
    config = _apply_file(config, _read_config_file(path))
    config = _apply_env(config, os.environ if env is None else env)
    config = _apply_overrides(config, overrides or {})
    config = replace(
        config,
        dashboard_url=derive_dashboard_url(config.api_url, config.dashboard_url),
    )

    try:
        config.data_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        logger.error("Cannot create state directory %s: %s", config.data_dir, exc)

    return config
