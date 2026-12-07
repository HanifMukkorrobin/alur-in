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

from alur_engine.events import EventBus, execution_summary
from alur_engine.knowledge import KnowledgeStore
from alur_engine.net import env_int, safe_request_raw
from alur_engine.nodes import RUNNERS, GetCredential, Item, RunContext, resolve, to_str
from alur_engine.schema import TRIGGERS, ValidationErr, ValidationOk, validate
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


def _emit(events: EventBus | None, event: dict[str, Any]) -> None:
    if events is not None:
        events.emit(event)


def create_execution(
    store: Store,
    workflow_id: str,
    validated: ValidationOk,
    exec_id: str | None = None,
    *,
    parent_execution_id: str | None = None,
    parent_node_id: str | None = None,
    parent_item_index: int | None = None,
    call_stack: list[str] | None = None,
    events: EventBus | None = None,
) -> dict[str, Any]:
    """Buat & simpan snapshot awal Execution lalu pancarkan event execution.started."""
    exec_data: dict[str, Any] = {
        "id": exec_id or str(uuid.uuid4()),
        "workflowId": workflow_id,
        "status": "running",
        "startedAt": _now_iso(),
        "workflow": validated.workflow,
        "nodes": {},
        "output": [],
        "callStack": [*(call_stack or []), workflow_id],
    }
    if parent_execution_id is not None:
        exec_data["parentExecutionId"] = parent_execution_id
    if parent_node_id is not None:
        exec_data["parentNodeId"] = parent_node_id
    if parent_item_index is not None:
        exec_data["parentItemIndex"] = parent_item_index
    store.save_execution(exec_data)
    _emit(
        events,
        {
            "type": "execution.started",
            "workflowId": workflow_id,
            "executionId": exec_data["id"],
            "execution": execution_summary(exec_data),
        },
    )
    return exec_data


async def run_created_execution(
    store: Store,
    exec_data: dict[str, Any],
    order: list[dict[str, Any]],
    input_items: list[Item],
    *,
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> dict[str, Any]:
    return await _proceed(store, exec_data, order, input_items, knowledge=knowledge, events=events)


async def execute(
    store: Store,
    workflow_id: str,
    validated: ValidationOk,
    input_items: list[Item],
    exec_id: str | None = None,
    *,
    parent_execution_id: str | None = None,
    parent_node_id: str | None = None,
    parent_item_index: int | None = None,
    call_stack: list[str] | None = None,
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> dict[str, Any]:
    """Mulai Execution baru."""
    exec_data = create_execution(
        store,
        workflow_id,
        validated,
        exec_id,
        parent_execution_id=parent_execution_id,
        parent_node_id=parent_node_id,
        parent_item_index=parent_item_index,
        call_stack=call_stack,
        events=events,
    )
    return await _proceed(store, exec_data, validated.order, input_items, knowledge=knowledge, events=events)


def prepare_resume(
    store: Store,
    exec_data: dict[str, Any],
    decision: dict[str, list[int]],
    events: EventBus | None = None,
) -> dict[str, Any]:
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
    _emit(
        events,
        {
            "type": "node.finished",
            "workflowId": exec_data["workflowId"],
            "executionId": exec_data["id"],
            "nodeId": node_id,
            "run": run,
            "output": exec_data["output"],
        },
    )
    _emit(
        events,
        {
            "type": "execution.updated",
            "workflowId": exec_data["workflowId"],
            "executionId": exec_data["id"],
            "execution": execution_summary(exec_data),
            "status": exec_data["status"],
            "output": exec_data["output"],
        },
    )
    return exec_data


async def resume(
    store: Store,
    exec_data: dict[str, Any],
    order: list[dict[str, Any]],
    decision: dict[str, list[int]],
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> dict[str, Any]:
    """Lanjutkan Execution yang `waiting` setelah keputusan Approval (ADR 0003)."""
    prepare_resume(store, exec_data, decision, events=events)
    return await finish_resume(store, exec_data, order, knowledge=knowledge, events=events)


async def finish_resume(
    store: Store,
    exec_data: dict[str, Any],
    order: list[dict[str, Any]],
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> dict[str, Any]:
    """Lanjutkan node hilir dan rambatkan ke Execution induk bila ada."""
    resumed = await _proceed(store, exec_data, order, [], knowledge=knowledge, events=events)
    if resumed.get("status") != "waiting" and resumed.get("parentExecutionId"):
        await resume_parent_chain(store, resumed, knowledge=knowledge, events=events)
    return resumed


def _format_per_item_field_output(output: list[Item]) -> Any:
    if len(output) == 0:
        return None
    if len(output) == 1:
        return output[0]
    return output


async def _run_child_workflow(
    store: Store,
    parent_exec: dict[str, Any],
    parent_node_id: str,
    target_workflow_id: str,
    items: list[Item],
    parent_item_index: int | None = None,
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> dict[str, Any]:
    call_stack: list[str] = list(parent_exec.get("callStack") or [parent_exec["workflowId"]])
    if target_workflow_id in call_stack:
        chain = " -> ".join([*call_stack, target_workflow_id])
        raise RuntimeError(f"siklus sub-workflow terdeteksi: {chain}")
    max_depth = env_int("SUBWORKFLOW_MAX_DEPTH", 5)
    if len(call_stack) >= max_depth:
        raise RuntimeError(f"kedalaman sub-workflow melebihi batas {max_depth}")
    raw = store.get_workflow(target_workflow_id)
    if raw is None:
        raise RuntimeError(f'sub-workflow "{target_workflow_id}" tidak ditemukan')
    v = validate(raw)
    if isinstance(v, ValidationErr):
        first_msg = v.errors[0]["message"] if v.errors else "schema tidak valid"
        raise RuntimeError(f'sub-workflow "{target_workflow_id}" tidak valid: {first_msg}')
    return await execute(
        store,
        target_workflow_id,
        v,
        items,
        parent_execution_id=parent_exec["id"],
        parent_node_id=parent_node_id,
        parent_item_index=parent_item_index,
        call_stack=call_stack,
        knowledge=knowledge,
        events=events,
    )


async def _run_execute_workflow_node(
    store: Store,
    exec_data: dict[str, Any],
    node: dict[str, Any],
    items: list[Item],
    resolved_child: dict[str, Any] | None = None,
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> str:
    nid = node["id"]
    params = node["params"]
    target_id = params["workflowId"]
    mode = params.get("mode", "batch")
    field = params.get("field")

    prev_meta = dict(exec_data["nodes"][nid].get("meta") or {}) if resolved_child is not None else {}
    started_dt = datetime.now(UTC)
    started_iso = str(prev_meta.get("startedAt") or started_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z"))
    started_parsed = datetime.fromisoformat(started_iso.replace("Z", "+00:00"))

    def calc_duration_ms() -> int:
        return max(0, int((datetime.now(UTC) - started_parsed).total_seconds() * 1000))

    child_executions: list[dict[str, Any]] = [dict(c) for c in prev_meta.get("childExecutions", [])]
    completed_outputs: list[Item] = list(prev_meta.get("completedOutputs", []))
    start_index: int = int(prev_meta.get("nextItemIndex", 0))

    running_entry: dict[str, Any] = {
        "status": "running",
        "input": items,
        "startedAt": started_iso,
    }
    if child_executions:
        running_entry["meta"] = {"childExecutions": child_executions}
    exec_data["nodes"][nid] = running_entry
    store.save_execution(exec_data)
    _emit(
        events,
        {
            "type": "node.started",
            "workflowId": exec_data["workflowId"],
            "executionId": exec_data["id"],
            "nodeId": nid,
            "run": running_entry,
        },
    )

    def fail_node(message: str) -> str:
        entry: dict[str, Any] = {
            "status": "failed",
            "input": items,
            "error": message,
            "startedAt": started_iso,
            "durationMs": calc_duration_ms(),
        }
        if child_executions:
            entry["meta"] = {"childExecutions": child_executions}
        exec_data["nodes"][nid] = entry
        exec_data["status"] = "failed"
        exec_data["error"] = f'node "{nid}": {message}'
        store.save_execution(exec_data)
        _emit(
            events,
            {
                "type": "node.finished",
                "workflowId": exec_data["workflowId"],
                "executionId": exec_data["id"],
                "nodeId": nid,
                "run": entry,
                "output": exec_data["output"],
            },
        )
        return "failed"

    def pause_node(waiting_child_id: str, next_item_index: int) -> str:
        wait_entry: dict[str, Any] = {
            "status": "waiting",
            "input": items,
            "meta": {
                "childExecutions": child_executions,
                "waitingChildExecutionId": waiting_child_id,
                "mode": mode,
                "completedOutputs": completed_outputs,
                "nextItemIndex": next_item_index,
                "startedAt": started_iso,
            },
        }
        exec_data["nodes"][nid] = wait_entry
        exec_data["status"] = "waiting"
        store.save_execution(exec_data)
        _emit(
            events,
            {
                "type": "node.finished",
                "workflowId": exec_data["workflowId"],
                "executionId": exec_data["id"],
                "nodeId": nid,
                "run": wait_entry,
                "output": exec_data["output"],
            },
        )
        _emit(
            events,
            {
                "type": "execution.updated",
                "workflowId": exec_data["workflowId"],
                "executionId": exec_data["id"],
                "execution": execution_summary(exec_data),
                "status": exec_data["status"],
                "output": exec_data["output"],
            },
        )
        return "waiting"

    if resolved_child is not None:
        for entry in child_executions:
            if entry["executionId"] == resolved_child["id"]:
                entry["status"] = resolved_child["status"]
        if resolved_child["status"] == "failed":
            err = resolved_child.get("error") or "error tidak diketahui"
            return fail_node(f'sub-workflow "{target_id}" ({resolved_child["id"]}) gagal: {err}')
        if resolved_child["status"] == "success":
            if mode == "batch":
                completed_outputs = list(resolved_child.get("output", []))
                done_entry: dict[str, Any] = {
                    "status": "success",
                    "input": items,
                    "output": {"main": completed_outputs},
                    "startedAt": started_iso,
                    "durationMs": calc_duration_ms(),
                    "meta": {"childExecutions": child_executions},
                }
                exec_data["nodes"][nid] = done_entry
                exec_data["output"] = completed_outputs
                store.save_execution(exec_data)
                _emit(
                    events,
                    {
                        "type": "node.finished",
                        "workflowId": exec_data["workflowId"],
                        "executionId": exec_data["id"],
                        "nodeId": nid,
                        "run": done_entry,
                        "output": exec_data["output"],
                    },
                )
                return "done"
            if field:
                completed_outputs.append({**items[start_index], field: _format_per_item_field_output(resolved_child.get("output", []))})
            else:
                completed_outputs.extend(resolved_child.get("output", []))
            start_index += 1
    elif mode == "batch":
        try:
            child = await _run_child_workflow(store, exec_data, nid, target_id, items, knowledge=knowledge, events=events)
        except Exception as exc:
            return fail_node(str(exc))
        child_executions.append({"executionId": child["id"], "workflowId": target_id, "status": child["status"]})
        if child["status"] == "waiting":
            return pause_node(child["id"], 0)
        if child["status"] == "failed":
            err = child.get("error") or "error tidak diketahui"
            return fail_node(f'sub-workflow "{target_id}" ({child["id"]}) gagal: {err}')
        completed_outputs = list(child.get("output", []))

    if mode == "perItem":
        for idx in range(start_index, len(items)):
            try:
                child = await _run_child_workflow(
                    store, exec_data, nid, target_id, [items[idx]], idx, knowledge=knowledge, events=events
                )
            except Exception as exc:
                return fail_node(str(exc))
            child_executions.append(
                {"executionId": child["id"], "workflowId": target_id, "itemIndex": idx, "status": child["status"]}
            )
            if child["status"] == "waiting":
                return pause_node(child["id"], idx)
            if child["status"] == "failed":
                err = child.get("error") or "error tidak diketahui"
                return fail_node(f'sub-workflow "{target_id}" ({child["id"]}) gagal: {err}')
            if field:
                completed_outputs.append({**items[idx], field: _format_per_item_field_output(child.get("output", []))})
            else:
                completed_outputs.extend(child.get("output", []))

    done_entry_final: dict[str, Any] = {
        "status": "success",
        "input": items,
        "output": {"main": completed_outputs},
        "startedAt": started_iso,
        "durationMs": calc_duration_ms(),
        "meta": {"childExecutions": child_executions},
    }
    exec_data["nodes"][nid] = done_entry_final
    exec_data["output"] = completed_outputs
    store.save_execution(exec_data)
    _emit(
        events,
        {
            "type": "node.finished",
            "workflowId": exec_data["workflowId"],
            "executionId": exec_data["id"],
            "nodeId": nid,
            "run": done_entry_final,
            "output": exec_data["output"],
        },
    )
    return "done"


async def resume_parent_chain(
    store: Store,
    child_exec: dict[str, Any],
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
) -> None:
    """Lanjutkan Execution induk (dan leluhurnya secara berantai) saat Execution anak keluar dari `waiting`."""
    current = child_exec
    while current.get("status") != "waiting" and current.get("parentExecutionId") and current.get("parentNodeId"):
        parent = store.get_execution(current["parentExecutionId"])
        if parent is None or parent.get("status") != "waiting" or waiting_node(parent) != current["parentNodeId"]:
            break
        node = next((n for n in parent["workflow"]["nodes"] if n["id"] == current["parentNodeId"]), None)
        if node is None or node.get("type") != "executeWorkflow":
            break
        v = validate(parent["workflow"])
        if not isinstance(v, ValidationOk):
            break

        parent["status"] = "running"
        store.save_execution(parent)
        _emit(
            events,
            {
                "type": "execution.updated",
                "workflowId": parent["workflowId"],
                "executionId": parent["id"],
                "execution": execution_summary(parent),
                "status": parent["status"],
                "output": parent["output"],
            },
        )

        items = parent["nodes"][node["id"]]["input"]
        outcome = await _run_execute_workflow_node(
            store, parent, node, items, resolved_child=current, knowledge=knowledge, events=events
        )
        if outcome == "waiting":
            break
        if outcome == "failed":
            parent["finishedAt"] = _now_iso()
            store.save_execution(parent)
            fin_ev: dict[str, Any] = {
                "type": "execution.finished",
                "workflowId": parent["workflowId"],
                "executionId": parent["id"],
                "execution": execution_summary(parent),
                "status": parent["status"],
                "output": parent["output"],
                "finishedAt": parent["finishedAt"],
            }
            if parent.get("error") is not None:
                fin_ev["error"] = parent["error"]
            _emit(events, fin_ev)
            notify(parent, "failed", node["id"])
            current = parent
            continue
        current = await _proceed(store, parent, v.order, [], knowledge=knowledge, events=events)


class _EngineRunContext:
    def __init__(
        self,
        store: Store,
        parent_exec: dict[str, Any],
        parent_node_id: str,
        knowledge: KnowledgeStore | None,
        get_cred: GetCredential,
        events: EventBus | None = None,
    ) -> None:
        self._store = store
        self._parent_exec = parent_exec
        self._parent_node_id = parent_node_id
        self._knowledge = knowledge
        self._get_cred = get_cred
        self._events = events

    async def run_sub_workflow(
        self, workflow_id: str, items: list[Item], item_index: int | None = None
    ) -> dict[str, Any]:
        return await _run_child_workflow(
            self._store,
            self._parent_exec,
            self._parent_node_id,
            workflow_id,
            items,
            item_index,
            knowledge=self._knowledge,
            events=self._events,
        )

    async def knowledge_search(self, collection: str, query: str, top_k: int) -> dict[str, Any]:
        if self._knowledge is None:
            raise RuntimeError("konteks knowledge tidak tersedia")
        return await self._knowledge.search(collection, query, top_k, get_cred=self._get_cred)

    async def knowledge_upsert(self, collection: str, doc_id: str, content: str) -> dict[str, Any]:
        if self._knowledge is None:
            raise RuntimeError("konteks knowledge tidak tersedia")
        return await self._knowledge.put_doc(collection, doc_id, content, get_cred=self._get_cred)

    async def knowledge_delete(self, collection: str, doc_id: str) -> dict[str, Any]:
        if self._knowledge is None:
            raise RuntimeError("konteks knowledge tidak tersedia")
        return self._knowledge.delete_doc(collection, doc_id)


async def _proceed(
    store: Store,
    exec_data: dict[str, Any],
    order: list[dict[str, Any]],
    input_items: list[Item],
    knowledge: KnowledgeStore | None = None,
    events: EventBus | None = None,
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
            skipped_run: dict[str, Any] = {"status": "skipped", "input": []}
            exec_data["nodes"][nid] = skipped_run
            store.save_execution(exec_data)
            _emit(
                events,
                {
                    "type": "node.finished",
                    "workflowId": exec_data["workflowId"],
                    "executionId": exec_data["id"],
                    "nodeId": nid,
                    "run": skipped_run,
                    "output": exec_data["output"],
                },
            )
            continue

        if node["type"] == "approval":
            msg_tpl = node["params"].get("message")
            node_run: dict[str, Any] = {"status": "waiting", "input": items}
            if msg_tpl:
                node_run["meta"] = {"messages": [to_str(resolve(msg_tpl, i)) for i in items]}
            exec_data["nodes"][nid] = node_run
            exec_data["status"] = "waiting"
            store.save_execution(exec_data)
            _emit(
                events,
                {
                    "type": "node.finished",
                    "workflowId": exec_data["workflowId"],
                    "executionId": exec_data["id"],
                    "nodeId": nid,
                    "run": node_run,
                    "output": exec_data["output"],
                },
            )
            _emit(
                events,
                {
                    "type": "execution.updated",
                    "workflowId": exec_data["workflowId"],
                    "executionId": exec_data["id"],
                    "execution": execution_summary(exec_data),
                    "status": exec_data["status"],
                    "output": exec_data["output"],
                },
            )
            notify(exec_data, "waiting", nid)
            return exec_data

        if node["type"] == "executeWorkflow":
            outcome = await _run_execute_workflow_node(
                store, exec_data, node, items, knowledge=knowledge, events=events
            )
            if outcome == "waiting":
                return exec_data
            if outcome == "failed":
                failed_node = nid
                break
            continue

        meta: dict[str, Any] = {}
        started_dt = datetime.now(UTC)
        started_iso = started_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        running_run: dict[str, Any] = {"status": "running", "input": items, "startedAt": started_iso}
        exec_data["nodes"][nid] = running_run
        store.save_execution(exec_data)
        _emit(
            events,
            {
                "type": "node.started",
                "workflowId": exec_data["workflowId"],
                "executionId": exec_data["id"],
                "nodeId": nid,
                "run": running_run,
            },
        )
        ctx: RunContext = _EngineRunContext(store, exec_data, nid, knowledge, get_cred, events=events)
        try:
            runner = RUNNERS[node["type"]]
            out = await runner(node["params"], items, meta, get_cred, ctx)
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
            store.save_execution(exec_data)
            _emit(
                events,
                {
                    "type": "node.finished",
                    "workflowId": exec_data["workflowId"],
                    "executionId": exec_data["id"],
                    "nodeId": nid,
                    "run": node_entry,
                    "output": exec_data["output"],
                },
            )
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
            store.save_execution(exec_data)
            _emit(
                events,
                {
                    "type": "node.finished",
                    "workflowId": exec_data["workflowId"],
                    "executionId": exec_data["id"],
                    "nodeId": nid,
                    "run": fail_entry,
                    "output": exec_data["output"],
                },
            )
            break

    if exec_data["status"] == "running":
        exec_data["status"] = "success"
        result_node = next((n for n in workflow["nodes"] if n["type"] == "result"), None)
        if result_node is not None:
            res_run = exec_data["nodes"].get(result_node["id"])
            exec_data["output"] = res_run["input"] if res_run and res_run.get("status") == "success" else []

    exec_data["finishedAt"] = _now_iso()
    store.save_execution(exec_data)
    finished_ev: dict[str, Any] = {
        "type": "execution.finished",
        "workflowId": exec_data["workflowId"],
        "executionId": exec_data["id"],
        "execution": execution_summary(exec_data),
        "status": exec_data["status"],
        "output": exec_data["output"],
        "finishedAt": exec_data["finishedAt"],
    }
    if exec_data.get("error") is not None:
        finished_ev["error"] = exec_data["error"]
    _emit(events, finished_ev)
    if failed_node is not None:
        notify(exec_data, "failed", failed_node)
    return exec_data
