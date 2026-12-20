"""Every outbound connection the sidecar opens has a deadline.

A call without one hangs until the OS gives up and holds the I/O lock, the poll loop or a shared
executor thread with it (docs/agent/network-resilience.md). This is a static guard over the sidecar
sources, not a behaviour test: it checks the call sites, so a new connection cannot land without a
timeout argument or an enclosing asyncio.wait_for.
"""

from __future__ import annotations

import ast
from pathlib import Path

SIDECAR_ROOT = Path(__file__).resolve().parent.parent
_SKIP_DIRS = {"tests", "build", "dist", "__pycache__", "venv"}

# Call name (last attribute) -> keyword that bounds it.
_TIMEOUT_KEYWORD = {
    "urlopen": "timeout",
    "create_connection": "timeout",
    "AsyncModbusTcpClient": "timeout",
    "AsyncModbusUdpClient": "timeout",
    "AsyncModbusSerialClient": "timeout",
    "ModbusTcpClient": "timeout",
    "ModbusUdpClient": "timeout",
    "ModbusSerialClient": "timeout",
}
_WEBSOCKET_CONNECT_KEYWORD = "open_timeout"
_HTTP_CLIENT_MODULES = {"requests", "httpx"}
_HTTP_METHODS = {"get", "post", "put", "patch", "delete", "head", "request"}
# asyncio.open_connection has no timeout argument; it must sit directly inside asyncio.wait_for.
_NEEDS_WAIT_FOR = {"open_connection"}


def _call_name(call: ast.Call) -> tuple[str | None, str | None]:
    func = call.func
    if isinstance(func, ast.Attribute):
        owner = func.value.id if isinstance(func.value, ast.Name) else None
        return owner, func.attr
    if isinstance(func, ast.Name):
        return None, func.id
    return None, None


def _has_keyword(call: ast.Call, name: str) -> bool:
    return any(keyword.arg == name for keyword in call.keywords)


def find_unbounded_calls(source: str, filename: str = "<source>") -> list[str]:
    tree = ast.parse(source, filename=filename)
    parents: dict[ast.AST, ast.AST] = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parents[child] = node

    problems: list[str] = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        owner, name = _call_name(node)
        if name is None:
            continue
        where = f"{filename}:{node.lineno} {owner + '.' if owner else ''}{name}()"

        if name in _TIMEOUT_KEYWORD:
            bounded = _has_keyword(node, _TIMEOUT_KEYWORD[name])
            if name == "create_connection" and len(node.args) >= 2:
                bounded = True
            if not bounded:
                problems.append(f"{where} needs {_TIMEOUT_KEYWORD[name]}=")
        elif name == "connect" and owner == "websockets":
            if not _has_keyword(node, _WEBSOCKET_CONNECT_KEYWORD):
                problems.append(f"{where} needs {_WEBSOCKET_CONNECT_KEYWORD}=")
        elif owner in _HTTP_CLIENT_MODULES and name in _HTTP_METHODS:
            if not _has_keyword(node, "timeout"):
                problems.append(f"{where} needs timeout=")
        elif name in _NEEDS_WAIT_FOR:
            parent = parents.get(node)
            if not (isinstance(parent, ast.Call) and _call_name(parent)[1] == "wait_for"):
                problems.append(f"{where} must be wrapped directly in asyncio.wait_for")
    return problems


def _sidecar_sources() -> list[Path]:
    return [
        path
        for path in sorted(SIDECAR_ROOT.rglob("*.py"))
        if not any(part in _SKIP_DIRS or part.startswith(".") for part in path.relative_to(SIDECAR_ROOT).parts[:-1])
    ]


def test_sidecar_sources_are_scanned():
    names = {path.name for path in _sidecar_sources()}
    assert {"manager.py", "slack_notify.py", "modbus.py", "probat_ws.py"} <= names


def test_every_outbound_connection_has_a_deadline():
    problems: list[str] = []
    for path in _sidecar_sources():
        rel = path.relative_to(SIDECAR_ROOT).as_posix()
        problems += find_unbounded_calls(path.read_text(encoding="utf-8"), rel)
    assert problems == [], "Unbounded network calls:\n" + "\n".join(problems)


def test_guard_flags_unbounded_calls():
    source = """
import asyncio, socket, urllib.request, websockets, requests
urllib.request.urlopen(req)
socket.create_connection((host, port))
websockets.connect(url)
requests.get(url)
async def f():
    await asyncio.open_connection(host, port)
"""
    problems = find_unbounded_calls(source)
    assert len(problems) == 5, problems


def test_guard_accepts_bounded_calls():
    source = """
import asyncio, socket, urllib.request, websockets, requests
urllib.request.urlopen(req, timeout=5)
socket.create_connection((host, port), timeout=1)
socket.create_connection((host, port), 1)
websockets.connect(url, open_timeout=6)
requests.get(url, timeout=3)
async def f():
    await asyncio.wait_for(asyncio.open_connection(host, port), 5)
"""
    assert find_unbounded_calls(source) == []
