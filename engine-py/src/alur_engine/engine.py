"""Eksekutor Workflow sekuensial, status Skipped/Waiting, resume Approval, & notifikasi."""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import uuid
from datetime import UTC, datetime
from typing import Any

from alur_engine.net import env_int, safe_request_raw
from alur_engine.nodes import RUNNERS, Item, resolve, to_str
from alur_engine.schema import TRIGGERS, ValidationOk
from alur_engine.store import Store

_in_flight_notifications: set[asyncio.Task[None]] = set()


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


async def flush_notifications() -> None:
    """Tunggu seluruh pengiriman notifikasi yang sedang berjalan (dipakai saat graceful shutdown)."""
    if _in_flight_notifications:
        await asyncio.gather(*list(_in_flight_notifications), return_exceptions=True)


def notify(exec_data: dict[str, Any], event: str, node: str | None = None) -> asyncio.Task[None] | None:
    """Kirim POST JSON ke NOTIFY_WEBHOOK_URL di latar belakang saat Execution failed atau waiting."""
    url = os.environ.get("NOTIFY_WEBHOOK_URL", "").strip()
    if not url:
        return None

    name = exec_data["workflow"]["name"]
    error = exec_data["nodes"][node].get("error") if node else exec_data.get("error")
    if event == "failed":
        raw_text = (
            f'Workflow "{name}" gagal di node "{node}": {error}'
            if node
            else f'Workflow "{name}" gagal: {error}'
        )
    else:
        raw_text = f'Workflow "{name}" menunggu keputusan di node "{node}"'
    text = re.sub(r"\s+", " ", raw_text).strip()

    body: dict[str, Any] = {
        "event": event,
        "text": text,
        "executionId": exec_data["id"],
        "workflowId": exec_data["workflowId"],
        "workflowName": name,
        "startedAt": exec_data["startedAt"],
    }
    if node is not None:
        body["node"] = node
    if event == "failed" and error is not None:
        body["error"] = error
    if exec_data.get("finishedAt") is not None:
        body["finishedAt"] = exec_data["finishedAt"]

    async def _send() -> None:
        try:
            res = await safe_request_raw(
                "POST",
                url,
                headers={"content-type": "application/json"},
                content=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                timeout=env_int("HTTP_TIMEOUT_MS", 30_000) / 1000.0,
            )
            if res.status_code >= 400:
                print(f"notifikasi: HTTP {res.status_code} dari NOTIFY_WEBHOOK_URL", file=sys.stderr)
        except Exception as exc:
            print(f"notifikasi gagal dikirim: {exc}", file=sys.stderr)

    task = asyncio.create_task(_send())
    _in_flight_notifications.add(task)
    task.add_done_callback(_in_flight_notifications.discard)
    return task


def waiting_node(exec_data: dict[str, Any]) -> str | None:
    """Node Approval yang sedang berstatus waiting, jika ada."""
    for node_id, run in exec_data["nodes"].items():
        if run.get("status") == "waiting":
            return str(node_id)
    return None


def check_decision(count: int, decision: dict[str, Any]) -> str | None:
    """Pesan error jika keputusan Approval tidak memutuskan setiap Item tepat sekali; None jika valid."""
    approved = decision.get("approved", [])
    rejected = decision.get("rejected", [])
    all_idx = [*approved, *rejected]
    for i in all_idx:
        if isinstance(i, bool) or not isinstance(i, int) or i < 0 or i >= count:
            return f"indeks Item harus 0..{count - 1}"
    if len(set(all_idx)) != len(all_idx):
        return "setiap Item hanya boleh diputuskan sekali"
    if len(all_idx) != count:
        return f"semua {count} Item harus diputuskan"
    return None


async def execute(
    store: Store,
    workflow_id: str,
    validated: ValidationOk,
    input_items: list[Item],
    exec_id: str | None = None,
) -> dict[str, Any]:
    """Mulai Execution baru."""
    exec_data: dict[str, Any] = {
        "id": exec_id or str(uuid.uuid4()),
        "workflowId": workflow_id,
        "status": "running",
        "startedAt": _now_iso(),
        "workflow": validated.workflow,
        "nodes": {},
        "output": [],
    }
    store.save_execution(exec_data)
    return await _proceed(store, exec_data, validated.order, input_items)


def prepare_resume(store: Store, exec_data: dict[str, Any], decision: dict[str, list[int]]) -> dict[str, Any]:
    """
    Terapkan keputusan Approval dan simpan status `running` secara sinkron (tanpa await),
    sehingga panggilan /approve paralel kedua langsung tertolak 409.
    """
    node_id = waiting_node(exec_data)
    assert node_id is not None
    run = exec_data["nodes"][node_id]
    approved = [run["input"][i] for i in sorted(decision["approved"])]
    rejected = [run["input"][i] for i in sorted(decision["rejected"])]

    run["status"] = "success"
    run["output"] = {"approved": approved, "rejected": rejected}
    meta = dict(run.get("meta") or {})
    meta["decision"] = decision
    meta["decidedAt"] = _now_iso()
    run["meta"] = meta

    exec_data["output"] = [*approved, *rejected]
    exec_data["status"] = "running"
    store.save_execution(exec_data)
    return exec_data


async def resume(
    store: Store,
    exec_data: dict[str, Any],
    order: list[dict[str, Any]],
    decision: dict[str, list[int]],
) -> dict[str, Any]:
    """Lanjutkan Execution yang `waiting` setelah keputusan Approval (ADR 0003)."""
    prepare_resume(store, exec_data, decision)
    return await _proceed(store, exec_data, order, [])


async def _proceed(
    store: Store,
    exec_data: dict[str, Any],
    order: list[dict[str, Any]],
    input_items: list[Item],
) -> dict[str, Any]:
    workflow = exec_data["workflow"]
    connections: list[dict[str, Any]] = workflow["connections"]

    def get_cred(name: str) -> str:
        return store.get_credential(exec_data["workflowId"], name)

    failed_node: str | None = None

    for node in order:
        nid = node["id"]
        if nid in exec_data["nodes"]:
            continue
        is_trigger = node["type"] in TRIGGERS
        if is_trigger:
            items = input_items
        else:
            items = []
            for conn in connections:
                if conn["to"] == nid:
                    src_out = exec_data["nodes"].get(conn["from"], {}).get("output") or {}
                    items.extend(src_out.get(conn.get("output", "main"), []))

        if not is_trigger and len(items) == 0:
            exec_data["nodes"][nid] = {"status": "skipped", "input": []}
            continue

        if node["type"] == "approval":
            msg_tpl = node["params"].get("message")
            node_run: dict[str, Any] = {"status": "waiting", "input": items}
            if msg_tpl:
                node_run["meta"] = {"messages": [to_str(resolve(msg_tpl, i)) for i in items]}
            exec_data["nodes"][nid] = node_run
            exec_data["status"] = "waiting"
            store.save_execution(exec_data)
            notify(exec_data, "waiting", nid)
            return exec_data

        meta: dict[str, Any] = {}
        started_dt = datetime.now(UTC)
        started_iso = started_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        try:
            runner = RUNNERS[node["type"]]
            out = await runner(node["params"], items, meta, get_cred)
            duration_ms = max(0, int((datetime.now(UTC) - started_dt).total_seconds() * 1000))
            node_entry: dict[str, Any] = {
                "status": "success",
                "input": items,
                "output": out,
                "startedAt": started_iso,
                "durationMs": duration_ms,
            }
            if meta:
                node_entry["meta"] = meta
            exec_data["nodes"][nid] = node_entry
            if node["type"] != "result":
                exec_data["output"] = [itm for lst in out.values() for itm in lst]
        except Exception as exc:
            duration_ms = max(0, int((datetime.now(UTC) - started_dt).total_seconds() * 1000))
            err_msg = str(exc)
            fail_entry: dict[str, Any] = {
                "status": "failed",
                "input": items,
                "error": err_msg,
                "startedAt": started_iso,
                "durationMs": duration_ms,
            }
            if meta:
                fail_entry["meta"] = meta
            exec_data["nodes"][nid] = fail_entry
            exec_data["status"] = "failed"
            exec_data["error"] = f'node "{nid}": {err_msg}'
            failed_node = nid
            break

    if exec_data["status"] == "running":
        exec_data["status"] = "success"
        result_node = next((n for n in workflow["nodes"] if n["type"] == "result"), None)
        if result_node is not None:
            res_run = exec_data["nodes"].get(result_node["id"])
            exec_data["output"] = res_run["input"] if res_run and res_run.get("status") == "success" else []

    exec_data["finishedAt"] = _now_iso()
    store.save_execution(exec_data)
    if failed_node is not None:
        notify(exec_data, "failed", failed_node)
    return exec_data
