"""Assimilis from the command line: the same tools as the MCP server.

    ./start.sh --cli tools                         list the tools
    ./start.sh --cli memory_recall query="deploy branch"
    ./start.sh --cli canvas_create_grid '{"title": "Logos", "count": 100}'
    ./start.sh --cli hermes_run prompt="Summarise today's spend"

Arguments are one JSON object or key=value pairs (values that parse as JSON, like 100 or true, are used as such).
Talks to the running server (ASSIMILIS_URL) or, if none answers, an in-process Assimilis on ./data."""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
_spec = importlib.util.spec_from_file_location("assimilis_mcp_server", ROOT / "mcp" / "server.py")
srv = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(srv)


def parse(args: list[str]) -> dict:
    if len(args) == 1 and args[0].lstrip().startswith("{"):
        return json.loads(args[0])
    out = {}
    for a in args:
        k, sep, v = a.partition("=")
        if not sep:
            raise SystemExit(f"expected key=value, got {a!r}")
        try:
            out[k] = json.loads(v)
        except ValueError:
            out[k] = v
    return out


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(__doc__.strip())
        return 0
    if argv[0] == "tools":
        for t in srv.tools.describe():
            print(f"{t['name']:22} {t['description']}")
        return 0
    try:
        out = srv.tools.run(srv.connect(), argv[0], parse(argv[1:]))
    except KeyError as e:
        print(e.args[0], file=sys.stderr)
        return 2
    print(json.dumps(out, indent=2, default=str))
    return 1 if isinstance(out, dict) and out.get("status", 200) >= 400 else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
