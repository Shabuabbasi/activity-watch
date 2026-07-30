"""Secure token storage.

macOS: Keychain via the `security` CLI.
Windows / Linux: best-effort file fallback under the state dir (0600), with stubs
ready for Credential Manager / Secret Service later.
"""

from __future__ import annotations

import json
import logging
import os
import platform
import subprocess
from pathlib import Path
from typing import Any, Dict, Optional

from .config import state_dir

logger = logging.getLogger(__name__)

SERVICE_NAME = "SterlingsWorks.Agent"
ACCOUNT_NAME = "agent-session"
FALLBACK_FILE_NAME = "agent-credentials.json"


def _fallback_path(data_dir: Optional[Path] = None) -> Path:
    return (data_dir or state_dir()) / FALLBACK_FILE_NAME


def _read_fallback(data_dir: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    path = _fallback_path(data_dir)
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except OSError as exc:
        logger.warning("Cannot read credential fallback %s: %s", path, exc)
        return None
    try:
        parsed = json.loads(raw)
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _write_fallback(payload: Dict[str, Any], data_dir: Optional[Path] = None) -> None:
    path = _fallback_path(data_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _clear_fallback(data_dir: Optional[Path] = None) -> None:
    path = _fallback_path(data_dir)
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("Cannot clear credential fallback %s: %s", path, exc)


def _macos_store(payload: Dict[str, Any]) -> bool:
    blob = json.dumps(payload)
    # Replace any existing item first so add does not fail on update.
    subprocess.run(
        [
            "security",
            "delete-generic-password",
            "-s",
            SERVICE_NAME,
            "-a",
            ACCOUNT_NAME,
        ],
        check=False,
        capture_output=True,
    )
    result = subprocess.run(
        [
            "security",
            "add-generic-password",
            "-s",
            SERVICE_NAME,
            "-a",
            ACCOUNT_NAME,
            "-w",
            blob,
            "-U",
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        logger.warning("Keychain store failed: %s", (result.stderr or result.stdout or "").strip())
        return False
    return True


def _macos_load() -> Optional[Dict[str, Any]]:
    result = subprocess.run(
        [
            "security",
            "find-generic-password",
            "-s",
            SERVICE_NAME,
            "-a",
            ACCOUNT_NAME,
            "-w",
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        return None
    try:
        parsed = json.loads(result.stdout.strip())
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _macos_clear() -> None:
    subprocess.run(
        [
            "security",
            "delete-generic-password",
            "-s",
            SERVICE_NAME,
            "-a",
            ACCOUNT_NAME,
        ],
        check=False,
        capture_output=True,
    )


def store_tokens(payload: Dict[str, Any], data_dir: Optional[Path] = None) -> None:
    """Persist access/refresh tokens and identity metadata."""
    system = platform.system()
    if system == "Darwin" and _macos_store(payload):
        _clear_fallback(data_dir)
        return
    # Windows Credential Manager / Linux Secret Service: file fallback for now.
    _write_fallback(payload, data_dir)


def load_tokens(data_dir: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    system = platform.system()
    if system == "Darwin":
        loaded = _macos_load()
        if loaded:
            return loaded
    return _read_fallback(data_dir)


def clear_tokens(data_dir: Optional[Path] = None) -> None:
    if platform.system() == "Darwin":
        _macos_clear()
    _clear_fallback(data_dir)
