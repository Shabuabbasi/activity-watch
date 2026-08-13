import logging
import os
import time
import urllib.parse
from typing import Optional

import win32api
import win32gui
import win32process
import wmi

logger = logging.getLogger(__name__)


def get_app_path(hwnd) -> Optional[str]:
    """Get application path given hwnd."""
    path = None

    _, pid = win32process.GetWindowThreadProcessId(hwnd)
    process = win32api.OpenProcess(
        0x0400, False, pid
    )  # PROCESS_QUERY_INFORMATION = 0x0400

    try:
        path = win32process.GetModuleFileNameEx(process, 0)
    finally:
        win32api.CloseHandle(process)

    return path


def get_app_name(hwnd) -> Optional[str]:
    """Get application filename given hwnd."""
    path = get_app_path(hwnd)

    if path is None:
        return None

    return os.path.basename(path)


def get_window_title(hwnd):
    return win32gui.GetWindowText(hwnd)


def _is_potential_url(text: str) -> bool:
    if not isinstance(text, str):
        return False

    text = text.strip()
    if not text or " " in text or "\\" in text:
        return False

    if text.startswith(("http://", "https://")):
        return True
    if text.startswith("www."):
        return True
    if "://" in text:
        return True

    return False


def _extract_domain(url: str) -> Optional[str]:
    if not isinstance(url, str):
        return None

    try:
        url = url.strip()
        if not url:
            return None

        if "://" not in url and url.startswith("www."):
            url = "https://" + url

        parsed = urllib.parse.urlparse(url)
        netloc = parsed.netloc or parsed.path
        if not netloc:
            return None
        netloc = netloc.split("/")[0]
        if netloc.startswith("www."):
            netloc = netloc[4:]
        return netloc
    except Exception:
        return None


def _get_uia_constant(uia, name: str):
    try:
        return getattr(uia, name)
    except Exception:
        pass

    try:
        import comtypes.client
        from comtypes.gen import UIAutomationClient
        return getattr(UIAutomationClient, name)
    except Exception:
        return None


def _get_element_value(element, uia):
    value_pattern_id = _get_uia_constant(uia, "UIA_ValuePatternId")
    if value_pattern_id is not None:
        try:
            pattern = element.GetCurrentPattern(value_pattern_id)
            value = pattern.CurrentValue
            if isinstance(value, str) and value.strip():
                return value
        except Exception:
            pass

    value_value_property_id = _get_uia_constant(uia, "UIA_ValueValuePropertyId")
    if value_value_property_id is not None:
        try:
            value = element.GetCurrentPropertyValue(value_value_property_id)
            if isinstance(value, str) and value.strip():
                return value
        except Exception:
            pass

    text_pattern_id = _get_uia_constant(uia, "UIA_TextPatternId")
    if text_pattern_id is not None:
        try:
            text_pattern = element.GetCurrentPattern(text_pattern_id)
            text_range = text_pattern.DocumentRange
            value = text_range.GetText(-1)
            if isinstance(value, str) and value.strip():
                return value
        except Exception:
            pass

    return None


def _find_browser_url_from_window(root, uia):
    control_type_property_id = _get_uia_constant(uia, "UIA_ControlTypePropertyId")
    edit_control_type_id = _get_uia_constant(uia, "UIA_EditControlTypeId")
    tree_scope_subtree = _get_uia_constant(uia, "TreeScope_Subtree")

    if control_type_property_id is not None and edit_control_type_id is not None and tree_scope_subtree is not None:
        try:
            edit_condition = uia.CreatePropertyCondition(
                control_type_property_id, edit_control_type_id
            )
            elements = root.FindAll(tree_scope_subtree, edit_condition)
        except Exception:
            logger.debug("Failed to search edit controls for browser URL", exc_info=True)
            elements = None
    else:
        logger.debug("Unable to get UI Automation constants for edit control search")
        elements = None

    if elements is not None:
        for i in range(elements.Length):
            try:
                element = elements.GetElement(i)
            except Exception:
                continue

            value = _get_element_value(element, uia)
            if _is_potential_url(value):
                logger.debug("Found browser URL from edit control value: %s", value)
                return value.strip()

            name = element.CurrentName
            if _is_potential_url(name):
                logger.debug("Found browser URL from edit control name: %s", name)
                return name.strip()

    try:
        true_condition = uia.CreateTrueCondition()
        if tree_scope_subtree is None:
            tree_scope_subtree = _get_uia_constant(uia, "TreeScope_Subtree")
        elements = root.FindAll(tree_scope_subtree, true_condition)
    except Exception:
        logger.debug("Failed to search all elements for browser URL", exc_info=True)
        return None

    for i in range(elements.Length):
        try:
            element = elements.GetElement(i)
        except Exception:
            continue

        value = _get_element_value(element, uia)
        if _is_potential_url(value):
            logger.debug("Found browser URL from subtree value: %s", value)
            return value.strip()

        name = element.CurrentName
        if _is_potential_url(name):
            logger.debug("Found browser URL from subtree name: %s", name)
            return name.strip()

    return None

    return None


def _create_uia():
    tried = []
    progids = [
        "UIAutomationClient.CUIAutomation8",
        "UIAutomationClient.CUIAutomation",
        "UIAutomationClient.CUIAutomation9",
        "UIAutomationClient.CUIAutomation10",
        "UIAutomationClient.CUIAutomation7",
        "UIAutomationClient.CUIAutomation6",
        "CUIAutomation8",
        "CUIAutomation",
    ]

    try:
        import comtypes.client
        from comtypes import GUID

        logger.debug("Attempting UI Automation initialization with comtypes IUIAutomation")
        comtypes.client.GetModule("C:/Windows/System32/uiautomationcore.dll")
        from comtypes.gen import UIAutomationClient

        uia = comtypes.client.CreateObject(
            GUID("{FF48DBA4-60EF-4201-AA87-54103EEF594E}"),
            interface=UIAutomationClient.IUIAutomation,
        )
        logger.debug("UI Automation initialized with comtypes IUIAutomation")
        return uia
    except Exception as exc:
        logger.debug("comtypes CreateObject UI Automation fallback failed: %s", exc, exc_info=True)
        tried.append(("comtypes.CreateObject", exc))

    for progid in progids:
        try:
            import win32com.client

            logger.debug("Attempting UI Automation initialization with ProgID %s", progid)
            uia = win32com.client.Dispatch(progid)
            logger.debug("UI Automation initialized with ProgID %s", progid)
            return uia
        except Exception as exc:
            logger.debug("UI Automation ProgID %s failed: %s", progid, exc)
            tried.append((progid, exc))

    try:
        import pythoncom
        import win32com.client

        clsid = pythoncom.MakeIID("{FF48DBA4-60EF-4201-AA87-54103EEF594E}")
        logger.debug("Attempting UI Automation initialization with CLSID %s", clsid)
        com_obj = pythoncom.CoCreateInstance(
            clsid,
            None,
            pythoncom.CLSCTX_INPROC_SERVER,
            pythoncom.IID_IDispatch,
        )
        uia = win32com.client.Dispatch(com_obj)
        logger.debug("UI Automation initialized with CLSID %s", clsid)
        return uia
    except Exception as exc:
        logger.debug("pythoncom.CoCreateInstance UI Automation fallback failed: %s", exc, exc_info=True)
        tried.append(("pythoncom.CoCreateInstance", exc))

    logger.debug("All UI Automation initialization attempts failed: %s", tried)
    return None


def _get_browser_url(hwnd, app_name):
    if app_name is None:
        logger.debug("Active window has no application name, skipping browser URL extraction")
        return None

    browser_names = {
        "chrome.exe",
        "msedge.exe",
        "brave.exe",
        "chromium.exe",
        "opera.exe",
        "vivaldi.exe",
        "firefox.exe",
    }
    app_name_lower = app_name.lower()
    logger.debug("Active browser process: %s", app_name_lower)
    if app_name_lower not in browser_names:
        logger.debug("Application not recognized as supported browser: %s", app_name_lower)
        return None

    uia = _create_uia()
    if uia is None:
        logger.debug("Unable to initialize UI Automation for browser URL extraction")
        return None

    try:
        root = uia.ElementFromHandle(hwnd)
    except Exception:
        logger.debug("Failed to obtain UI Automation root element for hwnd %s", hwnd, exc_info=True)
        return None

    url = _find_browser_url_from_window(root, uia)
    if url:
        url = url.strip()
        if not url.startswith("http") and url.startswith("www."):
            url = "https://" + url
        logger.debug("Browser URL extraction result: %s", url)
    else:
        logger.debug("No browser URL found for supported browser %s", app_name_lower)
    return url


def get_browser_url(hwnd, app_name):
    return _get_browser_url(hwnd, app_name)


def get_browser_domain(url: str) -> Optional[str]:
    return _extract_domain(url)


def get_active_window_handle():
    hwnd = win32gui.GetForegroundWindow()
    return hwnd


# WMI-version, used as fallback if win32gui/win32process/win32api fails (such as for "run as admin" processes)

c = wmi.WMI()

"""
Much of this derived from: http://stackoverflow.com/a/14973422/965332
"""


def get_app_name_wmi(hwnd) -> Optional[str]:
    """Get application filename given hwnd."""
    name = None
    _, pid = win32process.GetWindowThreadProcessId(hwnd)
    for p in c.query("SELECT Name FROM Win32_Process WHERE ProcessId = %s" % str(pid)):
        name = p.Name
        break
    return name


def get_app_path_wmi(hwnd) -> Optional[str]:
    """Get application path given hwnd."""
    path = None

    _, pid = win32process.GetWindowThreadProcessId(hwnd)
    for p in c.query(
        "SELECT ExecutablePath FROM Win32_Process WHERE ProcessId = %s" % str(pid)
    ):
        path = p.ExecutablePath
        break

    return path


if __name__ == "__main__":
    while True:
        hwnd = get_active_window_handle()
        print("Title:", get_window_title(hwnd))
        print("App:        ", get_app_name(hwnd))
        print("App (wmi):  ", get_app_name_wmi(hwnd))
        print("Path:       ", get_app_path(hwnd))
        print("Path (wmi): ", get_app_path_wmi(hwnd))

        time.sleep(1.0)
