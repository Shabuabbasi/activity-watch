"""Command line entry point: python3 -m sterlings_idle_agent."""

from __future__ import annotations

import argparse
import logging
import os
import sys
from logging.handlers import RotatingFileHandler
from typing import Optional, Sequence

from . import __version__
from .auth_session import logout
from .config import (
    DEFAULT_LOG_LEVEL,
    ENV_LOG_LEVEL,
    MAX_HEARTBEAT_SECONDS,
    MIN_HEARTBEAT_SECONDS,
    load_config,
    normalize_log_level,
    state_dir,
)
from .runner import EXIT_FAILURE, EXIT_OK, AgentRunner
from .session_control import request_logout

logger = logging.getLogger("sterlings_idle_agent")

_LOG_FORMAT = "%(asctime)s %(levelname)-7s %(name)s %(message)s"
_LOG_DATE_FORMAT = "%Y-%m-%dT%H:%M:%S%z"
# The agent runs continuously as a login item, so its log file has no natural
# end; without a cap it grows for as long as the machine keeps the agent
# installed. 5MB x 4 files is enough heartbeat/auth history for troubleshooting
# without becoming a meaningful disk concern.
_LOG_MAX_BYTES = 5 * 1024 * 1024
_LOG_BACKUP_COUNT = 3


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="sterlings_idle_agent",
        description=(
            "Sterlings Works desktop idle agent. Reads local ActivityWatch signals, "
            "heartbeats them to the enterprise API and shows the Activity Check popup "
            "the API asks for."
        ),
        epilog=(
            "Configuration precedence: defaults, JSON config file, environment "
            "(STERLINGS_API_URL, STERLINGS_AGENT_TOKEN, STERLINGS_AW_URL, "
            "STERLINGS_HOSTNAME, STERLINGS_LOG_LEVEL), then these flags."
        ),
    )
    parser.add_argument("--api-url", help="Base URL of the enterprise API")
    parser.add_argument(
        "--agent-token",
        help=(
            "Shared secret sent as X-Agent-Token. Prefer the config file or "
            "STERLINGS_AGENT_TOKEN, since command lines are visible to other processes."
        ),
    )
    parser.add_argument("--aw-url", help="Base URL of the local ActivityWatch server")
    parser.add_argument(
        "--hostname",
        help="Override the device hostname instead of reading it from ActivityWatch",
    )
    parser.add_argument(
        "--interval",
        type=float,
        help=(
            "Heartbeat interval in seconds ({:.0f}-{:.0f}); omit to follow the interval "
            "the API asks for".format(MIN_HEARTBEAT_SECONDS, MAX_HEARTBEAT_SECONDS)
        ),
    )
    parser.add_argument(
        "--log-level",
        choices=["CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG"],
        help="Logging verbosity (default {})".format(DEFAULT_LOG_LEVEL),
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Run a single heartbeat cycle and exit, for smoke testing",
    )
    parser.add_argument(
        "--logout",
        action="store_true",
        help=(
            "Sign out of Sterlings Works: revoke the session, clear Keychain tokens, "
            "and ask a running agent to show the login window again"
        ),
    )
    parser.add_argument("--config", help="Path to the JSON config file")
    parser.add_argument("--version", action="version", version=__version__)
    return parser


def configure_logging(level: str) -> None:
    formatter = logging.Formatter(_LOG_FORMAT, datefmt=_LOG_DATE_FORMAT)
    if sys.platform.startswith("win") and sys.stderr is None:
        try:
            log_dir = state_dir()
            log_dir.mkdir(parents=True, exist_ok=True)
            handler = RotatingFileHandler(
                str(log_dir / "idle-agent.log"),
                maxBytes=_LOG_MAX_BYTES,
                backupCount=_LOG_BACKUP_COUNT,
                encoding="utf-8",
            )
        except OSError:
            handler = logging.NullHandler()
    else:
        handler = logging.StreamHandler(stream=sys.stderr)
    handler.setFormatter(formatter)
    root = logging.getLogger()
    for existing in list(root.handlers):
        root.removeHandler(existing)
    root.addHandler(handler)
    root.setLevel(level)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = build_parser().parse_args(list(argv) if argv is not None else None)

    bootstrap_level = normalize_log_level(args.log_level or os.environ.get(ENV_LOG_LEVEL))
    configure_logging(bootstrap_level)

    config = load_config(
        config_path=args.config,
        overrides={
            "api_url": args.api_url,
            "agent_token": args.agent_token,
            "aw_url": args.aw_url,
            "hostname": args.hostname,
            "interval": args.interval,
            "log_level": args.log_level,
        },
    )
    if config.log_level != bootstrap_level:
        configure_logging(config.log_level)

    logger.debug("Effective configuration: %s", config.redacted())

    if args.logout:
        # Prefer asking the running agent so it can show Sign In immediately.
        # If nothing is running, clear credentials locally so the next start prompts.
        request_logout(config.data_dir, reason="cli")
        lock_path = config.lock_path
        agent_running = False
        try:
            if lock_path.is_file():
                # Stale lock is possible; best-effort check via pid file contents.
                pid_text = lock_path.read_text(encoding="utf-8").strip().splitlines()
                if pid_text:
                    os.kill(int(pid_text[0]), 0)
                    agent_running = True
        except (OSError, ValueError):
            agent_running = False

        if agent_running:
            logger.info(
                "Sign-out requested. The running agent will clear the session and "
                "show Sign In shortly."
            )
        else:
            logout(config)
            logger.info("Signed out. Tokens cleared.")
        return EXIT_OK

    runner = AgentRunner(config)
    if args.once:
        return runner.run_once()
    runner.install_signal_handlers()
    return runner.run()


def _entry() -> int:
    try:
        return main()
    except KeyboardInterrupt:
        logger.info("Interrupted")
        return EXIT_FAILURE


if __name__ == "__main__":
    sys.exit(_entry())
