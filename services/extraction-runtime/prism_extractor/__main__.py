"""Command line of the PRISM Extraction Runtime (spawned by the PRISM API).

    python -m prism_extractor extract  --spec run.json      # streams record events (JSONL)
    python -m prism_extractor validate < payload.json       # revalidate one record
    python -m prism_extractor compose  < payload.json       # build a manual tender
    python -m prism_extractor inspect  --file doc.pdf       # candidates with evidence
    python -m prism_extractor profiles                      # source catalog
    python -m prism_extractor health                        # runtime/engine health
"""
from __future__ import annotations

import argparse
import logging
import sys
import traceback

from .wire_protocol import Channel, read_stdin_json


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="prism_extractor", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("extract").add_argument("--spec", required=True)
    sub.add_parser("validate")
    sub.add_parser("compose")
    sub.add_parser("inspect").add_argument("--file", required=True)
    sub.add_parser("profiles")
    sub.add_parser("health")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, stream=sys.stderr, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    channel = Channel()
    try:
        if args.command == "extract":
            from .runtime import ExtractionRuntime, RunSpec

            channel.listen_for_cancel()
            return ExtractionRuntime(RunSpec.load(args.spec), channel).run()
        if args.command == "validate":
            from .record_services import validate

            channel.emit("result", **validate(read_stdin_json()))
        elif args.command == "compose":
            from .record_services import compose

            channel.emit("result", **compose(read_stdin_json()))
        elif args.command == "inspect":
            from .document_inspector import inspect

            channel.emit("result", **inspect(args.file))
        elif args.command == "profiles":
            from .catalog import profiles

            channel.emit("result", **profiles())
        elif args.command == "health":
            from .catalog import health

            channel.emit("result", **health())
        return 0
    except Exception as exc:
        traceback.print_exc(file=sys.stderr)
        channel.emit("fatal", error=f"{type(exc).__name__}: {exc}"[:2000])
        return 2


if __name__ == "__main__":
    sys.exit(main())
