import { z } from 'zod';
import { Cron } from 'croner';

// Struktur workflow. Sumber tunggal untuk validasi runtime dan schema/workflow.schema.json.

const id = z.string().regex(/^[\w-]+$/, 'hanya huruf, angka, _ dan -');
const node = <T extends string, P extends z.ZodRawShape>(type: T, params: P) =>
  z.strictObject({
    id,
    type: z.literal(type),
    params: z.strictObject(params),
    /** Posisi di canvas editor; diabaikan engine. */
    position: z.strictObject({ x: z.number(), y: z.number() }).optional(),
  });

const llmParams = {
  provider: z.string().min(1),
  /** Wajib untuk provider `custom-url`: base URL endpoint OpenAI-compatible, mis. http://host:20128/v1. */
  baseUrl: z.url().optional(),
  model: z.string().min(1),
  credential: z.string().min(1).optional(),
  prompt: z.string(),
  system: z.string().optional(),
  output: z.enum(['text', 'json']).default('text'),
  schema: z.record(z.string(), z.unknown()).optional(),
  field: z.string().min(1).default('llm'),
  /** Diteruskan ke AI SDK; jika kosong memakai default AI SDK (2). */
  maxRetries: z.number().int().min(0).max(5).optional(),
  /** Diteruskan apa adanya ke AI SDK (`reasoning`); AI SDK memetakan ke tiap Provider. Kosong = tidak dikirim. */
  reasoning: z.enum(['provider-default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
};

const toolBase = {
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'hanya huruf, angka, _ dan - (maks 64)'),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {} }),
};

export const HttpTool = z.strictObject({
  kind: z.literal('http').default('http'),
  ...toolBase,
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('POST'),
  url: z.string().min(1),
  credential: z.string().min(1).optional(),
  /** Nama header untuk credential (nilai dikirim apa adanya); kosong = `Authorization: Bearer`. */
  credentialHeader: z.string().min(1).optional(),
});

export const WorkflowTool = z.strictObject({
  kind: z.literal('workflow'),
  ...toolBase,
  workflowId: id,
});

export const KnowledgeTool = z.strictObject({
  kind: z.literal('knowledge'),
  name: toolBase.name,
  description: toolBase.description,
  collection: id,
  topK: z.number().int().min(1).max(20).default(5),
});

export const Tool = z.union([HttpTool, WorkflowTool, KnowledgeTool]);

export const Node = z.discriminatedUnion('type', [
  node('manualTrigger', {
    /** Form input yang ditampilkan editor saat Run; engine tidak memvalidasi isinya. */
    fields: z
      .array(z.strictObject({ name: z.string().min(1), label: z.string().optional(), kind: z.enum(['text', 'textarea']).default('text') }))
      .optional(),
  }),
  node('webhookTrigger', {
    /** Nama env var di `.env` workflow; jika diisi, request wajib membawa header `x-alur-secret` bernilai sama. */
    secret: z.string().min(1).optional(),
  }),
  node('scheduleTrigger', { cron: z.string().min(1), timezone: z.string().min(1).optional() }),
  node('httpRequest', {
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
    url: z.string().min(1),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.unknown().optional(),
    /** Ditambahkan ke URL lewat URLSearchParams (ter-encode); null/undefined dilewati. */
    query: z.record(z.string(), z.unknown()).optional(),
    /** Jika diisi: respons disisipkan ke Item asli di field ini, array tidak dipecah. */
    field: z.string().min(1).optional(),
    credential: z.string().min(1).optional(),
    /** Nama header untuk credential (nilai dikirim apa adanya); kosong = `Authorization: Bearer`. */
    credentialHeader: z.string().min(1).optional(),
    /** Ulangi per Item untuk error jaringan, timeout, 429, dan >= 500. */
    retry: z.strictObject({ count: z.number().int().min(1).max(5), delayMs: z.number().int().min(0).max(60_000).default(1000) }).optional(),
  }),
  node('if', {
    left: z.string(),
    operator: z.enum(['equals', 'notEquals', 'contains', 'gt', 'lt', 'exists']),
    right: z.unknown().optional(),
  }),
  node('merge', {}),
  node('code', { code: z.string() }),
  node('llm', llmParams),
  node('agent', { ...llmParams, maxSteps: z.number().int().min(1).max(50).default(10), tools: z.array(Tool).default([]) }),
  node('executeWorkflow', {
    workflowId: id,
    mode: z.enum(['batch', 'perItem']).default('batch'),
    /** Hanya berlaku untuk mode `perItem`: menyisipkan hasil sub-workflow ke Item asli di field ini. */
    field: z.string().min(1).optional(),
  }),
  node('knowledge', {
    operation: z.enum(['search', 'upsert', 'delete']).default('search'),
    collection: z.string().min(1),
    query: z.string().optional(),
    topK: z.number().int().min(1).max(20).default(5),
    docId: z.string().optional(),
    content: z.string().optional(),
    field: z.string().min(1).default('knowledge'),
  }),
  node('approval', { message: z.string().optional() }),
  node('result', {}),
]);

export const Workflow = z.strictObject({
  name: z.string(),
  nodes: z.array(Node),
  connections: z.array(
    z.strictObject({ from: id, output: z.string().default('main'), to: id }),
  ),
});

export type Node = z.infer<typeof Node>;
export type Workflow = z.infer<typeof Workflow>;
export type HttpTool = z.infer<typeof HttpTool>;
export type WorkflowTool = z.infer<typeof WorkflowTool>;
export type KnowledgeTool = z.infer<typeof KnowledgeTool>;
export type Tool = z.infer<typeof Tool>;
export type NodeType = Node['type'];

export const TRIGGERS: NodeType[] = ['manualTrigger', 'webhookTrigger', 'scheduleTrigger'];
/** Nama Provider yang terdaftar di engine; tersinkronisasi dengan map `providers` di `nodes.ts`. */
export const KNOWN_PROVIDERS = new Set<string>(['openai', 'anthropic', 'ollama', 'custom-url']);
export const OUTPUTS: Record<NodeType, string[]> = {
  manualTrigger: ['main'],
  webhookTrigger: ['main'],
  scheduleTrigger: ['main'],
  httpRequest: ['main'],
  if: ['true', 'false'],
  merge: ['main'],
  code: ['main'],
  llm: ['main'],
  agent: ['main'],
  executeWorkflow: ['main'],
  knowledge: ['main'],
  approval: ['approved', 'rejected'],
  result: [],
};

/** `node` = id node terkait; `connection` = indeks di connections[]. */
export type ValidationError = { message: string; node?: string; connection?: number };
export type Validation = { ok: true; workflow: Workflow; order: Node[] } | { ok: false; errors: ValidationError[] };

/** Validasi schema + aturan graph. `order` = node dalam urutan topologis. */
export function validate(input: unknown): Validation {
  const parsed = Workflow.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => {
        const [list, index] = i.path;
        const raw = input as { nodes?: { id?: unknown }[] } | undefined;
        const nodeId = list === 'nodes' && typeof index === 'number' ? raw?.nodes?.[index]?.id : undefined;
        return {
          message: `${i.path.join('.') || '(root)'}: ${i.message}`,
          ...(typeof nodeId === 'string' && { node: nodeId }),
          ...(list === 'connections' && typeof index === 'number' && { connection: index }),
        };
      }),
    };
  }
  const wf = parsed.data;
  const errors: ValidationError[] = [];
  const byId = new Map<string, Node>();
  for (const n of wf.nodes) {
    if (byId.has(n.id)) errors.push({ message: `node "${n.id}": id duplikat`, node: n.id });
    byId.set(n.id, n);
  }

  const triggers = wf.nodes.filter((n) => TRIGGERS.includes(n.type));
  if (triggers.length !== 1) errors.push({ message: `workflow harus punya tepat 1 trigger, ditemukan ${triggers.length}` });

  const results = wf.nodes.filter((n) => n.type === 'result');
  if (results.length > 1) for (const n of results) errors.push({ message: `node "${n.id}": workflow hanya boleh punya 1 result`, node: n.id });

  for (const n of wf.nodes) {
    if (n.type === 'scheduleTrigger') {
      try {
        new Cron(n.params.cron, { paused: true, timezone: n.params.timezone }).stop();
      } catch (e) {
        errors.push({ message: `node "${n.id}": cron tidak valid: ${(e as Error).message}`, node: n.id });
      }
    }
    if (n.type === 'llm' || n.type === 'agent') {
      if (!KNOWN_PROVIDERS.has(n.params.provider)) {
        errors.push({ message: `node "${n.id}": provider "${n.params.provider}" tidak dikenal`, node: n.id });
      }
      if ((n.params.provider === 'openai' || n.params.provider === 'anthropic') && !n.params.credential) {
        errors.push({ message: `node "${n.id}": provider "${n.params.provider}" butuh params.credential`, node: n.id });
      }
      if (n.params.provider === 'custom-url' && !n.params.baseUrl) {
        errors.push({ message: `node "${n.id}": provider "custom-url" butuh params.baseUrl`, node: n.id });
      }
      if (n.params.output === 'json') {
        if (!n.params.schema) {
          errors.push({ message: `node "${n.id}": output "json" butuh params.schema`, node: n.id });
        } else {
          try {
            z.fromJSONSchema(n.params.schema as Parameters<typeof z.fromJSONSchema>[0]);
          } catch (e) {
            errors.push({ message: `node "${n.id}": params.schema tidak valid: ${(e as Error).message}`, node: n.id });
          }
        }
      }
    }
    if (n.type === 'executeWorkflow' && n.params.mode === 'batch' && n.params.field !== undefined) {
      errors.push({ message: `node "${n.id}": params.field hanya berlaku untuk mode "perItem"`, node: n.id });
    }
    if (n.type === 'knowledge') {
      if (n.params.operation === 'search' && !n.params.query?.trim()) {
        errors.push({ message: `node "${n.id}": operation "search" butuh params.query`, node: n.id });
      }
      if (n.params.operation === 'upsert') {
        if (!n.params.docId?.trim()) errors.push({ message: `node "${n.id}": operation "upsert" butuh params.docId`, node: n.id });
        if (!n.params.content?.trim()) errors.push({ message: `node "${n.id}": operation "upsert" butuh params.content`, node: n.id });
      }
      if (n.params.operation === 'delete' && !n.params.docId?.trim()) {
        errors.push({ message: `node "${n.id}": operation "delete" butuh params.docId`, node: n.id });
      }
    }
    if (n.type === 'agent') {
      const names = n.params.tools.map((t) => t.name);
      const dup = names.find((name, i) => names.indexOf(name) !== i);
      if (dup) errors.push({ message: `node "${n.id}": nama tool "${dup}" duplikat`, node: n.id });
      for (const t of n.params.tools) {
        if (t.kind === 'knowledge') continue;
        try {
          z.fromJSONSchema(t.inputSchema as Parameters<typeof z.fromJSONSchema>[0]);
        } catch (e) {
          errors.push({ message: `node "${n.id}": inputSchema tool "${t.name}" tidak valid: ${(e as Error).message}`, node: n.id });
        }
      }
    }
  }

  const incoming = new Map<string, number>();
  const seenConnections = new Set<string>();
  for (const [index, c] of wf.connections.entries()) {
    const err = (message: string) => errors.push({ message: `${label}: ${message}`, connection: index });
    const label = `connection ${c.from}.${c.output} -> ${c.to}`;
    const key = `${c.from}\0${c.output}\0${c.to}`;
    if (seenConnections.has(key)) err('connection duplikat');
    seenConnections.add(key);
    const from = byId.get(c.from);
    const to = byId.get(c.to);
    if (!from) err(`node "${c.from}" tidak ada`);
    else if (!OUTPUTS[from.type].includes(c.output)) err(`node "${c.from}" tidak punya output "${c.output}"`);
    if (!to) err(`node "${c.to}" tidak ada`);
    else if (TRIGGERS.includes(to.type)) err('trigger tidak boleh punya connection masuk');
    incoming.set(c.to, (incoming.get(c.to) ?? 0) + 1);
  }
  for (const [nodeId, count] of incoming) {
    const n = byId.get(nodeId);
    if (n && n.type !== 'merge' && count > 1) errors.push({ message: `node "${nodeId}": hanya merge yang boleh punya lebih dari 1 connection masuk`, node: nodeId });
  }
  if (errors.length) return { ok: false, errors };

  // Kahn; urutan stabil mengikuti urutan nodes[].
  const indegree = new Map(wf.nodes.map((n) => [n.id, incoming.get(n.id) ?? 0]));
  const order: Node[] = [];
  const ready = wf.nodes.filter((n) => indegree.get(n.id) === 0);
  while (ready.length) {
    const n = ready.shift()!;
    order.push(n);
    for (const c of wf.connections.filter((c) => c.from === n.id)) {
      const left = indegree.get(c.to)! - 1;
      indegree.set(c.to, left);
      if (left === 0) ready.push(byId.get(c.to)!);
    }
  }
  if (order.length !== wf.nodes.length) {
    const stuck = wf.nodes.filter((n) => !order.includes(n)).map((n) => n.id);
    return { ok: false, errors: stuck.map((id) => ({ message: `graph mengandung cycle di antara node: ${stuck.join(', ')}`, node: id })) };
  }
  return { ok: true, workflow: wf, order };
}
