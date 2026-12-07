import { randomUUID } from 'node:crypto';
import { TRIGGERS, type Node, type Workflow } from './schema.ts';
import { resolve, runners, str, type GetCredential, type Item, type Outputs } from './nodes.ts';
import { envInt, safeFetch } from './net.ts';
import type { Store } from './store.ts';

export type NodeRun = {
  status: 'success' | 'failed' | 'skipped' | 'waiting';
  input: Item[];
  output?: Outputs;
  error?: string;
  /** Data tambahan per jenis node, misalnya `toolCalls` milik Agent. */
  meta?: Record<string, unknown>;
  /** Hanya untuk node yang dijalankan runner (`success`/`failed`). */
  startedAt?: string;
  durationMs?: number;
};

export type Execution = {
  id: string;
  workflowId: string;
  status: 'running' | 'waiting' | 'success' | 'failed';
  startedAt: string;
  finishedAt?: string;
  /** Snapshot workflow yang dipakai. */
  workflow: Workflow;
  /** Per node id. Node yang belum jalan (setelah node gagal/menunggu) tidak dicatat. */
  nodes: Record<string, NodeRun>;
  /** Item masuk ke Result jika ada; selain itu Item dari node terakhir yang sukses. */
  output: Item[];
  error?: string;
};

export type Decision = { approved: number[]; rejected: number[] };

type Validated = { workflow: Workflow; order: Node[] };

const inFlightNotifications = new Set<Promise<void>>();

/** Tunggu seluruh pengiriman notifikasi yang sedang berjalan (dipakai saat graceful shutdown). */
export async function flushNotifications(): Promise<void> {
  await Promise.allSettled([...inFlightNotifications]);
}

/**
 * Kirim notifikasi ke `NOTIFY_WEBHOOK_URL` (jika di-set) saat Execution `failed` atau `waiting`.
 * Dipanggil tanpa `await` oleh pemanggil; gagal kirim hanya dicatat dan tidak mengubah status Execution.
 */
export function notify(exec: Execution, event: 'failed' | 'waiting', node?: string): Promise<void> {
  const url = process.env.NOTIFY_WEBHOOK_URL;
  if (!url) return Promise.resolve();
  const name = exec.workflow.name;
  const error = node ? exec.nodes[node].error : exec.error; // tanpa node = Execution terputus saat engine start
  const text = (
    event === 'failed'
      ? node
        ? `Workflow "${name}" gagal di node "${node}": ${error}`
        : `Workflow "${name}" gagal: ${error}`
      : `Workflow "${name}" menunggu keputusan di node "${node}"`
  ).replace(/\s+/g, ' ');
  const body = {
    event,
    text,
    executionId: exec.id,
    workflowId: exec.workflowId,
    workflowName: name,
    ...(node && { node }),
    ...(event === 'failed' && { error }),
    startedAt: exec.startedAt,
    finishedAt: exec.finishedAt,
  };
  const task = (async () => {
    try {
      const res = await safeFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(envInt('HTTP_TIMEOUT_MS', 30_000)),
      });
      await res.body?.cancel().catch(() => {});
      if (!res.ok) console.error(`notifikasi: HTTP ${res.status} dari NOTIFY_WEBHOOK_URL`);
    } catch (err) {
      console.error(`notifikasi gagal dikirim: ${err instanceof Error ? err.message : err}`);
    }
  })();
  inFlightNotifications.add(task);
  void task.finally(() => inFlightNotifications.delete(task));
  return task;
}

/** Mulai Execution baru. */
export async function execute(store: Store, workflowId: string, v: Validated, input: Item[], id = randomUUID()): Promise<Execution> {
  const exec: Execution = {
    id,
    workflowId,
    status: 'running',
    startedAt: new Date().toISOString(),
    workflow: v.workflow,
    nodes: {},
    output: [],
  };
  store.saveExecution(exec);
  return proceed(store, exec, v.order, input);
}

/** Node Approval yang sedang ditunggu, jika ada. */
export const waitingNode = (exec: Execution) => Object.keys(exec.nodes).find((id) => exec.nodes[id].status === 'waiting');

/** Pesan error jika keputusan tidak memutuskan setiap Item tepat sekali; null jika valid. */
export function checkDecision(count: number, d: Decision): string | null {
  const all = [...d.approved, ...d.rejected];
  if (all.some((i) => !Number.isInteger(i) || i < 0 || i >= count)) return `indeks Item harus 0..${count - 1}`;
  if (new Set(all).size !== all.length) return 'setiap Item hanya boleh diputuskan sekali';
  if (all.length !== count) return `semua ${count} Item harus diputuskan`;
  return null;
}

/**
 * Lanjutkan Execution yang `waiting` setelah keputusan Approval (ADR 0003).
 * Pemanggil wajib memastikan status `waiting` dan memanggil checkDecision lebih dulu.
 * Status diubah ke `running` dan disimpan sebelum await pertama, supaya panggilan ganda ditolak.
 */
export async function resume(store: Store, exec: Execution, order: Node[], d: Decision): Promise<Execution> {
  const id = waitingNode(exec)!;
  const run = exec.nodes[id];
  const approved = d.approved.toSorted((a, b) => a - b).map((i) => run.input[i]);
  const rejected = d.rejected.toSorted((a, b) => a - b).map((i) => run.input[i]);
  run.status = 'success';
  run.output = { approved, rejected };
  run.meta = { ...run.meta, decision: d, decidedAt: new Date().toISOString() };
  // Perbarui output Execution dengan keluaran Approval sebagai node sukses terakhir saat ini (dipakai bila cabang hilir skipped & tanpa Result).
  exec.output = [...approved, ...rejected];
  exec.status = 'running';
  store.saveExecution(exec);
  return proceed(store, exec, order, []);
}

/**
 * Jalankan node yang belum tercatat di `exec.nodes`, dalam urutan topologis, satu per satu.
 * Item keluar node sebelumnya dibaca dari catatan Execution, jadi bisa dilanjutkan setelah restart.
 * `input` hanya dipakai jika Trigger belum jalan.
 */
async function proceed(store: Store, exec: Execution, order: Node[], input: Item[]): Promise<Execution> {
  const { workflow } = exec;
  const outputOf = (nodeId: string) => exec.nodes[nodeId]?.output;
  const getCred: GetCredential = (name) => store.getCredential(exec.workflowId, name);
  let failedNode: string | undefined;

  for (const node of order) {
    if (exec.nodes[node.id]) continue;
    const isTrigger = TRIGGERS.includes(node.type);
    const items = isTrigger
      ? input
      : workflow.connections.filter((c) => c.to === node.id).flatMap((c) => outputOf(c.from)?.[c.output] ?? []);

    // Tanpa Item → skipped; node di bawahnya otomatis ikut skipped karena tidak menerima apa-apa.
    if (!isTrigger && items.length === 0) {
      exec.nodes[node.id] = { status: 'skipped', input: [] };
      continue;
    }
    if (node.type === 'approval') {
      const message = node.params.message;
      // Pesan untuk approver sudah diisi Expression per Item, supaya editor tidak perlu logika Expression.
      exec.nodes[node.id] = { status: 'waiting', input: items, ...(message && { meta: { messages: items.map((i) => str(resolve(message, i))) } }) };
      exec.status = 'waiting';
      store.saveExecution(exec);
      void notify(exec, 'waiting', node.id); // tidak ditunggu agar webhook/run tidak terhambat target notifikasi yang lambat
      return exec;
    }
    const meta: Record<string, unknown> = {};
    const started = new Date();
    const timing = () => ({ startedAt: started.toISOString(), durationMs: Date.now() - started.getTime() });
    try {
      const out = await (runners[node.type] as (p: unknown, i: Item[], m: typeof meta, c: GetCredential) => Promise<Outputs>)(
        node.params,
        items,
        meta,
        getCred,
      );
      exec.nodes[node.id] = { status: 'success', input: items, output: out, ...timing(), ...(Object.keys(meta).length && { meta }) };
      if (node.type !== 'result') exec.output = Object.values(out).flat();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      exec.nodes[node.id] = { status: 'failed', input: items, error: message, ...timing(), ...(Object.keys(meta).length && { meta }) };
      exec.status = 'failed';
      exec.error = `node "${node.id}": ${message}`;
      failedNode = node.id;
      break;
    }
  }

  if (exec.status === 'running') {
    exec.status = 'success';
    const result = workflow.nodes.find((n) => n.type === 'result');
    if (result) exec.output = exec.nodes[result.id]?.status === 'success' ? exec.nodes[result.id].input : [];
  }
  exec.finishedAt = new Date().toISOString();
  store.saveExecution(exec);
  if (failedNode) void notify(exec, 'failed', failedNode); // tidak ditunggu, sama seperti notifikasi waiting
  return exec;
}
