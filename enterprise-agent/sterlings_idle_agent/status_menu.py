"""macOS menu-bar status item: signed-in user + Sign out, or Sign in when not.

Runs as a Swift helper (same pattern as the login window), started unconditionally
as soon as the agent starts -- whether or not an employee is signed in yet, so
there is always some way to interact with the agent. The helper watches
session-status.json and writes a logout-request when the user chooses Sign out,
a signin-request when the user chooses Sign in while unauthenticated, or a
quit-request after confirming Quit Sterlings Agent when allowUserQuit is true;
the agent loop consumes any of them.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import List, Optional

from .config import state_dir
from .session_control import session_status_path

logger = logging.getLogger(__name__)

_AGENT_ROOT = Path(__file__).resolve().parent.parent
_MACOS_STATUS_BINARY = _AGENT_ROOT / "bin" / "macos-status-menu"
_MACOS_STATUS_SOURCE = _AGENT_ROOT / "macos_status_menu.swift"


def _helper_env():
    env = os.environ.copy()
    env.pop("XPC_SERVICE_NAME", None)
    return env


def _helper_argv() -> Optional[List[str]]:
    if sys.platform != "darwin":
        return None
    status_path = str(session_status_path())
    if _MACOS_STATUS_BINARY.is_file() and os.access(_MACOS_STATUS_BINARY, os.X_OK):
        return [str(_MACOS_STATUS_BINARY), status_path]
    swift = shutil.which("swift")
    if swift and _MACOS_STATUS_SOURCE.is_file():
        return [swift, str(_MACOS_STATUS_SOURCE), status_path]
    return None


class StatusMenuController:
    """Start/stop the menu-bar helper for the current agent process."""

    def __init__(self) -> None:
        self._proc: Optional[subprocess.Popen] = None

    @property
    def available(self) -> bool:
        return _helper_argv() is not None

    def start(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            return
        argv = _helper_argv()
        if argv is None:
            logger.warning(
                "Status menu helper unavailable — SW Sign out menu will not appear. "
                "Expected executable at %s (rebuild DMG / reinstall agent)",
                _MACOS_STATUS_BINARY,
            )
            return
        try:
            self._proc = subprocess.Popen(
                argv,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
                env=_helper_env(),
            )
            logger.info("Status menu started (pid %s)", self._proc.pid)
        except OSError as exc:
            logger.warning("Cannot start status menu: %s", exc)
            self._proc = None

    def ensure_running(self) -> None:
        """Restart the helper if it exited (common after app updates / sleep)."""
        if self._proc is not None and self._proc.poll() is None:
            return
        self.start()

    def stop(self) -> None:
        proc = self._proc
        self._proc = None
        if proc is None or proc.poll() is not None:
            return
        try:
            proc.terminate()
            proc.wait(timeout=3)
        except (OSError, subprocess.TimeoutExpired):
            try:
                proc.kill()
            except OSError:
                pass
        logger.debug("Status menu stopped")
