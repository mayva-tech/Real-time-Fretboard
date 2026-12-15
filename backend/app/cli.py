"""Command line helpers:  python -m app.cli models list|download|delete [id]  ·  python -m app.cli devices"""
from __future__ import annotations

import argparse
import json
import sys
import time

from .config import Settings
from .services.device_manager import as_dicts, list_devices
from .services.model_manager import ModelManager


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("models")
    m.add_argument("action", choices=["list", "download", "delete"])
    m.add_argument("model", nargs="?", default="htdemucs_6s")
    sub.add_parser("devices")
    a = p.parse_args(argv)
    s = Settings.from_env()
    if a.cmd == "devices":
        print(json.dumps(as_dicts(list_devices()), indent=1))
        return 0
    mm = ModelManager(s.models_dir)
    if a.action == "list":
        for x in mm.status():
            print(f"{x['id']:14} installed={x['installed']}  license={x['license']}  stems={','.join(x['stems'])}")
        print(f"models folder: {mm.dir}")
        return 0
    if a.action == "delete":
        mm.delete(a.model)
        print(f"deleted {a.model}")
        return 0
    spec = mm.spec(a.model)
    print(f"Downloading {a.model} from {spec.url}")
    print(f"Licence: {spec.license}. See {spec.license_url}")
    st = mm.start_download(a.model)
    while st.status == "downloading":
        tot = f"/{st.total / 1e6:.1f}" if st.total else ""
        print(f"\r  {st.received / 1e6:.1f}{tot} MB", end="", flush=True)
        time.sleep(0.5)
    print()
    if st.status != "done":
        print(f"Download failed: {st.error}", file=sys.stderr)
        return 1
    print(f"OK, verified and saved to {mm.path(a.model)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
