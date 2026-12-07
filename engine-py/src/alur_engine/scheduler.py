"""Penjadwal Schedule Trigger (croniter) + sinkronisasi file folder workflow via watchfiles."""

from __future__ import annotations

import asyncio
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from croniter import croniter
from watchfiles import awatch

from alur_engine.engine import execute
from alur_engine.events import EventBus
from alur_engine.knowledge import KnowledgeStore
from alur_engine.schema import validate
from alur_engine.store import ID_RE, Store


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Scheduler:
    """Menjalankan workflow ber-Schedule Trigger secara idempoten dengan async timer & folder watcher."""

    def __init__(
        self,
        store: Store,
        watch_dir: str | Path | None = None,
        knowledge: KnowledgeStore | None = None,
        events: EventBus | None = None,
    ) -> None:
        self._store = store
        self._watch_dir = Path(watch_dir) if watch_dir is not None else None
        self._knowledge = knowledge
        self._events = events
        self._jobs: dict[str, tuple[str, asyncio.Task[None]]] = {}
        self._bg_runs: set[asyncio.Task[Any]] = set()
        self._watch_task: asyncio.Task[None] | None = None
        self._stop_event: asyncio.Event | None = None

    def _cancel_job(self, workflow_id: str) -> None:
        entry = self._jobs.pop(workflow_id, None)
        if entry is not None:
            entry[1].cancel()

    def sync(self, workflow_id: str) -> None:
        """Samakan jadwal satu workflow dengan isi file-nya (baru, berubah, atau dihapus) secara idempoten."""
        try:
            raw = self._store.get_workflow(workflow_id)
        except Exception:
            self._cancel_job(workflow_id)
            raise

        if raw is None:
            self._cancel_job(workflow_id)
            return

        v = validate(raw)
        if not v.ok:
            self._cancel_job(workflow_id)
            return

        trigger = next((n for n in v.order if n["type"] == "scheduleTrigger"), None)
        if trigger is None:
            self._cancel_job(workflow_id)
            return

        cron_expr: str = trigger["params"]["cron"].strip()
        tz_name: str | None = trigger["params"].get("timezone")
        spec = f"{cron_expr}\0{tz_name or ''}"
        existing = self._jobs.get(workflow_id)
        if existing is not None and existing[0] == spec and not existing[1].done():
            return

        self._cancel_job(workflow_id)
        task = asyncio.create_task(self._run_cron_loop(workflow_id, cron_expr, tz_name))
        self._jobs[workflow_id] = (spec, task)

    async def _run_cron_loop(self, workflow_id: str, cron_expr: str, tz_name: str | None) -> None:
        tz = ZoneInfo(tz_name) if tz_name else UTC
        parts = re.split(r"\s+", cron_expr)
        six_fields = len(parts) == 6
        try:
            while True:
                now = datetime.now(tz)
                it = croniter(cron_expr, now, second_at_beginning=six_fields)
                next_dt = it.get_next(datetime)
                delay = max(0.01, (next_dt - datetime.now(tz)).total_seconds())
                await asyncio.sleep(delay)

                run_task = asyncio.create_task(self._fire_once(workflow_id))
                self._bg_runs.add(run_task)
                run_task.add_done_callback(self._bg_runs.discard)
        except asyncio.CancelledError:
            return

    async def _fire_once(self, workflow_id: str) -> None:
        try:
            raw = self._store.get_workflow(workflow_id)
            if raw is None:
                return
            latest = validate(raw)
            if not latest.ok:
                return
            exec_res = await execute(
                self._store,
                workflow_id,
                latest,
                [{"firedAt": _now_iso()}],
                knowledge=self._knowledge,
                events=self._events,
            )
            if exec_res["status"] == "failed":
                print(f'schedule "{workflow_id}": {exec_res.get("error")}', file=sys.stderr)
        except Exception as exc:
            print(f'schedule "{workflow_id}": {exc}', file=sys.stderr)

    def sync_all(self) -> None:
        """Sinkronkan seluruh workflow di disk; satu file rusak tidak menghentikan workflow lain."""
        for w in self._store.list_workflows():
            wf_id = str(w["id"])
            try:
                self.sync(wf_id)
            except Exception as exc:
                print(f'schedule "{wf_id}": {exc}', file=sys.stderr)

    def start_watch(self) -> None:
        """Mulai pemantauan folder workflows untuk edit file di luar API."""
        if self._watch_dir is None or self._watch_task is not None:
            return
        self._stop_event = asyncio.Event()
        self._watch_task = asyncio.create_task(self._watch_loop())

    async def _watch_loop(self) -> None:
        assert self._watch_dir is not None
        assert self._stop_event is not None
        try:
            async for changes in awatch(
                self._watch_dir,
                debounce=200,
                step=50,
                recursive=False,
                stop_event=self._stop_event,
            ):
                changed_ids: set[str] = set()
                for _change, path_str in changes:
                    p = Path(path_str)
                    if p.suffix == ".json" and not p.name.startswith("."):
                        wf_id = p.stem
                        if ID_RE.match(wf_id):
                            changed_ids.add(wf_id)
                for wf_id in changed_ids:
                    try:
                        self.sync(wf_id)
                    except Exception as exc:
                        print(f'schedule "{wf_id}": {exc}', file=sys.stderr)
        except asyncio.CancelledError:
            return
        except Exception as exc:
            print(f"scheduler watch error: {exc}", file=sys.stderr)

    def stop_all(self) -> None:
        if self._stop_event is not None:
            self._stop_event.set()
        if self._watch_task is not None:
            self._watch_task.cancel()
            self._watch_task = None
        for wf_id in list(self._jobs.keys()):
            self._cancel_job(wf_id)
        for t in list(self._bg_runs):
            t.cancel()
        self._bg_runs.clear()
