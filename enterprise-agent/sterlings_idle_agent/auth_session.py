"""Employee session bootstrap for the desktop agent.

Handles login / refresh / logout and keeps Keychain + forwarder identity file in sync.
"""

from __future__ import annotations

import json
import logging
import platform
import socket
import urllib.error
import urllib.request
from dataclasses import dataclass
from enum import Enum
from typing import Any, Dict, Optional

from . import __version__
from .config import AgentConfig
from .device_id import load_or_create_device_id
from .identity import clear_identity, write_identity
from .login_ui import ACTION_REGISTER, native_window_available, prompt_login
from .secure_store import clear_tokens, load_tokens, store_tokens
from .session_control import clear_session_status

logger = logging.getLogger(__name__)

PATH_LOGIN = "/api/agent/login"
PATH_REGISTER = "/api/agent/register"
PATH_REFRESH = "/api/agent/refresh"
PATH_LOGOUT = "/api/agent/logout"
PATH_ME = "/api/agent/me"
PATH_CONFIG = "/api/agent/config"

USER_AGENT = "sterlings-idle-agent/{}".format(__version__)


@dataclass
class AgentSession:
    access_token: str
    refresh_token: str
    session_id: str
    employee_id: str
    device_id: str
    user_name: str = ""
    user_email: str = ""


class AuthOutcomeKind(Enum):
    """Why `interactive_login` returned what it returned.

    `CANCELLED` and `UNAVAILABLE` both mean "no session", but they are not the
    same thing: a cancellation is an employee's deliberate choice and must never
    be treated as a failure, while `UNAVAILABLE` means this machine genuinely
    cannot show any login UI at all, which is a real, actionable problem.
    """

    SESSION = "session"
    CANCELLED = "cancelled"
    UNAVAILABLE = "unavailable"


@dataclass
class AuthOutcome:
    kind: AuthOutcomeKind
    session: Optional[AgentSession] = None

    @property
    def cancelled(self) -> bool:
        return self.kind is AuthOutcomeKind.CANCELLED

    @property
    def unavailable(self) -> bool:
        return self.kind is AuthOutcomeKind.UNAVAILABLE


class AuthError(Exception):
    def __init__(
        self,
        message: str,
        *,
        status: Optional[int] = None,
        code: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code


class PendingApproval(Exception):
    """Registration succeeded but an admin still has to enable the account."""


def _os_label() -> str:
    system = platform.system()
    release = platform.release()
    return "{} {}".format(system, release).strip()


def _hostname_guess(config: AgentConfig) -> str:
    if config.hostname:
        return config.hostname
    return socket.gethostname().strip() or "unknown"


def _request_json(
    api_url: str,
    method: str,
    path: str,
    *,
    body: Optional[Dict[str, Any]] = None,
    bearer: Optional[str] = None,
    timeout: float = 15.0,
) -> Dict[str, Any]:
    url = api_url.rstrip("/") + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(url, data=data, method=method)
    request.add_header("Accept", "application/json")
    request.add_header("User-Agent", USER_AGENT)
    if data is not None:
        request.add_header("Content-Type", "application/json")
    if bearer:
        request.add_header("Authorization", "Bearer {}".format(bearer))

    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        detail = ""
        error_code = None
        try:
            payload = json.loads(exc.read(2048).decode("utf-8", errors="replace"))
            if isinstance(payload, dict):
                if isinstance(payload.get("error"), str):
                    detail = payload["error"]
                details = payload.get("details")
                if isinstance(details, dict) and isinstance(details.get("code"), str):
                    error_code = details["code"]
        except (OSError, ValueError):
            detail = ""
        message = "HTTP {}".format(exc.code)
        if detail:
            message += ": " + detail
        raise AuthError(message, status=exc.code, code=error_code) from None
    except OSError as exc:
        raise AuthError(str(exc)) from None

    if not raw:
        return {}
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise AuthError("Invalid JSON from {}: {}".format(path, exc)) from None
    if not isinstance(parsed, dict):
        raise AuthError("{} did not return an object".format(path))
    return parsed


def _session_from_payload(payload: Dict[str, Any], device_id: str) -> AgentSession:
    user = payload.get("user") if isinstance(payload.get("user"), dict) else {}
    access = payload.get("accessToken")
    refresh = payload.get("refreshToken")
    session_id = payload.get("sessionId")
    employee_id = user.get("id")
    if not access or not refresh or not session_id or not employee_id:
        raise AuthError("Login response missing tokens or user profile")
    return AgentSession(
        access_token=str(access),
        refresh_token=str(refresh),
        session_id=str(session_id),
        employee_id=str(employee_id),
        device_id=device_id,
        user_name=str(user.get("name") or ""),
        user_email=str(user.get("email") or ""),
    )


def _persist(config: AgentConfig, session: AgentSession, *, remember: bool = True) -> None:
    # "Remember Me" only controls whether the next launch can skip the login window:
    # the identity file is always written because the forwarder needs it to attribute
    # events for this run.
    if remember:
        store_tokens(
            {
                "accessToken": session.access_token,
                "refreshToken": session.refresh_token,
                "sessionId": session.session_id,
                "employeeId": session.employee_id,
                "deviceId": session.device_id,
                "userName": session.user_name,
                "userEmail": session.user_email,
            },
            config.data_dir,
        )
    else:
        clear_tokens(config.data_dir)
    write_identity(
        access_token=session.access_token,
        employee_id=session.employee_id,
        device_id=session.device_id,
        session_id=session.session_id,
        api_base=config.api_url,
        data_dir=config.data_dir,
    )


def _clear(config: AgentConfig) -> None:
    clear_tokens(config.data_dir)
    clear_identity(config.data_dir)
    clear_session_status(config.data_dir)


def fetch_agent_client_config(config: AgentConfig) -> Dict[str, bool]:
    """Public agent settings from the server. Fails soft to safe defaults."""
    defaults = {
        "signupEnabled": False,
        "requireCompanyCode": False,
        "allowUserQuit": False,
    }
    try:
        payload = _request_json(config.api_url, "GET", PATH_CONFIG, timeout=config.api_timeout)
    except AuthError as exc:
        logger.warning("Could not read agent client config: %s", exc)
        return defaults
    return {
        "signupEnabled": bool(payload.get("signupEnabled")),
        "requireCompanyCode": bool(payload.get("requireCompanyCode")),
        "allowUserQuit": bool(payload.get("allowUserQuit")),
    }


def fetch_signup_policy(config: AgentConfig) -> Dict[str, bool]:
    """Whether the login window should offer Register. Fails soft to 'no'."""
    policy = fetch_agent_client_config(config)
    return {
        "signupEnabled": policy["signupEnabled"],
        "requireCompanyCode": policy["requireCompanyCode"],
    }


def login_with_password(
    config: AgentConfig, email: str, password: str, *, remember: bool = True
) -> AgentSession:
    device_id = load_or_create_device_id(config.data_dir)
    payload = _request_json(
        config.api_url,
        "POST",
        PATH_LOGIN,
        body={
            "email": email,
            "password": password,
            "deviceId": device_id,
            "hostname": _hostname_guess(config),
            "os": _os_label(),
            "appVersion": __version__,
        },
        timeout=config.api_timeout,
    )
    session = _session_from_payload(payload, device_id)
    _persist(config, session, remember=remember)
    return session


def register_account(
    config: AgentConfig,
    *,
    name: str,
    email: str,
    password: str,
    company_code: str = "",
    remember: bool = True,
) -> AgentSession:
    """Create an employee account from the desktop window and bind this device."""
    device_id = load_or_create_device_id(config.data_dir)
    body: Dict[str, Any] = {
        "name": name,
        "email": email,
        "password": password,
        "deviceId": device_id,
        "hostname": _hostname_guess(config),
        "os": _os_label(),
        "appVersion": __version__,
    }
    if company_code:
        body["companyCode"] = company_code

    payload = _request_json(
        config.api_url, "POST", PATH_REGISTER, body=body, timeout=config.api_timeout
    )
    if payload.get("pendingApproval"):
        raise PendingApproval(
            str(payload.get("message") or "An administrator must approve this account.")
        )
    session = _session_from_payload(payload, device_id)
    _persist(config, session, remember=remember)
    return session


def refresh_session(config: AgentConfig, refresh_token: str, device_id: str) -> AgentSession:
    payload = _request_json(
        config.api_url,
        "POST",
        PATH_REFRESH,
        body={
            "refreshToken": refresh_token,
            "deviceId": device_id,
            "hostname": _hostname_guess(config),
            "os": _os_label(),
            "appVersion": __version__,
        },
        timeout=config.api_timeout,
    )
    session = _session_from_payload(payload, device_id)
    _persist(config, session)
    return session


def validate_access(config: AgentConfig, access_token: str) -> bool:
    try:
        _request_json(
            config.api_url,
            "GET",
            PATH_ME,
            bearer=access_token,
            timeout=config.api_timeout,
        )
        return True
    except AuthError as exc:
        if exc.status in {401, 403}:
            return False
        # Network blips: keep using the cached token until refresh is forced.
        logger.warning("Could not validate access token now: %s", exc)
        return True


def _friendly_error(exc: AuthError) -> str:
    """Server detail when there is one, otherwise something a user can act on."""
    text = str(exc)
    if ": " in text:
        detail = text.split(": ", 1)[1].strip()
        if detail:
            return detail
    if exc.status == 401:
        return "Incorrect email or password."
    if exc.status is None:
        return "Cannot reach the Sterlings server. Check your connection and try again."
    return text


def try_silent_session(config: AgentConfig) -> Optional[AgentSession]:
    """Attempt to establish a session with no UI at all: a cached access token
    that still validates, or a refresh token that still works. Returns None
    when interactive sign-in is genuinely required."""
    device_id = load_or_create_device_id(config.data_dir)
    stored = load_tokens(config.data_dir) or {}

    access = stored.get("accessToken") if isinstance(stored.get("accessToken"), str) else None
    refresh = stored.get("refreshToken") if isinstance(stored.get("refreshToken"), str) else None
    stored_device = stored.get("deviceId") if isinstance(stored.get("deviceId"), str) else device_id

    if access and validate_access(config, access):
        session = AgentSession(
            access_token=access,
            refresh_token=refresh or "",
            session_id=str(stored.get("sessionId") or ""),
            employee_id=str(stored.get("employeeId") or ""),
            device_id=stored_device or device_id,
            user_name=str(stored.get("userName") or ""),
            user_email=str(stored.get("userEmail") or ""),
        )
        # Refresh identity file even when tokens were already valid.
        if session.employee_id and session.session_id:
            write_identity(
                access_token=session.access_token,
                employee_id=session.employee_id,
                device_id=session.device_id,
                session_id=session.session_id,
                api_base=config.api_url,
                data_dir=config.data_dir,
            )
            return session
        logger.warning(
            "Cached token is valid but identity metadata is incomplete; forcing login"
        )
        _clear(config)

    if refresh:
        try:
            return refresh_session(config, refresh, stored_device or device_id)
        except AuthError as exc:
            logger.warning("Refresh failed: %s", exc)
            _clear(config)

    return None


def interactive_login(
    config: AgentConfig,
    *,
    email: str = "",
    error: str = "",
    notice: str = "",
) -> AuthOutcome:
    """Show the Sign In / Register window until it produces a session or the
    employee explicitly dismisses it.

    Returns an `AuthOutcome` rather than a bare `Optional[AgentSession]` so the
    caller can tell a deliberate cancel apart from a genuine environment
    failure -- the two must never be handled the same way.
    """
    device_id = load_or_create_device_id(config.data_dir)
    stored = load_tokens(config.data_dir) or {}
    last_email = email or str(stored.get("userEmail") or "")

    if native_window_available():
        # The native window resolves its own signup policy asynchronously right
        # after it is shown, so first paint never waits on this network call.
        policy = {"signupEnabled": False, "requireCompanyCode": False}
    else:
        policy = fetch_signup_policy(config)

    while True:
        result = prompt_login(
            api_base=config.api_url,
            device_id=device_id,
            hostname=_hostname_guess(config),
            os_label=_os_label(),
            app_version=__version__,
            error=error,
            notice=notice,
            email=last_email,
            allow_register=policy["signupEnabled"],
            require_company_code=policy["requireCompanyCode"],
            api_timeout=config.api_timeout,
        )
        if result.unavailable:
            logger.error("No login UI backend is available on this machine")
            return AuthOutcome(kind=AuthOutcomeKind.UNAVAILABLE)
        if result.cancelled:
            logger.info("Employee closed the sign-in window; staying signed out")
            return AuthOutcome(kind=AuthOutcomeKind.CANCELLED)

        request = result.request
        if request is None:
            # Defensive only: LoginPromptResult guarantees one of the three
            # branches above is set whenever request is None.
            return AuthOutcome(kind=AuthOutcomeKind.CANCELLED)

        # The native window already authenticated; just persist what it returned.
        if request.session_payload is not None:
            try:
                session = _session_from_payload(request.session_payload, device_id)
            except AuthError as exc:
                logger.error("Login window returned an unusable session: %s", exc)
                error = str(exc)
                continue
            _persist(config, session, remember=request.remember)
            logger.info(
                "Signed in as %s (%s)",
                session.user_name or session.user_email,
                session.employee_id,
            )
            return AuthOutcome(kind=AuthOutcomeKind.SESSION, session=session)

        last_email = request.email
        error = ""
        notice = ""
        try:
            if request.action == ACTION_REGISTER:
                session = register_account(
                    config,
                    name=request.name,
                    email=request.email,
                    password=request.password,
                    company_code=request.company_code,
                    remember=request.remember,
                )
                logger.info("Registered and signed in as %s", session.user_email or request.email)
            else:
                session = login_with_password(
                    config, request.email, request.password, remember=request.remember
                )
                logger.info(
                    "Signed in as %s (%s)",
                    session.user_name or session.user_email,
                    session.employee_id,
                )
            return AuthOutcome(kind=AuthOutcomeKind.SESSION, session=session)
        except PendingApproval as exc:
            logger.warning("Registration pending approval: %s", exc)
            notice = str(exc)
        except AuthError as exc:
            logger.error("%s failed: %s", request.action, exc)
            error = _friendly_error(exc)


def ensure_authenticated(config: AgentConfig, *, interactive: bool = True) -> Optional[AgentSession]:
    """Backward-compatible helper for one-shot/CLI use (`--once`): try silently,
    then -- if allowed -- interactively, collapsing the richer `AuthOutcome` down
    to a plain session. The LaunchAgent's normal run loop does not use this; it
    drives `try_silent_session`/`interactive_login` directly so it can react to
    a cancellation without exiting."""
    session = try_silent_session(config)
    if session is not None:
        return session
    if not interactive:
        return None
    return interactive_login(config).session


def logout(config: AgentConfig, access_token: Optional[str] = None) -> None:
    token = access_token
    if not token:
        stored = load_tokens(config.data_dir) or {}
        token = stored.get("accessToken") if isinstance(stored.get("accessToken"), str) else None
    if token:
        try:
            _request_json(
                config.api_url,
                "POST",
                PATH_LOGOUT,
                body={},
                bearer=token,
                timeout=config.api_timeout,
            )
        except AuthError as exc:
            logger.warning("Logout request failed: %s", exc)
    _clear(config)
