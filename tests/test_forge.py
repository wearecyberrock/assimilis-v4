"""Tests for Tool / MCP Forge and External Harness Slots (carmic-v2, assimilis-design)."""
from __future__ import annotations

from starlette.testclient import TestClient

from server.app import create_app
from server.state import State


def _rpc(client: TestClient, method: str, params: dict | None = None, req_id: int = 1) -> dict:
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": req_id, "method": method, "params": params or {}})
    assert r.status_code == 200, r.text
    return r.json()


def test_forge_scaffold_hot_mount_and_call_mcp_tool(data_dir):
    with TestClient(create_app(State())) as c:
        # 1. Pre-wired harness slots exist out of the box
        harnesses = {h["id"]: h for h in c.get("/api/forge/harnesses").json()["harnesses"]}
        assert "carmic-v2" in harnesses and "assimilis-design" in harnesses
        assert harnesses["carmic-v2"]["canvas_kind"] == "external"
        assert harnesses["assimilis-design"]["canvas_kind"] == "grid"

        # 2. Scaffold a real working MCP server via MCP tool `forge_create_mcp` (no restart!)
        created = _rpc(c, "tools/call", {
            "name": "forge_create_mcp",
            "arguments": {
                "id": "math-box",
                "description": "Test math MCP server",
                "tools": [{
                    "name": "add_numbers",
                    "description": "Add two numbers a and b",
                    "inputSchema": {"type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}}, "required": ["a", "b"]},
                    "body": "return {'sum': float(args['a']) + float(args['b'])}",
                }],
            },
        })["result"]
        assert not created["isError"], created
        entry = created["structuredContent"]
        assert entry["id"] == "math-box"
        assert "math_box_add_numbers" in entry["mounted_tools"]
        assert (data_dir / "forge" / "mcp" / "math-box" / "server.py").is_file()

        # 3. Newly forged tool appears immediately in tools/list and executes live over POST /mcp
        tool_names = {t["name"] for t in _rpc(c, "tools/list")["result"]["tools"]}
        assert {"forge_create_mcp", "forge_list", "forge_register_harness", "math_box_add_numbers"}.issubset(tool_names)

        call_res = _rpc(c, "tools/call", {"name": "math_box_add_numbers", "arguments": {"a": 19, "b": 23}})["result"]
        assert not call_res["isError"], call_res
        assert call_res["structuredContent"] == {"sum": 42.0}

        # 4. forge_list reflects the forged server and mounted tool
        listed = _rpc(c, "tools/call", {"name": "forge_list"})["result"]["structuredContent"]
        assert any(i["id"] == "math-box" for i in listed["items"])
        assert "math_box_add_numbers" in listed["mounted_tools"]

        # 5. Fresh State on the same data_dir automatically re-mounts forged tools
        with TestClient(create_app(State())) as c2:
            call2 = _rpc(c2, "tools/call", {"name": "math_box_add_numbers", "arguments": {"a": 5, "b": 7}})["result"]
            assert not call2["isError"] and call2["structuredContent"] == {"sum": 12.0}

        # 6. Deleting the forged item unmounts its tools
        assert c.delete("/api/forge/math-box").status_code == 200
        assert "math_box_add_numbers" not in {t["name"] for t in _rpc(c, "tools/list")["result"]["tools"]}


def test_forge_cli_canvas_and_harness_slots(data_dir, tmp_path):
    with TestClient(create_app(State())) as c:
        # CLI scaffold + hot-mount + call
        r_cli = c.post("/api/forge/cli", json={"id": "greeter", "description": "Echo CLI"})
        assert r_cli.status_code == 201, r_cli.text
        cli_out = _rpc(c, "tools/call", {"name": "cli_greeter", "arguments": {"args": ["hello"]}})["result"]["structuredContent"]
        assert cli_out["ok"] and "hello" in cli_out["stdout"]

        # Custom Canvas Object scaffold -> projects onto World canvas
        r_can = c.post("/api/forge/canvas", json={"id": "kpi-card", "title": "KPI Card", "html": "<div>42%</div>"})
        assert r_can.status_code == 201, r_can.text
        cid = r_can.json()["canvas_id"]
        assert c.get(f"/api/world/canvas/objects/{cid}").json()["props"]["html"] == "<div>42%</div>"

        # Point pre-wired `assimilis-design` slot at a local folder with an auto-detected mcp/server.py
        design_dir = tmp_path / "assimilis-design-local"
        (design_dir / "mcp").mkdir(parents=True)
        (design_dir / "mcp" / "server.py").write_text(
            "import json, sys\n"
            "for line in sys.stdin:\n"
            "    m = json.loads(line)\n"
            "    if 'id' not in m: continue\n"
            "    meth = m['method']\n"
            "    if meth == 'initialize': res = {'protocolVersion': '2024-11-05', 'capabilities': {'tools': {}}, 'serverInfo': {'name': 'assimilis-design', 'version': '1.0'}}\n"
            "    elif meth == 'tools/list': res = {'tools': [{'name': 'generate_grid', 'description': 'Generate design variants', 'inputSchema': {'type': 'object', 'properties': {'brief': {'type': 'string'}}}}]}\n"
            "    elif meth == 'tools/call': res = {'content': [{'type': 'text', 'text': json.dumps({'variants': ['v1', 'v2'], 'brief': m['params']['arguments'].get('brief', '')})}], 'isError': False}\n"
            "    else: res = {}\n"
            "    sys.stdout.write(json.dumps({'jsonrpc': '2.0', 'id': m['id'], 'result': res}) + '\\n')\n"
            "    sys.stdout.flush()\n",
            "utf-8",
        )

        reg = _rpc(c, "tools/call", {
            "name": "forge_register_harness",
            "arguments": {"id": "assimilis-design", "path": str(design_dir)},
        })["result"]
        assert not reg["isError"], reg
        slot = reg["structuredContent"]
        assert slot["enabled"] and "assimilis_design_generate_grid" in slot["mounted_tools"]
        assert slot["canvas_id"] == "harness-assimilis-design"

        # Projected onto World canvas as a Grid object
        world_obj = c.get("/api/world/canvas/objects/harness-assimilis-design").json()
        assert world_obj["kind"] == "grid" and len(world_obj["props"]["items"]) == 1

        # Calling the hot-mounted harness tool works live
        gen = _rpc(c, "tools/call", {
            "name": "assimilis_design_generate_grid",
            "arguments": {"brief": "minimalist dark hero"},
        })["result"]
        assert not gen["isError"] and gen["structuredContent"]["variants"] == ["v1", "v2"]

        # Validation rejects unsafe IDs and syntax errors
        assert c.post("/api/forge/mcp", json={"id": "../escape"}).status_code == 400
        assert c.post("/api/forge/mcp", json={"id": "bad-py", "code": "def broken(:"}).status_code == 400
