"""Separation engine abstraction.

The rest of the application depends only on the ``SeparationEngine`` Protocol and
the small value types here — never on Demucs CLI details. This is the seam that
lets another separation model or provider be added later (spec §8, "Modular").
"""

from __future__ import annotations

import os
import signal
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

# A progress callback receives a coarse stage id and a human-readable message.
ProgressCallback = Callable[[str, str], None]


class SeparationCancelled(Exception):
    """Raised by an engine when a cancellation token is tripped mid-run."""


class SeparationError(Exception):
    """A separation failed for a reason worth surfacing to the user."""


@dataclass
class SeparationResult:
    """What an engine returns: the stem files it wrote, keyed by stem type."""

    stem_paths: dict[str, str]


class CancellationToken:
    """Cooperative cancellation shared between the job worker and the engine.

    The engine binds its child process so ``cancel()`` can terminate the whole
    process group, then trips the flag so any post-process work bails out too.
    """

    def __init__(self) -> None:
        self._event = threading.Event()
        self._pid: int | None = None
        self._lock = threading.Lock()

    def bind_process(self, pid: int) -> None:
        with self._lock:
            self._pid = pid

    def unbind_process(self) -> None:
        with self._lock:
            self._pid = None

    def cancel(self, kill_after: float = 5.0) -> None:
        """Trip the flag and take down the bound process group.

        Sends SIGTERM immediately, then escalates to SIGKILL after ``kill_after``
        seconds if the group is still alive — so a wedged Demucs can't linger.
        """
        self._event.set()
        with self._lock:
            pid = self._pid
        if pid is None:
            return
        _signal_process_group(pid, signal.SIGTERM)
        timer = threading.Timer(kill_after, _signal_process_group, args=(pid, signal.SIGKILL))
        timer.daemon = True
        timer.start()

    def is_cancelled(self) -> bool:
        return self._event.is_set()

    def raise_if_cancelled(self) -> None:
        if self._event.is_set():
            raise SeparationCancelled()


class SeparationEngine(Protocol):
    def separate(
        self,
        input_path: str,
        output_directory: str,
        mode: str,
        progress_callback: ProgressCallback,
        cancellation_token: CancellationToken,
        log_path: str | None = None,
    ) -> SeparationResult:
        """Separate ``input_path`` into stems written under ``output_directory``.

        ``mode`` is a SeparationMode value ("two_stem" | "four_stem"). Implementations
        must call ``progress_callback(stage, message)`` as they advance and check
        ``cancellation_token`` so cancellation is responsive. On success, returns a
        SeparationResult mapping stem type -> written file path.
        """
        ...


def _signal_process_group(pid: int, sig: int) -> None:
    """Best-effort signal to the child's process group.

    The engine starts the child with ``start_new_session=True`` so it leads its
    own process group; signalling the group takes down any grandchildren too.
    """
    try:
        os.killpg(os.getpgid(pid), sig)
    except (ProcessLookupError, PermissionError):
        pass
