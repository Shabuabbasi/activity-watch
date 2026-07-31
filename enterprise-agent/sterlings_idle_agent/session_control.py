"""Logout request flag + session status file for the status-menu helper.

The macOS status item (and aw-qt / CLI) write a logout request. The running agent
consumes it on the next heartbeat cycle, revokes the session, and re-prompts login.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, Optional

from .config import state_dir

logger = logging.getLogger(__name__)

LOGOUT_REQUEST_FILE_NAME = "logout-request"
SESSION_STATUS_FILE_NAME = "session-status.json"


def logout_request_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / LOGOUT_REQUEST_FILE_NAME


def session_status_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / SESSION_STATUS_FILE_NAME


def request_logout(data_dir: Optional[Path] = None, *, reason: str = "user") -> Path:
    """Ask the running agent to sign out. Safe to call when no agent is running."""
    path = logout_request_path(data_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"reason": reason}), encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def consume_logout_request(data_dir: Optional[Path] = None) -> bool:
    """Return True once if a logout was requested, clearing the flag."""
    path = logout_request_path(data_dir)
    try:
        path.unlink()
        return True
    except FileNotFoundError:
        return False
    except OSError as exc:
        logger.warning("Cannot consume logout request %s: %s", path, exc)
        return False


def write_session_status(
    *,
    user_name: str = "",
    user_email: str = "",
    employee_id: str = "",
    device_id: str = "",
    api_base: str = "",
    dashboard_url: str = "",
    data_dir: Optional[Path] = None,
) -> Path:
    path = session_status_path(data_dir)
    payload: Dict[str, Any] = {
        "signedIn": True,
        "userName": user_name or "",
        "userEmail": user_email or "",
        "employeeId": employee_id or "",
        "deviceId": device_id or "",
        "apiBase": (api_base or "").rstrip("/"),
        "dashboardUrl": (dashboard_url or "").rstrip("/"),
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def clear_session_status(data_dir: Optional[Path] = None) -> None:
    path = session_status_path(data_dir)
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("Cannot clear session status %s: %s", path, exc)


def read_session_status(data_dir: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    path = session_status_path(data_dir)
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError, OSError):
        return None
    return parsed if isinstance(parsed, dict) else None
