"""VNote local ASR sidecar."""

from __future__ import annotations

import sys

__version__ = "0.1.0"


def ensure_utf8_stdio() -> None:
    """Force UTF-8 on stdout/stderr.

    On Windows with a legacy code page (e.g. cp1252), Python raises UnicodeEncodeError
    when log lines contain Vietnamese characters and stdout is piped to the installer.
    """
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (ValueError, OSError):
                pass


ensure_utf8_stdio()
