"""HTTP API FastAPI: proteksi endpoint admin, CRUD workflows, webhook, executions, & approve."""

from __future__ import annotations

import asyncio
import copy
import json
import os
import sys
import uuid
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import parse_qsl, unquote, urlsplit

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from alur_engine.engine import (
    check_decision,
    create_execution,
    execute,
    finish_resume,
    prepare_resume,
    run_created_execution,
    waiting_node,
)
from alur_engine.events import EventBus
from alur_engine.knowledge import (
    KnowledgeNotFoundError,
    KnowledgeStore,
    KnowledgeValidationError,
)
from alur_engine.net import PayloadTooLargeError, env_int, read_limited_request_body, safe_equal
from alur_engine.scheduler import Scheduler
from alur_engine.schema import validate
from alur_engine.store import ID_RE, CorruptWorkflowError, Store

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "[::1]", "::1"})


def _extract_hostname(host_or_url: str) -> str | None:
    raw = host_or_url.strip()
    if not raw:
        return None
    try:
        parsed = urlsplit(raw if "://" in raw else f"http://{raw}")
        host = parsed.hostname
        return host.lower() if host else None
    except ValueError:
        return None


def _is_origin_allowed(origin: str) -> bool:
    allowed = {s.strip().lower() for s in os.environ.get("ALLOWED_ORIGINS", "").split(",") if s.strip()}
    if origin.lower() in allowed:
        return True
    try:
        parsed = urlsplit(origin)
        return parsed.scheme.lower() in ("http", "https") and (parsed.hostname or "").lower() in LOOPBACK_HOSTS
    except ValueError:
        return False


def _is_async_req(request: Request) -> bool:
    return request.query_params.get("async") in ("1", "true")


def create_app(
    store: Store,
    scheduler: Scheduler | None = None,
    lifespan: Any = None,
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> FastAPI:
    app = FastAPI(title="alur-in engine", lifespan=lifespan)
    event_bus = events or EventBus()
    knowledge_store = knowledge or KnowledgeStore(
        knowledge_dir=store.workflows_dir / ".knowledge",
        db_path=":memory:",
        get_shared_credential=store.get_shared_credential,
    )
    # Simpan referensi background task webhook timeout agar tidak di-GC oleh Python.
    background_runs: set[asyncio.Task[Any]] = set()
    approve_locks: dict[str, asyncio.Lock] = {}

    async def _read_body_text(request: Request) -> str:
        raw = await read_limited_request_body(request, env_int("MAX_BODY_BYTES", 2 * 1024 * 1024), "body request")
        return raw.decode("utf-8", errors="replace")

    def _check_wf_id(wf_id: str) -> str:
        if not ID_RE.match(wf_id):
            raise HTTPException(status_code=400, detail=f'id workflow tidak valid: "{wf_id}"')
        return wf_id

    def _load(wf_id: str) -> Any:
        raw = store.get_workflow(wf_id)
        if raw is None:
            raise HTTPException(status_code=404, detail=f'workflow "{wf_id}" tidak ditemukan')
        v = validate(raw)
        if not v.ok:
            raise HTTPException(status_code=400, detail={"errors": v.errors})
        return v

    @app.middleware("http")
    async def admin_security_middleware(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        raw_path_bytes = request.scope.get("raw_path")
        raw_path = raw_path_bytes.decode("utf-8", errors="ignore") if isinstance(raw_path_bytes, (bytes, bytearray)) else request.url.path
        raw_parts = raw_path.split("/", 3)
        if len(raw_parts) >= 3 and raw_parts[1] in ("workflows", "webhook", "knowledge") and raw_parts[2]:
            decoded_id = unquote(raw_parts[2])
            if not ID_RE.match(decoded_id):
                label = "koleksi" if raw_parts[1] == "knowledge" else "workflow"
                return JSONResponse({"error": f'id {label} tidak valid: "{decoded_id}"'}, status_code=400)

        path = request.url.path
        if path == "/webhook" or path.startswith("/webhook/"):
            return await call_next(request)

        bind_host = os.environ.get("HOST", "127.0.0.1").lower()
        if bind_host in LOOPBACK_HOSTS:
            header_host = request.headers.get("host")
            req_host = _extract_hostname(header_host if header_host is not None else str(request.url))
            if not req_host or req_host not in LOOPBACK_HOSTS:
                return JSONResponse({"error": "header Host tidak diizinkan"}, status_code=403)

        origin = request.headers.get("origin")
        if origin is not None and not _is_origin_allowed(origin):
            return JSONResponse({"error": "origin tidak diizinkan"}, status_code=403)

        fetch_site = request.headers.get("sec-fetch-site")
        if fetch_site == "cross-site" and (origin is None or not _is_origin_allowed(origin)):
            return JSONResponse({"error": "request lintas situs ditolak"}, status_code=403)

        if request.method in ("POST", "PUT", "DELETE", "PATCH"):
            ct = (request.headers.get("content-type") or "").lower()
            if "application/x-www-form-urlencoded" in ct or "multipart/form-data" in ct:
                return JSONResponse({"error": "content-type form tidak diizinkan pada API engine"}, status_code=415)

        expected_key = os.environ.get("ENGINE_API_KEY")
        if expected_key:
            auth = request.headers.get("authorization", "")
            bearer = auth[7:].strip() if auth.lower().startswith("bearer ") else None
            given = request.headers.get("x-engine-key") or bearer or ""
            if not given or not safe_equal(given, expected_key):
                return JSONResponse({"error": "autentikasi engine diperlukan"}, status_code=401)

        return await call_next(request)

    @app.exception_handler(PayloadTooLargeError)
    async def handle_too_large(_request: Request, exc: PayloadTooLargeError) -> JSONResponse:
        return JSONResponse({"error": str(exc)}, status_code=413)

    @app.exception_handler(KnowledgeNotFoundError)
    async def handle_knowledge_not_found(_request: Request, exc: KnowledgeNotFoundError) -> JSONResponse:
        return JSONResponse({"error": str(exc)}, status_code=404)

    @app.exception_handler(KnowledgeValidationError)
    async def handle_knowledge_validation(_request: Request, exc: KnowledgeValidationError) -> JSONResponse:
        return JSONResponse({"error": str(exc)}, status_code=400)

    @app.exception_handler(CorruptWorkflowError)
    async def handle_corrupt(_request: Request, exc: CorruptWorkflowError) -> JSONResponse:
        return JSONResponse({"error": str(exc), "errors": [{"message": str(exc)}]}, status_code=400)

    @app.exception_handler(HTTPException)
    async def handle_http_exc(_request: Request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict):
            return JSONResponse(exc.detail, status_code=exc.status_code)
        return JSONResponse({"error": str(exc.detail)}, status_code=exc.status_code)

    @app.get("/credentials")
    async def list_shared_credentials() -> dict[str, Any]:
        return {"credentials": store.list_shared_credentials()}

    @app.get("/workflows")
    async def list_workflows() -> list[dict[str, Any]]:
        return store.list_workflows()

    @app.get("/workflows/{wf_id}")
    async def get_workflow(wf_id: str) -> Response:
        _check_wf_id(wf_id)
        wf = store.get_workflow(wf_id)
        if wf is None:
            return JSONResponse({"error": "workflow tidak ditemukan"}, status_code=404)
        return JSONResponse(wf)

    @app.get("/workflows/{wf_id}/credentials")
    async def list_credentials(wf_id: str) -> dict[str, Any]:
        _check_wf_id(wf_id)
        return {"credentials": store.list_credentials(wf_id)}

    @app.put("/workflows/{wf_id}")
    async def put_workflow(wf_id: str, request: Request) -> Response:
        _check_wf_id(wf_id)
        text = await _read_body_text(request)
        try:
            raw = json.loads(text) if text else None
        except json.JSONDecodeError:
            raw = None
        v = validate(raw)
        if not v.ok:
            return JSONResponse({"errors": v.errors}, status_code=400)
        store.save_workflow(wf_id, v.workflow)
        if scheduler is not None:
            scheduler.sync(wf_id)
        return JSONResponse(v.workflow)

    @app.delete("/workflows/{wf_id}")
    async def delete_workflow(wf_id: str) -> Response:
        _check_wf_id(wf_id)
        if not store.delete_workflow(wf_id):
            return JSONResponse({"error": "workflow tidak ditemukan"}, status_code=404)
        if scheduler is not None:
            scheduler.sync(wf_id)
        return Response(status_code=204)

    @app.post("/workflows/{wf_id}/run")
    async def run_workflow(wf_id: str, request: Request) -> Response:
        _check_wf_id(wf_id)
        v = _load(wf_id)
        text = await _read_body_text(request)
        try:
            body: Any = json.loads(text) if text else {}
        except json.JSONDecodeError:
            return JSONResponse({"error": "body harus JSON"}, status_code=400)
        raw_list = body if isinstance(body, list) else [body]
        items = [b if isinstance(b, dict) else {"value": b} for b in raw_list]
        if _is_async_req(request):
            exec_data = create_execution(store, wf_id, v, events=event_bus)
            snapshot = copy.deepcopy(exec_data)

            async def _bg_run() -> None:
                try:
                    await run_created_execution(
                        store, exec_data, v.order, items, knowledge=knowledge_store, events=event_bus
                    )
                except Exception as exc:
                    print(f"async run gagal: {exc}", file=sys.stderr)

            task = asyncio.create_task(_bg_run())
            background_runs.add(task)
            task.add_done_callback(background_runs.discard)
            return JSONResponse(snapshot, status_code=202)
        exec_res = await execute(store, wf_id, v, items, knowledge=knowledge_store, events=event_bus)
        return JSONResponse(exec_res)

    @app.api_route(
        "/webhook/{workflow_id}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
    )
    async def handle_webhook(workflow_id: str, request: Request) -> Response:
        _check_wf_id(workflow_id)
        try:
            raw = store.get_workflow(workflow_id)
        except CorruptWorkflowError:
            return JSONResponse({"error": "workflow tidak valid"}, status_code=400)

        if raw is None:
            return JSONResponse({"error": f'workflow "{workflow_id}" tidak ditemukan'}, status_code=404)

        v = validate(raw)
        if not v.ok:
            return JSONResponse({"error": "workflow tidak valid"}, status_code=400)

        trigger = next((n for n in v.order if n["type"] == "webhookTrigger"), None)
        if trigger is None:
            return JSONResponse({"error": f'workflow "{workflow_id}" tidak punya webhook trigger'}, status_code=404)

        secret_name = trigger["params"].get("secret")
        if secret_name:
            try:
                expected_secret = store.get_credential(workflow_id, secret_name)
            except Exception as exc:
                raise HTTPException(status_code=500, detail=str(exc)) from exc
            given = request.headers.get("x-alur-secret", "")
            if not given or not safe_equal(given, expected_secret):
                return JSONResponse({"error": "header x-alur-secret tidak valid"}, status_code=401)

        text = await _read_body_text(request)
        ct = request.headers.get("content-type", "").lower()
        body: Any = None
        if text and "application/x-www-form-urlencoded" in ct:
            body = dict(parse_qsl(text, keep_blank_values=True))
        elif text:
            try:
                body = json.loads(text)
            except json.JSONDecodeError:
                body = text

        headers = {k.lower(): v for k, v in request.headers.items()}
        for h in ("authorization", "cookie", "proxy-authorization", "x-alur-secret"):
            headers.pop(h, None)

        query = dict(request.query_params)
        item = {"method": request.method, "headers": headers, "query": query, "body": body}

        ms = env_int("WEBHOOK_TIMEOUT_MS", 30_000)
        execution_id = str(uuid.uuid4())
        run_task = asyncio.create_task(
            execute(store, workflow_id, v, [item], execution_id, knowledge=knowledge_store, events=event_bus)
        )
        background_runs.add(run_task)
        run_task.add_done_callback(background_runs.discard)

        done, _ = await asyncio.wait({run_task}, timeout=ms / 1000.0)
        if not done:
            return JSONResponse(
                {"error": f"workflow belum selesai setelah {ms / 1000:g} detik", "executionId": execution_id},
                status_code=504,
            )

        exec_res = run_task.result()
        if exec_res["status"] == "failed":
            return JSONResponse({"error": exec_res.get("error"), "executionId": exec_res["id"]}, status_code=500)
        if exec_res["status"] == "waiting":
            return JSONResponse({"executionId": exec_res["id"], "status": exec_res["status"]}, status_code=202)
        out = exec_res["output"]
        return JSONResponse(out[0] if len(out) == 1 else out)

    @app.get("/executions")
    async def list_executions(workflowId: str | None = None, limit: str | None = None) -> Response:
        if limit is None or limit == "":
            limit_val = 100
        else:
            try:
                # Tolak float seperti "1.5" dan nilai di luar 1..1000.
                if not limit.lstrip("-").isdigit():
                    raise ValueError
                limit_val = int(limit)
                if limit_val < 1 or limit_val > 1000:
                    raise ValueError
            except ValueError:
                return JSONResponse({"error": "limit harus bilangan bulat 1..1000"}, status_code=400)
        return JSONResponse(store.list_executions(workflowId, limit_val))

    @app.get("/executions/{exec_id}")
    async def get_execution(exec_id: str) -> Response:
        e = store.get_execution(exec_id)
        if e is None:
            return JSONResponse({"error": "execution tidak ditemukan"}, status_code=404)
        return JSONResponse(e)

    @app.delete("/executions")
    async def clear_executions(workflowId: str | None = None) -> Response:
        wf_id = workflowId or ""
        if not ID_RE.match(wf_id):
            return JSONResponse({"error": "workflowId wajib diisi dan valid"}, status_code=400)
        deleted_ids = store.clear_executions(wf_id)
        if deleted_ids:
            event_bus.emit(
                {
                    "type": "executions.cleared",
                    "workflowId": wf_id,
                    "deletedIds": deleted_ids,
                    "deleted": len(deleted_ids),
                }
            )
        return JSONResponse({"deleted": len(deleted_ids)})

    @app.delete("/executions/{exec_id}")
    async def delete_execution(exec_id: str) -> Response:
        status, wf_id = store.delete_execution(exec_id)
        if status == "not_found":
            return JSONResponse({"error": "execution tidak ditemukan"}, status_code=404)
        if status != "deleted":
            return JSONResponse({"error": "execution sedang berjalan dan tidak dapat dihapus"}, status_code=409)
        if wf_id is not None:
            event_bus.emit(
                {
                    "type": "execution.deleted",
                    "workflowId": wf_id,
                    "executionId": exec_id,
                }
            )
        return Response(status_code=204)

    @app.post("/executions/{exec_id}/approve")
    async def approve_execution(exec_id: str, request: Request) -> Response:
        text = await _read_body_text(request)
        try:
            body: Any = json.loads(text) if text else None
        except json.JSONDecodeError:
            body = None

        if not isinstance(body, dict):
            body = {}
        approved = body.get("approved") if "approved" in body else []
        rejected = body.get("rejected") if "rejected" in body else []
        if not isinstance(approved, list) or not isinstance(rejected, list):
            return JSONResponse({"error": "approved dan rejected harus array indeks"}, status_code=400)
        decision = {"approved": approved, "rejected": rejected}

        lock = approve_locks.setdefault(exec_id, asyncio.Lock())
        async with lock:
            # Dari pembacaan status hingga save_execution('running') tidak ada await agar panggilan ganda tertolak 409.
            exec_data = store.get_execution(exec_id)
            if exec_data is None:
                return JSONResponse({"error": "execution tidak ditemukan"}, status_code=404)
            node_id = waiting_node(exec_data) if exec_data.get("status") == "waiting" else None
            if node_id is None:
                return JSONResponse(
                    {"error": f'execution berstatus {exec_data.get("status")}, bukan waiting'},
                    status_code=409,
                )
            waiting_wf_node = next((n for n in exec_data["workflow"]["nodes"] if n["id"] == node_id), None)
            if waiting_wf_node is not None and waiting_wf_node.get("type") == "executeWorkflow":
                waiting_child_id = str((exec_data["nodes"][node_id].get("meta") or {}).get("waitingChildExecutionId", ""))
                return JSONResponse(
                    {"error": f'execution sedang menunggu persetujuan sub-workflow "{waiting_child_id}"'},
                    status_code=409,
                )
            problem = check_decision(len(exec_data["nodes"][node_id]["input"]), decision)
            if problem:
                return JSONResponse({"error": problem}, status_code=400)
            v = validate(exec_data["workflow"])
            if not v.ok:
                return JSONResponse({"errors": v.errors}, status_code=400)
            prepare_resume(store, exec_data, decision, events=event_bus)

        if _is_async_req(request):
            snapshot = copy.deepcopy(exec_data)

            async def _bg_resume() -> None:
                try:
                    await finish_resume(store, exec_data, v.order, knowledge=knowledge_store, events=event_bus)
                except Exception as exc:
                    print(f"async approve gagal: {exc}", file=sys.stderr)

            task = asyncio.create_task(_bg_resume())
            background_runs.add(task)
            task.add_done_callback(background_runs.discard)
            return JSONResponse(snapshot, status_code=202)

        resumed = await finish_resume(store, exec_data, v.order, knowledge=knowledge_store, events=event_bus)
        return JSONResponse(resumed)

    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket) -> None:
        bind_host = os.environ.get("HOST", "127.0.0.1").lower()
        if bind_host in LOOPBACK_HOSTS:
            header_host = websocket.headers.get("host")
            req_host = _extract_hostname(header_host if header_host is not None else str(websocket.url))
            if not req_host or req_host not in LOOPBACK_HOSTS:
                await websocket.close(code=1008)
                return

        origin = websocket.headers.get("origin")
        if origin is not None and not _is_origin_allowed(origin):
            await websocket.close(code=1008)
            return

        expected_key = os.environ.get("ENGINE_API_KEY")
        if expected_key:
            auth = websocket.headers.get("authorization", "")
            bearer = auth[7:].strip() if auth.lower().startswith("bearer ") else None
            given = websocket.headers.get("x-engine-key") or bearer or ""
            if not given or not safe_equal(given, expected_key):
                await websocket.close(code=1008)
                return

        await websocket.accept()
        sub = event_bus.subscribe()
        init_wf = websocket.query_params.get("workflowId")
        if init_wf and ID_RE.match(init_wf):
            sub.workflow_ids.add(init_wf)
        init_exec = websocket.query_params.get("executionId")
        if init_exec:
            sub.execution_ids.add(init_exec)

        send_lock = asyncio.Lock()

        async def _send_json(payload: dict[str, Any]) -> None:
            async with send_lock:
                await websocket.send_json(payload)

        async def _sender() -> None:
            try:
                while True:
                    ev = await sub.queue.get()
                    await _send_json(ev)
            except asyncio.CancelledError:
                return
            except Exception:
                return

        sender_task = asyncio.create_task(_sender())
        try:
            while True:
                raw_text = await websocket.receive_text()
                try:
                    msg = json.loads(raw_text)
                except json.JSONDecodeError:
                    continue
                if not isinstance(msg, dict):
                    continue
                msg_type = msg.get("type")
                wf_id_raw = msg.get("workflowId")
                exec_id_raw = msg.get("executionId")
                wf_id = wf_id_raw if isinstance(wf_id_raw, str) and ID_RE.match(wf_id_raw) else None
                exec_id = exec_id_raw if isinstance(exec_id_raw, str) and exec_id_raw else None

                if msg_type == "subscribe":
                    if wf_id:
                        sub.workflow_ids.add(wf_id)
                    if exec_id:
                        sub.execution_ids.add(exec_id)
                    ack: dict[str, Any] = {"type": "subscribed"}
                    if wf_id:
                        ack["workflowId"] = wf_id
                    if exec_id:
                        ack["executionId"] = exec_id
                    await _send_json(ack)
                elif msg_type == "unsubscribe":
                    if wf_id:
                        sub.workflow_ids.discard(wf_id)
                    if exec_id:
                        sub.execution_ids.discard(exec_id)
                    unack: dict[str, Any] = {"type": "unsubscribed"}
                    if wf_id:
                        unack["workflowId"] = wf_id
                    if exec_id:
                        unack["executionId"] = exec_id
                    await _send_json(unack)
                elif msg_type == "ping":
                    await _send_json({"type": "pong"})
        except WebSocketDisconnect:
            pass
        finally:
            sender_task.cancel()
            event_bus.unsubscribe(sub)

    # ---------- HTTP API Knowledge (/knowledge/*) ----------

    @app.get("/knowledge")
    async def list_knowledge_collections() -> list[dict[str, Any]]:
        return knowledge_store.list_collections()

    @app.put("/knowledge/{collection_id}")
    async def put_knowledge_collection(collection_id: str, request: Request) -> Response:
        text = await _read_body_text(request)
        try:
            raw = json.loads(text) if text else None
        except json.JSONDecodeError:
            raw = None
        return JSONResponse(await knowledge_store.put_collection(collection_id, raw))

    @app.delete("/knowledge/{collection_id}")
    async def delete_knowledge_collection(collection_id: str) -> Response:
        if not knowledge_store.delete_collection(collection_id):
            return JSONResponse({"error": "koleksi tidak ditemukan"}, status_code=404)
        return Response(status_code=204)

    @app.get("/knowledge/{collection_id}/docs")
    async def list_knowledge_docs(collection_id: str) -> list[dict[str, Any]]:
        return knowledge_store.list_docs(collection_id)

    @app.get("/knowledge/{collection_id}/docs/{doc_id}")
    async def get_knowledge_doc(collection_id: str, doc_id: str) -> dict[str, Any]:
        return knowledge_store.get_doc(collection_id, doc_id)

    @app.put("/knowledge/{collection_id}/docs/{doc_id}")
    async def put_knowledge_doc(collection_id: str, doc_id: str, request: Request) -> Response:
        text = await _read_body_text(request)
        try:
            parsed = json.loads(text) if text else None
        except json.JSONDecodeError:
            return JSONResponse({"error": "body harus JSON berisi { content }"}, status_code=400)
        if not isinstance(parsed, dict) or not isinstance(parsed.get("content"), str):
            return JSONResponse({"error": 'field "content" wajib bertipe string'}, status_code=400)
        return JSONResponse(await knowledge_store.put_doc(collection_id, doc_id, parsed["content"]))

    @app.delete("/knowledge/{collection_id}/docs/{doc_id}")
    async def delete_knowledge_doc(collection_id: str, doc_id: str) -> Response:
        res = knowledge_store.delete_doc(collection_id, doc_id)
        if not res["deleted"]:
            return JSONResponse({"error": "dokumen tidak ditemukan"}, status_code=404)
        return Response(status_code=204)

    @app.post("/knowledge/{collection_id}/search")
    async def search_knowledge(collection_id: str, request: Request) -> Response:
        text = await _read_body_text(request)
        try:
            body = json.loads(text) if text else None
        except json.JSONDecodeError:
            return JSONResponse({"error": "body harus JSON"}, status_code=400)
        if not isinstance(body, dict) or not isinstance(body.get("query"), str):
            return JSONResponse({"error": 'field "query" wajib bertipe string'}, status_code=400)
        raw_top_k = body.get("topK", 5)
        if isinstance(raw_top_k, bool) or not isinstance(raw_top_k, int):
            return JSONResponse({"error": "topK harus bilangan bulat 1..20"}, status_code=400)
        return JSONResponse(await knowledge_store.search(collection_id, body["query"], raw_top_k))

    return app
