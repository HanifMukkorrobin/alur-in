"""Entry point server FastAPI + Uvicorn, scheduler, retensi Execution, & graceful shutdown."""

from __future__ import annotations

import asyncio
import os
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI

from alur_engine.app import create_app
from alur_engine.engine import flush_notifications, notify
from alur_engine.events import EventBus
from alur_engine.knowledge import KnowledgeStore
from alur_engine.net import env_int, set_active_engine_port
from alur_engine.scheduler import Scheduler
from alur_engine.store import Store

_ENGINE_DIR = Path(__file__).resolve().parents[2]
_REPO_ROOT = _ENGINE_DIR.parent


def create_configured_app() -> FastAPI:
    load_dotenv(_ENGINE_DIR / ".env", override=False)

    workflows_dir = Path(os.environ.get("WORKFLOWS_DIR") or (_REPO_ROOT / "workflows"))
    db_path = os.environ.get("DB_PATH") or str(_ENGINE_DIR / "data" / "executions.db")
    knowledge_dir = Path(os.environ.get("KNOWLEDGE_DIR") or (_REPO_ROOT / "knowledge"))
    knowledge_db_path = os.environ.get("KNOWLEDGE_DB_PATH") or str(_ENGINE_DIR / "data" / "knowledge.db")
    port = env_int("PORT", 5050)
    set_active_engine_port(port)

    store = Store(workflows_dir=workflows_dir, db_path=db_path)
    knowledge = KnowledgeStore(
        knowledge_dir=knowledge_dir,
        db_path=knowledge_db_path,
        get_shared_credential=store.get_shared_credential,
    )
    events = EventBus()
    scheduler = Scheduler(store=store, watch_dir=workflows_dir, knowledge=knowledge, events=events)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        for e in store.interrupted:
            notify(e, "failed")

        try:
            await knowledge.sync_all()
        except Exception as exc:
            print(f"knowledge sync awal gagal: {exc}", file=sys.stderr)
        knowledge.start_watch()

        scheduler.sync_all()
        scheduler.start_watch()

        retention_task: asyncio.Task[None] | None = None
        raw_days = os.environ.get("EXECUTION_RETENTION_DAYS", "").strip()
        if raw_days:
            try:
                days = int(raw_days)
                if days <= 0 or str(days) != raw_days:
                    raise ValueError
            except ValueError:
                print(
                    f'EXECUTION_RETENTION_DAYS="{raw_days}" tidak valid (harus bilangan bulat > 0); retensi Execution dimatikan',
                    file=sys.stderr,
                )
            else:
                async def _retention_loop() -> None:
                    while True:
                        deleted = store.prune_executions(days)
                        print(f"retensi: {deleted} Execution lama dihapus")
                        await asyncio.sleep(24 * 3600)

                retention_task = asyncio.create_task(_retention_loop())

        try:
            yield
        finally:
            scheduler.stop_all()
            knowledge.stop_watch()
            if retention_task is not None:
                retention_task.cancel()
            await flush_notifications()
            knowledge.close()
            store.close()

    return create_app(store, scheduler=scheduler, lifespan=lifespan, knowledge=knowledge, events=events)


def run() -> None:
    load_dotenv(_ENGINE_DIR / ".env", override=False)
    port = env_int("PORT", 5050)
    host = os.environ.get("HOST", "127.0.0.1")
    print(f"alur-in engine (Python FastAPI) di http://{host}:{port}")
    uvicorn.run(create_configured_app(), host=host, port=port, log_level="warning")


if __name__ == "__main__":
    run()
