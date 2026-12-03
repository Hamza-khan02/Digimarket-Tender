"""PRISM launcher for the LiteLLM Gateway (proxy) - started and supervised by the PRISM API.

Runs ``litellm --config ... --host 127.0.0.1 --port ...`` in this process and exits as soon as the
PRISM API process is gone (``prism_watchdog``), so the gateway never outlives it. Provider keys
reach this process only, through its environment.
"""
from __future__ import annotations

import sys

from prism_watchdog import watch_parent

if __name__ == "__main__":
    watch_parent()
    from litellm.proxy.proxy_cli import run_server

    run_server.main(args=sys.argv[1:], prog_name="litellm", standalone_mode=True)
