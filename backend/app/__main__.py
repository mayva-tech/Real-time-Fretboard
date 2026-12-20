from __future__ import annotations

import os
import sys

import uvicorn

from .config import Settings, is_public_bind
from .main import create_app


def main() -> None:
    s = Settings.from_env()
    if is_public_bind(s.host):
        print(f"WARNING: binding to {s.host} exposes the backend to your network. "
              "Only do this on a network you trust. Pairing is disabled; paste the token printed below.",
              file=sys.stderr)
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
