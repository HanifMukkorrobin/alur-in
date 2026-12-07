import { randomUUID } from 'node:crypto';
import { TRIGGERS, validate, type Node, type Workflow } from './schema.ts';
import { resolve, runners, str, type GetCredential, type Item, type Outputs, type RunContext } from './nodes.ts';
import { envInt, safeFetch } from './net.ts';
import { toExecutionSummary, type EventBus } from './events.ts';
import type { KnowledgeStore } from './knowledge.ts';
import type { Store } from './store.ts';

export type NodeRun = {
  status: 'running' | 'success' | 'failed' | 'skipped' | 'waiting';
  input: Item[];
  output?: Outputs;
  error?: string;
  /** Data tambahan per jenis node, misalnya `toolCalls` milik Agent. */
  meta?: Record<string, unknown>;
  /** Hanya untuk node yang dijalankan runner (`running`/`success`/`failed`). */
  startedAt?: string;
  durationMs?: number;
};

export type ChildExecutionSummary = {
  executionId: string;
  workflowId: string;
  itemIndex?: number;
  status: 'running' | 'waiting' | 'success' | 'failed';
};

export type ExecuteOptions = {
  parentExecutionId?: string;
  parentNodeId?: string;
  parentItemIndex?: number;
  callStack?: string[];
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
  parentExecutionId?: string;
  parentNodeId?: string;
  parentItemIndex?: number;
  callStack?: string[];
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

/** Buat & simpan snapshot awal Execution lalu mulai jalankan di latar belakang. */
export function startExecute(
  store: Store,
  workflowId: string,
  v: Validated,
  input: Item[],
  id = randomUUID(),
  opts?: ExecuteOptions,
  knowledge?: KnowledgeStore,
  events?: EventBus,
  defer = false,
): { exec: Execution; done: Promise<Execution> } {
  const exec: Execution = {
    id,
    workflowId,
    status: 'running',
    startedAt: new Date().toISOString(),
    workflow: v.workflow,
    nodes: {},
    output: [],
    ...(opts?.parentExecutionId !== undefined && { parentExecutionId: opts.parentExecutionId }),
    ...(opts?.parentNodeId !== undefined && { parentNodeId: opts.parentNodeId }),
    ...(opts?.parentItemIndex !== undefined && { parentItemIndex: opts.parentItemIndex }),
    callStack: [...(opts?.callStack ?? []), workflowId],
  };
  store.saveExecution(exec);
  events?.emit({
    type: 'execution.started',
    workflowId,
    executionId: exec.id,
    execution: toExecutionSummary(exec),
  });
  const done = defer
    ? Promise.resolve().then(() => proceed(store, exec, v.order, input, knowledge, events))
    : proceed(store, exec, v.order, input, knowledge, events);
  return { exec, done };
}

/** Mulai Execution baru. */
export async function execute(
  store: Store,
  workflowId: string,
  v: Validated,
  input: Item[],
  id = randomUUID(),
  opts?: ExecuteOptions,
  knowledge?: KnowledgeStore,
  events?: EventBus,
): Promise<Execution> {
  return startExecute(store, workflowId, v, input, id, opts, knowledge, events).done;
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
 * Terapkan keputusan Approval dan simpan status `running` secara sinkron (tanpa await),
 * supaya panggilan ganda ditolak 409.
 */
export function prepareResume(store: Store, exec: Execution, d: Decision, events?: EventBus): Execution {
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
  events?.emit({
    type: 'node.finished',
    workflowId: exec.workflowId,
    executionId: exec.id,
    nodeId: id,
    run,
    output: exec.output,
  });
  events?.emit({
    type: 'execution.updated',
    workflowId: exec.workflowId,
    executionId: exec.id,
    execution: toExecutionSummary(exec),
    status: exec.status,
    output: exec.output,
  });
  return exec;
}

/** Lanjutkan node hilir dan rambatkan ke Execution induk bila ada. */
export async function finishResume(
  store: Store,
  exec: Execution,
  order: Node[],
  knowledge?: KnowledgeStore,
  events?: EventBus,
): Promise<Execution> {
  const resumed = await proceed(store, exec, order, [], knowledge, events);
  if (resumed.status !== 'waiting' && resumed.parentExecutionId) {
    await resumeParentChain(store, resumed, knowledge, events);
  }
  return resumed;
}

/**
 * Lanjutkan Execution yang `waiting` setelah keputusan Approval (ADR 0003).
 * Pemanggil wajib memastikan status `waiting` dan memanggil checkDecision lebih dulu.
 */
export async function resume(
  store: Store,
  exec: Execution,
  order: Node[],
  d: Decision,
  knowledge?: KnowledgeStore,
  events?: EventBus,
): Promise<Execution> {
  prepareResume(store, exec, d, events);
  return finishResume(store, exec, order, knowledge, events);
}

const formatPerItemFieldOutput = (output: Item[]): unknown =>
  output.length === 0 ? null : output.length === 1 ? output[0] : output;

async function runChildWorkflow(
  store: Store,
  parentExec: Execution,
  parentNodeId: string,
  targetWorkflowId: string,
  items: Item[],
  parentItemIndex?: number,
  knowledge?: KnowledgeStore,
  events?: EventBus,
): Promise<Execution> {
  const callStack = parentExec.callStack ?? [parentExec.workflowId];
  if (callStack.includes(targetWorkflowId)) {
    throw new Error(`siklus sub-workflow terdeteksi: ${[...callStack, targetWorkflowId].join(' -> ')}`);
  }
  const maxDepth = envInt('SUBWORKFLOW_MAX_DEPTH', 5);
  if (callStack.length >= maxDepth) {
    throw new Error(`kedalaman sub-workflow melebihi batas ${maxDepth}`);
  }
  const raw = store.getWorkflow(targetWorkflowId);
  if (raw === undefined) {
    throw new Error(`sub-workflow "${targetWorkflowId}" tidak ditemukan`);
  }
  const v = validate(raw);
  if (!v.ok) {
    throw new Error(`sub-workflow "${targetWorkflowId}" tidak valid: ${v.errors[0]?.message ?? 'schema tidak valid'}`);
  }
  return execute(
    store,
    targetWorkflowId,
    v,
    items,
    randomUUID(),
    {
      parentExecutionId: parentExec.id,
      parentNodeId,
      ...(parentItemIndex !== undefined && { parentItemIndex }),
      callStack,
    },
    knowledge,
    events,
  );
}

type ExecuteWorkflowNode = Extract<Node, { type: 'executeWorkflow' }>;

async function runExecuteWorkflowNode(
  store: Store,
  exec: Execution,
  node: ExecuteWorkflowNode,
  items: Item[],
  resumeState?: { resolvedChild: Execution },
  knowledge?: KnowledgeStore,
  events?: EventBus,
): Promise<'waiting' | 'done' | 'failed'> {
  const started = new Date();
  const prevMeta = (resumeState ? exec.nodes[node.id]?.meta : undefined) as
    | {
        childExecutions?: ChildExecutionSummary[];
        completedOutputs?: Item[];
        nextItemIndex?: number;
        startedAt?: string;
      }
    | undefined;
  const startedAt = prevMeta?.startedAt ?? started.toISOString();
  const timing = () => ({ startedAt, durationMs: Math.max(0, Date.now() - new Date(startedAt).getTime()) });

  const targetId = node.params.workflowId;
  const mode = node.params.mode;
  const field = node.params.field;
  const childExecutions: ChildExecutionSummary[] = [...(prevMeta?.childExecutions ?? [])];
  let completedOutputs: Item[] = [...(prevMeta?.completedOutputs ?? [])];
  let startIndex = prevMeta?.nextItemIndex ?? 0;

  exec.nodes[node.id] = {
    status: 'running',
    input: items,
    startedAt,
    ...(childExecutions.length && { meta: { childExecutions } }),
  };
  store.saveExecution(exec);
  events?.emit({
    type: 'node.started',
    workflowId: exec.workflowId,
    executionId: exec.id,
    nodeId: node.id,
    run: exec.nodes[node.id],
  });

  const failNode = (message: string): 'failed' => {
    const run: NodeRun = {
      status: 'failed',
      input: items,
      error: message,
      ...timing(),
      ...(childExecutions.length && { meta: { childExecutions } }),
    };
    exec.nodes[node.id] = run;
    exec.status = 'failed';
    exec.error = `node "${node.id}": ${message}`;
    store.saveExecution(exec);
    events?.emit({
      type: 'node.finished',
      workflowId: exec.workflowId,
      executionId: exec.id,
      nodeId: node.id,
      run,
      output: exec.output,
    });
    return 'failed';
  };

  const pauseNode = (waitingChildId: string, nextItemIndex: number): 'waiting' => {
    const run: NodeRun = {
      status: 'waiting',
      input: items,
      meta: {
        childExecutions,
        waitingChildExecutionId: waitingChildId,
        mode,
        completedOutputs,
        nextItemIndex,
        startedAt,
      },
    };
    exec.nodes[node.id] = run;
    exec.status = 'waiting';
    store.saveExecution(exec);
    events?.emit({
      type: 'node.finished',
      workflowId: exec.workflowId,
      executionId: exec.id,
      nodeId: node.id,
      run,
      output: exec.output,
    });
    events?.emit({
      type: 'execution.updated',
      workflowId: exec.workflowId,
      executionId: exec.id,
      execution: toExecutionSummary(exec),
      status: exec.status,
      output: exec.output,
    });
    return 'waiting';
  };

  if (resumeState) {
    const child = resumeState.resolvedChild;
    const entry = childExecutions.find((c) => c.executionId === child.id);
    if (entry) entry.status = child.status;
    if (child.status === 'failed') {
      return failNode(`sub-workflow "${targetId}" (${child.id}) gagal: ${child.error ?? 'error tidak diketahui'}`);
    }
    if (child.status === 'success') {
      if (mode === 'batch') {
        completedOutputs = [...child.output];
        const run: NodeRun = {
          status: 'success',
          input: items,
          output: { main: completedOutputs },
          ...timing(),
          meta: { childExecutions },
        };
        exec.nodes[node.id] = run;
        exec.output = completedOutputs;
        store.saveExecution(exec);
        events?.emit({
          type: 'node.finished',
          workflowId: exec.workflowId,
          executionId: exec.id,
          nodeId: node.id,
          run,
          output: exec.output,
        });
        return 'done';
      }
      if (field) completedOutputs.push({ ...items[startIndex], [field]: formatPerItemFieldOutput(child.output) });
      else completedOutputs.push(...child.output);
      startIndex += 1;
    }
  } else if (mode === 'batch') {
    let child: Execution;
    try {
      child = await runChildWorkflow(store, exec, node.id, targetId, items, undefined, knowledge, events);
    } catch (err) {
      return failNode(err instanceof Error ? err.message : String(err));
    }
    childExecutions.push({ executionId: child.id, workflowId: targetId, status: child.status });
    if (child.status === 'waiting') return pauseNode(child.id, 0);
    if (child.status === 'failed') {
      return failNode(`sub-workflow "${targetId}" (${child.id}) gagal: ${child.error ?? 'error tidak diketahui'}`);
    }
    completedOutputs = [...child.output];
  }

  if (mode === 'perItem') {
    for (let idx = startIndex; idx < items.length; idx++) {
      let child: Execution;
      try {
        child = await runChildWorkflow(store, exec, node.id, targetId, [items[idx]], idx, knowledge, events);
      } catch (err) {
        return failNode(err instanceof Error ? err.message : String(err));
      }
      childExecutions.push({ executionId: child.id, workflowId: targetId, itemIndex: idx, status: child.status });
      if (child.status === 'waiting') return pauseNode(child.id, idx);
      if (child.status === 'failed') {
        return failNode(`sub-workflow "${targetId}" (${child.id}) gagal: ${child.error ?? 'error tidak diketahui'}`);
      }
      if (field) completedOutputs.push({ ...items[idx], [field]: formatPerItemFieldOutput(child.output) });
      else completedOutputs.push(...child.output);
    }
  }

  const doneRun: NodeRun = {
    status: 'success',
    input: items,
    output: { main: completedOutputs },
    ...timing(),
    meta: { childExecutions },
  };
  exec.nodes[node.id] = doneRun;
  exec.output = completedOutputs;
  store.saveExecution(exec);
  events?.emit({
    type: 'node.finished',
    workflowId: exec.workflowId,
    executionId: exec.id,
    nodeId: node.id,
    run: doneRun,
    output: exec.output,
  });
  return 'done';
}

/**
 * Lanjutkan Execution induk (dan leluhurnya secara berantai) saat Execution anak keluar dari status `waiting`.
 */
export async function resumeParentChain(
  store: Store,
  childExec: Execution,
  knowledge?: KnowledgeStore,
  events?: EventBus,
): Promise<void> {
  let current = childExec;
  while (current.status !== 'waiting' && current.parentExecutionId && current.parentNodeId) {
    const parent = store.getExecution(current.parentExecutionId);
    if (!parent || parent.status !== 'waiting' || waitingNode(parent) !== current.parentNodeId) break;
    const node = parent.workflow.nodes.find((n) => n.id === current.parentNodeId);
    if (!node || node.type !== 'executeWorkflow') break;
    const v = validate(parent.workflow);
    if (!v.ok) break;

    parent.status = 'running';
    store.saveExecution(parent);
    events?.emit({
      type: 'execution.updated',
      workflowId: parent.workflowId,
      executionId: parent.id,
      execution: toExecutionSummary(parent),
      status: parent.status,
      output: parent.output,
    });

    const items = parent.nodes[node.id].input;
    const outcome = await runExecuteWorkflowNode(store, parent, node, items, { resolvedChild: current }, knowledge, events);
    if (outcome === 'waiting') break;
    if (outcome === 'failed') {
      parent.finishedAt = new Date().toISOString();
      store.saveExecution(parent);
      events?.emit({
        type: 'execution.finished',
        workflowId: parent.workflowId,
        executionId: parent.id,
        execution: toExecutionSummary(parent),
        status: parent.status,
        output: parent.output,
        ...(parent.error !== undefined && { error: parent.error }),
        finishedAt: parent.finishedAt,
      });
      void notify(parent, 'failed', node.id);
      current = parent;
      continue;
    }
    current = await proceed(store, parent, v.order, [], knowledge, events);
  }
}

/**
 * Jalankan node yang belum tercatat di `exec.nodes`, dalam urutan topologis, satu per satu.
 * Item keluar node sebelumnya dibaca dari catatan Execution, jadi bisa dilanjutkan setelah restart.
 * `input` hanya dipakai jika Trigger belum jalan.
 */
async function proceed(
  store: Store,
  exec: Execution,
  order: Node[],
  input: Item[],
  knowledge?: KnowledgeStore,
  events?: EventBus,
): Promise<Execution> {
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
      const skippedRun: NodeRun = { status: 'skipped', input: [] };
      exec.nodes[node.id] = skippedRun;
      store.saveExecution(exec);
      events?.emit({
        type: 'node.finished',
        workflowId: exec.workflowId,
        executionId: exec.id,
        nodeId: node.id,
        run: skippedRun,
        output: exec.output,
      });
      continue;
    }
    if (node.type === 'approval') {
      const message = node.params.message;
      // Pesan untuk approver sudah diisi Expression per Item, supaya editor tidak perlu logika Expression.
      const waitRun: NodeRun = {
        status: 'waiting',
        input: items,
        ...(message && { meta: { messages: items.map((i) => str(resolve(message, i))) } }),
      };
      exec.nodes[node.id] = waitRun;
      exec.status = 'waiting';
      store.saveExecution(exec);
      events?.emit({
        type: 'node.finished',
        workflowId: exec.workflowId,
        executionId: exec.id,
        nodeId: node.id,
        run: waitRun,
        output: exec.output,
      });
      events?.emit({
        type: 'execution.updated',
        workflowId: exec.workflowId,
        executionId: exec.id,
        execution: toExecutionSummary(exec),
        status: exec.status,
        output: exec.output,
      });
      void notify(exec, 'waiting', node.id); // tidak ditunggu agar webhook/run tidak terhambat target notifikasi yang lambat
      return exec;
    }
    if (node.type === 'executeWorkflow') {
      const outcome = await runExecuteWorkflowNode(store, exec, node, items, undefined, knowledge, events);
      if (outcome === 'waiting') return exec;
      if (outcome === 'failed') {
        failedNode = node.id;
        break;
      }
      continue;
    }
    const meta: Record<string, unknown> = {};
    const started = new Date();
    const startedAt = started.toISOString();
    const runningRun: NodeRun = { status: 'running', input: items, startedAt };
    exec.nodes[node.id] = runningRun;
    store.saveExecution(exec);
    events?.emit({
      type: 'node.started',
      workflowId: exec.workflowId,
      executionId: exec.id,
      nodeId: node.id,
      run: runningRun,
    });

    const timing = () => ({ startedAt, durationMs: Date.now() - started.getTime() });
    const ctx: RunContext = {
      runSubWorkflow: async (targetId, subItems, itemIndex) => {
        const child = await runChildWorkflow(store, exec, node.id, targetId, subItems, itemIndex, knowledge, events);
        return {
          id: child.id,
          status: child.status === 'running' ? 'failed' : child.status,
          output: child.output,
          error: child.error,
        };
      },
      ...(knowledge && {
        knowledge: {
          search: (col, q, topK) => knowledge.search(col, q, topK, getCred),
          upsert: (col, docId, content) => knowledge.putDoc(col, docId, content, getCred),
          deleteDoc: async (col, docId) => knowledge.deleteDoc(col, docId),
        },
      }),
    };
    try {
      const out = await (
        runners[node.type] as (p: unknown, i: Item[], m: typeof meta, c: GetCredential, x?: RunContext) => Promise<Outputs>
      )(node.params, items, meta, getCred, ctx);
      const okRun: NodeRun = { status: 'success', input: items, output: out, ...timing(), ...(Object.keys(meta).length && { meta }) };
      exec.nodes[node.id] = okRun;
      if (node.type !== 'result') exec.output = Object.values(out).flat();
      store.saveExecution(exec);
      events?.emit({
        type: 'node.finished',
        workflowId: exec.workflowId,
        executionId: exec.id,
        nodeId: node.id,
        run: okRun,
        output: exec.output,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failRun: NodeRun = { status: 'failed', input: items, error: message, ...timing(), ...(Object.keys(meta).length && { meta }) };
      exec.nodes[node.id] = failRun;
      exec.status = 'failed';
      exec.error = `node "${node.id}": ${message}`;
      failedNode = node.id;
      store.saveExecution(exec);
      events?.emit({
        type: 'node.finished',
        workflowId: exec.workflowId,
        executionId: exec.id,
        nodeId: node.id,
        run: failRun,
        output: exec.output,
      });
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
  events?.emit({
    type: 'execution.finished',
    workflowId: exec.workflowId,
    executionId: exec.id,
    execution: toExecutionSummary(exec),
    status: exec.status,
    output: exec.output,
    ...(exec.error !== undefined && { error: exec.error }),
    finishedAt: exec.finishedAt,
  });
  if (failedNode) void notify(exec, 'failed', failedNode); // tidak ditunggu, sama seperti notifikasi waiting
  return exec;
}
