"""Persistent device UUID for this machine.

Survives agent restarts. Stored under the SterlingsWorks state directory so it stays
with the user profile (not the DMG bundle).
"""

from __future__ import annotations

import logging
import uuid
from pathlib import Path

from .config import state_dir

logger = logging.getLogger(__name__)

DEVICE_ID_FILE_NAME = "device-id.txt"


def device_id_path(data_dir: Path | None = None) -> Path:
    return (data_dir or state_dir()) / DEVICE_ID_FILE_NAME


def load_or_create_device_id(data_dir: Path | None = None) -> str:
    path = device_id_path(data_dir)
    try:
        existing = path.read_text(encoding="utf-8").strip()
        if existing:
            # Accept any non-empty id already written; prefer UUID shape when creating.
            return existing
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("Cannot read device id file %s: %s", path, exc)

    value = str(uuid.uuid4())
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(value + "\n", encoding="utf-8")
    except OSError as exc:
        logger.warning("Cannot persist device id to %s: %s", path, exc)
    return value
