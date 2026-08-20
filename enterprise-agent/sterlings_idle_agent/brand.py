"""Optional Sterlings Watch brand marker shipped only in the branded DMG.

Absent for the classic ActivityWatch.dmg path — status menu and quit policy stay
unchanged there. Present when make-sterlings-watch-dmg.sh writes
assets/brand.json into the bundled agent.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_AGENT_ROOT = Path(__file__).resolve().parent.parent
_BRAND_PATH = _AGENT_ROOT / "assets" / "brand.json"

_cached: Optional[Dict[str, Any]] = None
_loaded = False


def load_brand() -> Optional[Dict[str, Any]]:
    global _cached, _loaded
    if _loaded:
        return _cached
    _loaded = True
    if not _BRAND_PATH.is_file():
        _cached = None
        return None
    try:
        raw = json.loads(_BRAND_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("Cannot read brand file %s: %s", _BRAND_PATH, exc)
        _cached = None
        return None
    if not isinstance(raw, dict):
        _cached = None
        return None
    _cached = raw
    return _cached


def product_name() -> str:
    brand = load_brand()
    if brand and isinstance(brand.get("name"), str) and brand["name"].strip():
        return brand["name"].strip()
    return "Sterlings Works"


def always_allow_quit() -> bool:
    brand = load_brand()
    return bool(brand and brand.get("alwaysQuit"))
