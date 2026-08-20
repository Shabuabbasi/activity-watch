"""Logout/sign-in/quit request flags + session status file for the status-menu helper.

The macOS status item (and aw-qt / CLI) write a logout request. The running agent
consumes it on the next heartbeat cycle, revokes the session, and re-prompts login.
The same pattern is used in reverse for sign-in: when the employee is not signed
in, the status item offers a "Sign in" action that writes a sign-in request, which
the agent consumes to open the login window on demand. Quit Sterlings Agent writes
a quit-request (after confirmation) which the agent consumes to sign out, unload its
LaunchAgent, and exit cleanly until the next login.

`record_decline`/`declined_recently` back a small persisted cooldown: if the
employee explicitly closes the login window, the agent stays resident and simply
remembers not to auto-prompt again for a while, even across a process restart
(reboot, crash, manual `launchctl kickstart`). It never affects the manual
"Sign in" action, which always bypasses the cooldown.
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from .brand import always_allow_quit
from .config import state_dir

logger = logging.getLogger(__name__)

LOGOUT_REQUEST_FILE_NAME = "logout-request"
SIGNIN_REQUEST_FILE_NAME = "signin-request"
QUIT_REQUEST_FILE_NAME = "quit-request"
SESSION_STATUS_FILE_NAME = "session-status.json"
DECLINE_STATE_FILE_NAME = "auth-declined.json"


def logout_request_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / LOGOUT_REQUEST_FILE_NAME


def signin_request_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / SIGNIN_REQUEST_FILE_NAME


def quit_request_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / QUIT_REQUEST_FILE_NAME


def session_status_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / SESSION_STATUS_FILE_NAME


def decline_state_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / DECLINE_STATE_FILE_NAME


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


def request_signin(data_dir: Optional[Path] = None, *, reason: str = "user") -> Path:
    """Ask the running agent to open the Sign In window. Safe to call when no
    agent is running -- it just leaves the flag for the next launch to see."""
    path = signin_request_path(data_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"reason": reason}), encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def consume_signin_request(data_dir: Optional[Path] = None) -> bool:
    """Return True once if a sign-in was requested, clearing the flag."""
    path = signin_request_path(data_dir)
    try:
        path.unlink()
        return True
    except FileNotFoundError:
        return False
    except OSError as exc:
        logger.warning("Cannot consume signin request %s: %s", path, exc)
        return False


def request_quit(data_dir: Optional[Path] = None, *, reason: str = "user") -> Path:
    """Ask the running agent to quit. Safe to call when no agent is running."""
    path = quit_request_path(data_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"reason": reason}), encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def consume_quit_request(data_dir: Optional[Path] = None) -> bool:
    """Return True once if a quit was requested, clearing the flag."""
    path = quit_request_path(data_dir)
    try:
        path.unlink()
        return True
    except FileNotFoundError:
        return False
    except OSError as exc:
        logger.warning("Cannot consume quit request %s: %s", path, exc)
        return False


def write_session_status(
    *,
    signed_in: bool = True,
    user_name: str = "",
    user_email: str = "",
    employee_id: str = "",
    device_id: str = "",
    api_base: str = "",
    dashboard_url: str = "",
    allow_user_quit: bool = False,
    data_dir: Optional[Path] = None,
) -> Path:
    path = session_status_path(data_dir)
    # Sterlings Watch branded builds always expose Quit in the menu bar.
    if always_allow_quit():
        allow_user_quit = True
    payload: Dict[str, Any] = {
        "signedIn": signed_in,
        "allowUserQuit": allow_user_quit,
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
    """Mark the employee as signed out while keeping menu policy for the status item."""
    existing = read_session_status(data_dir) or {}
    write_session_status(
        signed_in=False,
        allow_user_quit=bool(existing.get("allowUserQuit")),
        api_base=str(existing.get("apiBase") or ""),
        dashboard_url=str(existing.get("dashboardUrl") or ""),
        data_dir=data_dir,
    )


def read_session_status(data_dir: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    path = session_status_path(data_dir)
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError, OSError):
        return None
    return parsed if isinstance(parsed, dict) else None


def record_decline(data_dir: Optional[Path] = None) -> None:
    """Remember that the employee explicitly closed the login window, so an
    automatic (non-manual) re-prompt can be throttled -- including across a
    process restart. Never consulted for the manual "Sign in" action."""
    path = decline_state_path(data_dir)
    payload = {"declinedAt": datetime.now(timezone.utc).isoformat()}
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(payload), encoding="utf-8")
        os.chmod(path, 0o600)
    except OSError as exc:
        logger.warning("Cannot record decline state %s: %s", path, exc)


def clear_decline_state(data_dir: Optional[Path] = None) -> None:
    """Called on a successful sign-in so a future decline starts a fresh cooldown."""
    path = decline_state_path(data_dir)
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("Cannot clear decline state %s: %s", path, exc)


def declined_recently(cooldown_seconds: float, data_dir: Optional[Path] = None) -> bool:
    """True if the employee declined the login window within the last
    `cooldown_seconds`. A `cooldown_seconds` of 0 (or less) disables the
    cooldown entirely, so callers can always auto-prompt if desired."""
    if cooldown_seconds <= 0:
        return False
    path = decline_state_path(data_dir)
    try:
        raw = path.read_text(encoding="utf-8")
    except (FileNotFoundError, OSError):
        return False
    try:
        parsed = json.loads(raw)
        declined_at = datetime.fromisoformat(str(parsed["declinedAt"]).replace("Z", "+00:00"))
    except (ValueError, KeyError, TypeError):
        return False
    elapsed = (datetime.now(timezone.utc) - declined_at).total_seconds()
    return 0 <= elapsed < cooldown_seconds
