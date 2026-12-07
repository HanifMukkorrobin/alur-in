"""HTTP API FastAPI: proteksi endpoint admin, CRUD workflows, webhook, executions, & approve."""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import parse_qsl, unquote, urlsplit

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from alur_engine.engine import check_decision, execute, prepare_resume, waiting_node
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


def create_app(store: Store, scheduler: Scheduler | None = None, lifespan: Any = None) -> FastAPI:
    app = FastAPI(title="alur-in engine", lifespan=lifespan)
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
        if len(raw_parts) >= 3 and raw_parts[1] in ("workflows", "webhook") and raw_parts[2]:
            decoded_id = unquote(raw_parts[2])
            if not ID_RE.match(decoded_id):
                return JSONResponse({"error": f'id workflow tidak valid: "{decoded_id}"'}, status_code=400)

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

    @app.exception_handler(CorruptWorkflowError)
    async def handle_corrupt(_request: Request, exc: CorruptWorkflowError) -> JSONResponse:
        return JSONResponse({"error": str(exc), "errors": [{"message": str(exc)}]}, status_code=400)

    @app.exception_handler(HTTPException)
    async def handle_http_exc(_request: Request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict):
            return JSONResponse(exc.detail, status_code=exc.status_code)
        return JSONResponse({"error": str(exc.detail)}, status_code=exc.status_code)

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
        exec_res = await execute(store, wf_id, v, items)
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
        run_task = asyncio.create_task(execute(store, workflow_id, v, [item], execution_id))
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
            problem = check_decision(len(exec_data["nodes"][node_id]["input"]), decision)
            if problem:
                return JSONResponse({"error": problem}, status_code=400)
            v = validate(exec_data["workflow"])
            if not v.ok:
                return JSONResponse({"errors": v.errors}, status_code=400)
            prepare_resume(store, exec_data, decision)

        from alur_engine.engine import _proceed

        resumed = await _proceed(store, exec_data, v.order, [])
        return JSONResponse(resumed)

    return app
