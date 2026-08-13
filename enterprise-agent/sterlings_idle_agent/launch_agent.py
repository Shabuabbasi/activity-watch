"""macOS LaunchAgent helpers for the Sterlings idle agent."""

from __future__ import annotations

import logging
import os
import subprocess
import sys

logger = logging.getLogger(__name__)

# Must match com.sterlingsworks.idleagent.plist and install-macos.sh / uninstall-macos.sh.
LAUNCH_AGENT_LABEL = "com.sterlingsworks.idleagent"


def bootout_launch_agent() -> bool:
    """Unload the idle-agent LaunchAgent for this GUI session.

    Keeps the plist installed so RunAtLoad can start the agent again at the
    next login. Returns True when launchctl reported success.
    """
    if sys.platform != "darwin":
        return False

    target = "gui/{}/{}".format(os.getuid(), LAUNCH_AGENT_LABEL)
    try:
        completed = subprocess.run(
            ["launchctl", "bootout", target],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        logger.warning("Could not bootout %s: %s", target, exc)
        return False

    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        logger.warning(
            "launchctl bootout %s failed (exit %s): %s",
            target,
            completed.returncode,
            detail or "no output",
        )
        return False

    logger.info("Unloaded LaunchAgent %s", target)
    return True
