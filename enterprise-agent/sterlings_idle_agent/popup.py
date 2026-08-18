"""Native modal dialogs, one backend per platform, stdlib only.

Each backend shells out to the platform's own dialog facility (osascript,
PowerShell/WinForms, zenity/kdialog) and normalizes the result into a
:class:`DialogOutcome`. Dialogs are always driven from a worker thread by
:class:`DialogWorker` so the heartbeat loop never blocks on a human.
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
import threading
from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from time import monotonic
from typing import List, Optional, Sequence, Tuple

logger = logging.getLogger(__name__)

_AGENT_ROOT = Path(__file__).resolve().parent.parent
_MACOS_COUNTDOWN_BINARY = _AGENT_ROOT / "bin" / "macos-countdown-alert"


def _helper_env():
    env = os.environ.copy()
    env.pop("XPC_SERVICE_NAME", None)
    return env


DEFAULT_TITLE = "Activity Check"
DEFAULT_MESSAGE = "You have been inactive for a while.\nAre you still working?"
DEFAULT_CONTINUE_LABEL = "Continue Working"
DEFAULT_BREAK_LABEL = "Start Break"
DEFAULT_COUNTDOWN_SECONDS = 60

RESUME_TITLE = "On Break"
RESUME_MESSAGE = "You are on a break.\nSelect Resume Work when you are back."
RESUME_LABEL = "Resume Work"
RESUME_DISMISS_LABEL = "Later"
RESUME_TIMEOUT_SECONDS = 300

MIN_COUNTDOWN_SECONDS = 5
MAX_COUNTDOWN_SECONDS = 3600

# Wall clock allowance on top of the dialog's own countdown before the child
# process is killed, so a wedged helper can never pin a worker thread forever.
_PROCESS_GRACE_SECONDS = 15.0
_POLL_INTERVAL_SECONDS = 0.25
_SWIFT_STARTUP_GRACE_SECONDS = 15.0

_BUTTON_RETURNED_PREFIX = "button returned:"
# Compared against output with all spaces removed, so these carry none either.
_GAVE_UP_MARKER = "gaveup:true"
_DISMISSED_MARKER = "dismissed:true"
_MACOS_CANCEL_MARKER = "user canceled"

_MACOS_TK_TEMPLATE = r"""
import json
import tkinter as tk

payload = json.loads(@PAYLOAD@)
title = payload["title"]
message = payload["message"]
buttons = payload["buttons"]
default_button = payload["defaultButton"]
seconds = int(payload["timeout"])
show_countdown = bool(payload["showCountdown"])

state = {"choice": None, "timed_out": False, "dismissed": False, "closed": False}
timer = {"id": None}

root = tk.Tk()
root.title(title)
root.resizable(False, False)
root.attributes("-topmost", True)
def stop_timer():
    timer_id = timer["id"]
    if timer_id is not None:
        try:
            root.after_cancel(timer_id)
        except tk.TclError:
            pass
        timer["id"] = None

def close_dialog(*, choice=None, timed_out=False, dismissed=False):
    if state["closed"]:
        return
    state["closed"] = True
    stop_timer()
    if choice is not None:
        state["choice"] = choice
    if timed_out:
        state["timed_out"] = True
    if dismissed:
        state["dismissed"] = True
    try:
        root.destroy()
    except tk.TclError:
        pass

root.protocol("WM_DELETE_WINDOW", lambda: close_dialog(dismissed=True))

frame = tk.Frame(root, padx=16, pady=14)
frame.pack(fill=tk.BOTH, expand=True)

message_label = tk.Label(frame, text=message, justify=tk.LEFT, anchor="w")
message_label.pack(fill=tk.X, pady=(0, 10))

countdown_label = tk.Label(frame, justify=tk.LEFT, anchor="w")
countdown_label.pack(fill=tk.X, pady=(0, 12))

button_row = tk.Frame(frame)
button_row.pack(fill=tk.X)

def choose(label):
    close_dialog(choice=label)

for label in buttons:
    tk.Button(button_row, text=label, width=16, command=lambda value=label: choose(value)).pack(
        side=tk.RIGHT, padx=(8, 0)
    )

remaining = {"seconds": seconds}

def update_countdown():
    if not show_countdown:
        countdown_label.config(text="")
        return
    unit = "second" if remaining["seconds"] == 1 else "seconds"
    countdown_label.config(
        text=f"This dialog closes automatically in {remaining['seconds']} {unit}."
    )

def tick():
    if state["closed"]:
        return
    remaining["seconds"] = max(0, remaining["seconds"] - 1)
    update_countdown()
    if remaining["seconds"] == 0:
        close_dialog(timed_out=True)
        return
    timer["id"] = root.after(1000, tick)

if default_button in buttons:
    try:
        index = buttons.index(default_button)
        root.bind("<Return>", lambda _event: choose(buttons[index]))
    except ValueError:
        pass

update_countdown()
if seconds > 0:
    timer["id"] = root.after(1000, tick)
root.mainloop()

if state["choice"]:
    print("button returned:" + state["choice"])
elif state["timed_out"]:
    print("gave up:true")
elif state["dismissed"]:
    print("dismissed:true")
else:
    print("dismissed:true")
"""

_MACOS_SWIFT_TEMPLATE = r"""
import AppKit
import Foundation

let payloadData = Data(base64Encoded: "@PAYLOAD_BASE64@") ?? Data()
guard
    let json = try? JSONSerialization.jsonObject(with: payloadData) as? [String: Any],
    let title = json["title"] as? String,
    let message = json["message"] as? String,
    let buttons = json["buttons"] as? [String],
    let timeout = json["timeout"] as? Int,
    let showCountdown = json["showCountdown"] as? Bool
else {
    fputs("dismissed:true\n", stderr)
    exit(2)
}

final class CountdownAlert: NSObject {
    let alert = NSAlert()
    let message: String
    let showCountdown: Bool
    var remaining: Int
    var timedOut = false
    var timer: Timer?

    init(title: String, message: String, buttons: [String], timeout: Int, showCountdown: Bool) {
        self.message = message
        self.showCountdown = showCountdown
        self.remaining = max(0, timeout)
        super.init()
        alert.messageText = title
        alert.alertStyle = .warning
        for label in buttons {
            alert.addButton(withTitle: label)
        }
        refreshCountdown()
    }

    func countdownLine() -> String {
        if remaining == 1 {
            return "This dialog closes automatically in 1 second."
        }
        return "This dialog closes automatically in \(remaining) seconds."
    }

    func refreshCountdown() {
        if showCountdown {
            alert.informativeText = message + "\n\n" + countdownLine()
        } else {
            alert.informativeText = message
        }
    }

    func startTimer() {
        guard showCountdown, remaining > 0 else { return }
        let timer = Timer(timeInterval: 1.0, repeats: true) { [weak self] active in
            guard let self = self else {
                active.invalidate()
                return
            }
            self.remaining = max(0, self.remaining - 1)
            self.refreshCountdown()
            if self.remaining == 0 {
                self.timedOut = true
                self.stopTimer()
                NSApp.stopModal(withCode: .abort)
                self.alert.window.orderOut(nil)
            }
        }
        self.timer = timer
        // NSAlert.runModal() uses a modal run-loop mode; timers must be on .common
        // or they never fire and the countdown appears frozen.
        RunLoop.current.add(timer, forMode: .common)
    }

    func stopTimer() {
        timer?.invalidate()
        timer = nil
    }

    func run() -> NSApplication.ModalResponse {
        startTimer()
        let response = alert.runModal()
        stopTimer()
        return response
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate(ignoringOtherApps: true)

let helper = CountdownAlert(
    title: title,
    message: message,
    buttons: buttons,
    timeout: timeout,
    showCountdown: showCountdown
)
let response = helper.run()

if helper.timedOut {
    print("gave up:true")
    exit(0)
}

let index = response.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
if index >= 0 && index < buttons.count {
    print("button returned:" + buttons[index])
} else {
    print("dismissed:true")
}
"""


class PopupResult(Enum):
    """Normalized meaning of a resolved dialog."""

    CONTINUE = "continue"
    BREAK = "break"
    RESUME = "resume"
    TIMEOUT = "timeout"
    DISMISSED = "dismissed"
    CANCELLED = "cancelled"
    UNAVAILABLE = "unavailable"


@dataclass(frozen=True)
class DialogSpec:
    title: str
    message: str
    buttons: Tuple[str, ...]
    default_button: str
    timeout_seconds: int
    countdown_visible: bool = True


@dataclass(frozen=True)
class DialogOutcome:
    button: Optional[str] = None
    timed_out: bool = False
    dismissed: bool = False
    cancelled: bool = False
    available: bool = True
    error: Optional[str] = None


def _clamp_countdown(seconds: Optional[float], default: int = DEFAULT_COUNTDOWN_SECONDS) -> int:
    try:
        value = int(round(float(seconds)))
    except (TypeError, ValueError):
        value = default
    return max(MIN_COUNTDOWN_SECONDS, min(MAX_COUNTDOWN_SECONDS, value))


def countdown_note(seconds: int) -> str:
    unit = "second" if seconds == 1 else "seconds"
    return "This dialog closes automatically in {} {}.".format(seconds, unit)


def build_activity_dialog(
    *,
    title: Optional[str] = None,
    message: Optional[str] = None,
    continue_label: Optional[str] = None,
    break_label: Optional[str] = None,
    countdown_seconds: Optional[float] = None,
) -> DialogSpec:
    """The Activity Check popup, falling back to the shipped copy per field."""
    continue_text = (continue_label or "").strip() or DEFAULT_CONTINUE_LABEL
    break_text = (break_label or "").strip() or DEFAULT_BREAK_LABEL
    if break_text == continue_text:
        break_text = DEFAULT_BREAK_LABEL if continue_text != DEFAULT_BREAK_LABEL else DEFAULT_CONTINUE_LABEL
    return DialogSpec(
        title=(title or "").strip() or DEFAULT_TITLE,
        message=(message or "").strip() or DEFAULT_MESSAGE,
        buttons=(break_text, continue_text),
        default_button=continue_text,
        timeout_seconds=_clamp_countdown(countdown_seconds),
    )


def build_resume_dialog(timeout_seconds: int = RESUME_TIMEOUT_SECONDS) -> DialogSpec:
    """The break affordance. `Later` exists so the agent can detect a dismissal."""
    return DialogSpec(
        title=RESUME_TITLE,
        message=RESUME_MESSAGE,
        buttons=(RESUME_DISMISS_LABEL, RESUME_LABEL),
        default_button=RESUME_LABEL,
        timeout_seconds=max(MIN_COUNTDOWN_SECONDS, min(MAX_COUNTDOWN_SECONDS, int(timeout_seconds))),
        countdown_visible=False,
    )


def classify_activity_outcome(outcome: DialogOutcome, spec: DialogSpec) -> PopupResult:
    if outcome.cancelled:
        return PopupResult.CANCELLED
    if not outcome.available:
        return PopupResult.UNAVAILABLE
    if outcome.timed_out:
        return PopupResult.TIMEOUT
    if outcome.button == spec.default_button:
        return PopupResult.CONTINUE
    if outcome.button in spec.buttons:
        return PopupResult.BREAK
    return PopupResult.DISMISSED


def classify_resume_outcome(outcome: DialogOutcome) -> PopupResult:
    if outcome.cancelled:
        return PopupResult.CANCELLED
    if not outcome.available:
        return PopupResult.UNAVAILABLE
    if outcome.timed_out:
        return PopupResult.TIMEOUT
    if outcome.button == RESUME_LABEL:
        return PopupResult.RESUME
    return PopupResult.DISMISSED


def _render_message(spec: DialogSpec) -> str:
    if not spec.countdown_visible:
        return spec.message
    return "{}\n\n{}".format(spec.message, countdown_note(spec.timeout_seconds))


def _parse_labelled_output(text: str, buttons: Sequence[str]) -> DialogOutcome:
    """Parse the `button returned:` / `gave up:true` convention shared by backends."""
    flat = text.strip()
    compact = flat.lower().replace(" ", "")
    if _GAVE_UP_MARKER in compact:
        return DialogOutcome(timed_out=True)
    if _DISMISSED_MARKER in compact:
        return DialogOutcome(dismissed=True)

    index = flat.find(_BUTTON_RETURNED_PREFIX)
    if index >= 0:
        remainder = flat[index + len(_BUTTON_RETURNED_PREFIX) :]
        for label in sorted(buttons, key=len, reverse=True):
            if remainder.startswith(label):
                return DialogOutcome(button=label)
        # osascript appends ", gave up:false"; take the first field as the label.
        label = remainder.split(",")[0].strip()
        if label:
            return DialogOutcome(button=label)
    return DialogOutcome(dismissed=True)


class DialogUnavailable(Exception):
    """No usable dialog facility on this machine."""


def _run_process(
    argv: Sequence[str],
    *,
    timeout: float,
    cancel: threading.Event,
) -> Tuple[Optional[int], str, str, bool]:
    """Run a dialog helper, killing it on cancellation or after the hard deadline."""
    popen_options = {}
    if sys.platform.startswith("win"):
        # The helper renders its own WinForms UI; do not flash a console window behind it.
        popen_options["creationflags"] = subprocess.CREATE_NO_WINDOW
    try:
        process = subprocess.Popen(
            list(argv),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=_helper_env(),
            **popen_options,
        )
    except OSError as exc:
        raise DialogUnavailable("cannot launch {}: {}".format(argv[0], exc)) from None

    deadline = monotonic() + timeout
    killed = False
    while True:
        try:
            stdout, stderr = process.communicate(timeout=_POLL_INTERVAL_SECONDS)
        except subprocess.TimeoutExpired:
            if cancel.is_set() or monotonic() >= deadline:
                killed = True
                process.kill()
                try:
                    stdout, stderr = process.communicate(timeout=5.0)
                except subprocess.TimeoutExpired:
                    stdout, stderr = b"", b""
                break
            continue
        break

    return (
        process.returncode,
        (stdout or b"").decode("utf-8", errors="replace"),
        (stderr or b"").decode("utf-8", errors="replace"),
        killed,
    )


class DialogBackend(ABC):
    name = "none"

    @abstractmethod
    def available(self) -> bool:
        """Whether this backend can currently show a dialog."""

    @abstractmethod
    def show(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        """Show a modal dialog and block until it resolves."""


class NullDialogBackend(DialogBackend):
    """Used when the platform has no dialog facility; the server still enforces state."""

    name = "null"

    def available(self) -> bool:
        return False

    def show(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        return DialogOutcome(available=False, error="no dialog backend for this platform")


def _escape_applescript(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return escaped.replace("\r\n", "\\n").replace("\n", "\\n").replace("\r", "\\n")


class MacOsDialogBackend(DialogBackend):
    """`osascript -e 'display dialog ...'`, self-closing via `giving up after`."""

    name = "osascript"

    def __init__(self, binary: str = "osascript") -> None:
        self._binary = shutil.which(binary) or binary

    def available(self) -> bool:
        return sys.platform == "darwin" and shutil.which(self._binary) is not None

    def _script(self, spec: DialogSpec) -> str:
        buttons = ", ".join('"{}"'.format(_escape_applescript(label)) for label in spec.buttons)
        return (
            'display dialog "{message}" with title "{title}" '
            "buttons {{{buttons}}} default button \"{default}\" "
            "giving up after {timeout} with icon caution".format(
                message=_escape_applescript(_render_message(spec)),
                title=_escape_applescript(spec.title),
                buttons=buttons,
                default=_escape_applescript(spec.default_button),
                timeout=spec.timeout_seconds,
            )
        )

    def show(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        argv = [self._binary, "-e", self._script(spec)]
        code, stdout, stderr, killed = _run_process(
            argv,
            timeout=spec.timeout_seconds + _PROCESS_GRACE_SECONDS,
            cancel=cancel,
        )
        if killed:
            if cancel.is_set():
                return DialogOutcome(cancelled=True)
            return DialogOutcome(timed_out=True, error="osascript outlived its countdown")
        if code == 0:
            return _parse_labelled_output(stdout, spec.buttons)
        if _MACOS_CANCEL_MARKER in stderr.lower():
            return DialogOutcome(dismissed=True)
        return DialogOutcome(
            available=False,
            error="osascript exited {}: {}".format(code, stderr.strip() or "no output"),
        )


class MacOsSwiftDialogBackend(DialogBackend):
    """Live-updating countdown dialog rendered by a tiny Swift/AppKit helper."""

    name = "swift"

    def __init__(self, swift_binary: str = "swift") -> None:
        self._swift = shutil.which(swift_binary) or swift_binary
        self._osascript_fallback = MacOsDialogBackend()

    def available(self) -> bool:
        if sys.platform != "darwin":
            return False
        if _MACOS_COUNTDOWN_BINARY.is_file() and os.access(_MACOS_COUNTDOWN_BINARY, os.X_OK):
            return True
        if shutil.which(self._swift) is None:
            return False
        probe_source = "import AppKit\nprint(\"OK\")\n"
        probe_path = ""
        try:
            with tempfile.NamedTemporaryFile(
                mode="w", suffix=".swift", delete=False, encoding="utf-8"
            ) as handle:
                handle.write(probe_source)
                probe_path = handle.name
            probe = subprocess.run(
                [self._swift, probe_path],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=12,
                check=False,
            )
        except (OSError, subprocess.SubprocessError):
            return False
        finally:
            if probe_path:
                try:
                    os.unlink(probe_path)
                except OSError:
                    pass
        return probe.returncode == 0

    def _payload_base64(self, spec: DialogSpec) -> str:
        payload = json.dumps(
            {
                "title": spec.title,
                "message": spec.message,
                "buttons": list(spec.buttons),
                "defaultButton": spec.default_button,
                "timeout": spec.timeout_seconds,
                "showCountdown": spec.countdown_visible,
            }
        )
        return base64.b64encode(payload.encode("utf-8")).decode("ascii")

    def _script(self, spec: DialogSpec) -> str:
        return _MACOS_SWIFT_TEMPLATE.replace("@PAYLOAD_BASE64@", self._payload_base64(spec))

    def _helper_argv(self, spec: DialogSpec) -> List[str]:
        payload64 = self._payload_base64(spec)
        if _MACOS_COUNTDOWN_BINARY.is_file() and os.access(_MACOS_COUNTDOWN_BINARY, os.X_OK):
            return [str(_MACOS_COUNTDOWN_BINARY), payload64]
        source_path = ""
        try:
            with tempfile.NamedTemporaryFile(
                mode="w", suffix=".swift", delete=False, encoding="utf-8"
            ) as handle:
                handle.write(self._script(spec))
                source_path = handle.name
            return [self._swift, source_path]
        except OSError:
            if source_path:
                try:
                    os.unlink(source_path)
                except OSError:
                    pass
            raise

    def show(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        argv = self._helper_argv(spec)
        temp_source = argv[1] if len(argv) > 1 and argv[1].endswith(".swift") else ""
        try:
            code, stdout, stderr, killed = _run_process(
                argv,
                timeout=spec.timeout_seconds + _PROCESS_GRACE_SECONDS + _SWIFT_STARTUP_GRACE_SECONDS,
                cancel=cancel,
            )
        finally:
            if temp_source:
                try:
                    os.unlink(temp_source)
                except OSError:
                    pass
        if killed:
            if cancel.is_set():
                return DialogOutcome(cancelled=True)
            logger.warning("Swift popup timed out; falling back to osascript")
            return self._osascript_fallback.show(spec, cancel)
        if code == 0:
            return _parse_labelled_output(stdout, spec.buttons)
        logger.warning(
            "Swift popup failed (%s); falling back to osascript",
            "swift helper exited {}: {}".format(code, stderr.strip() or "no output"),
        )
        return self._osascript_fallback.show(spec, cancel)


class MacOsTkDialogBackend(DialogBackend):
    """Live-updating countdown dialog rendered with tkinter on macOS."""

    name = "tkinter"

    def __init__(self, python_binary: Optional[str] = None) -> None:
        # Prefer the currently running interpreter so launcher-level Python
        # selection (for example /usr/bin/python3 with tkinter on macOS) is
        # respected inside this subprocess probe as well.
        self._python = python_binary or sys.executable or shutil.which("python3")

    def _script(self, spec: DialogSpec) -> str:
        payload = json.dumps(
            {
                "title": spec.title,
                "message": spec.message,
                "buttons": list(spec.buttons),
                "defaultButton": spec.default_button,
                "timeout": spec.timeout_seconds,
                "showCountdown": spec.countdown_visible,
            }
        )
        return _MACOS_TK_TEMPLATE.replace("@PAYLOAD@", repr(payload))

    def available(self) -> bool:
        if sys.platform != "darwin" or not self._python:
            return False
        try:
            # `import tkinter` alone can succeed even when constructing a window aborts
            # the process on older macOS/Tk combinations. Probe the real GUI path.
            probe = subprocess.run(
                [
                    self._python,
                    "-c",
                    (
                        "import tkinter as tk; "
                        "root=tk.Tk(); "
                        "root.withdraw(); "
                        "root.update_idletasks(); "
                        "root.destroy()"
                    ),
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=3,
                check=False,
            )
        except (OSError, subprocess.SubprocessError):
            return False
        if probe.returncode != 0:
            logger.info(
                "tkinter backend unavailable (probe exit %s) on macOS %s; using osascript fallback",
                probe.returncode,
                platform.mac_ver()[0] or "unknown",
            )
            return False
        return True

    def show(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        if not self._python:
            return DialogOutcome(available=False, error="python3 not found")
        argv = [self._python, "-c", self._script(spec)]
        code, stdout, stderr, killed = _run_process(
            argv,
            timeout=spec.timeout_seconds + _PROCESS_GRACE_SECONDS,
            cancel=cancel,
        )
        if killed:
            if cancel.is_set():
                return DialogOutcome(cancelled=True)
            return DialogOutcome(timed_out=True, error="tkinter helper outlived its countdown")
        if code == 0:
            return _parse_labelled_output(stdout, spec.buttons)
        return DialogOutcome(
            available=False,
            error="tkinter helper exited {}: {}".format(code, stderr.strip() or "no output"),
        )


_WINDOWS_TEMPLATE = """
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms | Out-Null
Add-Type -AssemblyName System.Drawing | Out-Null
$spec = '@PAYLOAD@' | ConvertFrom-Json
$script:choice = $null
$script:timedOut = $false
$script:remaining = [int]$spec.timeout
$form = New-Object System.Windows.Forms.Form
$form.Text = [string]$spec.title
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MinimizeBox = $false
$form.MaximizeBox = $false
$form.TopMost = $true
$form.ClientSize = New-Object System.Drawing.Size(440, 180)
$label = New-Object System.Windows.Forms.Label
$label.SetBounds(16, 16, 408, 84)
$label.Text = [string]$spec.message
$form.Controls.Add($label)
$countdown = New-Object System.Windows.Forms.Label
$countdown.SetBounds(16, 104, 408, 20)
if ($spec.showCountdown) { $countdown.Text = "This dialog closes automatically in $script:remaining seconds." }
$form.Controls.Add($countdown)
$right = 424
foreach ($text in @($spec.buttons)) {
  $button = New-Object System.Windows.Forms.Button
  $button.Text = [string]$text
  $right = $right - 136
  $button.SetBounds($right, 136, 128, 30)
  $button.Add_Click({ param($sender, $eventArgs) $script:choice = $sender.Text; $form.Close() })
  $form.Controls.Add($button)
  if ([string]$text -eq [string]$spec.defaultButton) { $form.AcceptButton = $button }
}
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 1000
$timer.Add_Tick({
  $script:remaining = $script:remaining - 1
  if ($script:remaining -le 0) { $script:timedOut = $true; $timer.Stop(); $form.Close() }
  elseif ($spec.showCountdown) { $countdown.Text = "This dialog closes automatically in $script:remaining seconds." }
})
$timer.Start()
$form.Add_Shown({ $form.Activate() })
[void]$form.ShowDialog()
$timer.Stop()
$form.Dispose()
if ($script:choice) { Write-Output ("button returned:" + $script:choice) }
elseif ($script:timedOut) { Write-Output "gave up:true" }
else { Write-Output "dismissed:true" }
"""


class WindowsDialogBackend(DialogBackend):
    """WinForms dialog driven by PowerShell, with a live countdown label."""

    name = "powershell"

    def __init__(self) -> None:
        self._binary = shutil.which("powershell.exe") or shutil.which("powershell")

    def available(self) -> bool:
        return sys.platform.startswith("win") and self._binary is not None

    def _encoded_command(self, spec: DialogSpec) -> str:
        payload = json.dumps(
            {
                "title": spec.title,
                # The form owns the countdown label, so the message stays untouched.
                "message": spec.message,
                # The template lays buttons out right to left.
                "buttons": list(reversed(spec.buttons)),
                "defaultButton": spec.default_button,
                "timeout": spec.timeout_seconds,
                "showCountdown": spec.countdown_visible,
            }
        )
        script = _WINDOWS_TEMPLATE.replace("@PAYLOAD@", payload.replace("'", "''"))
        return base64.b64encode(script.encode("utf-16-le")).decode("ascii")

    def show(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        if self._binary is None:
            return DialogOutcome(available=False, error="powershell not found")
        argv = [
            self._binary,
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            self._encoded_command(spec),
        ]
        code, stdout, stderr, killed = _run_process(
            argv,
            timeout=spec.timeout_seconds + _PROCESS_GRACE_SECONDS,
            cancel=cancel,
        )
        if killed:
            if cancel.is_set():
                return DialogOutcome(cancelled=True)
            return DialogOutcome(timed_out=True, error="powershell outlived its countdown")
        if code == 0:
            return _parse_labelled_output(stdout, spec.buttons)
        return DialogOutcome(
            available=False,
            error="powershell exited {}: {}".format(code, stderr.strip() or "no output"),
        )


class LinuxDialogBackend(DialogBackend):
    """zenity when present, otherwise kdialog with an externally enforced timeout."""

    name = "zenity"

    _ZENITY_TIMEOUT_CODE = 5
    _DISMISS_LABEL = "Dismiss"

    def __init__(self) -> None:
        self._zenity = shutil.which("zenity")
        self._kdialog = shutil.which("kdialog")
        if self._zenity is None and self._kdialog is not None:
            self.name = "kdialog"

    def available(self) -> bool:
        if self._zenity is None and self._kdialog is None:
            return False
        return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))

    def show(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        if self._zenity is not None:
            return self._show_zenity(spec, cancel)
        if self._kdialog is not None:
            return self._show_kdialog(spec, cancel)
        return DialogOutcome(available=False, error="neither zenity nor kdialog is installed")

    def _show_zenity(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        # Non-default choices become extra buttons: zenity echoes their label and exits
        # 1, which keeps them distinguishable from a window-manager close (exit 1, no
        # output). The implicit Cancel button is that dismissal path.
        others: List[str] = [label for label in spec.buttons if label != spec.default_button]
        argv = [
            str(self._zenity),
            "--question",
            "--title=" + spec.title,
            "--text=" + _render_message(spec),
            "--ok-label=" + spec.default_button,
            "--cancel-label=" + self._DISMISS_LABEL,
            "--timeout={}".format(spec.timeout_seconds),
        ]
        for label in others:
            argv.append("--extra-button=" + label)

        code, stdout, stderr, killed = _run_process(
            argv,
            timeout=spec.timeout_seconds + _PROCESS_GRACE_SECONDS,
            cancel=cancel,
        )
        if killed:
            if cancel.is_set():
                return DialogOutcome(cancelled=True)
            return DialogOutcome(timed_out=True, error="zenity outlived its countdown")
        if code == 0:
            return DialogOutcome(button=spec.default_button)
        if code == self._ZENITY_TIMEOUT_CODE:
            return DialogOutcome(timed_out=True)
        if code == 1:
            label = stdout.strip()
            if label in spec.buttons:
                return DialogOutcome(button=label)
            return DialogOutcome(dismissed=True)
        return DialogOutcome(
            available=False,
            error="zenity exited {}: {}".format(code, stderr.strip() or "no output"),
        )

    def _show_kdialog(self, spec: DialogSpec, cancel: threading.Event) -> DialogOutcome:
        others = [label for label in spec.buttons if label != spec.default_button]
        argv = [
            str(self._kdialog),
            "--title",
            spec.title,
            "--yesno",
            _render_message(spec),
            "--yes-label",
            spec.default_button,
            "--no-label",
            others[0] if others else self._DISMISS_LABEL,
        ]
        # kdialog has no timeout option, so the countdown is enforced by killing it.
        code, _stdout, stderr, killed = _run_process(
            argv,
            timeout=float(spec.timeout_seconds),
            cancel=cancel,
        )
        if killed:
            if cancel.is_set():
                return DialogOutcome(cancelled=True)
            return DialogOutcome(timed_out=True)
        if code == 0:
            return DialogOutcome(button=spec.default_button)
        if code == 1 and others:
            return DialogOutcome(button=others[0])
        if code in (1, 2):
            return DialogOutcome(dismissed=True)
        return DialogOutcome(
            available=False,
            error="kdialog exited {}: {}".format(code, stderr.strip() or "no output"),
        )


def select_backend() -> DialogBackend:
    """Pick the dialog backend for this platform, or a null backend if none works."""
    candidates: Sequence[DialogBackend]
    if sys.platform == "darwin":
        candidates = (MacOsSwiftDialogBackend(), MacOsTkDialogBackend(), MacOsDialogBackend())
    elif sys.platform.startswith("win") or sys.platform == "cygwin":
        candidates = (WindowsDialogBackend(),)
    else:
        candidates = (LinuxDialogBackend(),)

    for backend in candidates:
        if backend.available():
            return backend
    logger.warning(
        "No native dialog backend is available on %s; the agent will report state "
        "without showing popups and the server will resolve idle on its own",
        sys.platform,
    )
    return NullDialogBackend()


class DialogWorker:
    """Runs one dialog on a daemon thread so the heartbeat loop keeps running."""

    def __init__(self, backend: DialogBackend, spec: DialogSpec, *, label: str) -> None:
        self._backend = backend
        self._spec = spec
        self._label = label
        self._cancel = threading.Event()
        self._outcome: Optional[DialogOutcome] = None
        self._lock = threading.Lock()
        self._thread = threading.Thread(
            target=self._run, name="dialog-{}".format(label), daemon=True
        )
        self._started_at = monotonic()

    @property
    def label(self) -> str:
        return self._label

    @property
    def spec(self) -> DialogSpec:
        return self._spec

    @property
    def cancelled(self) -> bool:
        return self._cancel.is_set()

    @property
    def elapsed(self) -> float:
        return monotonic() - self._started_at

    def start(self) -> None:
        self._started_at = monotonic()
        self._thread.start()

    def _run(self) -> None:
        try:
            outcome = self._backend.show(self._spec, self._cancel)
        except DialogUnavailable as exc:
            outcome = DialogOutcome(available=False, error=str(exc))
        except Exception as exc:  # a dialog helper must never take down the agent
            logger.exception("Dialog %s failed unexpectedly", self._label)
            outcome = DialogOutcome(available=False, error=str(exc))
        with self._lock:
            self._outcome = outcome

    def is_running(self) -> bool:
        return self._thread.is_alive()

    def cancel(self) -> None:
        self._cancel.set()

    def join(self, timeout: Optional[float] = None) -> None:
        if self._thread.is_alive():
            self._thread.join(timeout)

    def outcome(self) -> Optional[DialogOutcome]:
        with self._lock:
            return self._outcome
