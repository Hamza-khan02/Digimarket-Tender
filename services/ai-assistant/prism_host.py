"""PRISM launcher for the DGMarket AI assistant (FastAPI) - started and supervised by the PRISM API.

* binds to 127.0.0.1 only (``ASSISTANT_PORT``, default 8100); the PRISM API is the only client and
  authenticates with the per-start ``APP_ACCESS_TOKEN`` it generated;
* removes the interactive docs routes (/docs, /redoc, /openapi.json), which the app serves
  without the access token;
* exits as soon as the PRISM API process is gone (``prism_watchdog``), so the sidecar never
  outlives it - a crash, a ``node --watch`` restart or a closed terminal.
"""
from __future__ import annotations

import os

from prism_watchdog import watch_parent


def main() -> None:
    watch_parent()

    import uvicorn

    from app.main import app

    hidden = {"/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"}
    app.router.routes = [r for r in app.router.routes if getattr(r, "path", None) not in hidden]

    port = int(os.environ.get("ASSISTANT_PORT", "8100"))
    uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning",
                                  access_log=False, timeout_graceful_shutdown=5)).run()


if __name__ == "__main__":
    main()
