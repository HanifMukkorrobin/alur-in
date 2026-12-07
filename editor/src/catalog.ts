// Salinan kecil dari kontrak engine (schema/workflow.schema.json + daftar Output per node).
// Editor sengaja tidak meng-import kode engine (ADR 0001); jaga tetap sinkron saat node berubah.

export type Item = Record<string, unknown>;
export type NodeType =
  | 'manualTrigger'
  | 'webhookTrigger'
  | 'scheduleTrigger'
  | 'httpRequest'
  | 'if'
  | 'merge'
  | 'code'
  | 'llm'
  | 'agent'
  | 'executeWorkflow'
  | 'knowledge'
  | 'approval'
  | 'result';
export type WfNode = { id: string; type: NodeType; params: Record<string, unknown>; position?: { x: number; y: number } };
export type Connection = { from: string; output: string; to: string };
export type Workflow = { name: string; nodes: WfNode[]; connections: Connection[] };
export type ValidationError = { message: string; node?: string; connection?: number };
export type CredentialInfo = { name: string; scope: 'workflow' | 'shared' };
export type ToolCall = { item: number; name: string; args: unknown; status: number; response: unknown; childExecutionId?: string };
export type ChildExecutionSummary = {
  executionId: string;
  workflowId: string;
  itemIndex?: number;
  status: 'running' | 'waiting' | 'success' | 'failed';
};
export type NodeRun = {
  status: 'running' | 'success' | 'failed' | 'skipped' | 'waiting';
  input: Item[];
  output?: Record<string, Item[]>;
  error?: string;
  /** Agent: `toolCalls`. Approval: `messages` (per Item), `decision`. LLM/Agent: `usage`. Sub-Workflow: `childExecutions`, `waitingChildExecutionId`. */
  meta?: {
    toolCalls?: ToolCall[];
    messages?: string[];
    decision?: Decision;
    usage?: { inputTokens: number; outputTokens: number };
    childExecutions?: ChildExecutionSummary[];
    waitingChildExecutionId?: string;
    mode?: 'batch' | 'perItem';
    nextItemIndex?: number;
  };
  /** Hanya untuk node yang dijalankan (`running`/`success`/`failed`). */
  startedAt?: string;
  durationMs?: number;
};
export type Decision = { approved: number[]; rejected: number[] };
/** Satu field form Prompt di Manual Trigger. */
export type RunField = { name: string; label?: string; kind?: 'text' | 'textarea' };
export type Execution = {
  id: string;
  workflowId: string;
  status: 'running' | 'waiting' | 'success' | 'failed';
  startedAt: string;
  finishedAt?: string;
  workflow: Workflow;
  nodes: Record<string, NodeRun>;
  output: Item[];
  error?: string;
  parentExecutionId?: string;
  parentNodeId?: string;
  parentItemIndex?: number;
  callStack?: string[];
};
export type ExecutionSummary = Pick<Execution, 'id' | 'workflowId' | 'status' | 'startedAt' | 'finishedAt'>;

export type KnowledgeEmbeddingConfig = {
  provider: 'openai' | 'ollama' | 'custom-url';
  model: string;
  baseUrl?: string;
  credential?: string;
};
export type KnowledgeCollectionSummary = {
  id: string;
  name: string;
  description?: string;
  docCount: number;
  chunkCount: number;
  hasEmbedding: boolean;
  embedding?: KnowledgeEmbeddingConfig;
};
export type KnowledgeDocSummary = { docId: string; chunkCount: number; updatedAt: string };
export type KnowledgeDocDetail = {
  collectionId: string;
  docId: string;
  content: string;
  chunkCount: number;
  updatedAt: string;
};
export type KnowledgeChunk = { docId: string; heading: string; content: string; score: number };
export type KnowledgeSearchResult = { context: string; chunks: KnowledgeChunk[] };

export type Field = {
  key: string;
  label: string;
  kind: 'text' | 'textarea' | 'code' | 'select' | 'json' | 'number' | 'credential' | 'workflow' | 'collection';
  options?: string[];
  min?: number;
  max?: number;
  /** Hanya untuk `kind: 'json'`: jika true, teks yang bukan JSON valid ditandai error di panel. */
  strictJson?: boolean;
  /** Kosong → parameter dihapus. */
  optional?: boolean;
  hint?: string;
};

export type NodeTone = 'trigger' | 'http' | 'if' | 'merge' | 'code' | 'llm' | 'agent' | 'subworkflow' | 'knowledge' | 'approval' | 'result';

/** Kelompok palette; hanya urusan UI, tidak masuk format workflow. */
export const CATEGORIES = ['Input', 'Langkah', 'Kontrol'] as const;
export type Category = (typeof CATEGORIES)[number];

export type Spec = {
  label: string;
  shortLabel: string;
  category: Category;
  icon: string;
  tone: NodeTone;
  outputs: string[];
  trigger?: boolean;
  defaults: Record<string, unknown>;
  fields: Field[];
};

export const TONE_CLASSES: Record<NodeTone, { header: string; badge: string; dot: string }> = {
  trigger: {
    header: 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]',
    badge: 'bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40',
    dot: 'bg-[#CA8A04]',
  },
  http: {
    header: 'bg-[#E0F2FE] text-[#075985] border-[#BAE6FD]',
    badge: 'bg-[#E0F2FE] text-[#075985] border-[#0284C7]/35',
    dot: 'bg-[#0284C7]',
  },
  if: {
    header: 'bg-[#E0E7FF] text-[#3730A3] border-[#C7D2FE]',
    badge: 'bg-[#E0E7FF] text-[#3730A3] border-[#4F46E5]/35',
    dot: 'bg-[#4F46E5]',
  },
  merge: {
    header: 'bg-[#F3E8FF] text-[#6B21A8] border-[#E9D5FF]',
    badge: 'bg-[#F3E8FF] text-[#6B21A8] border-[#7C3AED]/35',
    dot: 'bg-[#7C3AED]',
  },
  code: {
    header: 'bg-[#DCFCE7] text-[#166534] border-[#BBF7D0]',
    badge: 'bg-[#DCFCE7] text-[#166534] border-[#16A34A]/35',
    dot: 'bg-[#16A34A]',
  },
  llm: {
    header: 'bg-[#FFEDD5] text-[#9A3412] border-[#FED7AA]',
    badge: 'bg-[#FFEDD5] text-[#9A3412] border-[#C84B31]/35',
    dot: 'bg-[#C84B31]',
  },
  agent: {
    header: 'bg-[#FCE7F3] text-[#9D174D] border-[#FBCFE8]',
    badge: 'bg-[#FCE7F3] text-[#9D174D] border-[#DB2777]/35',
    dot: 'bg-[#DB2777]',
  },
  subworkflow: {
    header: 'bg-[#E0F7FA] text-[#155E75] border-[#A5F3FC]',
    badge: 'bg-[#E0F7FA] text-[#155E75] border-[#0891B2]/35',
    dot: 'bg-[#0891B2]',
  },
  knowledge: {
    header: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
    badge: 'bg-[#ECFDF5] text-[#065F46] border-[#059669]/35',
    dot: 'bg-[#059669]',
  },
  approval: {
    header: 'bg-[#CCFBF1] text-[#115E59] border-[#99F6E4]',
    badge: 'bg-[#CCFBF1] text-[#115E59] border-[#0D9488]/35',
    dot: 'bg-[#0D9488]',
  },
  result: {
    header: 'bg-[#E2E8F0] text-[#1E293B] border-[#CBD5E1]',
    badge: 'bg-[#E2E8F0] text-[#1E293B] border-[#475569]/35',
    dot: 'bg-[#475569]',
  },
};

const LLM_FIELDS: Field[] = [
  { key: 'provider', label: 'Provider', kind: 'select', options: ['openai', 'anthropic', 'ollama', 'custom-url'] },
  { key: 'baseUrl', label: 'Base URL (wajib jika provider custom-url)', kind: 'text', optional: true, hint: 'Endpoint OpenAI-compatible, mis. http://host:20128/v1' },
  { key: 'model', label: 'Model', kind: 'text' },
  { key: 'credential', label: 'Credential (key di .env workflow)', kind: 'credential', optional: true },
  { key: 'system', label: 'System', kind: 'textarea', optional: true, hint: 'Mendukung {{ json.field }}' },
  { key: 'prompt', label: 'Prompt', kind: 'textarea', hint: 'Mendukung {{ json.field }}' },
  { key: 'output', label: 'Output', kind: 'select', options: ['text', 'json'] },
  { key: 'schema', label: 'JSON Schema (wajib jika output json)', kind: 'json', strictJson: true, optional: true },
  { key: 'field', label: 'Simpan hasil ke field', kind: 'text' },
  { key: 'maxRetries', label: 'Maks retry Provider', kind: 'number', min: 0, max: 5, optional: true, hint: 'Angka 0–5; kosong = default AI SDK (2)' },
  { key: 'reasoning', label: 'Reasoning', kind: 'select', optional: true, options: ['', 'provider-default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], hint: 'Kosong = default Provider; "none" mematikan thinking (mis. qwen3 di Ollama)' },
];
const LLM_DEFAULTS = { provider: 'openai', model: 'gpt-4o-mini', credential: 'OPENAI_API_KEY', prompt: '', output: 'text', field: 'llm' };

const EXPR_HINT = 'Mendukung {{ json.field }}';

export const CATALOG: Record<NodeType, Spec> = {
  manualTrigger: {
    label: 'Manual Trigger',
    shortLabel: 'Manual',
    category: 'Input',
    icon: 'lucide:play',
    tone: 'trigger',
    outputs: ['main'],
    trigger: true,
    defaults: {},
    fields: [
      {
        key: 'fields',
        label: 'Form Prompt (JSON)',
        kind: 'json',
        strictJson: true,
        optional: true,
        hint: 'mis. [{ "name": "prompt", "label": "Prompt", "kind": "textarea" }] → form saat Jalankan',
      },
    ],
  },
  webhookTrigger: {
    label: 'Webhook Trigger',
    shortLabel: 'Webhook',
    category: 'Input',
    icon: 'lucide:webhook',
    tone: 'trigger',
    outputs: ['main'],
    trigger: true,
    defaults: {},
    fields: [
      {
        key: 'secret',
        label: 'Secret (key di .env workflow)',
        kind: 'credential',
        optional: true,
        hint: 'Jika diisi, request wajib membawa header x-alur-secret bernilai sama',
      },
    ],
  },
  scheduleTrigger: {
    label: 'Schedule Trigger',
    shortLabel: 'Schedule',
    category: 'Input',
    icon: 'lucide:clock',
    tone: 'trigger',
    outputs: ['main'],
    trigger: true,
    defaults: { cron: '0 9 * * *' },
    fields: [
      { key: 'cron', label: 'Cron', kind: 'text', hint: '5 atau 6 bagian, mis. "0 9 * * 1-5" = 09.00 hari kerja' },
      { key: 'timezone', label: 'Zona waktu', kind: 'text', optional: true, hint: 'mis. Asia/Jakarta; kosong = zona waktu server' },
    ],
  },
  httpRequest: {
    label: 'HTTP Request',
    shortLabel: 'HTTP',
    category: 'Langkah',
    icon: 'lucide:globe',
    tone: 'http',
    outputs: ['main'],
    defaults: { method: 'GET', url: '' },
    fields: [
      { key: 'method', label: 'Method', kind: 'select', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      { key: 'url', label: 'URL', kind: 'text', hint: EXPR_HINT },
      { key: 'headers', label: 'Headers (JSON)', kind: 'json', strictJson: true, optional: true },
      { key: 'body', label: 'Body (JSON atau teks)', kind: 'json', optional: true, hint: 'Expression di body teks tidak di-escape; pakai JSON objek agar aman.' },
      { key: 'query', label: 'Query (JSON)', kind: 'json', strictJson: true, optional: true, hint: `Ditambahkan ke URL ter-encode. ${EXPR_HINT}` },
      { key: 'credential', label: 'Credential (key di .env workflow)', kind: 'credential', optional: true },
      { key: 'credentialHeader', label: 'Header credential', kind: 'text', optional: true, hint: 'Nilai dikirim apa adanya; kosong = Authorization: Bearer' },
      { key: 'field', label: 'Simpan respons ke field', kind: 'text', optional: true, hint: 'Jika diisi, Item asli dipertahankan dan array tidak dipecah' },
      { key: 'retry', label: 'Retry (JSON)', kind: 'json', strictJson: true, optional: true, hint: 'mis. { "count": 3, "delayMs": 1000 }; ulangi untuk error jaringan, 429, >= 500' },
    ],
  },
  if: {
    label: 'If',
    shortLabel: 'If',
    category: 'Kontrol',
    icon: 'lucide:git-branch',
    tone: 'if',
    outputs: ['true', 'false'],
    defaults: { left: '', operator: 'equals' },
    fields: [
      { key: 'left', label: 'Kiri', kind: 'text', hint: EXPR_HINT },
      { key: 'operator', label: 'Operator', kind: 'select', options: ['equals', 'notEquals', 'contains', 'gt', 'lt', 'exists'] },
      { key: 'right', label: 'Kanan (JSON atau teks)', kind: 'json', optional: true },
    ],
  },
  merge: {
    label: 'Merge',
    shortLabel: 'Merge',
    category: 'Kontrol',
    icon: 'lucide:git-merge',
    tone: 'merge',
    outputs: ['main'],
    defaults: {},
    fields: [],
  },
  code: {
    label: 'Code',
    shortLabel: 'Code',
    category: 'Langkah',
    icon: 'lucide:code-xml',
    tone: 'code',
    outputs: ['main'],
    defaults: { code: 'return items' },
    fields: [{ key: 'code', label: 'JavaScript', kind: 'code', hint: '`items` tersedia; return array objek (berjalan di subprocess terisolasi)' }],
  },
  llm: {
    label: 'LLM',
    shortLabel: 'LLM',
    category: 'Langkah',
    icon: 'lucide:sparkles',
    tone: 'llm',
    outputs: ['main'],
    defaults: LLM_DEFAULTS,
    fields: LLM_FIELDS,
  },
  agent: {
    label: 'Agent',
    shortLabel: 'Agent',
    category: 'Langkah',
    icon: 'lucide:bot',
    tone: 'agent',
    outputs: ['main'],
    defaults: { ...LLM_DEFAULTS, field: 'jawaban', maxSteps: 10, tools: [] },
    fields: [
      ...LLM_FIELDS,
      { key: 'maxSteps', label: 'Maks langkah', kind: 'number', min: 1, max: 50, hint: 'Angka 1–50, default 10' },
      {
        key: 'tools',
        label: 'Tool Agent (JSON)',
        kind: 'json',
        strictJson: true,
        hint: 'kind "http" (default): { name, description, inputSchema, method, url, credential? } · kind "workflow": { kind: "workflow", name, description, inputSchema?, workflowId } · kind "knowledge": { kind: "knowledge", name, description, collection, topK? }',
      },
    ],
  },
  executeWorkflow: {
    label: 'Sub-Workflow',
    shortLabel: 'Sub-WF',
    category: 'Langkah',
    icon: 'lucide:workflow',
    tone: 'subworkflow',
    outputs: ['main'],
    defaults: { workflowId: '', mode: 'batch' },
    fields: [
      { key: 'workflowId', label: 'Workflow target', kind: 'workflow', hint: 'Workflow yang dipanggil (tidak boleh membentuk siklus)' },
      { key: 'mode', label: 'Mode eksekusi', kind: 'select', options: ['batch', 'perItem'], hint: 'batch = 1 Execution untuk semua Item; perItem = 1 Execution per Item' },
      { key: 'field', label: 'Simpan hasil ke field (khusus perItem)', kind: 'text', optional: true, hint: 'Kosong = gabung Item keluar; diisi = sisipkan ke Item asli' },
    ],
  },
  knowledge: {
    label: 'Knowledge',
    shortLabel: 'Knowledge',
    category: 'Langkah',
    icon: 'lucide:book-open',
    tone: 'knowledge',
    outputs: ['main'],
    defaults: { operation: 'search', collection: '', query: '', topK: 5, field: 'knowledge' },
    fields: [
      { key: 'operation', label: 'Operasi', kind: 'select', options: ['search', 'upsert', 'delete'] },
      { key: 'collection', label: 'Koleksi Knowledge', kind: 'collection', hint: `ID koleksi (atau ${EXPR_HINT})` },
      { key: 'query', label: 'Query pencarian', kind: 'textarea', optional: true, hint: EXPR_HINT },
      { key: 'topK', label: 'Jumlah chunk (topK)', kind: 'number', min: 1, max: 20, optional: true, hint: 'Angka 1–20, default 5' },
      { key: 'docId', label: 'ID Dokumen', kind: 'text', optional: true, hint: `ID dokumen Markdown (atau ${EXPR_HINT})` },
      { key: 'content', label: 'Konten Markdown', kind: 'textarea', optional: true, hint: EXPR_HINT },
      { key: 'field', label: 'Simpan hasil ke field', kind: 'text', hint: 'Default "knowledge" ({ context, chunks } saat search)' },
    ],
  },
  approval: {
    label: 'Approval',
    shortLabel: 'Approval',
    category: 'Kontrol',
    icon: 'lucide:user-check',
    tone: 'approval',
    outputs: ['approved', 'rejected'],
    defaults: {},
    fields: [{ key: 'message', label: 'Pesan untuk approver', kind: 'textarea', optional: true, hint: EXPR_HINT }],
  },
  result: {
    label: 'Result',
    shortLabel: 'Result',
    category: 'Kontrol',
    icon: 'lucide:flag',
    tone: 'result',
    outputs: [],
    defaults: {},
    fields: [],
  },
};

export const NODE_TYPES = Object.keys(CATALOG) as NodeType[];

// Bentuk Workflow tanpa position/name, kunci diurutkan: untuk membandingkan snapshot Execution dengan kanvas.
const sortKeys = (_: string, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v;

export function workflowShape(wf: Workflow): string {
  return JSON.stringify(
    {
      nodes: wf.nodes.map((n) => ({ id: n.id, type: n.type, params: n.params })),
      connections: wf.connections.map((c) => ({ from: c.from, output: c.output ?? 'main', to: c.to })),
    },
    sortKeys,
  );
}

/** Ringkasan 1 baris parameter Node untuk kartu di kanvas. */
export function summarizeParams(
  type: NodeType,
  params: Record<string, unknown>,
  workflowId?: string,
): { text: string; mono: boolean } {
  switch (type) {
    case 'manualTrigger': {
      const fields = Array.isArray(params.fields) ? (params.fields as RunField[]) : [];
      return fields.length
        ? { text: `Form: ${fields.map((f) => f.name).join(', ')}`, mono: false }
        : { text: 'Input dari tombol Jalankan', mono: false };
    }
    case 'scheduleTrigger':
      return { text: `${String(params.cron ?? '')}${params.timezone ? ` · ${String(params.timezone)}` : ''}`, mono: true };
    case 'webhookTrigger':
      return { text: workflowId ? `/webhook/${workflowId}` : '/webhook/<id>', mono: true };
    case 'httpRequest': {
      const method = String(params.method ?? 'GET');
      const url = String(params.url ?? '').trim();
      return url ? { text: `${method} ${url}`, mono: true } : { text: `${method} (URL belum diisi)`, mono: false };
    }
    case 'if': {
      const left = String(params.left ?? '').trim() || '…';
      const op = String(params.operator ?? 'equals');
      if (op === 'exists') return { text: `${left} exists`, mono: true };
      const right = params.right === undefined ? '…' : typeof params.right === 'string' ? params.right : JSON.stringify(params.right);
      return { text: `${left} ${op} ${right}`, mono: true };
    }
    case 'merge':
      return { text: 'Gabung semua cabang masuk', mono: false };
    case 'code': {
      const firstLine = String(params.code ?? '').split('\n').map((l) => l.trim()).find(Boolean);
      return { text: firstLine ?? 'return items', mono: true };
    }
    case 'llm': {
      const provider = String(params.provider ?? 'openai');
      const model = String(params.model ?? '');
      return { text: model ? `${provider} · ${model}` : provider, mono: true };
    }
    case 'agent': {
      const tools = Array.isArray(params.tools) ? (params.tools as { name?: string }[]) : [];
      return { text: tools.length ? `tool: ${tools.map((t) => t.name).join(', ')}` : 'tanpa tool', mono: true };
    }
    case 'executeWorkflow': {
      const wf = String(params.workflowId ?? '').trim();
      const mode = String(params.mode ?? 'batch');
      return wf ? { text: `${wf} · ${mode}`, mono: true } : { text: `(${mode}) target belum dipilih`, mono: false };
    }
    case 'knowledge': {
      const op = String(params.operation ?? 'search');
      const col = String(params.collection ?? '').trim();
      return col ? { text: `${op} · ${col}`, mono: true } : { text: `${op} (koleksi belum dipilih)`, mono: false };
    }
    case 'approval':
      return { text: 'Menunggu keputusan per Item', mono: false };
    case 'result':
      return { text: 'Item masuk = hasil Execution', mono: false };
  }
}
