"""Integration test lengkap untuk engine-py (porting seluruh skenario Fase 1–6 + paritas schema)."""

from __future__ import annotations

import asyncio
import json
import os
import re
import sqlite3
import tempfile
import threading
from datetime import UTC
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Literal
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from alur_engine.app import create_app
from alur_engine.engine import notify
from alur_engine.events import EventBus
from alur_engine.knowledge import KnowledgeStore, chunk_markdown
from alur_engine.nodes import ModelTurnResult, providers, resolve
from alur_engine.scheduler import Scheduler
from alur_engine.schema import validate
from alur_engine.store import Store

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURES_DIR = REPO_ROOT / "engine" / "test" / "fixtures"
SCHEMA_PATH = REPO_ROOT / "schema" / "workflow.schema.json"


# ---------- Server HTTP lokal untuk target httpRequest & notifikasi ----------


class _TargetState:
    def __init__(self) -> None:
        self.flaky = 0
        self.bad = 0
        self.limit = 0


def _start_target_server() -> tuple[ThreadingHTTPServer, str, _TargetState]:
    state = _TargetState()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:
            parsed = urlsplit(self.path)
            qs = parse_qs(parsed.query)
            if parsed.path.startswith("/cuaca"):
                body = json.dumps({"kota": qs.get("kota", [None])[0], "suhu": 24}).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.end_headers()
                self.wfile.write(body)
            elif parsed.path == "/lambat":
                import time

                time.sleep(1.0)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"lambat")
            elif parsed.path.startswith("/echo-query"):
                flat = {k: v[0] for k, v in qs.items()}
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(flat).encode())
            elif parsed.path == "/flaky":
                code = 500 if state.flaky < 2 else 200
                state.flaky += 1
                self.send_response(code)
                self.end_headers()
                self.wfile.write(b"pulih" if code == 200 else b"sementara rusak")
            elif parsed.path == "/limit":
                code = 429 if state.limit < 2 else 200
                state.limit += 1
                self.send_response(code)
                self.end_headers()
                self.wfile.write(b"longgar" if code == 200 else b"terlalu banyak")
            elif parsed.path.startswith("/auth"):
                payload = {
                    "authorization": self.headers.get("authorization"),
                    "apiKey": self.headers.get("x-api-key"),
                }
                clean = {k: v for k, v in payload.items() if v is not None}
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(clean).encode())
            elif parsed.path == "/400":
                state.bad += 1
                self.send_response(400)
                self.end_headers()
                self.wfile.write(b"salah")
            elif parsed.path == "/articles":
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.end_headers()
                self.wfile.write(
                    json.dumps([{"title": "A", "content": "isi a"}, {"title": "B", "content": "isi b"}]).encode()
                )
            else:
                self.send_response(500)
                self.end_headers()
                self.wfile.write(b"rusak")

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    host, port = srv.server_address
    return srv, f"http://{host}:{port}", state


# ---------- Mock LanguageModel untuk test ----------


class _MockModel:
    def __init__(self, model_name: str) -> None:
        self.model_name = model_name
        self.calls = 0

    async def generate(
        self,
        *,
        messages: list[dict[str, Any]],
        system: str | None = None,
        output_mode: Literal["text", "json"] = "text",
        json_schema: dict[str, Any] | None = None,
        tools: list[dict[str, Any]] | None = None,
        max_retries: int | None = None,
        reasoning: str | None = None,
    ) -> ModelTurnResult:
        parts = self.model_name.split(":", 1)
        kind = parts[0]
        tool_name = parts[1] if len(parts) > 1 else ""

        if kind == "lambat":
            await asyncio.sleep(1.0)
        if kind == "gagal-sekali":
            if self.calls == 0:
                self.calls += 1
                retries = 2 if max_retries is None else max_retries
                if retries < 1:
                    raise RuntimeError("provider sementara gagal")
            self.calls += 1
        if kind == "gagal-kedua":
            idx = self.calls
            self.calls += 1
            if idx == 1:
                raise RuntimeError("provider gagal di Item kedua")

        if kind in ("agent", "agent-loop", "agent-q"):
            tool_msg = next((m for m in reversed(messages) if m["role"] == "tool"), None)
            if kind in ("agent", "agent-q") and tool_msg is not None:
                resp_json = json.dumps(tool_msg["content"], separators=(",", ":"), ensure_ascii=False)
                return ModelTurnResult(
                    text=f"jawaban({resp_json})",
                    finish_reason="stop",
                    input_tokens=1,
                    output_tokens=1,
                )
            tc_args = {"query": "Bandung"} if kind == "agent-q" else {"kota": "Bandung"}
            return ModelTurnResult(
                tool_calls=[{"id": f"c{len(messages)}", "name": tool_name, "args": tc_args}],
                finish_reason="tool-calls",
                input_tokens=1,
                output_tokens=1,
            )

        user_msg = next((m for m in messages if m["role"] == "user"), None)
        text_in = str(user_msg["content"]) if user_msg else ""
        if self.model_name == "json":
            return ModelTurnResult(
                text='{"sentiment":"positif"}',
                output={"sentiment": "positif"},
                finish_reason="stop",
                input_tokens=1,
                output_tokens=1,
            )
        return ModelTurnResult(
            text=f"ringkasan({text_in})",
            finish_reason="stop",
            input_tokens=1,
            output_tokens=1,
        )


@pytest.fixture
async def env_ctx():
    srv, base_url, hits = _start_target_server()
    providers["mock"] = lambda model, _k, _b: _MockModel(model)
    wf_dir = Path(tempfile.mkdtemp(prefix="alur-in-py-test-"))
    store = Store(workflows_dir=wf_dir, db_path=":memory:")
    app = create_app(store)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:5050") as client:
        for f in sorted(FIXTURES_DIR.glob("*.json")):
            res = await client.put(f"/workflows/{f.stem}", json=json.loads(f.read_text(encoding="utf-8")))
            assert res.status_code == 200, f"fixture {f.name}: {res.text}"
        yield {
            "client": client,
            "app": app,
            "store": store,
            "wf_dir": wf_dir,
            "base_url": base_url,
            "hits": hits,
        }
    providers.pop("mock", None)
    store.close()
    srv.shutdown()
    srv.server_close()


async def _put(client: httpx.AsyncClient, wf_id: str, wf: Any) -> httpx.Response:
    return await client.put(f"/workflows/{wf_id}", json=wf)


async def _run(client: httpx.AsyncClient, wf_id: str, body: Any = None) -> dict[str, Any]:
    if body is None:
        res = await client.post(f"/workflows/{wf_id}/run")
    else:
        res = await client.post(f"/workflows/{wf_id}/run", json=body)
    assert res.status_code == 200, res.text
    return res.json()  # type: ignore[no-any-return]


async def _approve(client: httpx.AsyncClient, exec_id: str, body: Any) -> httpx.Response:
    return await client.post(f"/executions/{exec_id}/approve", json=body)


def _single(node: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": "satu node",
        "nodes": [{"id": "mulai", "type": "manualTrigger", "params": {}}, node],
        "connections": [{"from": "mulai", "to": "x"}],
    }


# ---------- Fase 1–2 ----------


async def test_trigger_http_llm_code(env_ctx: dict[str, Any]) -> None:
    e = await _run(env_ctx["client"], "ringkas-artikel", {"baseUrl": env_ctx["base_url"]})
    assert e["status"] == "success", e.get("error")
    assert len(e["nodes"]["ringkas"]["input"]) == 2
    assert e["output"] == [
        {"title": "A", "summary": "ringkasan(Ringkas: isi a)"},
        {"title": "B", "summary": "ringkasan(Ringkas: isi b)"},
    ]


async def test_if_merge_menggabungkan_dua_cabang(env_ctx: dict[str, Any]) -> None:
    e = await _run(env_ctx["client"], "cabang", [{"score": 80}, {"score": 20}])
    assert e["status"] == "success", e.get("error")
    assert e["nodes"]["cek"]["output"] == {"true": [{"score": 80}], "false": [{"score": 20}]}
    assert e["output"] == [{"score": 80, "hasil": "lulus"}, {"score": 20, "hasil": "gagal"}]


async def test_cabang_tanpa_item_skipped_merge_tetap_jalan(env_ctx: dict[str, Any]) -> None:
    e = await _run(env_ctx["client"], "cabang", {"score": 90})
    assert e["status"] == "success", e.get("error")
    assert e["nodes"]["tandai-gagal"]["status"] == "skipped"
    assert e["nodes"]["gabung"]["status"] == "success"
    assert e["output"] == [{"score": 90, "hasil": "lulus"}]


async def test_llm_output_json_masuk_ke_field(env_ctx: dict[str, Any]) -> None:
    e = await _run(env_ctx["client"], "llm-json", {"text": "mantap"})
    assert e["status"] == "success", e.get("error")
    assert e["output"] == [{"text": "mantap", "analisis": {"sentiment": "positif"}}]


async def test_webhook_membalas_output_node_terakhir(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    res = await c.post("/webhook/webhook-echo?x=1", json={"a": 1})
    assert res.status_code == 200
    assert res.json() == {"echo": {"a": 1}, "x": "1", "method": "POST"}
    assert (await c.post("/webhook/ringkas-artikel")).status_code == 404
    assert (await c.get("/webhook/tidak-ada")).status_code == 404


async def test_workflow_tidak_valid_ditolak_saat_disimpan(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]

    def t(nid: str, ntype: str = "code") -> dict[str, Any]:
        return {"id": nid, "type": ntype, "params": {"code": "return items"} if ntype == "code" else {}}

    cases: list[tuple[str, Any, str, str | int | None]] = [
        ("schema", {"name": "x", "nodes": [{"id": "a", "type": "tidakAda", "params": {}}], "connections": []}, r"nodes", "a"),
        ("dua trigger", {"name": "x", "nodes": [t("a", "manualTrigger"), t("b", "webhookTrigger")], "connections": []}, r"tepat 1 trigger", None),
        ("output salah", {"name": "x", "nodes": [t("a", "manualTrigger"), t("b")], "connections": [{"from": "a", "output": "true", "to": "b"}]}, r'tidak punya output "true"', 0),
        ("node tidak ada", {"name": "x", "nodes": [t("a", "manualTrigger")], "connections": [{"from": "a", "to": "z"}]}, r'"z" tidak ada', None),
        ("dua input", {"name": "x", "nodes": [t("a", "manualTrigger"), t("b"), t("c"), t("d")], "connections": [{"from": "a", "to": "b"}, {"from": "a", "to": "c"}, {"from": "b", "to": "d"}, {"from": "c", "to": "d"}]}, r"hanya merge", "d"),
        ("custom-url tanpa baseUrl", {"name": "x", "nodes": [t("a", "manualTrigger"), {"id": "l", "type": "llm", "params": {"provider": "custom-url", "model": "m", "prompt": "p"}}], "connections": [{"from": "a", "to": "l"}]}, r"butuh params\.baseUrl", "l"),
        ("json tanpa schema", {"name": "x", "nodes": [t("a", "manualTrigger"), {"id": "l", "type": "llm", "params": {"provider": "mock", "model": "json", "prompt": "p", "output": "json"}}], "connections": [{"from": "a", "to": "l"}]}, r"butuh params\.schema", "l"),
        ("cycle", {"name": "x", "nodes": [t("a", "manualTrigger"), t("b"), t("c"), t("m", "merge")], "connections": [{"from": "a", "to": "m"}, {"from": "m", "to": "b"}, {"from": "b", "to": "c"}, {"from": "c", "to": "m"}]}, r"cycle", "m"),
    ]
    for label, wf, pattern, target in cases:
        res = await _put(c, "invalid", wf)
        assert res.status_code == 400, label
        errs = res.json()["errors"]
        assert any(re.search(pattern, e["message"]) for e in errs), f"{label}: {errs}"
        if target is not None:
            if isinstance(target, str):
                assert any(e.get("node") == target for e in errs), f"{label}: target {target}"
            else:
                assert any(e.get("connection") == target for e in errs), f"{label}: target {target}"

    assert (await c.get("/workflows/invalid")).status_code == 404
    assert (await _put(c, "..%2Fluar", {"name": "x", "nodes": [], "connections": []})).status_code == 400


async def test_node_gagal_menghentikan_execution(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    base_url: str = env_ctx["base_url"]

    def wf(second: dict[str, Any]) -> dict[str, Any]:
        return {
            "name": "gagal",
            "nodes": [
                {"id": "mulai", "type": "manualTrigger", "params": {}},
                second,
                {"id": "akhir", "type": "code", "params": {"code": "return items"}},
            ],
            "connections": [{"from": "mulai", "to": "x"}, {"from": "x", "to": "akhir"}],
        }

    failures = [
        ({"id": "x", "type": "code", "params": {"code": "throw new Error('meledak')"}}, r"meledak"),
        ({"id": "x", "type": "code", "params": {"code": "while (true) {}"}}, r"timed out"),
        ({"id": "x", "type": "httpRequest", "params": {"url": "{{ json.baseUrl }}/rusak"}}, r"HTTP 500"),
        ({"id": "x", "type": "httpRequest", "params": {"url": "{{ json.baseUrl }}/lambat"}}, r"HTTP GET .*melewati batas waktu 100 ms"),
        ({"id": "x", "type": "llm", "params": {"provider": "mock", "model": "lambat", "prompt": "hi"}}, r"LLM melewati batas waktu 100 ms"),
        ({"id": "x", "type": "llm", "params": {"provider": "mock", "model": "text", "prompt": "hi", "credential": "ALUR_IN_TIDAK_ADA"}}, r'credential "ALUR_IN_TIDAK_ADA"'),
    ]
    monkeypatch.setenv("HTTP_TIMEOUT_MS", "100")
    monkeypatch.setenv("LLM_TIMEOUT_MS", "100")
    for node, expected in failures:
        assert (await _put(c, "gagal", wf(node))).status_code == 200
        e = await _run(c, "gagal", {"baseUrl": base_url})
        assert e["status"] == "failed"
        assert e["nodes"]["x"]["status"] == "failed"
        assert re.search(expected, e["error"])
        assert "akhir" not in e["nodes"]


async def test_execution_tersimpan_beserta_snapshot_workflow(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    e = await _run(c, "cabang", {"score": 1})
    lst = (await c.get("/executions?workflowId=cabang")).json()
    assert lst[0]["id"] == e["id"]
    saved = (await c.get(f'/executions/{e["id"]}')).json()
    assert saved["workflow"]["name"] == "Cabang if + merge"
    assert saved["nodes"] == e["nodes"]


def test_expression() -> None:
    item = {"n": 5, "user": {"name": "Ani"}, "tags": ["a"]}
    assert resolve("{{ json.n }}", item) == 5
    assert resolve("Halo {{ json.user.name }}, {{ json.tags }} {{ json.hilang }}!", item) == 'Halo Ani, ["a"] !'
    assert resolve({"a": ["{{ json.user }}"]}, item) == {"a": [{"name": "Ani"}]}
    assert resolve("{{ $json.n }}", item) == "{{ $json.n }}"
    assert resolve("{{ json.headers.x-signature }}", {"headers": {"x-signature": "abc"}}) == "abc"


@pytest.mark.skipif(not os.environ.get("ALUR_IN_LLM_TEST"), reason="opt-in: ALUR_IN_LLM_TEST=1 + OPENAI_API_KEY")
async def test_provider_asli(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    env_path: Path = env_ctx["wf_dir"] / "provider-asli.env"
    env_path.write_text(f"OPENAI_API_KEY={os.environ.get('OPENAI_API_KEY', '')}\n", encoding="utf-8")
    try:
        wf = {
            "name": "provider asli",
            "nodes": [
                {"id": "mulai", "type": "manualTrigger", "params": {}},
                {"id": "tanya", "type": "llm", "params": {"provider": "openai", "model": "gpt-4o-mini", "credential": "OPENAI_API_KEY", "prompt": "Balas hanya kata: {{ json.kata }}"}},
            ],
            "connections": [{"from": "mulai", "to": "tanya"}],
        }
        assert (await _put(c, "provider-asli", wf)).status_code == 200
        e = await _run(c, "provider-asli", {"kata": "pisang"})
        assert e["status"] == "success", e.get("error")
        assert re.search(r"pisang", str(e["output"][0]["llm"]), re.I)
    finally:
        env_path.unlink(missing_ok=True)


async def test_provider_custom_url(env_ctx: dict[str, Any]) -> None:
    captured: dict[str, Any] = {}

    class ProxyHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("content-length", "0"))
            raw = self.rfile.read(length).decode("utf-8")
            body = json.loads(raw)
            captured["url"] = self.path
            captured["auth"] = self.headers.get("authorization")
            captured["body"] = body
            res = json.dumps(
                {
                    "id": "c1",
                    "object": "chat.completion",
                    "created": 0,
                    "model": body.get("model"),
                    "choices": [{"index": 0, "message": {"role": "assistant", "content": "halo dari proxy"}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
                }
            ).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(res)

    proxy = ThreadingHTTPServer(("127.0.0.1", 0), ProxyHandler)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()
    port = proxy.server_address[1]
    env_path: Path = env_ctx["wf_dir"] / "custom-url.env"
    env_path.write_text("ALUR_IN_TEST_CUSTOM_KEY=kunci-uji\n", encoding="utf-8")
    c: httpx.AsyncClient = env_ctx["client"]
    try:
        wf = {
            "name": "custom-url",
            "nodes": [
                {"id": "mulai", "type": "manualTrigger", "params": {}},
                {
                    "id": "tanya",
                    "type": "llm",
                    "params": {
                        "provider": "custom-url",
                        "baseUrl": f"http://127.0.0.1:{port}/v1",
                        "model": "cc/claude-sonnet-4-6",
                        "credential": "ALUR_IN_TEST_CUSTOM_KEY",
                        "prompt": "hai",
                    },
                },
            ],
            "connections": [{"from": "mulai", "to": "tanya"}],
        }
        assert (await _put(c, "custom-url", wf)).status_code == 200
        e = await _run(c, "custom-url")
        assert e["status"] == "success", e.get("error")
        assert e["output"] == [{"llm": "halo dari proxy"}]
        assert captured["url"] == "/v1/chat/completions"
        assert captured["auth"] == "Bearer kunci-uji"
        assert captured["body"]["model"] == "cc/claude-sonnet-4-6"
        assert captured["body"]["stream"] is False
    finally:
        env_path.unlink(missing_ok=True)
        proxy.shutdown()
        proxy.server_close()


# ---------- Fase 3 ----------


async def test_result_menentukan_output_execution(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    lulus = await _run(c, "hasil-cabang", [{"score": 80}, {"score": 10}])
    assert lulus["status"] == "success", lulus.get("error")
    assert lulus["output"] == [{"score": 80, "hasil": "lulus"}]
    assert lulus["nodes"]["hasil"]["output"] == {}

    gagal = await _run(c, "hasil-cabang", {"score": 10})
    assert gagal["nodes"]["hasil"]["status"] == "skipped"
    assert gagal["output"] == []

    dua = {
        "name": "x",
        "nodes": [
            {"id": "a", "type": "manualTrigger", "params": {}},
            {"id": "r1", "type": "result", "params": {}},
            {"id": "r2", "type": "result", "params": {}},
        ],
        "connections": [],
    }
    res = await _put(c, "dua-result", dua)
    assert res.status_code == 400
    assert [e["node"] for e in res.json()["errors"]] == ["r1", "r2"]


async def test_approval_menghentikan_execution_lalu_lanjut_per_item(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    items = [{"judul": "A"}, {"judul": "B"}, {"judul": "C"}]
    e = await _run(c, "persetujuan", items)
    assert e["status"] == "waiting"
    assert "finishedAt" not in e
    assert e["nodes"]["tinjau"]["status"] == "waiting"
    assert e["nodes"]["tinjau"]["input"] == items
    assert e["nodes"]["tinjau"]["meta"]["messages"] == ["Terbitkan A?", "Terbitkan B?", "Terbitkan C?"]
    assert "terbit" not in e["nodes"]

    assert (await _approve(c, e["id"], {"approved": [0], "rejected": [1]})).status_code == 400
    assert (await _approve(c, e["id"], {"approved": [0, 1], "rejected": [1, 2]})).status_code == 400
    assert (await _approve(c, e["id"], {"approved": [0, 9], "rejected": [1, 2]})).status_code == 400

    res = await _approve(c, e["id"], {"approved": [2, 0], "rejected": [1]})
    assert res.status_code == 200
    done = res.json()
    assert done["status"] == "success", done.get("error")
    assert done["nodes"]["tinjau"]["output"] == {
        "approved": [{"judul": "A"}, {"judul": "C"}],
        "rejected": [{"judul": "B"}],
    }
    assert done["output"] == [
        {"judul": "A", "status": "terbit"},
        {"judul": "C", "status": "terbit"},
        {"judul": "B", "status": "arsip"},
    ]
    assert (await _approve(c, e["id"], {"approved": [0, 1, 2], "rejected": []})).status_code == 409


async def test_approval_lanjut_setelah_engine_restart() -> None:
    d = Path(tempfile.mkdtemp(prefix="alur-in-restart-"))
    db_path = d / "e.db"
    wf = json.loads((FIXTURES_DIR / "persetujuan.json").read_text(encoding="utf-8"))

    store1 = Store(d, db_path)
    app1 = create_app(store1)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app1), base_url="http://127.0.0.1:5050") as c1:
        assert (await c1.put("/workflows/p", json=wf)).status_code == 200
        e = (await c1.post("/workflows/p/run", json={"judul": "A"})).json()
        assert e["status"] == "waiting"
    store1.close()

    store2 = Store(d, db_path)
    app2 = create_app(store2)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app2), base_url="http://127.0.0.1:5050") as c2:
        res = await c2.post(f'/executions/{e["id"]}/approve', json={"approved": [], "rejected": [0]})
        done = res.json()
        assert done["status"] == "success", done.get("error")
        assert done["output"] == [{"judul": "A", "status": "arsip"}]
    store2.close()


async def test_webhook_approval_membalas_202(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    res = await c.post("/webhook/webhook-persetujuan", json={})
    assert res.status_code == 202
    body = res.json()
    assert body["status"] == "waiting"
    saved = (await c.get(f'/executions/{body["executionId"]}')).json()
    assert saved["status"] == "waiting"


async def test_schedule_trigger_dan_berhenti_saat_dihapus(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    bad = {"name": "x", "nodes": [{"id": "jadwal", "type": "scheduleTrigger", "params": {"cron": "bukan cron"}}], "connections": []}
    res = await _put(c, "cron-rusak", bad)
    assert res.status_code == 400
    assert res.json()["errors"][0]["node"] == "jadwal"

    d = Path(tempfile.mkdtemp(prefix="alur-in-sched-"))
    store = Store(d, ":memory:")
    scheduler = Scheduler(store)
    s_app = create_app(store, scheduler)
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=s_app), base_url="http://127.0.0.1:5050") as sc:
            wf = {"name": "tiap detik", "nodes": [{"id": "jadwal", "type": "scheduleTrigger", "params": {"cron": "* * * * * *"}}], "connections": []}
            assert (await sc.put("/workflows/tiap-detik", json=wf)).status_code == 200
            await asyncio.sleep(2.2)
            lst = store.list_executions("tiap-detik")
            assert len(lst) >= 1
            first = store.get_execution(lst[0]["id"])
            assert first is not None and first["status"] == "success"
            assert re.match(r"^\d{4}-\d{2}-\d{2}T", str(first["output"][0]["firedAt"]))

            assert (await sc.delete("/workflows/tiap-detik")).status_code == 204
            count = len(store.list_executions("tiap-detik"))
            await asyncio.sleep(1.2)
            assert len(store.list_executions("tiap-detik")) == count
    finally:
        scheduler.stop_all()
        store.close()


async def test_agent_memanggil_tool_http_dan_mencatat(env_ctx: dict[str, Any]) -> None:
    e = await _run(env_ctx["client"], "agent-cuaca", {"kota": "Bandung", "baseUrl": env_ctx["base_url"]})
    assert e["status"] == "success", e.get("error")
    assert e["output"][0]["jawaban"] == 'jawaban({"kota":"Bandung","suhu":24})'
    assert e["nodes"]["tanya"]["meta"]["toolCalls"] == [
        {"item": 0, "name": "cuaca", "args": {"kota": "Bandung"}, "status": 200, "response": {"kota": "Bandung", "suhu": 24}}
    ]


async def test_agent_error_tool_dan_max_steps(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    base_url: str = env_ctx["base_url"]

    def wf(model: str, url: str, max_steps: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {
            "provider": "mock",
            "model": model,
            "prompt": "x",
            "tools": [{"name": "cuaca", "description": "d", "method": "GET", "url": url}],
        }
        if max_steps is not None:
            params["maxSteps"] = max_steps
        return {
            "name": "agent",
            "nodes": [{"id": "mulai", "type": "manualTrigger", "params": {}}, {"id": "tanya", "type": "agent", "params": params}],
            "connections": [{"from": "mulai", "to": "tanya"}],
        }

    assert (await _put(c, "agent-x", wf("agent:cuaca", f"{base_url}/rusak"))).status_code == 200
    rusak = await _run(c, "agent-x")
    assert rusak["status"] == "success"
    assert rusak["nodes"]["tanya"]["meta"]["toolCalls"][0]["status"] == 500
    assert "HTTP 500" in str(rusak["output"][0]["llm"])

    assert (await _put(c, "agent-x", wf("agent-loop:cuaca", f"{base_url}/cuaca", 2))).status_code == 200
    loop = await _run(c, "agent-x")
    assert loop["status"] == "failed"
    assert re.search(r"setelah 2 langkah", loop["error"])
    assert len(loop["nodes"]["tanya"]["meta"]["toolCalls"]) == 2

    assert (await _put(c, "agent-x", wf("agent:cuaca", "bukan url"))).status_code == 200
    salah = await _run(c, "agent-x")
    assert salah["status"] == "success"
    assert salah["nodes"]["tanya"]["meta"]["toolCalls"][0]["status"] == 0

    dup = wf("agent:cuaca", f"{base_url}/cuaca")
    dup["nodes"][1]["params"]["tools"] = dup["nodes"][1]["params"]["tools"] * 2
    assert (await _put(c, "agent-x", dup)).status_code == 400


def test_execution_running_ditandai_failed_dan_migrasi_db_lama() -> None:
    d = Path(tempfile.mkdtemp(prefix="alur-in-store-"))
    db_path = d / "e.db"
    old = sqlite3.connect(db_path)
    old.execute("CREATE TABLE executions (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, started_at TEXT NOT NULL, data TEXT NOT NULL)")
    base = {"workflowId": "w", "workflow": {"name": "w", "nodes": [], "connections": []}, "nodes": {}, "output": []}
    old.execute(
        "INSERT INTO executions VALUES (?, ?, ?, ?)",
        ("selesai", "w", "2026-01-01T00:00:00.000Z", json.dumps({**base, "id": "selesai", "status": "success", "startedAt": "2026-01-01T00:00:00.000Z", "finishedAt": "2026-01-01T00:00:01.000Z"})),
    )
    old.execute(
        "INSERT INTO executions VALUES (?, ?, ?, ?)",
        ("putus", "w", "2026-01-02T00:00:00.000Z", json.dumps({**base, "id": "putus", "status": "running", "startedAt": "2026-01-02T00:00:00.000Z"})),
    )
    old.commit()
    old.close()

    store = Store(d, db_path)
    try:
        assert [(e["id"], e["status"], "finishedAt" in e) for e in store.list_executions("w")] == [
            ("putus", "failed", True),
            ("selesai", "success", True),
        ]
        putus = store.get_execution("putus")
        assert putus is not None and "engine berhenti" in putus["error"]
    finally:
        store.close()


# ---------- Fase 4 ----------


async def test_http_field_mempertahankan_item_dan_query_ter_encode(env_ctx: dict[str, Any]) -> None:
    e = await _run(env_ctx["client"], "http-perkaya", [{"baseUrl": env_ctx["base_url"], "q": "a&b #c"}, {"baseUrl": env_ctx["base_url"], "q": "dua"}])
    assert e["status"] == "success", e.get("error")
    assert len(e["output"]) == 2
    first = e["output"][0]
    assert first["q"] == "a&b #c"
    assert first["artikel"]["status"] == 200
    assert first["artikel"]["body"] == [{"title": "A", "content": "isi a"}, {"title": "B", "content": "isi b"}]
    assert first["cari"]["body"] == {"q": "a&b #c", "n": "2"}


async def test_http_credential_header(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    base_url: str = env_ctx["base_url"]
    shared_env: Path = env_ctx["wf_dir"] / ".env"
    shared_env.write_text("ALUR_IN_TEST_HTTP_KEY=kunci-uji\n", encoding="utf-8")
    try:
        def node(extra: dict[str, Any]) -> dict[str, Any]:
            return {"id": "x", "type": "httpRequest", "params": {"url": "{{ json.baseUrl }}/auth", "credential": "ALUR_IN_TEST_HTTP_KEY", **extra}}

        assert (await _put(c, "http-auth", _single(node({"credentialHeader": "x-api-key"})))).status_code == 200
        mentah = await _run(c, "http-auth", {"baseUrl": base_url})
        assert mentah["output"][0]["body"] == {"apiKey": "kunci-uji"}

        assert (await _put(c, "http-auth", _single(node({})))).status_code == 200
        bearer = await _run(c, "http-auth", {"baseUrl": base_url})
        assert bearer["output"][0]["body"] == {"authorization": "Bearer kunci-uji"}

        agent = {
            "name": "agent auth",
            "nodes": [
                {"id": "mulai", "type": "manualTrigger", "params": {}},
                {
                    "id": "tanya",
                    "type": "agent",
                    "params": {
                        "provider": "mock",
                        "model": "agent:auth",
                        "prompt": "x",
                        "tools": [{"name": "auth", "description": "d", "method": "GET", "url": "{{ json.baseUrl }}/auth", "credential": "ALUR_IN_TEST_HTTP_KEY", "credentialHeader": "x-api-key"}],
                    },
                },
            ],
            "connections": [{"from": "mulai", "to": "tanya"}],
        }
        assert (await _put(c, "http-auth-agent", agent)).status_code == 200
        tool_res = await _run(c, "http-auth-agent", {"baseUrl": base_url})
        assert tool_res["status"] == "success"
        assert tool_res["nodes"]["tanya"]["meta"]["toolCalls"] == [
            {"item": 0, "name": "auth", "args": {"kota": "Bandung"}, "status": 200, "response": {"apiKey": "kunci-uji"}}
        ]
    finally:
        shared_env.unlink(missing_ok=True)


async def test_http_retry_5xx_dan_4xx(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    base_url: str = env_ctx["base_url"]
    hits: _TargetState = env_ctx["hits"]

    def node(path: str, count: int) -> dict[str, Any]:
        return {"id": "x", "type": "httpRequest", "params": {"url": f"{{{{ json.baseUrl }}}}{path}", "retry": {"count": count, "delayMs": 5}}}

    hits.flaky = hits.bad = hits.limit = 0
    assert (await _put(c, "http-retry", _single(node("/flaky", 2)))).status_code == 200
    pulih = await _run(c, "http-retry", {"baseUrl": base_url})
    assert pulih["status"] == "success"
    assert pulih["output"][0]["body"] == "pulih"
    assert hits.flaky == 3

    hits.flaky = hits.bad = hits.limit = 0
    assert (await _put(c, "http-retry", _single(node("/flaky", 1)))).status_code == 200
    gagal = await _run(c, "http-retry", {"baseUrl": base_url})
    assert gagal["status"] == "failed"
    assert re.search(r"HTTP 500 .*gagal setelah 2 percobaan", gagal["error"])

    assert (await _put(c, "http-retry", _single(node("/400", 3)))).status_code == 200
    salah = await _run(c, "http-retry", {"baseUrl": base_url})
    assert salah["status"] == "failed"
    assert re.search(r"HTTP 400 .*gagal setelah 1 percobaan", salah["error"])
    assert hits.bad == 1


async def test_http_retry_429(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    hits: _TargetState = env_ctx["hits"]
    hits.flaky = hits.bad = hits.limit = 0
    assert (await _put(c, "http-limit", _single({"id": "x", "type": "httpRequest", "params": {"url": "{{ json.baseUrl }}/limit", "retry": {"count": 2, "delayMs": 5}}}))).status_code == 200
    e = await _run(c, "http-limit", {"baseUrl": env_ctx["base_url"]})
    assert e["status"] == "success"
    assert e["output"][0]["body"] == "longgar"
    assert hits.limit == 3


async def test_http_retry_timeout(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    monkeypatch.setenv("HTTP_TIMEOUT_MS", "100")
    assert (await _put(c, "http-timeout", _single({"id": "x", "type": "httpRequest", "params": {"url": "{{ json.baseUrl }}/lambat", "retry": {"count": 2, "delayMs": 5}}}))).status_code == 200
    e = await _run(c, "http-timeout", {"baseUrl": env_ctx["base_url"]})
    assert e["status"] == "failed"
    assert re.search(r"melewati batas waktu 100 ms \(gagal setelah 3 percobaan\)", e["error"])


async def test_llm_max_retries(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    assert (await _put(c, "llm-retry", _single({"id": "x", "type": "llm", "params": {"provider": "mock", "model": "gagal-sekali", "prompt": "hai", "maxRetries": 0}}))).status_code == 200
    gagal = await _run(c, "llm-retry")
    assert gagal["status"] == "failed"
    assert "provider sementara gagal" in gagal["error"]

    assert (await _put(c, "llm-retry", _single({"id": "x", "type": "llm", "params": {"provider": "mock", "model": "gagal-sekali", "prompt": "hai", "maxRetries": 1}}))).status_code == 200
    pulih = await _run(c, "llm-retry")
    assert pulih["status"] == "success"
    assert pulih["output"] == [{"llm": "ringkasan(hai)"}]


async def test_llm_reasoning_diteruskan_dan_validasi(env_ctx: dict[str, Any]) -> None:
    captured: list[str | None] = []

    class _ReasoningMock:
        async def generate(self, **kwargs: Any) -> ModelTurnResult:
            captured.append(kwargs.get("reasoning"))
            return ModelTurnResult(text="ok", finish_reason="stop", input_tokens=1, output_tokens=1)

    providers["mock-reasoning"] = lambda _m, _k, _b: _ReasoningMock()
    c: httpx.AsyncClient = env_ctx["client"]
    try:
        def node(extra: dict[str, Any]) -> dict[str, Any]:
            return {"id": "x", "type": "llm", "params": {"provider": "mock-reasoning", "model": "m", "prompt": "hai", **extra}}

        assert (await _put(c, "llm-reasoning", _single(node({"reasoning": "none"})))).status_code == 200
        assert (await _run(c, "llm-reasoning"))["status"] == "success"
        assert captured[0] == "none"

        assert (await _put(c, "llm-reasoning", _single(node({})))).status_code == 200
        assert (await _run(c, "llm-reasoning"))["status"] == "success"
        assert captured[1] is None

        assert (await _put(c, "llm-reasoning", _single(node({"reasoning": "tanpa"})))).status_code == 400
    finally:
        providers.pop("mock-reasoning", None)


async def test_webhook_secret_header_rahasia_dan_form_urlencoded(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]

    async def count() -> int:
        return len((await c.get("/executions?workflowId=webhook-rahasia")).json())

    before = await count()
    tanpa_env = await c.post("/webhook/webhook-rahasia")
    assert tanpa_env.status_code == 500
    assert "ALUR_IN_TEST_WEBHOOK_SECRET" in tanpa_env.json()["error"]

    env_path: Path = env_ctx["wf_dir"] / "webhook-rahasia.env"
    env_path.write_text("ALUR_IN_TEST_WEBHOOK_SECRET=rahasia-uji\n", encoding="utf-8")
    try:
        assert (await c.post("/webhook/webhook-rahasia")).status_code == 401
        assert (await c.post("/webhook/webhook-rahasia", headers={"x-alur-secret": "salah"})).status_code == 401
        assert await count() == before

        res = await c.post(
            "/webhook/webhook-rahasia",
            headers={
                "x-alur-secret": "rahasia-uji",
                "authorization": "Bearer milik-pemanggil",
                "proxy-authorization": "Bearer proxy-uji",
                "cookie": "sesi=1",
                "content-type": "application/x-www-form-urlencoded",
            },
            content="nama=Ani+B&kota=Bandung",
        )
        assert res.status_code == 200
        item = res.json()
        assert item["body"] == {"nama": "Ani B", "kota": "Bandung"}
        for h in ("authorization", "cookie", "proxy-authorization", "x-alur-secret"):
            assert h not in item["headers"]

        last = (await c.get("/executions?workflowId=webhook-rahasia")).json()[0]
        saved = (await c.get(f'/executions/{last["id"]}')).json()
        dumped = json.dumps(saved)
        assert not re.search(r"milik-pemanggil|proxy-uji|rahasia-uji", dumped)
    finally:
        env_path.unlink(missing_ok=True)


async def test_catatan_node_berisi_durasi_dan_token_usage(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    ok = await _run(c, "llm-json", {"text": "mantap"})
    assert ok["status"] == "success"
    assert isinstance(ok["nodes"]["nilai"]["durationMs"], int)
    assert re.match(r"^\d{4}-\d{2}-\d{2}T", ok["nodes"]["nilai"]["startedAt"])
    assert ok["nodes"]["nilai"]["meta"]["usage"] == {"inputTokens": 1, "outputTokens": 1}

    assert (await _put(c, "gagal-durasi", _single({"id": "x", "type": "code", "params": {"code": "throw new Error('meledak')"}}))).status_code == 200
    gagal = await _run(c, "gagal-durasi")
    assert gagal["nodes"]["x"]["status"] == "failed"
    assert isinstance(gagal["nodes"]["x"]["durationMs"], int)

    assert (await _put(c, "llm-usage-gagal", _single({"id": "x", "type": "llm", "params": {"provider": "mock", "model": "gagal-kedua", "prompt": "{{ json.text }}", "maxRetries": 0}}))).status_code == 200
    gagal_tengah = await _run(c, "llm-usage-gagal", [{"text": "a"}, {"text": "b"}])
    assert gagal_tengah["nodes"]["x"]["status"] == "failed"
    assert gagal_tengah["nodes"]["x"]["meta"]["usage"] == {"inputTokens": 1, "outputTokens": 1}

    skip = await _run(c, "cabang", {"score": 90})
    assert "durationMs" not in skip["nodes"]["tandai-gagal"]


# ---------- Fase 5 ----------


async def test_notifikasi_notify_webhook_url(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    received: list[dict[str, Any]] = []

    class SinkHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("content-length", "0"))
            received.append(json.loads(self.rfile.read(length).decode("utf-8")))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"ok")

    sink = ThreadingHTTPServer(("127.0.0.1", 0), SinkHandler)
    threading.Thread(target=sink.serve_forever, daemon=True).start()
    monkeypatch.setenv("NOTIFY_WEBHOOK_URL", f"http://127.0.0.1:{sink.server_address[1]}/notify")
    c: httpx.AsyncClient = env_ctx["client"]

    async def tunggu(n: int) -> None:
        for _ in range(50):
            if len(received) >= n:
                return
            await asyncio.sleep(0.05)

    try:
        assert (await _put(c, "notif-gagal", _single({"id": "x", "type": "code", "params": {"code": "throw new Error('meledak')"}}))).status_code == 200
        gagal = await _run(c, "notif-gagal")
        await tunggu(1)
        assert len(received) == 1
        assert received[0]["event"] == "failed"
        assert received[0]["node"] == "x"
        assert "meledak" in received[0]["error"]
        assert received[0]["executionId"] == gagal["id"]
        assert "\n" not in received[0]["text"]

        menunggu = await _run(c, "persetujuan", {"judul": "A"})
        assert menunggu["status"] == "waiting"
        await tunggu(2)
        assert len(received) == 2
        assert received[1]["event"] == "waiting"
        assert received[1]["node"] == "tinjau"

        ok = await _run(c, "llm-json", {"text": "mantap"})
        assert ok["status"] == "success"
        await asyncio.sleep(0.25)
        assert len(received) == 2
    finally:
        sink.shutdown()
        sink.server_close()


async def test_output_json_divalidasi_terhadap_schema(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]

    def node(schema: Any) -> dict[str, Any]:
        return _single({"id": "x", "type": "llm", "params": {"provider": "mock", "model": "json", "prompt": "hai", "output": "json", "schema": schema}})

    assert (await _put(c, "json-cocok", node({"type": "object", "properties": {"sentiment": {"type": "string"}}, "required": ["sentiment"]}))).status_code == 200
    ok = await _run(c, "json-cocok")
    assert ok["status"] == "success"
    assert ok["output"] == [{"llm": {"sentiment": "positif"}}]

    assert (await _put(c, "json-salah", node({"type": "object", "properties": {"sentiment": {"type": "number"}}, "required": ["sentiment"]}))).status_code == 200
    gagal = await _run(c, "json-salah")
    assert gagal["status"] == "failed"
    assert re.search(r"hasil json tidak sesuai schema: sentiment: ", gagal["error"])

    def agent(schema: Any) -> dict[str, Any]:
        return _single({"id": "x", "type": "agent", "params": {"provider": "mock", "model": "json", "prompt": "hai", "tools": [], "output": "json", "schema": schema}})

    assert (await _put(c, "agent-json-cocok", agent({"type": "object", "properties": {"sentiment": {"type": "string"}}, "required": ["sentiment"]}))).status_code == 200
    a_ok = await _run(c, "agent-json-cocok")
    assert a_ok["status"] == "success"
    assert a_ok["output"] == [{"llm": {"sentiment": "positif"}}]

    assert (await _put(c, "agent-json-salah", agent({"type": "object", "properties": {"sentiment": {"type": "number"}}, "required": ["sentiment"]}))).status_code == 200
    a_gagal = await _run(c, "agent-json-salah")
    assert a_gagal["status"] == "failed"
    assert re.search(r"hasil json tidak sesuai schema: sentiment: ", a_gagal["error"])


def test_prune_executions() -> None:
    from datetime import datetime, timedelta

    d = Path(tempfile.mkdtemp(prefix="alur-in-retensi-"))
    store = Store(d, ":memory:")

    def hari(n: int) -> str:
        return (datetime.now(UTC) - timedelta(days=n)).isoformat(timespec="milliseconds").replace("+00:00", "Z")

    def save(eid: str, status: str, finished_at: str | None = None) -> None:
        item: dict[str, Any] = {"id": eid, "workflowId": "w", "status": status, "startedAt": hari(40), "workflow": {"name": "w", "nodes": [], "connections": []}, "nodes": {}, "output": []}
        if finished_at is not None:
            item["finishedAt"] = finished_at
        store.save_execution(item)

    save("lama-ok", "success", hari(31))
    save("lama-gagal", "failed", hari(45))
    save("lama-menunggu", "waiting")
    save("baru", "success", hari(1))
    assert store.prune_executions(30) == 2
    assert sorted(e["id"] for e in store.list_executions("w")) == ["baru", "lama-menunggu"]
    store.close()


async def test_scheduler_memantau_folder() -> None:
    d = Path(tempfile.mkdtemp(prefix="alur-in-watch-"))
    store = Store(d, ":memory:")
    scheduler = Scheduler(store, d)
    scheduler.start_watch()
    try:
        await asyncio.sleep(0.25)
        wf = {"name": "tiap detik", "nodes": [{"id": "jadwal", "type": "scheduleTrigger", "params": {"cron": "* * * * * *"}}], "connections": []}
        (d / "dari-file.json").write_text(json.dumps(wf), encoding="utf-8")
        for _ in range(50):
            if store.list_executions("dari-file"):
                break
            await asyncio.sleep(0.1)
        assert len(store.list_executions("dari-file")) >= 1

        (d / "dari-file.json").unlink()
        for _ in range(30):
            await asyncio.sleep(0.1)
            # Tunggu loop watchfiles mendeteksi penghapusan dan membatalkan task
            if "dari-file" not in scheduler._jobs:
                break
        count = len(store.list_executions("dari-file"))
        await asyncio.sleep(1.3)
        assert len(store.list_executions("dari-file")) == count
    finally:
        scheduler.stop_all()
        store.close()


async def test_sync_all_tidak_melempar_saat_file_rusak(capsys: pytest.CaptureFixture[str]) -> None:
    d = Path(tempfile.mkdtemp(prefix="alur-in-rusak-"))
    (d / "rusak.json").write_text("{ bukan json", encoding="utf-8")
    wf = {"name": "tiap detik", "nodes": [{"id": "jadwal", "type": "scheduleTrigger", "params": {"cron": "* * * * * *"}}], "connections": []}
    (d / "sehat.json").write_text(json.dumps(wf), encoding="utf-8")
    store = Store(d, ":memory:")
    scheduler = Scheduler(store)
    try:
        scheduler.sync_all()
        err_out = capsys.readouterr().err
        assert 'schedule "rusak":' in err_out
        for _ in range(30):
            if store.list_executions("sehat"):
                break
            await asyncio.sleep(0.1)
        assert len(store.list_executions("sehat")) >= 1
    finally:
        scheduler.stop_all()
        store.close()


async def test_pesan_approval_dari_expression_objek(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    wf = {
        "name": "pesan objek",
        "nodes": [{"id": "mulai", "type": "manualTrigger", "params": {}}, {"id": "tinjau", "type": "approval", "params": {"message": "{{ json.data }}"}}],
        "connections": [{"from": "mulai", "to": "tinjau"}],
    }
    assert (await _put(c, "pesan-objek", wf)).status_code == 200
    e = await _run(c, "pesan-objek", {"data": {"a": 1}})
    assert e["nodes"]["tinjau"]["meta"]["messages"] == ['{"a":1}']


async def test_webhook_workflow_tidak_valid_400_tanpa_detail() -> None:
    d = Path(tempfile.mkdtemp(prefix="alur-in-invalid-"))
    (d / "invalid.json").write_text(json.dumps({"name": "x", "nodes": [], "connections": []}), encoding="utf-8")
    store = Store(d, ":memory:")
    w_app = create_app(store)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=w_app), base_url="http://127.0.0.1:5050") as wc:
        res = await wc.post("/webhook/invalid", json={})
        assert res.status_code == 400
        assert res.json() == {"error": "workflow tidak valid"}
        assert (await wc.post("/webhook/tidak-ada", json={})).status_code == 404
    store.close()


async def test_get_executions_limit(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    for i in range(3):
        await _run(c, "cabang", {"score": i})
    assert len((await c.get("/executions?workflowId=cabang&limit=2")).json()) == 2
    assert len((await c.get("/executions?workflowId=cabang")).json()) >= 3
    for bad in ("0", "1001", "abc", "1.5", "-1"):
        res = await c.get(f"/executions?workflowId=cabang&limit={bad}")
        assert res.status_code == 400
        assert res.json() == {"error": "limit harus bilangan bulat 1..1000"}


async def test_execution_terputus_dikirim_notifikasi_tanpa_node(monkeypatch: pytest.MonkeyPatch) -> None:
    d = Path(tempfile.mkdtemp(prefix="alur-in-putus-"))
    db_path = d / "e.db"
    old = sqlite3.connect(db_path)
    old.execute("CREATE TABLE executions (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, started_at TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', finished_at TEXT)")
    started_at = "2026-01-02T00:00:00.000Z"
    data = {"id": "putus", "workflowId": "w", "status": "running", "startedAt": started_at, "workflow": {"name": "Alur Putus", "nodes": [], "connections": []}, "nodes": {}, "output": []}
    old.execute("INSERT INTO executions (id, workflow_id, started_at, data, status) VALUES (?, ?, ?, ?, ?)", ("putus", "w", started_at, json.dumps(data), "running"))
    old.commit()
    old.close()

    received: list[dict[str, Any]] = []

    class SinkHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("content-length", "0"))
            received.append(json.loads(self.rfile.read(length).decode("utf-8")))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"ok")

    sink = ThreadingHTTPServer(("127.0.0.1", 0), SinkHandler)
    threading.Thread(target=sink.serve_forever, daemon=True).start()
    monkeypatch.setenv("NOTIFY_WEBHOOK_URL", f"http://127.0.0.1:{sink.server_address[1]}/notify")
    store = Store(d, db_path)
    try:
        assert [e["id"] for e in store.interrupted] == ["putus"]
        task = notify(store.interrupted[0], "failed")
        assert task is not None
        await task
        assert len(received) == 1
        assert received[0]["event"] == "failed"
        assert received[0]["executionId"] == "putus"
        assert "node" not in received[0]
        assert received[0]["error"] == "engine berhenti sebelum Execution selesai"
        assert received[0]["text"] == 'Workflow "Alur Putus" gagal: engine berhenti sebelum Execution selesai'
    finally:
        store.close()
        sink.shutdown()
        sink.server_close()


async def test_webhook_timeout_504_dan_execution_berlanjut(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    monkeypatch.setenv("WEBHOOK_TIMEOUT_MS", "50")
    wf = {
        "name": "webhook lambat",
        "nodes": [
            {"id": "masuk", "type": "webhookTrigger", "params": {}},
            {"id": "tunggu", "type": "httpRequest", "params": {"url": f'{env_ctx["base_url"]}/lambat'}},
        ],
        "connections": [{"from": "masuk", "to": "tunggu"}],
    }
    assert (await _put(c, "webhook-lambat", wf)).status_code == 200
    res = await c.post("/webhook/webhook-lambat", json={})
    assert res.status_code == 504
    body = res.json()
    assert body["executionId"]
    saved = (await c.get(f'/executions/{body["executionId"]}')).json()
    assert saved["id"] == body["executionId"]
    await asyncio.sleep(1.2)


# ---------- Fase 6 ----------


async def test_env_workflow_tanpa_restart_dan_terisolasi(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    base_url: str = env_ctx["base_url"]
    wf_dir: Path = env_ctx["wf_dir"]
    shared_env = wf_dir / ".env"
    per_wf_env = wf_dir / "wf-a.env"
    monkeypatch.setenv("ALUR_IN_ENGINE_SECRET_ONLY", "milik-engine")
    shared_env.write_text("SHARED_KEY=nilai-bersama\nOVERRIDE_KEY=dari-bersama\n", encoding="utf-8")
    per_wf_env.write_text("OVERRIDE_KEY=dari-wf-a\nKHUSUS_A=rahasia-a\n", encoding="utf-8")
    try:
        def wf_key(cred: str) -> dict[str, Any]:
            return _single({"id": "x", "type": "httpRequest", "params": {"url": "{{ json.baseUrl }}/auth", "credential": cred, "credentialHeader": "x-api-key"}})

        assert (await _put(c, "wf-a", wf_key("OVERRIDE_KEY"))).status_code == 200
        assert (await _put(c, "wf-b", wf_key("OVERRIDE_KEY"))).status_code == 200

        assert (await _run(c, "wf-a", {"baseUrl": base_url}))["output"][0]["body"] == {"apiKey": "dari-wf-a"}
        assert (await _run(c, "wf-b", {"baseUrl": base_url}))["output"][0]["body"] == {"apiKey": "dari-bersama"}

        per_wf_env.write_text("OVERRIDE_KEY=diperbarui-tanpa-restart\nKHUSUS_A=rahasia-a\n", encoding="utf-8")
        assert (await _run(c, "wf-a", {"baseUrl": base_url}))["output"][0]["body"] == {"apiKey": "diperbarui-tanpa-restart"}

        assert (await _put(c, "wf-b", wf_key("KHUSUS_A"))).status_code == 200
        assert (await _run(c, "wf-b", {"baseUrl": base_url}))["status"] == "failed"

        assert (await _put(c, "wf-a", wf_key("ALUR_IN_ENGINE_SECRET_ONLY"))).status_code == 200
        leak = await _run(c, "wf-a", {"baseUrl": base_url})
        assert leak["status"] == "failed"
        assert 'credential "ALUR_IN_ENGINE_SECRET_ONLY" tidak ditemukan' in leak["error"]

        cred_res = await c.get("/workflows/wf-a/credentials")
        assert cred_res.status_code == 200
        assert cred_res.json()["credentials"] == [
            {"name": "KHUSUS_A", "scope": "workflow"},
            {"name": "OVERRIDE_KEY", "scope": "workflow"},
            {"name": "SHARED_KEY", "scope": "shared"},
        ]
        assert not re.search(r"rahasia-a|diperbarui-tanpa-restart|nilai-bersama", cred_res.text)

        assert (await c.delete("/workflows/wf-a")).status_code == 204
        assert per_wf_env.exists()
        assert len((await c.get("/executions?workflowId=wf-a")).json()) >= 1
    finally:
        shared_env.unlink(missing_ok=True)
        per_wf_env.unlink(missing_ok=True)


async def test_keamanan_ssrf_dan_redirect_strip_auth(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    target_auth: dict[str, str | None] = {"value": "belum"}

    class TargetHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:
            target_auth["value"] = self.headers.get("authorization")
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"ok":true}')

    target_srv = ThreadingHTTPServer(("127.0.0.1", 0), TargetHandler)
    threading.Thread(target=target_srv.serve_forever, daemon=True).start()
    target_url = f"http://127.0.0.1:{target_srv.server_address[1]}"

    class RedirectHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:
            self.send_response(302)
            loc = "http://169.254.169.254/latest/meta-data/" if self.path == "/ke-metadata" else f"{target_url}/tujuan"
            self.send_header("location", loc)
            self.end_headers()

    redirect_srv = ThreadingHTTPServer(("127.0.0.1", 0), RedirectHandler)
    threading.Thread(target=redirect_srv.serve_forever, daemon=True).start()
    redirect_url = f"http://127.0.0.1:{redirect_srv.server_address[1]}"

    class AdminHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"path": self.path}).encode())

    admin_srv = ThreadingHTTPServer(("127.0.0.1", 0), AdminHandler)
    threading.Thread(target=admin_srv.serve_forever, daemon=True).start()
    engine_port = admin_srv.server_address[1]

    shared_env: Path = env_ctx["wf_dir"] / ".env"
    shared_env.write_text("REDIRECT_TOKEN=rahasia-redirect\n", encoding="utf-8")
    monkeypatch.setenv("PORT", str(engine_port))
    c: httpx.AsyncClient = env_ctx["client"]
    try:
        blocked = [
            ("file:///etc/hosts", r'skema URL "file:" tidak diizinkan'),
            ("http://user:pass@127.0.0.1/x", r"kredensial user:password"),
            ("http://169.254.169.254/latest/meta-data/", r'alamat terlarang "169\.254\.169\.254"'),
            ("http://[::ffff:169.254.169.254]/", r"alamat terlarang"),
            ("http://metadata.google.internal/computeMetadata/v1/", r"host metadata"),
            (f"http://127.0.0.1:{engine_port}/workflows", r"endpoint admin internal engine"),
            (f"{redirect_url}/ke-metadata", r'alamat terlarang "169\.254\.169\.254"'),
        ]
        for url, pattern in blocked:
            assert (await _put(c, "ssrf-cek", _single({"id": "x", "type": "httpRequest", "params": {"url": url}}))).status_code == 200
            e = await _run(c, "ssrf-cek")
            assert e["status"] == "failed", url
            assert re.search(pattern, e["error"]), f"{url}: {e['error']}"

        assert (await _put(c, "ssrf-subwf", _single({"id": "x", "type": "httpRequest", "params": {"url": f"http://127.0.0.1:{engine_port}/webhook/anak"}}))).status_code == 200
        sub_ok = await _run(c, "ssrf-subwf")
        assert sub_ok["status"] == "success"
        assert sub_ok["output"][0]["body"] == {"path": "/webhook/anak"}

        assert (await _put(c, "ssrf-redir", _single({"id": "x", "type": "httpRequest", "params": {"url": f"{redirect_url}/pindah", "credential": "REDIRECT_TOKEN"}}))).status_code == 200
        redir_ok = await _run(c, "ssrf-redir")
        assert redir_ok["status"] == "success"
        assert target_auth["value"] is None

        monkeypatch.setenv("BLOCK_PRIVATE_NETWORKS", "1")
        assert (await _put(c, "ssrf-priv", _single({"id": "x", "type": "httpRequest", "params": {"url": f"{target_url}/cek"}}))).status_code == 200
        priv_blocked = await _run(c, "ssrf-priv")
        assert priv_blocked["status"] == "failed"
        assert "BLOCK_PRIVATE_NETWORKS" in priv_blocked["error"]

        monkeypatch.setenv("ALLOWED_HOSTS", urlsplit(target_url).netloc)
        priv_allowed = await _run(c, "ssrf-priv")
        assert priv_allowed["status"] == "success"
    finally:
        shared_env.unlink(missing_ok=True)
        target_srv.shutdown()
        target_srv.server_close()
        redirect_srv.shutdown()
        redirect_srv.server_close()
        admin_srv.shutdown()
        admin_srv.server_close()


async def test_code_node_terisolasi_subprocess_quickjs(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    monkeypatch.setenv("ALUR_IN_HOST_SECRET", "rahasia-host")
    monkeypatch.setenv("CODE_MAX_MEMORY_MB", "16")

    assert (await _put(c, "code-cek", _single({"id": "x", "type": "code", "params": {"code": "return [{ fetchType: typeof fetch, processType: typeof process }]"}}))).status_code == 200
    cek_global = await _run(c, "code-cek")
    assert cek_global["status"] == "success", cek_global.get("error")
    assert cek_global["output"] == [{"fetchType": "undefined", "processType": "undefined"}]

    assert (await _put(c, "code-escape", _single({"id": "x", "type": "code", "params": {"code": 'const f = this.constructor.constructor("return process"); return [f()]'}}))).status_code == 200
    escape_res = await _run(c, "code-escape")
    assert escape_res["status"] == "failed"

    assert (await _put(c, "code-oom", _single({"id": "x", "type": "code", "params": {"code": "const a = []; while (true) a.push(new Uint8Array(8000000));"}}))).status_code == 200
    oom = await _run(c, "code-oom")
    assert oom["status"] == "failed"

    masih_hidup = await _run(c, "cabang", {"score": 80})
    assert masih_hidup["status"] == "success"


async def test_keamanan_api_admin(env_ctx: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    assert (await c.get("/workflows", headers={"origin": "https://evil.example"})).status_code == 403
    assert (await c.post("/workflows/cabang/run", headers={"origin": "null"}, json={})).status_code == 403
    assert (await c.post("/workflows/cabang/run", headers={"sec-fetch-site": "cross-site"}, json={})).status_code == 403
    assert (await c.get("http://evil.rebind.example:5050/workflows", headers={"host": "evil.rebind.example:5050"})).status_code == 403
    assert (await c.post("/workflows/cabang/run", headers={"content-type": "application/x-www-form-urlencoded"}, content="a=1")).status_code == 415

    assert (await c.get("/workflows", headers={"origin": "http://localhost:5173"})).status_code == 200
    assert (await c.post("/webhook/webhook-echo", headers={"origin": "https://external.example"}, json={})).status_code == 200

    monkeypatch.setenv("ENGINE_API_KEY", "kunci-admin-uji")
    assert (await c.get("/workflows")).status_code == 401
    assert (await c.get("/workflows", headers={"x-engine-key": "salah"})).status_code == 401
    assert (await c.get("/workflows", headers={"x-engine-key": "kunci-admin-uji"})).status_code == 200
    assert (await c.get("/workflows", headers={"authorization": "Bearer kunci-admin-uji"})).status_code == 200
    assert (await c.post("/webhook/webhook-echo", json={})).status_code == 200
    monkeypatch.delenv("ENGINE_API_KEY", raising=False)

    monkeypatch.setenv("MAX_BODY_BYTES", "64")
    besar = json.dumps({"data": "x" * 200})
    assert (await c.post("/workflows/cabang/run", content=besar, headers={"content-type": "application/json"})).status_code == 413
    assert (await c.post("/webhook/webhook-echo", content=besar, headers={"content-type": "application/json"})).status_code == 413


async def test_perbaikan_bug_expression_if_approval_corrupt_put(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]

    # 1. Expression
    item = {"a": 1, "arr": ["x"]}
    assert resolve("Halo {{ user.name }} & {{ json.a }}", item) == "Halo {{ user.name }} & 1"
    assert resolve("{{ user.name }}", item) == "{{ user.name }}"
    assert resolve("{{ json }}", item) == item
    assert resolve("{{ json.toString }}", item) is None
    assert resolve("{{ json.constructor }}", item) is None
    assert resolve("{{ json.__proto__ }}", item) is None
    assert resolve("{{ json.__class__ }}", item) is None
    assert resolve("{{ json.arr.map }}", item) is None
    assert resolve("{{ json.arr.0 }}", item) == "x"

    # 2. If Node ketat
    assert (await _put(c, "if-ketat", _single({"id": "x", "type": "if", "params": {"left": "{{ json.v }}", "operator": "gt", "right": -1}}))).status_code == 200
    gt_check = await _run(c, "if-ketat", [{"v": None}, {"v": ""}, {"v": False}, {"v": {}}, {"v": 0}])
    assert gt_check["nodes"]["x"]["output"] == {
        "true": [{"v": 0}],
        "false": [{"v": None}, {"v": ""}, {"v": False}, {"v": {}}],
    }

    assert (await _put(c, "if-eq", _single({"id": "x", "type": "if", "params": {"left": "{{ json.v }}", "operator": "equals", "right": ""}}))).status_code == 200
    eq_empty = await _run(c, "if-eq", [{}, {"v": None}, {"v": ""}])
    assert eq_empty["nodes"]["x"]["output"] == {"true": [{"v": ""}], "false": [{}, {"v": None}]}

    assert (await _put(c, "if-num", _single({"id": "x", "type": "if", "params": {"left": "{{ json.v }}", "operator": "equals", "right": 5}}))).status_code == 200
    eq_num = await _run(c, "if-num", [{"v": "5"}, {"v": 5}, {"v": 6}])
    assert eq_num["nodes"]["x"]["output"] == {"true": [{"v": "5"}, {"v": 5}], "false": [{"v": 6}]}

    # 3. Approval tanpa Result + multi-Approval + double-approve paralel (409)
    wf_dua = {
        "name": "dua approval tanpa result",
        "nodes": [
            {"id": "mulai", "type": "manualTrigger", "params": {}},
            {"id": "a1", "type": "approval", "params": {}},
            {"id": "a2", "type": "approval", "params": {}},
        ],
        "connections": [{"from": "mulai", "to": "a1"}, {"from": "a1", "output": "approved", "to": "a2"}],
    }
    assert (await _put(c, "dua-approval", wf_dua)).status_code == 200
    w1 = await _run(c, "dua-approval", [{"n": 1}])
    assert w1["status"] == "waiting"
    tolak = (await _approve(c, w1["id"], {"approved": [], "rejected": [0]})).json()
    assert tolak["status"] == "success"
    assert tolak["nodes"]["a2"]["status"] == "skipped"
    assert tolak["output"] == [{"n": 1}]

    w2 = await _run(c, "dua-approval", [{"n": 2}])
    lanjut_a2 = (await _approve(c, w2["id"], {"approved": [0], "rejected": []})).json()
    assert lanjut_a2["status"] == "waiting"
    assert lanjut_a2["nodes"]["a2"]["status"] == "waiting"
    r_a, r_b = await asyncio.gather(
        _approve(c, w2["id"], {"approved": [0], "rejected": []}),
        _approve(c, w2["id"], {"approved": [0], "rejected": []}),
    )
    assert sorted([r_a.status_code, r_b.status_code]) == [200, 409]

    # 4. File JSON korup -> 400
    corrupt_file: Path = env_ctx["wf_dir"] / "json-rusak.json"
    corrupt_file.write_text("{ rusak", encoding="utf-8")
    try:
        assert (await c.get("/workflows/json-rusak")).status_code == 400
        assert (await c.post("/workflows/json-rusak/run", json={})).status_code == 400
        wh_corrupt = await c.post("/webhook/json-rusak", json={})
        assert wh_corrupt.status_code == 400
        assert wh_corrupt.json() == {"error": "workflow tidak valid"}
    finally:
        corrupt_file.unlink(missing_ok=True)

    # 5. Validasi ketat PUT
    assert (await _put(c, "bad-prov", _single({"id": "x", "type": "llm", "params": {"provider": "opneai", "model": "m", "prompt": "p"}}))).status_code == 400
    assert (await _put(c, "openai-tanpa-cred", _single({"id": "x", "type": "llm", "params": {"provider": "openai", "model": "gpt-4o-mini", "prompt": "p"}}))).status_code == 400
    assert (
        await _put(
            c,
            "dup-conn",
            {
                "name": "dup",
                "nodes": [{"id": "a", "type": "manualTrigger", "params": {}}, {"id": "m", "type": "merge", "params": {}}],
                "connections": [{"from": "a", "to": "m"}, {"from": "a", "to": "m"}],
            },
        )
    ).status_code == 400
    assert (
        await _put(
            c,
            "bad-schema",
            _single({"id": "x", "type": "llm", "params": {"provider": "mock", "model": "json", "prompt": "p", "output": "json", "schema": {"type": "bukan-tipe-json-schema"}}}),
        )
    ).status_code == 400


def test_paritas_schema_kontrak_dan_workflows_nyata() -> None:
    contract = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    schema_nodes = contract["properties"]["nodes"]["items"]["oneOf"]
    assert len(schema_nodes) == 13
    for wf_path in sorted((REPO_ROOT / "workflows").glob("*.json")):
        res = validate(json.loads(wf_path.read_text(encoding="utf-8")))
        assert res.ok, f"workflow nyata {wf_path.name} gagal validasi: {res}"


async def test_custom_url_reasoning_dan_sanitasi_output_json(env_ctx: dict[str, Any]) -> None:
    captured_bodies: list[dict[str, Any]] = []
    mock_reply_text = {"value": '<think>analisis singkat</think>\n```json\n{"sentiment":"positif"}\n```'}

    class ProxyHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("content-length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            captured_bodies.append(body)
            res = json.dumps(
                {
                    "id": "c1",
                    "object": "chat.completion",
                    "created": 0,
                    "model": body.get("model"),
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": mock_reply_text["value"]},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 2, "completion_tokens": 3, "total_tokens": 5},
                }
            ).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(res)

    proxy = ThreadingHTTPServer(("127.0.0.1", 0), ProxyHandler)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()
    port = proxy.server_address[1]
    c: httpx.AsyncClient = env_ctx["client"]
    try:
        wf = _single(
            {
                "id": "x",
                "type": "llm",
                "params": {
                    "provider": "custom-url",
                    "baseUrl": f"http://127.0.0.1:{port}/v1",
                    "model": "qwen3:1.7b",
                    "prompt": "uji",
                    "output": "json",
                    "reasoning": "none",
                    "schema": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["sentiment"],
                        "properties": {"sentiment": {"type": "string"}},
                    },
                },
            }
        )
        assert (await _put(c, "custom-url-sanitasi", wf)).status_code == 200
        ok = await _run(c, "custom-url-sanitasi")
        assert ok["status"] == "success", ok.get("error")
        assert ok["output"] == [{"llm": {"sentiment": "positif"}}]
        assert captured_bodies[0]["reasoning_effort"] == "none"
        assert "chat_template_kwargs" not in captured_bodies[0]

        # JSON hasil sanitasi tetap wajib lolos validasi schema ketat.
        mock_reply_text["value"] = '```json\n{"sentiment":"positif","extra":1}\n```'
        bad = await _run(c, "custom-url-sanitasi")
        assert bad["status"] == "failed"
        assert "hasil json tidak sesuai schema" in bad["error"]
    finally:
        proxy.shutdown()
        proxy.server_close()


# ---------- Fase 7A: Sub-Workflow (executeWorkflow) & Agent Tool workflow ----------


async def test_execute_workflow_batch_dan_per_item(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]

    # Mode batch tidak boleh mengisi params.field.
    assert (
        await _put(
            c,
            "subwf-invalid-field",
            _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "anak", "mode": "batch", "field": "hasil"}}),
        )
    ).status_code == 400

    assert (
        await _put(
            c,
            "subwf-anak-batch",
            {
                "name": "Anak Batch",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {"id": "c", "type": "code", "params": {"code": "return items.map((i, idx) => ({ idx, nama: i.nama, ok: true }))"}},
                    {"id": "r", "type": "result", "params": {}},
                ],
                "connections": [{"from": "m", "to": "c"}, {"from": "c", "to": "r"}],
            },
        )
    ).status_code == 200

    assert (
        await _put(
            c,
            "subwf-induk-batch",
            {
                "name": "Induk Batch",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {"id": "sub", "type": "executeWorkflow", "params": {"workflowId": "subwf-anak-batch", "mode": "batch"}},
                    {"id": "r", "type": "result", "params": {}},
                ],
                "connections": [{"from": "m", "to": "sub"}, {"from": "sub", "to": "r"}],
            },
        )
    ).status_code == 200

    batch_exec = await _run(c, "subwf-induk-batch", [{"nama": "Andi"}, {"nama": "Budi"}])
    assert batch_exec["status"] == "success", batch_exec.get("error")
    assert batch_exec["output"] == [{"idx": 0, "nama": "Andi", "ok": True}, {"idx": 1, "nama": "Budi", "ok": True}]
    child_metas = batch_exec["nodes"]["sub"]["meta"]["childExecutions"]
    assert len(child_metas) == 1
    assert child_metas[0]["workflowId"] == "subwf-anak-batch"
    assert child_metas[0]["status"] == "success"

    assert (
        await _put(
            c,
            "subwf-anak-item",
            {
                "name": "Anak Item",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {
                        "id": "c",
                        "type": "code",
                        "params": {
                            "code": "const n = items[0].n; if (n === 0) return []; if (n === 1) return [{ x: 10 }]; return [{ x: 1 }, { x: 2 }];"
                        },
                    },
                    {"id": "r", "type": "result", "params": {}},
                ],
                "connections": [{"from": "m", "to": "c"}, {"from": "c", "to": "r"}],
            },
        )
    ).status_code == 200

    assert (
        await _put(
            c,
            "subwf-induk-peritem-field",
            _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "subwf-anak-item", "mode": "perItem", "field": "sub"}}),
        )
    ).status_code == 200
    per_item_field = await _run(c, "subwf-induk-peritem-field", [{"n": 0}, {"n": 1}, {"n": 2}])
    assert per_item_field["status"] == "success", per_item_field.get("error")
    assert per_item_field["output"] == [{"n": 0, "sub": None}, {"n": 1, "sub": {"x": 10}}, {"n": 2, "sub": [{"x": 1}, {"x": 2}]}]

    assert (
        await _put(
            c,
            "subwf-induk-peritem-flat",
            _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "subwf-anak-item", "mode": "perItem"}}),
        )
    ).status_code == 200
    per_item_flat = await _run(c, "subwf-induk-peritem-flat", [{"n": 0}, {"n": 1}, {"n": 2}])
    assert per_item_flat["status"] == "success", per_item_flat.get("error")
    assert per_item_flat["output"] == [{"x": 10}, {"x": 1}, {"x": 2}]


async def test_execute_workflow_credential_siklus_dan_kedalaman(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    wf_dir: Path = env_ctx["wf_dir"]
    base_url: str = env_ctx["base_url"]
    parent_env = wf_dir / "subcred-induk.env"
    child_env = wf_dir / "subcred-anak.env"
    parent_env.write_text("RAHASIA_INDUK=p-secret\n", encoding="utf-8")
    child_env.write_text("RAHASIA_ANAK=c-secret\n", encoding="utf-8")
    try:
        assert (
            await _put(
                c,
                "subcred-anak",
                _single({"id": "x", "type": "httpRequest", "params": {"url": f"{base_url}/auth", "credential": "RAHASIA_ANAK", "credentialHeader": "x-api-key"}}),
            )
        ).status_code == 200
        assert (
            await _put(c, "subcred-induk", _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "subcred-anak"}}))
        ).status_code == 200
        ok = await _run(c, "subcred-induk")
        assert ok["status"] == "success", ok.get("error")
        assert ok["output"][0]["body"]["apiKey"] == "c-secret"

        assert (
            await _put(
                c,
                "subcred-anak",
                _single({"id": "x", "type": "httpRequest", "params": {"url": f"{base_url}/auth", "credential": "RAHASIA_INDUK", "credentialHeader": "x-api-key"}}),
            )
        ).status_code == 200
        bocor = await _run(c, "subcred-induk")
        assert bocor["status"] == "failed"
        assert "RAHASIA_INDUK" in bocor["error"]

        assert (
            await _put(c, "siklus-a", _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "siklus-b"}}))
        ).status_code == 200
        assert (
            await _put(c, "siklus-b", _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "siklus-a"}}))
        ).status_code == 200
        siklus = await _run(c, "siklus-a")
        assert siklus["status"] == "failed"
        assert "siklus sub-workflow terdeteksi: siklus-a -> siklus-b -> siklus-a" in siklus["error"]

        old_depth = os.environ.get("SUBWORKFLOW_MAX_DEPTH")
        os.environ["SUBWORKFLOW_MAX_DEPTH"] = "2"
        try:
            assert (await _put(c, "depth-3", _single({"id": "x", "type": "code", "params": {"code": "return items"}}))).status_code == 200
            assert (await _put(c, "depth-2", _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "depth-3"}}))).status_code == 200
            assert (await _put(c, "depth-1", _single({"id": "x", "type": "executeWorkflow", "params": {"workflowId": "depth-2"}}))).status_code == 200
            depth_res = await _run(c, "depth-1")
            assert depth_res["status"] == "failed"
            assert "kedalaman sub-workflow melebihi batas 2" in depth_res["error"]
        finally:
            if old_depth is None:
                os.environ.pop("SUBWORKFLOW_MAX_DEPTH", None)
            else:
                os.environ["SUBWORKFLOW_MAX_DEPTH"] = old_depth
    finally:
        parent_env.unlink(missing_ok=True)
        child_env.unlink(missing_ok=True)


async def test_execute_workflow_nested_approval_tahan_restart_webhook_peritem_dan_failed() -> None:
    with tempfile.TemporaryDirectory(prefix="alur-py-nested-") as tmp:
        wf_dir = Path(tmp) / "workflows"
        db_path = Path(tmp) / "executions.db"
        s1 = Store(wf_dir, db_path)
        a1 = create_app(s1)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=a1), base_url="http://localhost") as c1:
            assert (
                await _put(
                    c1,
                    "anak-approve",
                    {
                        "name": "Anak Approve",
                        "nodes": [
                            {"id": "m", "type": "manualTrigger", "params": {}},
                            {"id": "cek", "type": "approval", "params": {"message": "Setujui {{ json.nama }}?"}},
                            {"id": "ok", "type": "code", "params": {"code": "return items.map(i => ({ ...i, disetujui: true }))"}},
                            {"id": "r", "type": "result", "params": {}},
                        ],
                        "connections": [
                            {"from": "m", "to": "cek"},
                            {"from": "cek", "output": "approved", "to": "ok"},
                            {"from": "ok", "to": "r"},
                        ],
                    },
                )
            ).status_code == 200
            assert (
                await _put(
                    c1,
                    "induk-webhook",
                    {
                        "name": "Induk Webhook",
                        "nodes": [
                            {"id": "w", "type": "webhookTrigger", "params": {}},
                            {"id": "sub", "type": "executeWorkflow", "params": {"workflowId": "anak-approve", "mode": "batch"}},
                            {"id": "akhir", "type": "code", "params": {"code": "return items.map(i => ({ ...i, indukSelesai: true }))"}},
                            {"id": "r", "type": "result", "params": {}},
                        ],
                        "connections": [{"from": "w", "to": "sub"}, {"from": "sub", "to": "akhir"}, {"from": "akhir", "to": "r"}],
                    },
                )
            ).status_code == 200

            wh_res = await c1.post("/webhook/induk-webhook", json={"nama": "Budi"})
            assert wh_res.status_code == 202
            wh_json = wh_res.json()
            assert wh_json["status"] == "waiting"

            parent_waiting = (await c1.get(f'/executions/{wh_json["executionId"]}')).json()
            assert parent_waiting["status"] == "waiting"
            assert parent_waiting["nodes"]["sub"]["status"] == "waiting"
            child_id = parent_waiting["nodes"]["sub"]["meta"]["waitingChildExecutionId"]

            app_parent = await c1.post(f'/executions/{parent_waiting["id"]}/approve', json={"approved": [0], "rejected": []})
            assert app_parent.status_code == 409
            assert child_id in app_parent.json()["error"]
        s1.close()

        # Simulasi restart: buat Store & app baru di atas SQLite yang sama.
        s2 = Store(wf_dir, db_path)
        a2 = create_app(s2)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=a2), base_url="http://localhost") as c2:
            app_child = await c2.post(f"/executions/{child_id}/approve", json={"approved": [0], "rejected": []})
            assert app_child.status_code == 200
            assert app_child.json()["status"] == "success"

            parent_done = (await c2.get(f'/executions/{parent_waiting["id"]}')).json()
            assert parent_done["status"] == "success", parent_done.get("error")
            assert parent_done["nodes"]["sub"]["status"] == "success"
            assert parent_done["nodes"]["akhir"]["status"] == "success"
            assert parent_done["output"][0]["disetujui"] is True
            assert parent_done["output"][0]["indukSelesai"] is True

            # Mode perItem kena Approval di tiap item secara berurutan.
            assert (
                await _put(
                    c2,
                    "induk-peritem",
                    {
                        "name": "Induk PerItem",
                        "nodes": [
                            {"id": "m", "type": "manualTrigger", "params": {}},
                            {"id": "sub", "type": "executeWorkflow", "params": {"workflowId": "anak-approve", "mode": "perItem", "field": "hasil"}},
                            {"id": "r", "type": "result", "params": {}},
                        ],
                        "connections": [{"from": "m", "to": "sub"}, {"from": "sub", "to": "r"}],
                    },
                )
            ).status_code == 200
            p0 = await _run(c2, "induk-peritem", [{"nama": "Item0"}, {"nama": "Item1"}])
            assert p0["status"] == "waiting"
            c0 = p0["nodes"]["sub"]["meta"]["waitingChildExecutionId"]
            await c2.post(f"/executions/{c0}/approve", json={"approved": [0], "rejected": []})

            p1 = (await c2.get(f'/executions/{p0["id"]}')).json()
            assert p1["status"] == "waiting"
            c1_id = p1["nodes"]["sub"]["meta"]["waitingChildExecutionId"]
            assert c1_id != c0
            await c2.post(f"/executions/{c1_id}/approve", json={"approved": [0], "rejected": []})

            p_done = (await c2.get(f'/executions/{p0["id"]}')).json()
            assert p_done["status"] == "success"
            assert [o["hasil"]["nama"] for o in p_done["output"]] == ["Item0", "Item1"]

            # Child gagal setelah approve ikut menggagalkan Parent.
            assert (
                await _put(
                    c2,
                    "anak-gagal-setelah-approve",
                    {
                        "name": "Anak Gagal Setelah Approve",
                        "nodes": [
                            {"id": "m", "type": "manualTrigger", "params": {}},
                            {"id": "cek", "type": "approval", "params": {}},
                            {"id": "bom", "type": "code", "params": {"code": 'throw new Error("meledak setelah approve")'}},
                        ],
                        "connections": [{"from": "m", "to": "cek"}, {"from": "cek", "output": "approved", "to": "bom"}],
                    },
                )
            ).status_code == 200
            assert (
                await _put(
                    c2,
                    "induk-gagal",
                    {
                        "name": "Induk Gagal",
                        "nodes": [
                            {"id": "m", "type": "manualTrigger", "params": {}},
                            {"id": "sub", "type": "executeWorkflow", "params": {"workflowId": "anak-gagal-setelah-approve"}},
                        ],
                        "connections": [{"from": "m", "to": "sub"}],
                    },
                )
            ).status_code == 200
            wf_fail = await _run(c2, "induk-gagal")
            assert wf_fail["status"] == "waiting"
            fail_child = wf_fail["nodes"]["sub"]["meta"]["waitingChildExecutionId"]
            await c2.post(f"/executions/{fail_child}/approve", json={"approved": [0], "rejected": []})
            parent_fail = (await c2.get(f'/executions/{wf_fail["id"]}')).json()
            assert parent_fail["status"] == "failed"
            assert "meledak setelah approve" in parent_fail["error"]
        s2.close()


async def test_agent_tool_kind_workflow(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]
    assert (
        await _put(
            c,
            "tool-wf-sukses",
            {
                "name": "Tool Sukses",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {"id": "c", "type": "code", "params": {"code": "return items.map(i => ({ kota: i.kota, suhu: 27 }))"}},
                    {"id": "r", "type": "result", "params": {}},
                ],
                "connections": [{"from": "m", "to": "c"}, {"from": "c", "to": "r"}],
            },
        )
    ).status_code == 200
    assert (
        await _put(
            c,
            "agent-wf-ok",
            {
                "name": "Agent Tool WF",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {
                        "id": "a",
                        "type": "agent",
                        "params": {
                            "provider": "mock",
                            "model": "agent:cek_cuaca",
                            "prompt": "cek cuaca",
                            "tools": [
                                {
                                    "kind": "workflow",
                                    "name": "cek_cuaca",
                                    "description": "Cek cuaca lewat sub-workflow",
                                    "inputSchema": {"type": "object", "properties": {"kota": {"type": "string"}}},
                                    "workflowId": "tool-wf-sukses",
                                }
                            ],
                        },
                    },
                ],
                "connections": [{"from": "m", "to": "a"}],
            },
        )
    ).status_code == 200
    ok = await _run(c, "agent-wf-ok")
    assert ok["status"] == "success", ok.get("error")
    calls = ok["nodes"]["a"]["meta"]["toolCalls"]
    assert len(calls) == 1
    assert calls[0]["status"] == 200
    assert calls[0].get("childExecutionId")
    assert calls[0]["response"] == {"kota": "Bandung", "suhu": 27}
    assert '"suhu":27' in ok["output"][0]["llm"].replace(" ", "")

    assert (
        await _put(
            c,
            "tool-wf-waiting",
            {
                "name": "Tool Waiting",
                "nodes": [{"id": "m", "type": "manualTrigger", "params": {}}, {"id": "app", "type": "approval", "params": {}}],
                "connections": [{"from": "m", "to": "app"}],
            },
        )
    ).status_code == 200
    assert (
        await _put(
            c,
            "agent-wf-wait",
            {
                "name": "Agent Tool WF Wait",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {
                        "id": "a",
                        "type": "agent",
                        "params": {
                            "provider": "mock",
                            "model": "agent:butuh_approval",
                            "prompt": "uji",
                            "tools": [
                                {
                                    "kind": "workflow",
                                    "name": "butuh_approval",
                                    "description": "Sub-workflow yang menunggu approval",
                                    "workflowId": "tool-wf-waiting",
                                }
                            ],
                        },
                    },
                ],
                "connections": [{"from": "m", "to": "a"}],
            },
        )
    ).status_code == 200
    wait_res = await _run(c, "agent-wf-wait")
    assert wait_res["status"] == "success", wait_res.get("error")
    wait_calls = wait_res["nodes"]["a"]["meta"]["toolCalls"]
    assert wait_calls[0]["status"] == 409
    assert wait_calls[0].get("childExecutionId")
    assert "menunggu persetujuan" in wait_calls[0]["response"]["error"]

    assert (
        await _put(
            c,
            "agent-wf-siklus",
            {
                "name": "Agent Tool Siklus",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {
                        "id": "a",
                        "type": "agent",
                        "params": {
                            "provider": "mock",
                            "model": "agent:diri_sendiri",
                            "prompt": "uji",
                            "tools": [
                                {
                                    "kind": "workflow",
                                    "name": "diri_sendiri",
                                    "description": "Panggil diri sendiri",
                                    "workflowId": "agent-wf-siklus",
                                }
                            ],
                        },
                    },
                ],
                "connections": [{"from": "m", "to": "a"}],
            },
        )
    ).status_code == 200
    siklus_res = await _run(c, "agent-wf-siklus")
    assert siklus_res["status"] == "success", siklus_res.get("error")
    siklus_calls = siklus_res["nodes"]["a"]["meta"]["toolCalls"]
    assert siklus_calls[0]["status"] == 0
    assert "siklus sub-workflow terdeteksi" in siklus_calls[0]["response"]["error"]


# ---------- Fase 7B: Knowledge Markdown, Hybrid Search & Agent Tool knowledge ----------


async def test_knowledge_crud_validasi_413_dan_proteksi_admin(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]

    assert (
        await c.put("/knowledge/sop-hr", json={"name": "SOP HR", "description": "Kebijakan SDM"})
    ).status_code == 200
    assert (await c.put("/knowledge/sop-hr/docs/_meta", json={"content": "# rahasia"})).status_code == 400

    put_doc = await c.put(
        "/knowledge/sop-hr/docs/cuti",
        json={"content": "# Cuti Tahunan\n\nKaryawan tetap mendapat 12 hari cuti per tahun."},
    )
    assert put_doc.status_code == 200
    assert put_doc.json()["chunkCount"] == 1

    cols = (await c.get("/knowledge")).json()
    sop_col = next(col for col in cols if col["id"] == "sop-hr")
    assert sop_col["docCount"] == 1
    assert sop_col["chunkCount"] == 1
    assert sop_col["hasEmbedding"] is False

    detail = (await c.get("/knowledge/sop-hr/docs/cuti")).json()
    assert "12 hari cuti" in detail["content"]

    assert (await c.get("/knowledge", headers={"origin": "https://evil.example"})).status_code == 403
    os.environ["ENGINE_API_KEY"] = "kunci-knowledge"
    try:
        assert (await c.get("/knowledge")).status_code == 401
        assert (await c.get("/knowledge", headers={"x-engine-key": "kunci-knowledge"})).status_code == 200
    finally:
        os.environ.pop("ENGINE_API_KEY", None)

    os.environ["MAX_BODY_BYTES"] = "48"
    try:
        assert (
            await c.put("/knowledge/sop-hr/docs/besar", json={"content": "x" * 200})
        ).status_code == 413
    finally:
        os.environ.pop("MAX_BODY_BYTES", None)

    assert (await c.delete("/knowledge/sop-hr/docs/cuti")).status_code == 204
    assert (await c.get("/knowledge/sop-hr/docs/cuti")).status_code == 404
    assert (await c.delete("/knowledge/sop-hr/docs/cuti")).status_code == 404
    assert (await c.delete("/knowledge/sop-hr")).status_code == 204
    assert (await c.delete("/knowledge/sop-hr")).status_code == 404


async def test_knowledge_chunking_deterministik_dan_sync_disk() -> None:
    md = "\n".join(
        [
            "Teks pengantar sebelum heading.",
            "",
            "# Bab Satu",
            "",
            "Isi bab satu.",
            "",
            "## Sub Bagian",
            "",
            "```bash",
            "# komentar bash bukan heading",
            'echo "ok"',
            "```",
            "",
            "Paragraf penjelasan sub bagian.",
        ]
    )
    chunks = chunk_markdown(md, 1500, 150)
    assert len(chunks) == 3
    assert chunks[0]["heading"] == "(Pendahuluan)"
    assert chunks[1]["heading"] == "Bab Satu"
    assert chunks[2]["heading"] == "Bab Satu > Sub Bagian"
    assert "# komentar bash bukan heading" in chunks[2]["content"]

    long_doc = f"# Panjang\n\n{'Kata-satu ' * 25}\n\n{'Kata-dua ' * 25}"
    long_chunks = chunk_markdown(long_doc, 180, 30)
    assert len(long_chunks) >= 3
    assert all(len(ch["content"]) <= 180 for ch in long_chunks)

    with tempfile.TemporaryDirectory(prefix="alur-py-ksync-") as tmp:
        k_dir = Path(tmp)
        col_dir = k_dir / "panduan"
        col_dir.mkdir(parents=True, exist_ok=True)
        (col_dir / "_meta.json").write_text(json.dumps({"name": "Panduan"}), encoding="utf-8")
        (col_dir / "awal.md").write_text("# Mulai\n\nLangkah instalasi awal.", encoding="utf-8")
        ks = KnowledgeStore(k_dir, ":memory:", lambda _n: "")
        await ks.sync_all()
        assert len(ks.list_docs("panduan")) == 1

        (col_dir / "awal.md").write_text("# Mulai\n\nLangkah instalasi diperbarui.", encoding="utf-8")
        await ks.sync_all()
        res = await ks.search("panduan", "diperbarui", 5)
        assert len(res["chunks"]) == 1
        assert "diperbarui" in res["chunks"][0]["content"]
        ks.close()


async def test_knowledge_fts5_khusus_dan_hybrid_search_mock_embedding() -> None:
    embed_calls = {"count": 0}

    class EmbHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("content-length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            embed_calls["count"] += 1
            data = []
            for idx, txt in enumerate(body["input"]):
                low = str(txt).lower()
                v0 = 1.0 if re.search(r"sakit|demam|medis|dokter|istirahat", low) else 0.05
                v1 = 1.0 if re.search(r"uang|reimburse|kwitansi|biaya", low) else 0.05
                data.append({"index": idx, "embedding": [v0, v1, 0.1]})
            res_bytes = json.dumps({"data": data}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(res_bytes)

    emb_srv = ThreadingHTTPServer(("127.0.0.1", 0), EmbHandler)
    threading.Thread(target=emb_srv.serve_forever, daemon=True).start()
    emb_base = f"http://127.0.0.1:{emb_srv.server_address[1]}/v1"

    with tempfile.TemporaryDirectory(prefix="alur-py-hybrid-") as tmp:
        w_dir = Path(tmp) / "workflows"
        k_dir = Path(tmp) / "knowledge"
        w_dir.mkdir(parents=True, exist_ok=True)
        (w_dir / ".env").write_text("EMB_KEY=rahasia-emb\n", encoding="utf-8")
        st = Store(w_dir, ":memory:")
        ks = KnowledgeStore(k_dir, ":memory:", st.get_shared_credential)
        k_app = create_app(st, knowledge=ks)

        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=k_app), base_url="http://localhost") as kc:
                assert (await kc.put("/knowledge/kb-fts", json={"name": "FTS Only"})).status_code == 200
                await kc.put(
                    "/knowledge/kb-fts/docs/d1",
                    json={"content": "# Kode Error\n\nJika muncul kode a:b atau c, cek koneksi."},
                )
                sp = await kc.post("/knowledge/kb-fts/search", json={"query": '"a:b (c)*"', "topK": 5})
                assert sp.status_code == 200
                assert sp.json()["chunks"][0]["docId"] == "d1"

                assert (
                    await kc.put(
                        "/knowledge/kb-hybrid",
                        json={
                            "name": "Hybrid KB",
                            "embedding": {
                                "provider": "custom-url",
                                "baseUrl": emb_base,
                                "model": "mock-emb-v1",
                                "credential": "EMB_KEY",
                            },
                        },
                    )
                ).status_code == 200
                await kc.put(
                    "/knowledge/kb-hybrid/docs/izin-medis",
                    json={"content": "# Prosedur Istirahat\n\nKaryawan yang berhalangan medis wajib melampirkan surat dokter."},
                )
                await kc.put(
                    "/knowledge/kb-hybrid/docs/klaim-biaya",
                    json={"content": "# Klaim Reimburse\n\nSimpan kwitansi asli untuk penggantian biaya perjalanan."},
                )
                before_calls = embed_calls["count"]
                hy = await kc.post("/knowledge/kb-hybrid/search", json={"query": "saya sedang demam", "topK": 2})
                assert hy.status_code == 200
                chunks = hy.json()["chunks"]
                assert chunks[0]["docId"] == "izin-medis"
                assert chunks[0]["score"] > chunks[1]["score"]

                upd = await kc.put(
                    "/knowledge/kb-hybrid",
                    json={
                        "name": "Hybrid KB v2",
                        "embedding": {
                            "provider": "custom-url",
                            "baseUrl": emb_base,
                            "model": "mock-emb-v2",
                            "credential": "EMB_KEY",
                        },
                    },
                )
                assert upd.status_code == 200
                assert embed_calls["count"] > before_calls + 1
        finally:
            ks.close()
            st.close()
            emb_srv.shutdown()
            emb_srv.server_close()


async def test_knowledge_node_dan_agent_tool_kind_knowledge(env_ctx: dict[str, Any]) -> None:
    c: httpx.AsyncClient = env_ctx["client"]

    class ConvHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("content-length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            md = f"# Panduan PDF\n\nSumber: {body['url']}\n\n## Jam Kerja\n\nJam kerja resmi pukul 08:00 sampai 17:00 WIB."
            res_bytes = json.dumps({"markdown": md}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(res_bytes)

    conv_srv = ThreadingHTTPServer(("127.0.0.1", 0), ConvHandler)
    threading.Thread(target=conv_srv.serve_forever, daemon=True).start()
    conv_url = f"http://127.0.0.1:{conv_srv.server_address[1]}/pdf-to-md"

    try:
        assert (
            await _put(c, "k-bad", _single({"id": "x", "type": "knowledge", "params": {"operation": "search", "collection": "sop"}}))
        ).status_code == 400

        assert (await c.put("/knowledge/sop-kantor", json={"name": "SOP Kantor"})).status_code == 200

        assert (
            await _put(
                c,
                "ingest-pdf",
                {
                    "name": "Ingest PDF",
                    "nodes": [
                        {"id": "m", "type": "manualTrigger", "params": {}},
                        {
                            "id": "conv",
                            "type": "httpRequest",
                            "params": {"method": "POST", "url": conv_url, "body": {"url": "{{ json.pdfUrl }}"}, "field": "converted"},
                        },
                        {
                            "id": "simpan",
                            "type": "knowledge",
                            "params": {
                                "operation": "upsert",
                                "collection": "sop-kantor",
                                "docId": "{{ json.docId }}",
                                "content": "{{ json.converted.body.markdown }}",
                                "field": "ingest",
                            },
                        },
                        {"id": "r", "type": "result", "params": {}},
                    ],
                    "connections": [{"from": "m", "to": "conv"}, {"from": "conv", "to": "simpan"}, {"from": "simpan", "to": "r"}],
                },
            )
        ).status_code == 200
        ingest_res = await _run(c, "ingest-pdf", {"docId": "jam-kerja", "pdfUrl": "https://intranet.local/sop.pdf"})
        assert ingest_res["status"] == "success", ingest_res.get("error")
        assert ingest_res["output"][0]["ingest"] == {
            "collection": "sop-kantor",
            "docId": "jam-kerja",
            "chunkCount": 2,
            "indexed": True,
        }

        assert (
            await _put(
                c,
                "tanya-sop",
                {
                    "name": "Tanya SOP",
                    "nodes": [
                        {"id": "m", "type": "manualTrigger", "params": {}},
                        {
                            "id": "cari",
                            "type": "knowledge",
                            "params": {"operation": "search", "collection": "sop-kantor", "query": "{{ json.tanya }}", "topK": 3, "field": "knowledge"},
                        },
                        {
                            "id": "jawab",
                            "type": "llm",
                            "params": {"provider": "mock", "model": "text", "prompt": "Konteks:\n{{ json.knowledge.context }}\n\nTanya: {{ json.tanya }}"},
                        },
                        {"id": "r", "type": "result", "params": {}},
                    ],
                    "connections": [{"from": "m", "to": "cari"}, {"from": "cari", "to": "jawab"}, {"from": "jawab", "to": "r"}],
                },
            )
        ).status_code == 200
        rag_res = await _run(c, "tanya-sop", {"tanya": "pukul berapa jam kerja?"})
        assert rag_res["status"] == "success", rag_res.get("error")
        assert "08:00 sampai 17:00 WIB" in rag_res["output"][0]["llm"]

        await c.put(
            "/knowledge/sop-kantor/docs/kantor-bandung",
            json={"content": "# Cabang Bandung\n\nKantor cabang Bandung berlokasi di Jalan Asia Afrika."},
        )
        assert (
            await _put(
                c,
                "agent-knowledge",
                {
                    "name": "Agent Knowledge",
                    "nodes": [
                        {"id": "m", "type": "manualTrigger", "params": {}},
                        {
                            "id": "a",
                            "type": "agent",
                            "params": {
                                "provider": "mock",
                                "model": "agent-q:cari_sop",
                                "prompt": "cari info",
                                "tools": [
                                    {
                                        "kind": "knowledge",
                                        "name": "cari_sop",
                                        "description": "Cari info kantor di SOP",
                                        "collection": "sop-kantor",
                                        "topK": 3,
                                    }
                                ],
                            },
                        },
                    ],
                    "connections": [{"from": "m", "to": "a"}],
                },
            )
        ).status_code == 200
        agent_k = await _run(c, "agent-knowledge")
        assert agent_k["status"] == "success", agent_k.get("error")
        k_calls = agent_k["nodes"]["a"]["meta"]["toolCalls"]
        assert len(k_calls) == 1
        assert k_calls[0]["status"] == 200
        assert "Jalan Asia Afrika" in k_calls[0]["response"]["context"]
        assert "Jalan Asia Afrika" in agent_k["output"][0]["llm"]

        assert (
            await _put(
                c,
                "hapus-sop",
                _single({"id": "x", "type": "knowledge", "params": {"operation": "delete", "collection": "sop-kantor", "docId": "{{ json.docId }}", "field": "hasil"}}),
            )
        ).status_code == 200
        del_ok = await _run(c, "hapus-sop", {"docId": "jam-kerja"})
        assert del_ok["output"][0]["hasil"] == {"collection": "sop-kantor", "docId": "jam-kerja", "deleted": True}
        del_miss = await _run(c, "hapus-sop", {"docId": "jam-kerja"})
        assert del_miss["output"][0]["hasil"] == {"collection": "sop-kantor", "docId": "jam-kerja", "deleted": False}
    finally:
        conv_srv.shutdown()
        conv_srv.server_close()


async def test_hapus_riwayat_execution_dan_recovery_node_running(tmp_path: Path) -> None:
    db_path = tmp_path / "e.db"
    conn = sqlite3.connect(db_path)
    conn.execute(
        "CREATE TABLE executions (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, started_at TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', finished_at TEXT)"
    )
    running_exec = {
        "id": "exec-node-running",
        "workflowId": "wf-del",
        "status": "running",
        "startedAt": "2026-01-01T00:00:00.000Z",
        "workflow": {"name": "wf-del", "nodes": [{"id": "m", "type": "manualTrigger", "params": {}}], "connections": []},
        "nodes": {
            "m": {"status": "success", "input": [{}], "output": {"main": [{}]}},
            "h": {"status": "running", "input": [{}], "startedAt": "2026-01-01T00:00:00.100Z"},
        },
        "output": [],
    }
    conn.execute(
        "INSERT INTO executions (id, workflow_id, started_at, data, status, finished_at) VALUES (?, ?, ?, ?, ?, ?)",
        (running_exec["id"], running_exec["workflowId"], running_exec["startedAt"], json.dumps(running_exec), "running", None),
    )
    conn.commit()
    conn.close()

    local_store = Store(workflows_dir=tmp_path, db_path=db_path)
    app = create_app(local_store)
    try:
        recovered = local_store.get_execution("exec-node-running")
        assert recovered is not None
        assert recovered["status"] == "failed"
        assert recovered["nodes"]["h"]["status"] == "failed"
        assert "engine berhenti" in recovered["nodes"]["h"]["error"]

        wf_ok = {
            "name": "WF Del",
            "nodes": [{"id": "m", "type": "manualTrigger", "params": {}}, {"id": "c", "type": "code", "params": {"code": "return items"}}],
            "connections": [{"from": "m", "to": "c"}],
        }
        wf_fail = {
            "name": "WF Fail",
            "nodes": [{"id": "m", "type": "manualTrigger", "params": {}}, {"id": "c", "type": "code", "params": {"code": "throw new Error('boom')"}}],
            "connections": [{"from": "m", "to": "c"}],
        }
        wf_wait = {
            "name": "WF Wait",
            "nodes": [{"id": "m", "type": "manualTrigger", "params": {}}, {"id": "a", "type": "approval", "params": {}}],
            "connections": [{"from": "m", "to": "a"}],
        }

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:5050") as c:
            assert (await c.put("/workflows/wf-del", json=wf_ok)).status_code == 200
            ex_s1 = (await c.post("/workflows/wf-del/run", json={})).json()
            assert (await c.post("/workflows/wf-del/run", json={})).json()["status"] == "success"
            assert (await c.put("/workflows/wf-del", json=wf_fail)).status_code == 200
            assert (await c.post("/workflows/wf-del/run", json={})).json()["status"] == "failed"
            assert (await c.put("/workflows/wf-del", json=wf_wait)).status_code == 200
            ex_w = (await c.post("/workflows/wf-del/run", json={})).json()
            assert (await c.put("/workflows/wf-lain", json=wf_ok)).status_code == 200
            ex_lain = (await c.post("/workflows/wf-lain/run", json={})).json()

            local_store.save_execution({**ex_s1, "id": "sedang-jalan", "status": "running", "finishedAt": None})

            assert (await c.delete("/executions/tidak-ada")).status_code == 404
            assert (await c.delete("/executions/sedang-jalan")).status_code == 409
            assert (await c.delete(f"/executions/{ex_s1['id']}")).status_code == 204
            assert (await c.get(f"/executions/{ex_s1['id']}")).status_code == 404

            assert (await c.delete("/executions")).status_code == 400
            assert (await c.delete("/executions?workflowId=../bad")).status_code == 400

            clr = await c.delete("/executions?workflowId=wf-del")
            assert clr.status_code == 200
            assert clr.json() == {"deleted": 3}

            rem_ids = sorted(e["id"] for e in local_store.list_executions("wf-del"))
            assert rem_ids == sorted([ex_w["id"], "sedang-jalan"])
            assert (await c.get(f"/executions/{ex_lain['id']}")).status_code == 200

            assert (await c.delete(f"/executions/{ex_w['id']}")).status_code == 204
            assert (await c.get(f"/executions/{ex_w['id']}")).status_code == 404
    finally:
        local_store.close()


def test_live_websocket_async_run_approve_dan_proteksi(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    gate_hit = threading.Event()
    gate_release = threading.Event()

    class SlowHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:
            if self.path == "/tahan":
                gate_hit.set()
                gate_release.wait(timeout=5.0)
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": True}).encode())
                return
            self.send_response(404)
            self.end_headers()

    slow_srv = ThreadingHTTPServer(("127.0.0.1", 0), SlowHandler)
    threading.Thread(target=slow_srv.serve_forever, daemon=True).start()
    slow_url = f"http://127.0.0.1:{slow_srv.server_address[1]}"

    local_store = Store(workflows_dir=tmp_path, db_path=":memory:")
    events = EventBus()
    app = create_app(local_store, events=events)

    try:
        with TestClient(app, base_url="http://127.0.0.1:5050") as tc:
            wf = {
                "name": "Live Test",
                "nodes": [
                    {"id": "m", "type": "manualTrigger", "params": {}},
                    {"id": "h", "type": "httpRequest", "params": {"url": f"{slow_url}/tahan", "field": "http"}},
                    {"id": "ap", "type": "approval", "params": {"message": "Setujui?"}},
                    {"id": "c", "type": "code", "params": {"code": "return items.map(i => ({ ...i, done: true }))"}},
                ],
                "connections": [
                    {"from": "m", "output": "main", "to": "h"},
                    {"from": "h", "output": "main", "to": "ap"},
                    {"from": "ap", "output": "approved", "to": "c"},
                ],
            }
            assert tc.put("/workflows/wf-live", json=wf).status_code == 200

            ws_headers = {"host": "127.0.0.1:5050"}
            with tc.websocket_connect("/ws", headers=ws_headers) as ws:
                ws.send_json({"type": "ping"})
                assert ws.receive_json() == {"type": "pong"}

                ws.send_json({"type": "subscribe", "workflowId": "wf-live"})
                assert ws.receive_json() == {"type": "subscribed", "workflowId": "wf-live"}

                run_res = tc.post("/workflows/wf-live/run?async=1", json={"n": 1})
                assert run_res.status_code == 202
                initial = run_res.json()
                assert initial["status"] == "running"
                exec_id = initial["id"]

                collected: list[dict[str, Any]] = []

                def recv_until(pred: Any) -> dict[str, Any]:
                    for ev in collected:
                        if pred(ev):
                            return ev
                    for _ in range(30):
                        ev = ws.receive_json()
                        collected.append(ev)
                        if pred(ev):
                            return ev
                    raise AssertionError(f"event tidak diterima: {[e.get('type') for e in collected]}")

                assert gate_hit.wait(timeout=5.0)
                recv_until(lambda e: e.get("type") == "node.started" and e.get("executionId") == exec_id and e.get("nodeId") == "h")
                mid = tc.get(f"/executions/{exec_id}").json()
                assert mid["status"] == "running"
                assert mid["nodes"]["h"]["status"] == "running"

                gate_release.set()
                recv_until(lambda e: e.get("type") == "execution.updated" and e.get("executionId") == exec_id and e.get("status") == "waiting")

                app_res = tc.post(f"/executions/{exec_id}/approve?async=1", json={"approved": [0], "rejected": []})
                assert app_res.status_code == 202
                fin = recv_until(lambda e: e.get("type") == "execution.finished" and e.get("executionId") == exec_id)
                assert fin["status"] == "success"
                assert fin["output"][0]["done"] is True

                ev_types = [e["type"] for e in collected if e.get("executionId") == exec_id]
                assert "execution.started" in ev_types
                assert "node.started" in ev_types
                assert "node.finished" in ev_types
                assert "execution.updated" in ev_types
                assert "execution.finished" in ev_types

                assert tc.delete(f"/executions/{exec_id}").status_code == 204
                del_ev = recv_until(lambda e: e.get("type") == "execution.deleted" and e.get("executionId") == exec_id)
                assert del_ev["workflowId"] == "wf-live"

                sync_ex = tc.post("/workflows/wf-live/run", json={}).json()
                assert sync_ex["status"] == "waiting"
                sync_app = tc.post(f"/executions/{sync_ex['id']}/approve", json={"approved": [0], "rejected": []})
                assert sync_app.status_code == 200
                assert sync_app.json()["status"] == "success"
                assert tc.delete("/executions?workflowId=wf-live").status_code == 200
                clr_ev = recv_until(lambda e: e.get("type") == "executions.cleared" and e.get("workflowId") == "wf-live")
                assert clr_ev["deletedIds"] == [sync_ex["id"]]

            # Proteksi Origin asing dan ENGINE_API_KEY
            with pytest.raises(WebSocketDisconnect) as exc_origin:
                with tc.websocket_connect("/ws", headers={**ws_headers, "origin": "https://evil.example"}):
                    pass
            assert exc_origin.value.code == 1008

            monkeypatch.setenv("ENGINE_API_KEY", "kunci-ws-py")
            with pytest.raises(WebSocketDisconnect) as exc_key:
                with tc.websocket_connect("/ws", headers=ws_headers):
                    pass
            assert exc_key.value.code == 1008

            with tc.websocket_connect("/ws", headers={**ws_headers, "x-engine-key": "kunci-ws-py"}) as ws_auth:
                ws_auth.send_json({"type": "ping"})
                assert ws_auth.receive_json() == {"type": "pong"}
    finally:
        gate_release.set()
        slow_srv.shutdown()
        slow_srv.server_close()
        local_store.close()
