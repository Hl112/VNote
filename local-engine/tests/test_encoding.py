"""Regression tests for Windows legacy-code-page stdout/stderr crashes.

The installer pipes the model downloader's stdout/stderr. On Windows with cp1252 (or any
ASCII-only stream), printing Vietnamese log lines used to raise UnicodeEncodeError
('charmap' codec can't encode character 'Đ'), failing the install. Importing the package
must force UTF-8 on both streams.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _run(code: str, extra_env: dict[str, str], *args: str) -> subprocess.CompletedProcess[bytes]:
    env = os.environ.copy()
    env.update(extra_env)
    env["PYTHONPATH"] = str(ROOT)
    return subprocess.run(
        [sys.executable, "-c", code, *args],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        timeout=60,
    )


def test_package_import_forces_utf8_on_ascii_stdio() -> None:
    code = (
        "import sys\n"
        "import vnote_local.models as m\n"
        "print('[vnote-local] Đang tải model org/model…')\n"
        "print('[vnote-local] Lỗi tải model: Đã tải → xong', file=sys.stderr)\n"
    )
    res = _run(code, {"PYTHONIOENCODING": "ascii", "PYTHONUTF8": "0"})
    assert res.returncode == 0, res.stderr.decode("utf-8", "replace")
    assert "Đang tải model org/model" in res.stdout.decode("utf-8")
    assert "Lỗi tải model: Đã tải → xong" in res.stderr.decode("utf-8")


def test_models_cli_prints_vietnamese_when_piped_with_ascii_encoding(tmp_path: Path) -> None:
    code = (
        "import sys\n"
        "from vnote_local.models import main\n"
        "raise SystemExit(main(['--backend', 'faster-whisper', '--model', sys.argv[1]]))\n"
    )
    res = _run(code, {"PYTHONIOENCODING": "ascii", "PYTHONUTF8": "0"}, str(tmp_path))
    assert res.returncode == 0, res.stderr.decode("utf-8", "replace")
    assert "Dùng thư mục model local" in res.stdout.decode("utf-8")


def test_models_cli_reports_errors_as_utf8_when_piped(tmp_path: Path) -> None:
    code = (
        "import sys\n"
        "from vnote_local.models import main\n"
        "raise SystemExit(main(['--backend', 'faster-whisper', '--model', sys.argv[1]]))\n"
    )
    res = _run(code, {"PYTHONIOENCODING": "ascii", "PYTHONUTF8": "0"}, str(tmp_path / "not-a-repo"))
    assert res.returncode == 1
    err = res.stderr.decode("utf-8")
    assert "Model" in err
    assert "không phải repo Hugging Face hợp lệ" in err
