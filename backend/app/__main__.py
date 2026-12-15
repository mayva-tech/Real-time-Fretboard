from __future__ import annotations

import ipaddress
import os
import sys

import uvicorn

from .config import Settings
from .main import create_app


def main() -> None:
    s = Settings.from_env()
    try:
        public = not ipaddress.ip_address(s.host).is_loopback
    except ValueError:
        public = s.host not in ("localhost",)
    if public:
        print(f"WARNING: binding to {s.host} exposes the backend to your network. "
              "Only do this on a network you trust.", file=sys.stderr)
    s.data_dir.mkdir(parents=True, exist_ok=True)
    tok = s.data_dir / "token"
    tok.write_text(s.token)
    try:
        os.chmod(tok, 0o600)
    except OSError:
        pass
    print(f"Fretboard Live AI backend on http://{s.host}:{s.port}  (data: {s.data_dir})")
    print(f"Session token (also in {tok}): {s.token}")
    uvicorn.run(create_app(s), host=s.host, port=s.port, log_level="info")


if __name__ == "__main__":
    main()
