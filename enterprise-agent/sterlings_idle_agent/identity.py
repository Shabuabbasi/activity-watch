"""Identity file read by aw-server's forwarder.

Keeps a short-lived access token plus employee/device/session ids in the state dir
so the ActivityWatch forwarder can annotate uploads without talking to the idle agent.
Refresh tokens stay in the secure store only.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, Optional

from .config import state_dir

logger = logging.getLogger(__name__)

IDENTITY_FILE_NAME = "forwarder-identity.json"


def identity_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / IDENTITY_FILE_NAME


def write_identity(
    *,
    access_token: str,
    employee_id: str,
    device_id: str,
    session_id: str,
    api_base: str,
    data_dir: Optional[Path] = None,
) -> Path:
    path = identity_path(data_dir)
    payload = {
        "accessToken": access_token,
        "employeeId": employee_id,
        "deviceId": device_id,
        "sessionId": session_id,
        "apiBase": api_base.rstrip("/"),
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(payload)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(body, encoding="utf-8")
    try:
        os.replace(str(temp), str(path))
    except OSError:
        path.write_text(body, encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def clear_identity(data_dir: Optional[Path] = None) -> None:
    path = identity_path(data_dir)
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("Cannot clear identity file %s: %s", path, exc)


def read_identity(data_dir: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    path = identity_path(data_dir)
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except OSError as exc:
        logger.warning("Cannot read identity file %s: %s", path, exc)
        return None
    try:
        parsed = json.loads(raw)
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None
