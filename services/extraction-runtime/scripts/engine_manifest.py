"""Engine integrity manifest.

PRISM must never modify the DGMarket extraction engine. This script records a SHA-256
manifest of the engine's source, configuration, tests and packaging metadata, and later
verifies that nothing changed.

    python engine_manifest.py snapshot <ENGINE_HOME> <manifest.json>
    python engine_manifest.py verify   <ENGINE_HOME> <manifest.json>

It reads files only and imports nothing from the engine, so running it cannot create
``__pycache__`` folders inside the engine.
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

TRACKED = ("src", "config", "tests", "docs")
TRACKED_FILES = ("pyproject.toml", "README.md")
IGNORED_PARTS = {"__pycache__", ".pytest_cache"}
IGNORED_SUFFIXES = {".pyc"}


def _files(root: Path):
    for name in TRACKED_FILES:
        path = root / name
        if path.is_file():
            yield path
    for folder in TRACKED:
        base = root / folder
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file():
                continue
            if IGNORED_PARTS.intersection(path.relative_to(root).parts):
                continue
            if path.suffix in IGNORED_SUFFIXES or path.parent.name.endswith(".egg-info"):
                continue
            yield path


def build(root: Path) -> dict[str, str]:
    manifest = {}
    for path in _files(root):
        manifest[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return manifest


def main(argv: list[str]) -> int:
    if len(argv) != 4 or argv[1] not in {"snapshot", "verify"}:
        print(__doc__)
        return 2
    command, root, target = argv[1], Path(argv[2]).resolve(), Path(argv[3])
    current = build(root)
    if command == "snapshot":
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps({"engine_home": str(root), "files": current}, indent=1), encoding="utf-8")
        print(f"snapshot: {len(current)} files recorded -> {target}")
        return 0
    baseline = json.loads(target.read_text(encoding="utf-8"))["files"]
    changed = sorted(k for k in baseline.keys() & current.keys() if baseline[k] != current[k])
    added = sorted(current.keys() - baseline.keys())
    removed = sorted(baseline.keys() - current.keys())
    for label, items in (("changed", changed), ("added", added), ("removed", removed)):
        for item in items:
            print(f"{label}: {item}")
    if changed or added or removed:
        print(f"ENGINE MODIFIED: {len(changed)} changed, {len(added)} added, {len(removed)} removed")
        return 1
    print(f"engine unchanged: {len(current)} files verified")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
