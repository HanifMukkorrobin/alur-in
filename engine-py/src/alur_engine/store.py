"""Persistensi Workflow JSON atomik, pembacaan live workflows/*.env, & Execution SQLite (WAL)."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from dotenv import dotenv_values

ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")


class CorruptWorkflowError(Exception):
    """Dilempar saat file <id>.json ada di disk tetapi isinya bukan JSON valid."""

    def __init__(self, workflow_id: str, detail: str) -> None:
        super().__init__(f'file workflow "{workflow_id}" bukan JSON valid: {detail}')


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _read_env_file(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    raw = dotenv_values(path)
    return {k: v for k, v in raw.items() if isinstance(v, str) and v != ""}


class Store:
    """Workflow = <dir>/<id>.json; Credential = <dir>/<id>.env + <dir>/.env; Execution = SQLite."""

    def __init__(self, workflows_dir: str | Path, db_path: str | Path) -> None:
        self.workflows_dir = Path(workflows_dir)
        self.db_path = str(db_path)
        self.workflows_dir.mkdir(parents=True, exist_ok=True)
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)

        self._db = sqlite3.connect(self.db_path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        if self.db_path != ":memory:":
            self._db.execute("PRAGMA journal_mode = WAL")
        self._db.execute("PRAGMA busy_timeout = 5000")
        self._db.execute(
            """
            CREATE TABLE IF NOT EXISTS executions (
                id TEXT PRIMARY KEY,
                workflow_id TEXT NOT NULL,
                started_at TEXT NOT NULL,
                data TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'running',
                finished_at TEXT
            )
            """
        )

        # Migrasi DB lama: pastikan kolom status dan finished_at ada.
        cols = {row["name"] for row in self._db.execute("PRAGMA table_info(executions)").fetchall()}
        if "status" not in cols:
            self._db.executescript(
                """
                ALTER TABLE executions ADD COLUMN status TEXT NOT NULL DEFAULT 'running';
                ALTER TABLE executions ADD COLUMN finished_at TEXT;
                UPDATE executions
                   SET status = json_extract(data, '$.status'),
                       finished_at = json_extract(data, '$.finishedAt');
                """
            )

        self._db.execute("CREATE INDEX IF NOT EXISTS executions_workflow ON executions (workflow_id, started_at)")
        self._db.execute("CREATE INDEX IF NOT EXISTS executions_started ON executions (started_at DESC)")
        self._db.execute("CREATE INDEX IF NOT EXISTS executions_prune ON executions (status, finished_at)")
        self._db.commit()

        # Execution berstatus 'running' saat startup menandakan engine sempat berhenti di tengah jalan.
        interrupted_rows = self._db.execute("SELECT data FROM executions WHERE status = 'running'").fetchall()
        self.interrupted: list[dict[str, Any]] = []
        for row in interrupted_rows:
            exec_data: dict[str, Any] = json.loads(row["data"])
            msg = "engine berhenti sebelum Execution selesai"
            exec_data["status"] = "failed"
            exec_data["error"] = msg
            exec_data["finishedAt"] = _now_iso()
            for node_run in (exec_data.get("nodes") or {}).values():
                if isinstance(node_run, dict) and node_run.get("status") == "running":
                    node_run["status"] = "failed"
                    node_run["error"] = msg
            self.save_execution(exec_data)
            self.interrupted.append(exec_data)

    def _check_id(self, workflow_id: str) -> str:
        if not ID_RE.match(workflow_id):
            raise ValueError(f'id workflow tidak valid: "{workflow_id}"')
        return workflow_id

    def _wf_file(self, workflow_id: str) -> Path:
        return self.workflows_dir / f"{self._check_id(workflow_id)}.json"

    def _env_file(self, workflow_id: str | None = None) -> Path:
        if workflow_id is None:
            return self.workflows_dir / ".env"
        return self.workflows_dir / f"{self._check_id(workflow_id)}.env"

    def list_workflows(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for entry in sorted(self.workflows_dir.iterdir(), key=lambda p: p.name):
            if entry.is_file() and entry.name.endswith(".json"):
                wf_id = entry.name[:-5]
                name: Any = None
                try:
                    parsed = json.loads(entry.read_text(encoding="utf-8"))
                    if isinstance(parsed, dict):
                        name = parsed.get("name")
                except Exception:
                    pass
                items.append({"id": wf_id, "name": name})
        return items

    def get_workflow(self, workflow_id: str) -> Any | None:
        path = self._wf_file(workflow_id)
        try:
            raw = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return None
        try:
            return json.loads(raw)
        except json.JSONDecodeError as exc:
            raise CorruptWorkflowError(workflow_id, str(exc)) from exc

    def save_workflow(self, workflow_id: str, workflow: Any) -> None:
        target = self._wf_file(workflow_id)
        tmp = self.workflows_dir / f".{workflow_id}.{os.getpid()}.{uuid.uuid4()}.tmp"
        tmp.write_text(json.dumps(workflow, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, target)

    def delete_workflow(self, workflow_id: str) -> bool:
        """Hanya menghapus <id>.json; <id>.env dan riwayat Execution tetap disimpan."""
        target = self._wf_file(workflow_id)
        try:
            target.unlink()
            return True
        except FileNotFoundError:
            return False

    def get_credential(self, workflow_id: str, name: str) -> str:
        """
        Baca Credential langsung dari <workflowsDir>/<workflowId>.env lalu <workflowsDir>/.env
        tanpa restart engine dan terisolasi ketat dari os.environ (ADR 0004).
        """
        per_wf = _read_env_file(self._env_file(workflow_id))
        val = per_wf.get(name) or _read_env_file(self._env_file()).get(name)
        if not val:
            raise ValueError(f'credential "{name}" tidak ditemukan di environment workflow "{workflow_id}"')
        return val

    def get_shared_credential(self, name: str) -> str:
        """Baca nilai Credential bersama dari <workflowsDir>/.env."""
        val = _read_env_file(self._env_file()).get(name)
        if not val:
            raise ValueError(f'credential "{name}" tidak ditemukan di workflows/.env')
        return val

    def list_shared_credentials(self) -> list[dict[str, str]]:
        """Daftar nama key Credential bersama di <workflowsDir>/.env (tanpa nilai secret)."""
        shared = _read_env_file(self._env_file())
        return [{"name": k, "scope": "shared"} for k in sorted(shared)]

    def list_credentials(self, workflow_id: str) -> list[dict[str, str]]:
        """Daftar nama key Credential yang tersedia beserta cakupannya (tanpa nilai secret)."""
        shared = _read_env_file(self._env_file())
        per_wf = _read_env_file(self._env_file(workflow_id))
        by_name: dict[str, str] = {}
        for k in shared:
            by_name[k] = "shared"
        for k in per_wf:
            by_name[k] = "workflow"
        return [{"name": k, "scope": by_name[k]} for k in sorted(by_name)]

    def save_execution(self, exec_data: dict[str, Any]) -> None:
        self._db.execute(
            """
            INSERT OR REPLACE INTO executions (id, workflow_id, started_at, data, status, finished_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                exec_data["id"],
                exec_data["workflowId"],
                exec_data["startedAt"],
                json.dumps(exec_data, ensure_ascii=False),
                exec_data["status"],
                exec_data.get("finishedAt"),
            ),
        )
        self._db.commit()

    def get_execution(self, exec_id: str) -> dict[str, Any] | None:
        row = self._db.execute("SELECT data FROM executions WHERE id = ?", (exec_id,)).fetchone()
        return json.loads(row["data"]) if row is not None else None

    def delete_execution(self, exec_id: str) -> tuple[Literal["deleted", "not_found", "running"], str | None]:
        row = self._db.execute("SELECT status, workflow_id FROM executions WHERE id = ?", (exec_id,)).fetchone()
        if row is None:
            return ("not_found", None)
        if row["status"] == "running":
            return ("running", None)
        removed = self._db.execute(
            "DELETE FROM executions WHERE id = ? AND status != 'running' RETURNING workflow_id",
            (exec_id,),
        ).fetchone()
        self._db.commit()
        if removed is None:
            return ("running", None)
        return ("deleted", str(removed["workflow_id"]))

    def clear_executions(self, workflow_id: str) -> list[str]:
        self._check_id(workflow_id)
        rows = self._db.execute(
            "DELETE FROM executions WHERE workflow_id = ? AND status IN ('success', 'failed') RETURNING id",
            (workflow_id,),
        ).fetchall()
        self._db.commit()
        return [str(r["id"]) for r in rows]

    def prune_executions(self, days: int) -> int:
        cutoff = (datetime.now(UTC) - timedelta(days=days)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        cur = self._db.execute(
            "DELETE FROM executions WHERE status IN ('success', 'failed') AND finished_at < ?",
            (cutoff,),
        )
        self._db.commit()
        return int(cur.rowcount)

    def list_executions(self, workflow_id: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        if workflow_id:
            rows = self._db.execute(
                """
                SELECT id, workflow_id, status, started_at, finished_at
                  FROM executions
                 WHERE workflow_id = ?
                 ORDER BY started_at DESC, rowid DESC
                 LIMIT ?
                """,
                (workflow_id, limit),
            ).fetchall()
        else:
            rows = self._db.execute(
                """
                SELECT id, workflow_id, status, started_at, finished_at
                  FROM executions
                 ORDER BY started_at DESC, rowid DESC
                 LIMIT ?
                """,
                (limit,),
            ).fetchall()

        out: list[dict[str, Any]] = []
        for r in rows:
            item: dict[str, Any] = {
                "id": r["id"],
                "workflowId": r["workflow_id"],
                "status": r["status"],
                "startedAt": r["started_at"],
            }
            if r["finished_at"] is not None:
                item["finishedAt"] = r["finished_at"]
            out.append(item)
        return out

    def close(self) -> None:
        self._db.close()
