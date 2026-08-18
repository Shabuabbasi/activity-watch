"""Sign In / Register window shown on first launch.

Renderers are tried in order, mirroring popup.py: a native AppKit window (the
prebuilt helper the DMG ships, else `swift` on the source), then Tk, then plain
osascript prompts. Each runs as a short-lived subprocess so a wedged dialog can
never pin the agent.

The AppKit window calls /api/agent/login and /api/agent/register itself so that a
wrong password is shown inline instead of closing and reopening the window; it
returns the server response. The Tk and osascript renderers only collect
credentials and leave the request to auth_session.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

ACTION_LOGIN = "login"
ACTION_REGISTER = "register"

_AGENT_ROOT = Path(__file__).resolve().parent.parent
_MACOS_LOGIN_BINARY = _AGENT_ROOT / "bin" / "macos-login-window"
_MACOS_LOGIN_SOURCE = _AGENT_ROOT / "macos_login_window.swift"
_LOGO_PATH = _AGENT_ROOT / "assets" / "sterlings-logo.png"

_DIALOG_TIMEOUT_SECONDS = 900


def _helper_env() -> Dict[str, str]:
    """Environment for GUI helpers spawned by the LaunchAgent.

    launchd sets XPC_SERVICE_NAME on the agent. Child AppKit processes inherit
    it, and URLSession then fails with NSURLErrorCannotFindHost (-1003):
    "A server with the specified hostname could not be found."
    """
    env = os.environ.copy()
    env.pop("XPC_SERVICE_NAME", None)
    return env


@dataclass
class LoginRequest:
    """What the employee asked for.

    `session_payload` is set when the renderer already completed the request, so
    the caller only has to persist it. Otherwise `email`/`password` are used to
    call the API.
    """

    action: str
    email: str = ""
    password: str = ""
    name: str = ""
    company_code: str = ""
    remember: bool = True
    session_payload: Optional[Dict[str, Any]] = None


@dataclass
class LoginPromptResult:
    """Outcome of showing the Sign In window once.

    Exactly one of `request`, `cancelled`, or `unavailable` is meaningful:
    - `request` is set on a successful login/register submission (or a native
      window that already completed the API call itself).
    - `cancelled` means a prompt was actually shown and the employee explicitly
      closed or dismissed it -- a deliberate choice, not an error.
    - `unavailable` means no login UI backend could be presented at all on this
      machine (a genuine environment problem, distinct from a user choosing to
      cancel).
    """

    request: Optional[LoginRequest] = None
    cancelled: bool = False
    unavailable: bool = False


_TK_LOGIN = r"""
import json
import tkinter as tk
from tkinter import messagebox

payload = json.loads(@PAYLOAD@)
title = payload.get("title") or "Sterlings Works"
allow_register = bool(payload.get("allowRegister", True))
require_code = bool(payload.get("requireCompanyCode", False))

BG = "#ffffff"
NAVY = "#2f4157"
ORANGE = "#ef7622"
MUTED = "#8a9aa9"
BORDER = "#dfe6ec"
DANGER = "#c0392b"
SUCCESS = "#1e8449"

result = {"action": "cancel"}
mode = {"value": "login"}

root = tk.Tk()
root.title(title)
root.configure(bg=BG)
root.resizable(False, False)
try:
    root.attributes("-topmost", True)
except tk.TclError:
    pass

wrap = tk.Frame(root, bg=BG, padx=36, pady=26)
wrap.pack(fill="both", expand=True)

# Brand mark drawn with primitives so no image asset has to ship in the bundle.
logo = tk.Canvas(wrap, width=76, height=76, bg=BG, highlightthickness=0)
logo.pack(pady=(4, 20))
logo.create_oval(6, 6, 70, 70, outline=ORANGE, width=6)
logo.create_line(
    24, 40, 36, 52, 56, 24, fill=NAVY, width=6, capstyle="round", joinstyle="round"
)

banner = tk.Label(
    wrap,
    text="",
    bg="#FEF3F2",
    fg=DANGER,
    wraplength=300,
    justify="left",
    font=("Helvetica", 11),
    padx=10,
    pady=8,
    relief="solid",
    bd=1,
    highlightthickness=0,
)
_banner_after = {"id": None}


def set_banner(text, tone="error"):
    if _banner_after["id"] is not None:
        try:
            root.after_cancel(_banner_after["id"])
        except Exception:
            pass
        _banner_after["id"] = None
    if not text:
        banner.pack_forget()
        banner.configure(text="")
        return
    if tone == "ok":
        banner.configure(text=text, bg="#ECFDF3", fg=SUCCESS, highlightbackground="#ABEFC6")
    else:
        banner.configure(text=text, bg="#FEF3F2", fg=DANGER, highlightbackground="#FECDCA")
    if not banner.winfo_ismapped():
        banner.pack(fill="x", before=form, pady=(0, 8))
    _banner_after["id"] = root.after(4500, lambda: set_banner(""))


form = tk.Frame(wrap, bg=BG)
form.pack(fill="x", pady=(8, 0))


def field(caption, hidden=False):
    label = tk.Label(
        form, text=caption, bg=BG, fg=NAVY, anchor="w", font=("Helvetica", 12, "bold")
    )
    var = tk.StringVar()
    entry = tk.Entry(
        form,
        textvariable=var,
        bg=BG,
        fg=NAVY,
        relief="solid",
        bd=1,
        highlightthickness=1,
        highlightbackground=BORDER,
        highlightcolor=ORANGE,
        insertbackground=NAVY,
        font=("Helvetica", 13),
    )
    if hidden:
        entry.configure(show="\u2022")
    return {"label": label, "entry": entry, "var": var}


name_field = field("Full name")
email_field = field("Email")
password_field = field("Password", hidden=True)
code_field = field("Company code")

options = tk.Frame(wrap, bg=BG)
options.pack(fill="x", pady=(4, 16))
remember_var = tk.BooleanVar(value=True)
tk.Checkbutton(
    options,
    text="Remember Me",
    variable=remember_var,
    bg=BG,
    fg=MUTED,
    activebackground=BG,
    selectcolor=BG,
    highlightthickness=0,
    font=("Helvetica", 11),
).pack(side="left")


def link(parent, text, command, color=MUTED, bold=False):
    label = tk.Label(
        parent,
        text=text,
        bg=BG,
        fg=color,
        cursor="hand2",
        font=("Helvetica", 11, "bold" if bold else "normal"),
    )
    label.bind("<Button-1>", lambda _event: command())
    return label


def forgot():
    messagebox.showinfo(
        title, "Forgot password will be available soon."
    )


link(options, "Forgot Password?", forgot).pack(side="right")

# tk.Button ignores background colours on macOS aqua, so the primary action is a
# frame plus label with click bindings.
submit_frame = tk.Frame(wrap, bg=ORANGE, cursor="hand2")
submit_frame.pack(fill="x")
submit_label = tk.Label(
    submit_frame, text="Sign In", bg=ORANGE, fg="#ffffff", font=("Helvetica", 13, "bold"), pady=11
)
submit_label.pack(fill="both", expand=True)

footer = tk.Frame(wrap, bg=BG)
footer.pack(fill="x", pady=(18, 2))
footer_text = tk.Label(footer, text="", bg=BG, fg=MUTED, font=("Helvetica", 11))
footer_action = link(footer, "", lambda: toggle(), color=NAVY, bold=True)


def submit(_event=None):
    email = email_field["var"].get().strip()
    password = password_field["var"].get()
    if not email or not password:
        set_banner("Email and password are required.")
        return

    if mode["value"] == "register":
        name = name_field["var"].get().strip()
        code = code_field["var"].get().strip()
        if not name:
            set_banner("Please enter your full name.")
            return
        if len(password) < 8:
            set_banner("Password must be at least 8 characters.")
            return
        if require_code and not code:
            set_banner("A company code is required to register.")
            return
        result.update(
            {
                "action": "register",
                "name": name,
                "email": email,
                "password": password,
                "companyCode": code,
                "remember": bool(remember_var.get()),
            }
        )
    else:
        result.update(
            {
                "action": "login",
                "email": email,
                "password": password,
                "remember": bool(remember_var.get()),
            }
        )
    root.destroy()


for widget in (submit_frame, submit_label):
    widget.bind("<Button-1>", submit)


def render():
    registering = mode["value"] == "register"

    for spec in (name_field, email_field, password_field, code_field):
        spec["label"].pack_forget()
        spec["entry"].pack_forget()

    visible = []
    if registering:
        visible.append(name_field)
    visible.extend([email_field, password_field])
    if registering and require_code:
        visible.append(code_field)

    for spec in visible:
        spec["label"].pack(fill="x")
        spec["entry"].pack(fill="x", ipady=7, pady=(4, 14))

    submit_label.configure(text="Create Account" if registering else "Sign In")
    footer_text.configure(
        text="Already have an account?" if registering else "Don't have an account?"
    )
    footer_action.configure(text="SIGN IN" if registering else "REGISTER")

    if allow_register:
        footer_text.pack()
        footer_action.pack(pady=(2, 0))
    else:
        footer_text.pack_forget()
        footer_action.pack_forget()

    (name_field if registering else email_field)["entry"].focus_set()
    root.update_idletasks()


def toggle():
    mode["value"] = "register" if mode["value"] == "login" else "login"
    set_banner("")
    render()


email_field["var"].set(payload.get("email") or "")
if payload.get("startInRegister") and allow_register:
    mode["value"] = "register"
render()

if payload.get("error"):
    set_banner(payload["error"])
elif payload.get("notice"):
    set_banner(payload["notice"], tone="ok")

root.bind("<Return>", submit)
root.protocol("WM_DELETE_WINDOW", root.destroy)
root.mainloop()
print(json.dumps(result))
"""


def _macos_window_argv(payload: Dict[str, Any]) -> Optional[List[str]]:
    """Prebuilt helper if the bundle shipped one, else compile-and-run the source."""
    if sys.platform != "darwin":
        return None

    encoded = base64.b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
    if _MACOS_LOGIN_BINARY.is_file() and os.access(_MACOS_LOGIN_BINARY, os.X_OK):
        return [str(_MACOS_LOGIN_BINARY), encoded]

    swift = shutil.which("swift")
    if swift and _MACOS_LOGIN_SOURCE.is_file():
        logger.info("Login window helper missing; rendering from Swift source")
        return [swift, str(_MACOS_LOGIN_SOURCE), encoded]
    return None


def native_window_available() -> bool:
    """Whether the native macOS login window can be shown at all, without
    actually launching it. Used to decide whether it is worth paying for a
    blocking signup-policy request before the window exists: the native window
    resolves that policy itself, asynchronously, once it is on screen."""
    return _macos_window_argv({}) is not None


def _run_macos_window(payload: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    argv = _macos_window_argv(payload)
    if argv is None:
        return None
    try:
        completed = subprocess.run(
            argv,
            check=False,
            stdout=subprocess.PIPE,
            stderr=None,
            text=True,
            timeout=_DIALOG_TIMEOUT_SECONDS,
            env=_helper_env(),
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        logger.warning("Native login window failed: %s", exc)
        return None
    if completed.returncode != 0:
        logger.warning(
            "Native login window exited %s: %s",
            completed.returncode,
            (completed.stderr or "").strip(),
        )
        return None
    return _last_json_line(completed.stdout)


def _last_json_line(stdout: Optional[str]) -> Optional[Dict[str, Any]]:
    lines = [line for line in (stdout or "").strip().splitlines() if line.strip()]
    if not lines:
        return None
    try:
        parsed = json.loads(lines[-1])
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _gui_python() -> Optional[str]:
    """An interpreter whose Tk can actually open a window.

    `import tkinter` alone is not enough: the system python3 on some macOS builds
    imports fine and then aborts on Tk() with a version complaint. Under a frozen
    build `sys.executable` is the agent itself, so running it would start a second
    agent instead of a dialog.
    """
    candidates: List[str] = []
    if not getattr(sys, "frozen", False):
        candidates.append(sys.executable)
    candidates.extend(
        path
        for path in (shutil.which("python3"), "/usr/bin/python3", "/usr/local/bin/python3")
        if path
    )

    seen = set()
    for candidate in candidates:
        if not candidate or candidate in seen or not os.path.exists(candidate):
            continue
        seen.add(candidate)
        try:
            probe = subprocess.run(
                [candidate, "-c", "import tkinter; tkinter.Tk().destroy()"],
                check=False,
                capture_output=True,
                timeout=30,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        if probe.returncode == 0:
            return candidate
    return None


def _run_tk(payload: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    interpreter = _gui_python()
    if interpreter is None:
        logger.warning("No interpreter with tkinter available for the login window")
        return None

    script = _TK_LOGIN.replace("@PAYLOAD@", json.dumps(json.dumps(payload)))
    with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False, encoding="utf-8") as handle:
        handle.write(script)
        path = handle.name
    try:
        completed = subprocess.run(
            [interpreter, path],
            check=False,
            capture_output=True,
            text=True,
            timeout=_DIALOG_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        logger.warning("Login window failed: %s", exc)
        return None
    finally:
        try:
            Path(path).unlink()
        except OSError:
            pass

    if completed.returncode != 0:
        logger.warning(
            "Login window exited %s: %s", completed.returncode, (completed.stderr or "").strip()
        )
        return None

    return _last_json_line(completed.stdout)


def _osascript_login(title: str, message: str) -> Optional[LoginRequest]:
    """macOS fallback when Tk is unavailable. Sign-in only, no registration."""

    def ask(prompt: str, hidden: bool) -> Optional[str]:
        script = (
            'display dialog "{}" with title "{}" default answer ""{} '
            'buttons {{"Cancel", "Continue"}} default button "Continue"'
        ).format(
            prompt.replace('"', '\\"'),
            title.replace('"', '\\"'),
            " with hidden answer" if hidden else "",
        )
        try:
            proc = subprocess.run(
                ["osascript", "-e", script],
                check=False,
                capture_output=True,
                text=True,
                timeout=300,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            logger.warning("osascript prompt failed: %s", exc)
            return None
        if proc.returncode != 0:
            return None
        for part in proc.stdout.strip().split(","):
            part = part.strip()
            if part.lower().startswith("text returned:"):
                return part.split(":", 1)[1]
        return None

    email = ask(message, False)
    if not email or not email.strip():
        return None
    password = ask("Password", True)
    if not password:
        return None
    return LoginRequest(action=ACTION_LOGIN, email=email.strip(), password=password)


def prompt_login(
    *,
    api_base: str,
    device_id: str,
    hostname: str,
    os_label: str = "",
    app_version: str = "",
    title: str = "Sterlings Works",
    error: str = "",
    notice: str = "",
    email: str = "",
    allow_register: bool = True,
    require_company_code: bool = False,
    start_in_register: bool = False,
    api_timeout: float = 20.0,
) -> LoginPromptResult:
    """Show the Sign In / Register window once.

    Distinguishes an employee explicitly closing/cancelling a window that was
    actually shown from no login UI backend being available on this machine at
    all -- the caller needs that distinction to avoid treating a deliberate
    "not now" the same as an unrecoverable failure.
    """
    payload: Dict[str, Any] = {
        "title": title,
        "error": error,
        "notice": notice,
        "email": email,
        "allowRegister": allow_register,
        "requireCompanyCode": require_company_code,
        "startInRegister": start_in_register,
        "apiBase": api_base,
        "deviceId": device_id,
        "hostname": hostname,
        "os": os_label,
        "appVersion": app_version,
        "timeout": api_timeout,
        "logoPath": str(_LOGO_PATH) if _LOGO_PATH.is_file() else "",
    }

    # The native window signs in on its own, so a success comes back as the full
    # server response rather than raw credentials.
    native = _run_macos_window(payload)
    if native is not None:
        action = native.get("action")
        if action in {ACTION_LOGIN, ACTION_REGISTER}:
            return LoginPromptResult(
                request=LoginRequest(
                    action=str(action),
                    remember=bool(native.get("remember", True)),
                    session_payload=native,
                )
            )
        # Any other action (including the expected "cancel") means a window was
        # actually shown and the employee explicitly dismissed it.
        return LoginPromptResult(cancelled=True)

    parsed = _run_tk(payload)
    if parsed is None:
        if platform.system() == "Darwin":
            request = _osascript_login(
                title, error or "Sign in with your work email to start tracking."
            )
            # osascript always shows a real prompt, so a None here is a cancel,
            # not an unavailable backend.
            return LoginPromptResult(request=request, cancelled=request is None)
        return LoginPromptResult(unavailable=True)

    action = parsed.get("action")
    if action not in {ACTION_LOGIN, ACTION_REGISTER}:
        # Tk's own close handler (WM_DELETE_WINDOW) leaves the result at its
        # default {"action": "cancel"}, so this is also an explicit dismissal.
        return LoginPromptResult(cancelled=True)

    email_value = str(parsed.get("email") or "").strip()
    password_value = str(parsed.get("password") or "")
    if not email_value or not password_value:
        return LoginPromptResult(cancelled=True)

    return LoginPromptResult(
        request=LoginRequest(
            action=str(action),
            email=email_value,
            password=password_value,
            name=str(parsed.get("name") or "").strip(),
            company_code=str(parsed.get("companyCode") or "").strip(),
            remember=bool(parsed.get("remember", True)),
        )
    )
