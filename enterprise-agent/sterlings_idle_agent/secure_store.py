"""Secure token storage.

Only session tokens (access/refresh JWTs + device/session ids) are ever passed
here — the employee's password is used transiently during login and is never
persisted by this module.

macOS: Keychain via the `security` CLI.
Windows: Credential Manager via `win32ctypes.pywin32.win32cred` (the
    `pywin32-ctypes` dependency the project already declares for PyInstaller's
    Windows hooks — no new dependency needed).
Linux: Secret Service (login keyring) via the optional `secretstorage`
    package, best-effort. Secret Service needs a running D-Bus session and an
    unlocked keyring daemon (gnome-keyring, kwallet, ...); neither is
    guaranteed on every Linux desktop, and the project has no Linux installer
    today (see enterprise-agent/README.md). When `secretstorage` is not
    installed, or the session/keyring is unavailable, this logs once and
    falls back to the existing file store rather than failing to run.
Fallback (Windows if Credential Manager errors, Linux if Secret Service is
    unavailable): file under the state dir, permissioned 0600. This is a
    known, documented limitation on those paths, not a silent one.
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

_warned_linux_fallback = False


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


# --- macOS: Keychain ----------------------------------------------------------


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


# --- Windows: Credential Manager ---------------------------------------------
#
# Uses win32ctypes.pywin32.win32cred, which ships in `pywin32-ctypes` — already
# a platform-conditional dependency in the repo's root pyproject.toml (pulled
# in today for PyInstaller's Windows hooks). It mirrors pywin32's win32cred
# API in pure ctypes, so no compiler and no additional dependency is needed to
# get real Credential Manager storage instead of a plaintext file.

_WINDOWS_TARGET = "{}/{}".format(SERVICE_NAME, ACCOUNT_NAME)


def _windows_store(payload: Dict[str, Any]) -> bool:
    try:
        from win32ctypes.pywin32 import win32cred
    except ImportError:
        logger.warning("pywin32-ctypes is unavailable; cannot use Windows Credential Manager")
        return False

    blob = json.dumps(payload).encode("utf-16-le")
    try:
        win32cred.CredWrite(
            {
                "Type": win32cred.CRED_TYPE_GENERIC,
                "TargetName": _WINDOWS_TARGET,
                "UserName": ACCOUNT_NAME,
                "CredentialBlob": blob,
                "Comment": "SterlingsWorks desktop agent session",
                "Persist": win32cred.CRED_PERSIST_LOCAL_MACHINE,
            },
            0,
        )
        return True
    except Exception as exc:  # pywin32-ctypes raises pywintypes.error subclasses
        logger.warning("Credential Manager store failed: %s", exc)
        return False


def _windows_load() -> Optional[Dict[str, Any]]:
    try:
        from win32ctypes.pywin32 import win32cred
    except ImportError:
        return None

    try:
        credential = win32cred.CredRead(_WINDOWS_TARGET, win32cred.CRED_TYPE_GENERIC)
    except Exception:
        # Includes "not found" — pywin32-ctypes raises rather than returning None.
        return None
    if not credential:
        return None
    blob = credential.get("CredentialBlob")
    if not blob:
        return None
    try:
        return json.loads(bytes(blob).decode("utf-16-le"))
    except (UnicodeDecodeError, ValueError) as exc:
        logger.warning("Stored Windows credential is unreadable: %s", exc)
        return None


def _windows_clear() -> None:
    try:
        from win32ctypes.pywin32 import win32cred
    except ImportError:
        return
    try:
        win32cred.CredDelete(_WINDOWS_TARGET, win32cred.CRED_TYPE_GENERIC)
    except Exception:
        pass  # Already absent, or Credential Manager unavailable — nothing to clean up.


# --- Linux: Secret Service (best-effort) -------------------------------------
#
# `secretstorage` is intentionally NOT a hard dependency: it needs libdbus and
# a running keyring daemon (gnome-keyring/kwallet) to actually work, neither of
# which is guaranteed for every machine this agent might run on — and there is
# no Linux installer yet (enterprise-agent/README.md lists Linux as
# best-effort/notes-only). Requiring it would make the agent fail to start on
# machines without a desktop keyring; instead we use it opportunistically when
# present and reachable, and fall back to the existing file store — logged
# once — when it is not. That fallback is a documented limitation on Linux,
# not a silent downgrade.

_LINUX_ATTRIBUTES = {"application": SERVICE_NAME, "account": ACCOUNT_NAME}
_LINUX_LABEL = "SterlingsWorks Agent Session"


def _linux_warn_fallback_once(reason: str) -> None:
    global _warned_linux_fallback
    if _warned_linux_fallback:
        return
    _warned_linux_fallback = True
    logger.warning(
        "Secret Service is unavailable (%s); falling back to a file-based credential "
        "store under the agent's state dir. This is a known limitation on Linux hosts "
        "without a running keyring daemon — see secure_store.py for details.",
        reason,
    )


def _linux_collection():
    import secretstorage

    connection = secretstorage.dbus_init()
    collection = secretstorage.get_default_collection(connection)
    if collection.is_locked():
        collection.unlock()
    if collection.is_locked():
        raise RuntimeError("default keyring collection is locked")
    return collection


def _linux_store(payload: Dict[str, Any]) -> bool:
    try:
        collection = _linux_collection()
        for item in collection.search_items(_LINUX_ATTRIBUTES):
            item.delete()
        collection.create_item(
            _LINUX_LABEL, _LINUX_ATTRIBUTES, json.dumps(payload).encode("utf-8"), replace=True
        )
        return True
    except ImportError:
        _linux_warn_fallback_once("secretstorage is not installed")
        return False
    except Exception as exc:
        _linux_warn_fallback_once(str(exc))
        return False


def _linux_load() -> Optional[Dict[str, Any]]:
    try:
        collection = _linux_collection()
        for item in collection.search_items(_LINUX_ATTRIBUTES):
            try:
                return json.loads(item.get_secret().decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                continue
        return None
    except ImportError:
        _linux_warn_fallback_once("secretstorage is not installed")
        return None
    except Exception as exc:
        _linux_warn_fallback_once(str(exc))
        return None


def _linux_clear() -> None:
    try:
        collection = _linux_collection()
        for item in collection.search_items(_LINUX_ATTRIBUTES):
            item.delete()
    except Exception:
        pass  # Nothing we can (or need to) do — the file fallback is cleared separately.


# --- Dispatch -----------------------------------------------------------------


def store_tokens(payload: Dict[str, Any], data_dir: Optional[Path] = None) -> None:
    """Persist access/refresh tokens and identity metadata."""
    system = platform.system()
    if system == "Darwin" and _macos_store(payload):
        _clear_fallback(data_dir)
        return
    if system == "Windows" and _windows_store(payload):
        _clear_fallback(data_dir)
        return
    if system == "Linux" and _linux_store(payload):
        _clear_fallback(data_dir)
        return
    # No secure store available on this platform/host: documented file fallback.
    _write_fallback(payload, data_dir)


def load_tokens(data_dir: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    system = platform.system()
    if system == "Darwin":
        loaded = _macos_load()
        if loaded:
            return loaded
    elif system == "Windows":
        loaded = _windows_load()
        if loaded:
            return loaded
    elif system == "Linux":
        loaded = _linux_load()
        if loaded:
            return loaded
    return _read_fallback(data_dir)


def clear_tokens(data_dir: Optional[Path] = None) -> None:
    system = platform.system()
    if system == "Darwin":
        _macos_clear()
    elif system == "Windows":
        _windows_clear()
    elif system == "Linux":
        _linux_clear()
    _clear_fallback(data_dir)
