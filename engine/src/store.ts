import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseEnv } from 'node:util';
import type { Execution } from './engine.ts';

export const ID = /^[\w-]+$/;

/** Dilempar saat file `<id>.json` ada di disk tetapi isinya bukan JSON valid. */
export class CorruptWorkflowError extends Error {
  constructor(id: string, detail: string) {
    super(`file workflow "${id}" bukan JSON valid: ${detail}`);
  }
}

export type CredentialInfo = { name: string; scope: 'workflow' | 'shared' };

function readEnvFile(filePath: string): Record<string, string | undefined> {
  try {
    return parseEnv(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
}

/** Workflow = file `<dir>/<id>.json`; Credential = `<dir>/<id>.env` + `<dir>/.env`; Execution = SQLite. */
export function createStore(opts: { workflowsDir: string; dbPath: string }) {
  fs.mkdirSync(opts.workflowsDir, { recursive: true });
  if (opts.dbPath !== ':memory:') fs.mkdirSync(path.dirname(opts.dbPath), { recursive: true });
  const db = new DatabaseSync(opts.dbPath);
  if (opts.dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`CREATE TABLE IF NOT EXISTS executions (
    id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, started_at TEXT NOT NULL, data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running', finished_at TEXT)`);
  // Migrasi DB lama: status/finished_at jadi kolom supaya daftar Execution tidak perlu parse JSON tiap baris.
  const columns = (db.prepare('PRAGMA table_info(executions)').all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes('status')) {
    db.exec(`ALTER TABLE executions ADD COLUMN status TEXT NOT NULL DEFAULT 'running';
      ALTER TABLE executions ADD COLUMN finished_at TEXT;
      UPDATE executions SET status = json_extract(data, '$.status'), finished_at = json_extract(data, '$.finishedAt');`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS executions_workflow ON executions (workflow_id, started_at)');
  db.exec('CREATE INDEX IF NOT EXISTS executions_started ON executions (started_at DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS executions_prune ON executions (status, finished_at)');

  // Execution `running` saat store dibuka = engine sempat berhenti di tengah jalan; tidak bisa dilanjutkan (hanya `waiting` yang bisa, ADR 0003).
  const interrupted = db.prepare("SELECT data FROM executions WHERE status = 'running'").all() as { data: string }[];

  const checkId = (id: string) => {
    if (!ID.test(id)) throw new Error(`id workflow tidak valid: "${id}"`);
    return id;
  };
  const file = (id: string) => path.join(opts.workflowsDir, `${checkId(id)}.json`);
  const envFile = (id?: string) => (id === undefined ? path.join(opts.workflowsDir, '.env') : path.join(opts.workflowsDir, `${checkId(id)}.env`));

  const insertExec = db.prepare('INSERT OR REPLACE INTO executions (id, workflow_id, started_at, data, status, finished_at) VALUES (?, ?, ?, ?, ?, ?)');
  const selectExec = db.prepare('SELECT data FROM executions WHERE id = ?');
  const selectExecMeta = db.prepare('SELECT status, workflow_id AS workflowId FROM executions WHERE id = ?');
  const deleteExecStmt = db.prepare("DELETE FROM executions WHERE id = ? AND status != 'running' RETURNING workflow_id AS workflowId");
  const clearExecStmt = db.prepare("DELETE FROM executions WHERE workflow_id = ? AND status IN ('success', 'failed') RETURNING id");
  const pruneExec = db.prepare("DELETE FROM executions WHERE status IN ('success', 'failed') AND finished_at < ?");
  const cols = 'id, workflow_id AS workflowId, status, started_at AS startedAt, finished_at AS finishedAt';
  const listAll = db.prepare(`SELECT ${cols} FROM executions ORDER BY started_at DESC, rowid DESC LIMIT ?`);
  const listByWorkflow = db.prepare(`SELECT ${cols} FROM executions WHERE workflow_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?`);

  function saveExecution(e: Execution) {
    insertExec.run(e.id, e.workflowId, e.startedAt, JSON.stringify(e), e.status, e.finishedAt ?? null);
  }
  const interruptedExecs: Execution[] = [];
  for (const row of interrupted) {
    const e = JSON.parse(row.data) as Execution;
    const msg = 'engine berhenti sebelum Execution selesai';
    e.status = 'failed';
    e.error = msg;
    e.finishedAt = new Date().toISOString();
    for (const run of Object.values(e.nodes)) {
      if (run.status === 'running') {
        run.status = 'failed';
        run.error = msg;
      }
    }
    saveExecution(e);
    interruptedExecs.push(e);
  }

  return {
    workflowsDir: opts.workflowsDir,
    /** Execution yang barusan ditandai `failed` karena engine sempat mati. */
    interrupted: interruptedExecs,
    listWorkflows() {
      return fs
        .readdirSync(opts.workflowsDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const id = f.slice(0, -5);
          let name: unknown = null;
          try { name = JSON.parse(fs.readFileSync(path.join(opts.workflowsDir, f), 'utf8')).name; } catch {}
          return { id, name };
        });
    },
    /** Isi mentah file (belum divalidasi), `undefined` jika tidak ada, atau melempar `CorruptWorkflowError` jika JSON rusak. */
    getWorkflow(id: string): unknown {
      const f = file(id);
      let raw: string;
      try {
        raw = fs.readFileSync(f, 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw e;
      }
      try {
        return JSON.parse(raw);
      } catch (e) {
        throw new CorruptWorkflowError(id, (e as Error).message);
      }
    },
    saveWorkflow(id: string, workflow: unknown) {
      const f = file(id);
      const tmp = path.join(opts.workflowsDir, `.${id}.${process.pid}.${randomUUID()}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(workflow, null, 2) + '\n');
      fs.renameSync(tmp, f);
    },
    deleteWorkflow(id: string): boolean {
      // Hanya menghapus `<id>.json`; `<id>.env` dan riwayat Execution tetap disimpan.
      const f = file(id);
      try {
        fs.unlinkSync(f);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw e;
      }
    },

    /**
     * Baca nilai Credential dari `<workflowsDir>/<workflowId>.env` lalu `<workflowsDir>/.env` tanpa restart engine.
     * Terisolasi penuh dari `process.env` milik engine (ADR 0004).
     */
    getCredential(workflowId: string, name: string): string {
      const val = readEnvFile(envFile(workflowId))[name] || readEnvFile(envFile())[name];
      if (!val) throw new Error(`credential "${name}" tidak ditemukan di environment workflow "${workflowId}"`);
      return val;
    },
    /** Baca nilai Credential bersama dari `<workflowsDir>/.env`. */
    getSharedCredential(name: string): string {
      const val = readEnvFile(envFile())[name];
      if (!val) throw new Error(`credential "${name}" tidak ditemukan di workflows/.env`);
      return val;
    },
    /** Daftar nama Credential bersama di `<workflowsDir>/.env` (tanpa nilai secret). */
    listSharedCredentials(): CredentialInfo[] {
      const shared = readEnvFile(envFile());
      return Object.entries(shared)
        .filter(([, v]) => Boolean(v))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name]) => ({ name, scope: 'shared' as const }));
    },
    /** Daftar nama Credential yang tersedia (tanpa nilai secret) untuk ditampilkan Editor. */
    listCredentials(workflowId: string): CredentialInfo[] {
      const perWf = readEnvFile(envFile(workflowId));
      const shared = readEnvFile(envFile());
      const byName = new Map<string, 'workflow' | 'shared'>();
      for (const [k, v] of Object.entries(shared)) if (v) byName.set(k, 'shared');
      for (const [k, v] of Object.entries(perWf)) if (v) byName.set(k, 'workflow');
      return [...byName.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, scope]) => ({ name, scope }));
    },

    saveExecution,
    getExecution(id: string): Execution | undefined {
      const row = selectExec.get(id) as { data: string } | undefined;
      return row && JSON.parse(row.data);
    },
    deleteExecution(id: string): { status: 'deleted'; workflowId: string } | { status: 'not_found' | 'running' } {
      const existing = selectExecMeta.get(id) as { status: string; workflowId: string } | undefined;
      if (!existing) return { status: 'not_found' };
      if (existing.status === 'running') return { status: 'running' };
      const removed = deleteExecStmt.get(id) as { workflowId: string } | undefined;
      if (!removed) return { status: 'running' };
      return { status: 'deleted', workflowId: removed.workflowId };
    },
    clearExecutions(workflowId: string): string[] {
      checkId(workflowId);
      const rows = clearExecStmt.all(workflowId) as { id: string }[];
      return rows.map((r) => r.id);
    },
    /** Hapus Execution `success`/`failed` yang selesai lebih dari `days` hari lalu; return jumlah terhapus. */
    pruneExecutions(days: number): number {
      const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
      const r = pruneExec.run(cutoff);
      return Number(r.changes);
    },
    listExecutions(workflowId?: string, limit = 100) {
      const rows = (workflowId ? listByWorkflow.all(workflowId, limit) : listAll.all(limit)) as Pick<Execution, 'id' | 'workflowId' | 'status' | 'startedAt' | 'finishedAt'>[];
      // finishedAt NULL → tidak dikirim, sama seperti bentuk Execution.
      return rows.map((r) => (r.finishedAt == null ? { ...r, finishedAt: undefined } : r));
    },
    close() {
      db.close();
    },
  };
}

export type Store = ReturnType<typeof createStore>;
