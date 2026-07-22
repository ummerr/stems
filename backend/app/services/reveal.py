"""Reveal a folder in the OS file manager.

Only paths *inside the app data directory* may be revealed, and the target must
exist — so a caller can never coax the backend into opening an arbitrary
location. Uses an argument array (no shell) with the platform opener.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from app.core.config import get_settings
from app.core.logging_config import get_logger

logger = get_logger(__name__)


class RevealError(Exception):
    pass


def reveal_path(path: Path) -> None:
    data_root = get_settings().data_dir.resolve()
    target = path.resolve()
    if data_root != target and data_root not in target.parents:
        raise RevealError("Refusing to reveal a path outside the app data directory.")
    if not target.exists():
        raise RevealError("That folder no longer exists.")

    if sys.platform == "darwin":
        cmd = ["open", str(target)]
    elif sys.platform.startswith("win"):
        cmd = ["explorer", str(target)]
    else:
        cmd = ["xdg-open", str(target)]

    try:
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except FileNotFoundError as exc:
        raise RevealError("No file manager available to reveal the folder.") from exc
