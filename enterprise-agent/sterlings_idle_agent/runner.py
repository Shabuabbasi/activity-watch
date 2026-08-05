"""The agent loop.

One cycle: read local ActivityWatch signals, drain any queued user decisions, POST
the signals to the enterprise API, then act on the authoritative view it returns.
Popups are driven exclusively by the presence of a popup `nonce` in that view, which
is what keeps the agent silent when the user returns from idle on their own.
"""

from __future__ import annotations

import json
import logging
import os
import signal
import socket
import sys
import threading
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic
from types import FrameType
from typing import Any, Deque, Dict, Optional

from .api import (
    KIND_BREAK_RESUME,
    KIND_BREAK_START,
    KIND_CONFIRM,
    KIND_CONTINUE,
    ApiError,
    Backoff,
    Decision,
    DecisionQueue,
    EnterpriseApiClient,
    explain_status,
)
from .auth_session import AgentSession, ensure_authenticated, logout
from .awatch import AwClient, LocalSignals
from .config import (
    DEFAULT_HEARTBEAT_SECONDS,
    MAX_HEARTBEAT_SECONDS,
    MIN_HEARTBEAT_SECONDS,
    AgentConfig,
)
from .popup import (
    DialogWorker,
    PopupResult,
    build_activity_dialog,
    build_resume_dialog,
    classify_activity_outcome,
    classify_resume_outcome,
    select_backend,
)
from .session_control import consume_logout_request, write_session_status
from .status_menu import StatusMenuController

logger = logging.getLogger(__name__)

EXIT_OK = 0
EXIT_FAILURE = 1
EXIT_ALREADY_RUNNING = 3

BREAK_STATE = "break"
BREAK_REASON_POPUP = "popup_break"

# Remembered so a late or duplicated directive for an answered popup is ignored.
RESOLVED_NONCE_HISTORY = 128

# The API keeps advertising a popup until it is resolved; tolerate one missing
# heartbeat before assuming it was resolved elsewhere (for example on the dashboard).
POPUP_MISSING_TOLERANCE = 2

# Upper bound on the sleep between cycles while a dialog is open, so a user's answer
# is forwarded promptly instead of at the end of a long heartbeat interval.
DIALOG_POLL_SECONDS = 2.0

# Extra time a --once run allows a dialog beyond its own countdown.
DIALOG_AWAIT_GRACE_SECONDS = 30.0

_SHUTDOWN_SIGNALS = (signal.SIGINT, signal.SIGTERM)


class AlreadyRunning(Exception):
    """Another agent instance owns the lock file."""


class SingleInstanceLock:
    """Advisory exclusive lock so a double-launched agent cannot double-popup."""

    def __init__(self, path: Path) -> None:
        self._path = path
        self._handle: Optional[Any] = None

    def acquire(self) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            handle = open(self._path, "a+")
        except OSError as exc:
            raise AlreadyRunning("cannot open lock file {}: {}".format(self._path, exc)) from None

        try:
            if sys.platform.startswith("win"):
                # msvcrt.locking locks bytes from the current file position. Ensure byte
                # zero exists before locking; a newly created zero-length file cannot be
                # locked reliably on Windows.
                handle.seek(0, os.SEEK_END)
                if handle.tell() == 0:
                    handle.write("\0")
                    handle.flush()
                handle.seek(0)
            self._lock(handle)
        except OSError:
            handle.close()
            raise AlreadyRunning("another instance holds {}".format(self._path)) from None

        try:
            handle.seek(0)
            handle.truncate()
            handle.write("{}\n".format(os.getpid()))
            handle.flush()
        except OSError as exc:
            logger.debug("Cannot record pid in lock file: %s", exc)
        self._handle = handle

    @staticmethod
    def _lock(handle: Any) -> None:
        if sys.platform.startswith("win"):
            import msvcrt

            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            return
        import fcntl

        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

    def release(self) -> None:
        if self._handle is None:
            return
        handle, self._handle = self._handle, None
        try:
            if sys.platform.startswith("win"):
                import msvcrt

                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        except OSError as exc:
            logger.debug("Cannot release lock file: %s", exc)
        finally:
            handle.close()


@dataclass
class _PendingPopup:
    nonce: str
    worker: DialogWorker
    expires_at: float
    # Interaction with the dialog itself resets AFK/HID idle. Freeze the baseline so
    # the server does not treat that as "input resumed" and dismiss the prompt.
    frozen_last_input_at: Optional[datetime] = None
    frozen_foreground: Optional[Dict[str, Any]] = None


_DIALOG_FOREGROUND_APPS = frozenset(
    {
        "macos-countdown-alert",
        "macos-login-window",
        "macos-status-menu",
        "osascript",
        "python",
        "python3",
        "swift",
        "script",
    }
)


@dataclass
class _ResumeOffer:
    session_id: Optional[str] = None
    offered: bool = False
    declined_at: Optional[float] = None
    worker: Optional[DialogWorker] = None


class AgentRunner:
    def __init__(self, config: AgentConfig, *, dialogs_enabled: bool = True) -> None:
        self._config = config
        self._aw = AwClient(config.aw_url, timeout=config.aw_timeout)
        self._api = EnterpriseApiClient(
            config.api_url,
            token=config.agent_token,
            timeout=config.api_timeout,
            queue=DecisionQueue(
                config.queue_path,
                max_entries=config.queue_max_entries,
                max_age_seconds=config.queue_max_age_seconds,
                max_bytes=config.queue_max_bytes,
            ),
        )
        self._dialogs_enabled = dialogs_enabled and config.popup_enabled
        self._backend = select_backend() if self._dialogs_enabled else None
        self._shutdown = threading.Event()
        self._heartbeat_backoff = Backoff()
        self._heartbeat_seconds = config.interval or DEFAULT_HEARTBEAT_SECONDS
        self._hostname: Optional[str] = config.hostname or self._load_cached_hostname()
        self._resolved_nonces: Deque[str] = deque(maxlen=RESOLVED_NONCE_HISTORY)
        self._popup: Optional[_PendingPopup] = None
        self._popup_missing_cycles = 0
        self._resume = _ResumeOffer()
        self._last_state: Optional[str] = None
        self._status_menu = StatusMenuController()
        self._session: Optional[AgentSession] = None
        self._reauth_attempted = False

    # -- lifecycle ------------------------------------------------------------

    def install_signal_handlers(self) -> None:
        for signum in _SHUTDOWN_SIGNALS:
            try:
                signal.signal(signum, self._on_signal)
            except (OSError, ValueError):
                logger.debug("Cannot install handler for signal %s", signum)

    def _on_signal(self, signum: int, _frame: Optional[FrameType]) -> None:
        logger.info("Received signal %s, shutting down", signum)
        self._shutdown.set()

    def _dashboard_url(self) -> str:
        try:
            raw = json.loads(self._config.config_path.read_text(encoding="utf-8"))
            value = raw.get("dashboardUrl") if isinstance(raw, dict) else None
            if isinstance(value, str) and value.strip():
                return value.strip().rstrip("/")
        except (OSError, ValueError):
            pass
        api = self._config.api_url.rstrip("/")
        if "localhost:4000" in api or "127.0.0.1:4000" in api:
            return "http://localhost:5173"
        return ""

    def _apply_session(self, session: Any) -> None:
        self._api.set_bearer_token(session.access_token)
        self._session = session
        self._reauth_attempted = False
        write_session_status(
            user_name=session.user_name,
            user_email=session.user_email,
            employee_id=session.employee_id,
            device_id=session.device_id,
            api_base=self._config.api_url,
            dashboard_url=self._dashboard_url(),
            data_dir=self._config.data_dir,
        )
        self._status_menu.start()

    def _handle_logout_request(self) -> bool:
        """If Sign out was requested, revoke session and re-prompt. Returns False to stop."""
        if not consume_logout_request(self._config.data_dir):
            return True
        logger.info("Sign out requested; clearing session")
        self._status_menu.stop()
        logout(self._config)
        self._api.set_bearer_token(None)
        session = ensure_authenticated(self._config, interactive=True)
        if session is None:
            logger.error("Sign-in cancelled after logout; agent stopping")
            self._shutdown.set()
            return False
        self._apply_session(session)
        logger.info(
            "Signed in again as %s",
            session.user_email or session.user_name or session.employee_id,
        )
        return True

    def _handle_auth_failure(self, exc: ApiError, hostname: str) -> bool:
        if self._reauth_attempted:
            return False
        self._reauth_attempted = True
        if self._shutdown.is_set():
            return False

        hint = explain_status(exc.status, hostname)
        logger.warning(
            "Heartbeat failed with %s; attempting re-authentication",
            hint or str(exc),
        )
        session = ensure_authenticated(self._config, interactive=True)
        if session is None:
            logger.error("Re-authentication cancelled; stopping agent")
            self._shutdown.set()
            return False
        self._apply_session(session)
        logger.info(
            "Re-authenticated as %s",
            session.user_email or session.user_name or session.employee_id,
        )
        return True

    def run(self) -> int:
        """Heartbeat until a shutdown signal arrives."""
        lock = SingleInstanceLock(self._config.lock_path)
        try:
            lock.acquire()
        except AlreadyRunning as exc:
            logger.error("Refusing to start: %s", exc)
            return EXIT_ALREADY_RUNNING

        session = ensure_authenticated(self._config, interactive=True)
        if session is None:
            lock.release()
            return EXIT_FAILURE
        self._apply_session(session)

        logger.info(
            "Agent starting: api=%s aw=%s dialogs=%s user=%s",
            self._config.api_url,
            self._config.aw_url,
            self._backend.name if self._backend else "disabled",
            session.user_email or session.employee_id,
        )
        try:
            while not self._shutdown.is_set():
                if not self._handle_logout_request():
                    break
                self._status_menu.ensure_running()
                self._safe_cycle()
                # Poll logout requests about once a second so Sign out feels immediate.
                remaining = self._next_delay()
                while remaining > 0 and not self._shutdown.is_set():
                    if not self._handle_logout_request():
                        remaining = 0
                        break
                    slice_s = min(1.0, remaining)
                    self._shutdown.wait(slice_s)
                    remaining -= slice_s
        finally:
            self._status_menu.stop()
            self._teardown()
            lock.release()
        logger.info("Agent stopped")
        return EXIT_OK

    def run_once(self) -> int:
        """One heartbeat cycle, for smoke testing. Popups are resolved before exit."""
        lock = SingleInstanceLock(self._config.lock_path)
        locked = True
        try:
            lock.acquire()
        except AlreadyRunning:
            # The running instance owns the popup lifecycle; do not double-popup.
            logger.warning(
                "Another agent instance is running; this cycle reports state but shows "
                "no dialogs"
            )
            self._dialogs_enabled = False
            self._backend = None
            locked = False

        try:
            session = ensure_authenticated(self._config, interactive=True)
            if session is None:
                return EXIT_FAILURE
            self._apply_session(session)
            delivered = self._cycle()
            self._await_dialogs()
        except Exception:
            logger.exception("Heartbeat cycle failed")
            return EXIT_FAILURE
        finally:
            self._status_menu.stop()
            self._teardown()
            if locked:
                lock.release()
        return EXIT_OK if delivered else EXIT_FAILURE

    def _teardown(self) -> None:
        for worker in (self._popup.worker if self._popup else None, self._resume.worker):
            if worker is not None and worker.is_running():
                worker.cancel()
                worker.join(timeout=5.0)

    # -- the loop -------------------------------------------------------------

    def _safe_cycle(self) -> None:
        try:
            self._cycle()
        except Exception:
            logger.exception("Heartbeat cycle failed; continuing")

    def _cycle(self) -> bool:
        """Run one heartbeat. Returns True when the API accepted the report."""
        self._reap_dialogs()
        self._api.flush()

        signals = self._aw.snapshot()
        hostname = self._resolve_hostname(signals)
        if hostname is None:
            logger.error("No hostname could be determined; skipping this heartbeat")
            return False

        if not self._heartbeat_backoff.ready():
            logger.debug(
                "Holding off heartbeat for another %.1fs after %d failure(s)",
                self._heartbeat_backoff.remaining(),
                self._heartbeat_backoff.failures,
            )
            return False

        last_input_at, idle_seconds, foreground = self._signals_for_report(signals)
        try:
            view = self._api.report_state(
                hostname=hostname,
                last_input_at=last_input_at,
                idle_seconds=idle_seconds,
                foreground=foreground,
            )
        except ApiError as exc:
            if exc.status in {401, 403, 404} and not self._reauth_attempted:
                if self._handle_auth_failure(exc, hostname):
                    return False
            delay = self._heartbeat_backoff.failed()
            hint = explain_status(exc.status, hostname)
            logger.warning(
                "Heartbeat to %s failed: %s%s; retrying in %.1fs",
                self._config.api_url,
                exc,
                "; " + hint if hint else "",
                delay,
            )
            return False

        self._heartbeat_backoff.succeeded()
        self._reauth_attempted = False
        self._log_view(view, signals)
        self._apply_view(view, hostname, signals)
        return True

    def _signals_for_report(self, signals: LocalSignals):
        """While Activity Check is open, freeze idle baseline so dialog clicks do not
        look like real work input to the server."""
        last_input_at = signals.last_input_at
        idle_seconds = signals.idle_seconds
        foreground = signals.foreground.to_payload()
        pending = self._popup
        if pending is None:
            return last_input_at, idle_seconds, foreground

        if pending.frozen_last_input_at is not None:
            last_input_at = pending.frozen_last_input_at
            idle_seconds = max(
                0.0, (datetime.now(timezone.utc) - pending.frozen_last_input_at).total_seconds()
            )

        app = str(foreground.get("app") or "").strip().lower()
        if app in _DIALOG_FOREGROUND_APPS or "countdown-alert" in app:
            foreground = pending.frozen_foreground or {"app": None, "title": None, "url": None}
        return last_input_at, idle_seconds, foreground

    def _next_delay(self) -> float:
        delay = self._heartbeat_seconds
        if not self._heartbeat_backoff.ready():
            delay = max(delay, self._heartbeat_backoff.remaining())
        if self._popup is not None or (self._resume.worker and self._resume.worker.is_running()):
            delay = min(delay, DIALOG_POLL_SECONDS)
        return max(MIN_HEARTBEAT_SECONDS, min(MAX_HEARTBEAT_SECONDS, delay))

    def _log_view(self, view: Dict[str, Any], signals: LocalSignals) -> None:
        popup = view.get("popup")
        logger.debug(
            "state=%s presence=%s inactive=%s idleSource=%s app=%s popup=%s queued=%d",
            view.get("activityState"),
            view.get("presence"),
            view.get("inactiveSeconds"),
            signals.source.value,
            signals.foreground.app,
            popup.get("nonce") if isinstance(popup, dict) else None,
            self._api.pending_decisions,
        )
        state = view.get("activityState")
        if isinstance(state, str) and state != self._last_state:
            logger.info("Activity state is now %s (was %s)", state, self._last_state or "unknown")
            self._last_state = state

    def _apply_view(self, view: Dict[str, Any], hostname: str, signals: LocalSignals) -> None:
        self._update_heartbeat_interval(view)
        self._handle_popup(view, hostname, signals)
        self._handle_break(view, hostname)

    def _update_heartbeat_interval(self, view: Dict[str, Any]) -> None:
        if self._config.interval is not None:
            return
        policy = view.get("policy")
        if not isinstance(policy, dict):
            return
        raw = policy.get("heartbeatSeconds")
        try:
            seconds = float(raw)
        except (TypeError, ValueError):
            return
        seconds = max(MIN_HEARTBEAT_SECONDS, min(MAX_HEARTBEAT_SECONDS, seconds))
        if abs(seconds - self._heartbeat_seconds) > 0.01:
            logger.info("Heartbeat interval set to %.0fs by the API", seconds)
            self._heartbeat_seconds = seconds

    # -- hostname -------------------------------------------------------------

    def _resolve_hostname(self, signals: LocalSignals) -> Optional[str]:
        """Prefer the ActivityWatch hostname: the API keys devices on exactly that."""
        if self._config.hostname:
            return self._config.hostname
        if signals.hostname:
            if signals.hostname != self._hostname:
                logger.info("Using ActivityWatch hostname %s", signals.hostname)
                self._hostname = signals.hostname
                self._store_cached_hostname(signals.hostname)
            return signals.hostname
        if self._hostname:
            logger.debug("Reusing cached ActivityWatch hostname %s", self._hostname)
            return self._hostname
        fallback = socket.gethostname().strip()
        if not fallback:
            return None
        logger.warning(
            "ActivityWatch is unreachable and no hostname is cached; falling back to "
            "the system hostname %s, which the API may not recognise",
            fallback,
        )
        return fallback

    def _load_cached_hostname(self) -> Optional[str]:
        try:
            raw = self._config.state_path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return None
        except OSError as exc:
            logger.debug("Cannot read agent state: %s", exc)
            return None
        try:
            parsed = json.loads(raw)
        except ValueError:
            return None
        if not isinstance(parsed, dict):
            return None
        hostname = parsed.get("hostname")
        return hostname.strip() if isinstance(hostname, str) and hostname.strip() else None

    def _store_cached_hostname(self, hostname: str) -> None:
        payload = {
            "hostname": hostname,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        }
        try:
            self._config.state_path.parent.mkdir(parents=True, exist_ok=True)
            self._config.state_path.write_text(json.dumps(payload), encoding="utf-8")
        except OSError as exc:
            logger.debug("Cannot persist agent state: %s", exc)

    # -- popup lifecycle ------------------------------------------------------

    def _handle_popup(self, view: Dict[str, Any], hostname: str, signals: LocalSignals) -> None:
        popup = view.get("popup")
        if not isinstance(popup, dict):
            self._forget_withdrawn_popup()
            return

        nonce = popup.get("nonce")
        if not isinstance(nonce, str) or not nonce:
            logger.warning("API sent a popup without a nonce; ignoring it")
            return

        self._popup_missing_cycles = 0
        if nonce in self._resolved_nonces:
            logger.debug("Popup nonce %s is already resolved; ignoring", nonce)
            return
        if self._popup is not None:
            if self._popup.nonce == nonce:
                return
            logger.info("Popup nonce changed to %s; closing the previous dialog", nonce)
            self._resolve_nonce(self._popup.nonce)
            self._popup.worker.cancel()
            self._popup.worker.join(timeout=5.0)
            self._popup = None

        if self._backend is None:
            logger.warning(
                "Popup %s requested but dialogs are unavailable; the API will resolve "
                "the countdown on its own",
                nonce,
            )
            self._resolve_nonce(nonce)
            return

        remaining = popup.get("remainingSeconds")
        if isinstance(remaining, (int, float)) and not isinstance(remaining, bool) and remaining <= 1:
            logger.info("Popup %s has already expired; letting the API resolve it", nonce)
            self._resolve_nonce(nonce)
            return

        spec = build_activity_dialog(
            title=popup.get("title") if isinstance(popup.get("title"), str) else None,
            message=popup.get("message") if isinstance(popup.get("message"), str) else None,
            continue_label=popup.get("continueLabel")
            if isinstance(popup.get("continueLabel"), str)
            else None,
            break_label=popup.get("breakLabel") if isinstance(popup.get("breakLabel"), str) else None,
            countdown_seconds=_first_number(
                popup.get("remainingSeconds"), popup.get("countdownSeconds")
            ),
        )
        worker = DialogWorker(self._backend, spec, label="activity")
        frozen_last_input = signals.last_input_at
        if frozen_last_input is None:
            raw = view.get("lastInputAt")
            if isinstance(raw, str) and raw.strip():
                try:
                    frozen_last_input = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                except ValueError:
                    frozen_last_input = None
        self._popup = _PendingPopup(
            nonce=nonce,
            worker=worker,
            expires_at=monotonic() + spec.timeout_seconds,
            frozen_last_input_at=frozen_last_input,
            frozen_foreground=signals.foreground.to_payload(),
        )
        logger.info(
            "Showing Activity Check popup for nonce %s with a %ds countdown",
            nonce,
            spec.timeout_seconds,
        )
        worker.start()

    def _forget_withdrawn_popup(self) -> None:
        if self._popup is None:
            self._popup_missing_cycles = 0
            return
        self._popup_missing_cycles += 1
        if self._popup_missing_cycles < POPUP_MISSING_TOLERANCE:
            return
        logger.info(
            "The API no longer advertises popup %s; closing the dialog", self._popup.nonce
        )
        self._resolve_nonce(self._popup.nonce)
        self._popup.worker.cancel()
        self._popup = None
        self._popup_missing_cycles = 0

    def _reap_dialogs(self) -> None:
        self._reap_activity_popup()
        self._reap_resume_offer()

    def _reap_activity_popup(self) -> None:
        pending = self._popup
        if pending is None:
            return
        if pending.worker.is_running():
            # The dialog closes itself, but a wedged helper must not hold the nonce.
            if monotonic() > pending.expires_at + 30.0:
                logger.warning("Dialog for nonce %s overran its countdown; cancelling", pending.nonce)
                pending.worker.cancel()
            return

        self._popup = None
        self._popup_missing_cycles = 0
        outcome = pending.worker.outcome()
        if outcome is None:
            logger.warning("Dialog for nonce %s produced no outcome", pending.nonce)
            self._resolve_nonce(pending.nonce)
            return

        result = classify_activity_outcome(outcome, pending.worker.spec)
        self._resolve_nonce(pending.nonce)
        hostname = self._hostname or self._config.hostname
        if hostname is None:
            logger.error("Resolved popup %s but the hostname is unknown", pending.nonce)
            return

        if result is PopupResult.CONTINUE:
            logger.info("User chose to continue working (nonce %s)", pending.nonce)
            self._submit(KIND_CONTINUE, {"hostname": hostname, "nonce": pending.nonce})
        elif result is PopupResult.BREAK:
            logger.info("User started a break from the popup (nonce %s)", pending.nonce)
            self._submit(
                KIND_BREAK_START,
                {"hostname": hostname, "nonce": pending.nonce, "reason": BREAK_REASON_POPUP},
            )
        elif result in (PopupResult.TIMEOUT, PopupResult.DISMISSED):
            logger.info(
                "Popup %s closed without an answer (%s); confirming idle",
                pending.nonce,
                result.value,
            )
            self._submit(KIND_CONFIRM, {"hostname": hostname, "nonce": pending.nonce})
        elif result is PopupResult.CANCELLED:
            logger.debug("Popup %s was cancelled by the agent; no reply sent", pending.nonce)
        else:
            logger.warning(
                "Popup %s could not be shown (%s); the API will resolve the countdown",
                pending.nonce,
                outcome.error or "unknown reason",
            )

    # -- break affordance -----------------------------------------------------

    def _handle_break(self, view: Dict[str, Any], hostname: str) -> None:
        on_break = view.get("activityState") == BREAK_STATE or view.get("onBreak") is True
        if not on_break:
            self._clear_resume_offer()
            return

        session = view.get("activeBreakSessionId")
        session_id = session if isinstance(session, str) and session else "unknown"
        if self._resume.session_id != session_id:
            self._clear_resume_offer()
            self._resume.session_id = session_id

        if self._backend is None:
            return
        worker = self._resume.worker
        if worker is not None and worker.is_running():
            return
        if self._resume.offered:
            if self._resume.declined_at is None:
                return
            waited = monotonic() - self._resume.declined_at
            if waited < self._config.resume_reoffer_seconds:
                return

        spec = build_resume_dialog()
        worker = DialogWorker(self._backend, spec, label="resume")
        self._resume.worker = worker
        self._resume.offered = True
        self._resume.declined_at = None
        logger.info("Offering Resume Work for break session %s", session_id)
        worker.start()

    def _reap_resume_offer(self) -> None:
        worker = self._resume.worker
        if worker is None or worker.is_running():
            return
        self._resume.worker = None
        outcome = worker.outcome()
        if outcome is None:
            self._resume.declined_at = monotonic()
            return

        result = classify_resume_outcome(outcome)
        hostname = self._hostname or self._config.hostname
        if result is PopupResult.RESUME and hostname is not None:
            logger.info("User resumed work from the break dialog")
            self._submit(KIND_BREAK_RESUME, {"hostname": hostname})
            return
        if result is PopupResult.CANCELLED:
            return
        if result is PopupResult.UNAVAILABLE:
            logger.warning(
                "Resume dialog could not be shown (%s); backing off",
                outcome.error or "unknown reason",
            )
        else:
            logger.debug("Resume dialog dismissed (%s); backing off", result.value)
        self._resume.declined_at = monotonic()

    def _clear_resume_offer(self) -> None:
        worker = self._resume.worker
        if worker is not None and worker.is_running():
            logger.debug("Break ended; closing the Resume Work dialog")
            worker.cancel()
        self._resume = _ResumeOffer()

    # -- helpers --------------------------------------------------------------

    def _submit(self, kind: str, payload: Dict[str, Any]) -> None:
        delivered = self._api.submit_decision(Decision(kind=kind, payload=payload))
        if not delivered:
            logger.info("Queued %s for retry (%d pending)", kind, self._api.pending_decisions)

    def _resolve_nonce(self, nonce: str) -> None:
        if nonce not in self._resolved_nonces:
            self._resolved_nonces.append(nonce)

    def _await_dialogs(self) -> None:
        """Block until open dialogs resolve so a --once run forwards their answers."""
        deadline = monotonic() + DIALOG_AWAIT_GRACE_SECONDS
        if self._popup is not None:
            deadline = max(deadline, self._popup.expires_at + DIALOG_AWAIT_GRACE_SECONDS)
        if self._resume.worker is not None:
            deadline = max(
                deadline,
                monotonic() + self._resume.worker.spec.timeout_seconds + DIALOG_AWAIT_GRACE_SECONDS,
            )

        while self._popup is not None or self._resume.worker is not None:
            if monotonic() >= deadline:
                logger.warning("Dialogs did not resolve in time; exiting anyway")
                return
            if self._shutdown.wait(0.5):
                return
            self._reap_dialogs()


def _first_number(*candidates: Any) -> Optional[float]:
    for candidate in candidates:
        if isinstance(candidate, bool):
            continue
        if isinstance(candidate, (int, float)) and candidate > 0:
            return float(candidate)
    return None
