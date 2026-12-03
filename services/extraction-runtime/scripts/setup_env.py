"""Provision the PRISM Extraction Runtime virtual environment.

    py -3.12 scripts/setup_env.py --engine-home "C:\\path\\to\\DG Market Extraction"

1. Creates ``.venv`` next to this folder (Python 3.12, same as the engine).
2. Pins the runtime to the *exact* package versions of the engine's own venv
   (read with ``pip freeze``; the engine venv is only read, never changed).
   When the engine venv is missing, the committed ``requirements.txt`` is used.
3. Installs the runtime's own dev tools (pytest, ruff, pip-audit).
4. Writes a ``.pth`` file so ``import tender_extractor`` resolves to ``ENGINE_HOME/src``
   without ``pip install -e`` (which would write ``*.egg-info`` into the engine).
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import venv
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
VENV = HERE / ".venv"
REQUIREMENTS = HERE / "requirements.txt"
DEV_TOOLS = ["pytest==9.2.0", "ruff>=0.8", "pip-audit>=2.7", "xlwt==1.3.0"]


def venv_python(folder: Path) -> Path:
    return folder / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def run(cmd: list[str]) -> str:
    print("$", " ".join(str(c) for c in cmd))
    return subprocess.run(cmd, check=True, capture_output=True, text=True).stdout


def engine_requirements(engine_home: Path) -> list[str] | None:
    engine_python = venv_python(engine_home / ".venv")
    if not engine_python.is_file():
        return None
    frozen = run([str(engine_python), "-I", "-B", "-m", "pip", "freeze"])
    pins = []
    for line in frozen.splitlines():
        line = line.strip()
        if not line or line.startswith(("#", "-e", "tender-extractor")):
            continue
        pins.append(line)
    return pins


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine-home", default=os.environ.get("ENGINE_HOME"))
    args = parser.parse_args()
    if not args.engine_home:
        parser.error("--engine-home (or ENGINE_HOME) is required")
    engine_home = Path(args.engine_home).resolve()
    if not (engine_home / "config" / "schema.json").is_file():
        parser.error(f"{engine_home} does not look like the engine (config/schema.json missing)")

    if not venv_python(VENV).is_file():
        print(f"creating {VENV}")
        venv.EnvBuilder(with_pip=True, upgrade_deps=False).create(VENV)
    python = str(venv_python(VENV))

    pins = engine_requirements(engine_home)
    if pins:
        REQUIREMENTS.write_text(
            "# Pinned to the engine's own venv by scripts/setup_env.py - do not edit by hand.\n"
            + "\n".join(pins) + "\n", encoding="utf-8")
        print(f"pinned {len(pins)} packages from the engine venv -> {REQUIREMENTS.name}")
    elif not REQUIREMENTS.is_file():
        print("engine venv not found and no requirements.txt committed", file=sys.stderr)
        return 1

    subprocess.run([python, "-m", "pip", "install", "--disable-pip-version-check", "-q",
                    "-r", str(REQUIREMENTS), *DEV_TOOLS], check=True)

    site = run([python, "-c", "import sysconfig; print(sysconfig.get_paths()['purelib'])"]).strip()
    pth = Path(site) / "dgmarket_engine.pth"
    pth.write_text(str(engine_home / "src") + "\n", encoding="utf-8")
    print(f"wrote {pth} -> {engine_home / 'src'}")

    probe = "import tender_extractor, prism_extractor; print('engine import ok:', tender_extractor.__file__)"
    check = subprocess.run(
        [python, "-B", "-c", probe],
        cwd=HERE, env={**os.environ, "TX_HOME": str(engine_home), "PYTHONDONTWRITEBYTECODE": "1"},
        capture_output=True, text=True)
    print(check.stdout.strip() or check.stderr.strip())
    return check.returncode


if __name__ == "__main__":
    sys.exit(main())
