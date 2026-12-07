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

export const CATEGORY_META: Record<Category, { title: string; subtitle: string }> = {
  Input: { title: 'Mulai Dari Mana', subtitle: 'Pemicu awal jalannya alur' },
  Langkah: { title: 'Proses & AI', subtitle: 'Olah data, panggil API, atau tanya AI' },
  Kontrol: { title: 'Cabang & Hasil', subtitle: 'Atur rute, persetujuan, dan hasil akhir' },
};

export type Spec = {
  label: string;
  shortLabel: string;
  friendlyLabel: string;
  plainHint: string;
  category: Category;
  icon: string;
  tone: NodeTone;
  outputs: string[];
  outputLabels?: Record<string, string>;
  trigger?: boolean;
  defaults: Record<string, unknown>;
  fields: Field[];
};

export const TONE_CLASSES: Record<NodeTone, { header: string; badge: string; dot: string; ring: string }> = {
  trigger: {
    header: 'bg-[#B45309] text-white border-[#92400E]',
    badge: 'bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40',
    dot: 'bg-[#F59E0B]',
    ring: 'ring-[#F59E0B]/25',
  },
  http: {
    header: 'bg-[#0369A1] text-white border-[#075985]',
    badge: 'bg-[#E0F2FE] text-[#075985] border-[#0284C7]/35',
    dot: 'bg-[#0284C7]',
    ring: 'ring-[#0284C7]/25',
  },
  if: {
    header: 'bg-[#4338CA] text-white border-[#3730A3]',
    badge: 'bg-[#E0E7FF] text-[#3730A3] border-[#4F46E5]/35',
    dot: 'bg-[#4F46E5]',
    ring: 'ring-[#4F46E5]/25',
  },
  merge: {
    header: 'bg-[#6D28D9] text-white border-[#5B21B6]',
    badge: 'bg-[#F3E8FF] text-[#6B21A8] border-[#7C3AED]/35',
    dot: 'bg-[#7C3AED]',
    ring: 'ring-[#7C3AED]/25',
  },
  code: {
    header: 'bg-[#15803D] text-white border-[#166534]',
    badge: 'bg-[#DCFCE7] text-[#166534] border-[#16A34A]/35',
    dot: 'bg-[#16A34A]',
    ring: 'ring-[#16A34A]/25',
  },
  llm: {
    header: 'bg-[#C2410C] text-white border-[#9A3412]',
    badge: 'bg-[#FFEDD5] text-[#9A3412] border-[#EA580C]/35',
    dot: 'bg-[#EA580C]',
    ring: 'ring-[#EA580C]/25',
  },
  agent: {
    header: 'bg-[#BE185D] text-white border-[#9D174D]',
    badge: 'bg-[#FCE7F3] text-[#9D174D] border-[#DB2777]/35',
    dot: 'bg-[#DB2777]',
    ring: 'ring-[#DB2777]/25',
  },
  subworkflow: {
    header: 'bg-[#0E7490] text-white border-[#155E75]',
    badge: 'bg-[#CFFAFE] text-[#155E75] border-[#0891B2]/35',
    dot: 'bg-[#0891B2]',
    ring: 'ring-[#0891B2]/25',
  },
  knowledge: {
    header: 'bg-[#047857] text-white border-[#065F46]',
    badge: 'bg-[#D1FAE5] text-[#065F46] border-[#059669]/35',
    dot: 'bg-[#059669]',
    ring: 'ring-[#059669]/25',
  },
  approval: {
    header: 'bg-[#0F766E] text-white border-[#115E59]',
    badge: 'bg-[#CCFBF1] text-[#115E59] border-[#0D9488]/35',
    dot: 'bg-[#0D9488]',
    ring: 'ring-[#0D9488]/25',
  },
  result: {
    header: 'bg-[#1E293B] text-white border-[#0F172A]',
    badge: 'bg-[#E2E8F0] text-[#1E293B] border-[#475569]/35',
    dot: 'bg-[#475569]',
    ring: 'ring-[#475569]/25',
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
    friendlyLabel: 'Mulai Manual',
    plainHint: 'Langkah pertama yang berjalan saat Anda menekan tombol Jalankan.',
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
    friendlyLabel: 'Terima Webhook',
    plainHint: 'Menunggu data kiriman otomatis dari aplikasi luar lewat alamat URL khusus.',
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
    friendlyLabel: 'Jadwal Rutin',
    plainHint: 'Menjalankan alur secara otomatis berulang pada jam dan hari yang dijadwalkan.',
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
    friendlyLabel: 'Ambil / Kirim API',
    plainHint: 'Menghubungi layanan web lain untuk mengambil informasi atau mengirim data.',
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
    friendlyLabel: 'Cek Kondisi',
    plainHint: 'Membagi rute aliran data ke jalur "Ya" atau "Tidak" sesuai aturan pengecekan.',
    category: 'Kontrol',
    icon: 'lucide:git-branch',
    tone: 'if',
    outputs: ['true', 'false'],
    outputLabels: { true: 'Ya · true', false: 'Tidak · false' },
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
    friendlyLabel: 'Gabung Cabang',
    plainHint: 'Menyatukan kembali beberapa cabang jalur menjadi satu alur berurutan.',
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
    friendlyLabel: 'Skrip Khusus',
    plainHint: 'Mengolah seluruh data dengan logika JavaScript kustom di lingkungan aman.',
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
    friendlyLabel: 'Asisten AI',
    plainHint: 'Meminta AI membaca, merangkum, mengklasifikasi, atau menjawab setiap data masuk.',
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
    friendlyLabel: 'Agen AI + Tool',
    plainHint: 'AI otonom yang bisa memanggil alat bantu (API, dokumen, atau alur lain) sebelum menjawab.',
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
    friendlyLabel: 'Jalankan Alur Lain',
    plainHint: 'Memanggil Workflow lain sebagai bagian dari langkah ini dan meneruskan hasilnya.',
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
    friendlyLabel: 'Cari Pengetahuan',
    plainHint: 'Mencari atau menyimpan catatan dokumen Markdown sebagai referensi AI.',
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
    friendlyLabel: 'Minta Persetujuan',
    plainHint: 'Menghentikan alur sementara agar manusia bisa menyetujui atau menolak tiap item.',
    category: 'Kontrol',
    icon: 'lucide:user-check',
    tone: 'approval',
    outputs: ['approved', 'rejected'],
    outputLabels: { approved: 'Setuju · approved', rejected: 'Tolak · rejected' },
    defaults: {},
    fields: [{ key: 'message', label: 'Pesan untuk approver', kind: 'textarea', optional: true, hint: EXPR_HINT }],
  },
  result: {
    label: 'Result',
    shortLabel: 'Result',
    friendlyLabel: 'Hasil Akhir',
    plainHint: 'Menandai data yang masuk ke sini sebagai jawaban akhir dari seluruh Workflow.',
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

/** Ubah ID teknis node (mis. `balas_test`, `triage_llm`) menjadi judul ramah baca. */
export function humanizeNodeId(id: string): string {
  const cleaned = id.replace(/[_-]+/g, ' ').trim();
  if (!cleaned) return id;
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const OP_LABEL: Record<string, string> = {
  equals: 'sama dengan',
  notEquals: 'tidak sama dengan',
  contains: 'mengandung',
  gt: 'lebih dari',
  lt: 'kurang dari',
  exists: 'tersedia',
};

/** Ringkasan ramah non-teknis untuk kartu Node di kanvas (menghilangkan komentar `//` dan kode mentah). */
export function plainSummary(
  type: NodeType,
  params: Record<string, unknown>,
  workflowId?: string,
): string {
  switch (type) {
    case 'manualTrigger': {
      const fields = Array.isArray(params.fields) ? (params.fields as RunField[]) : [];
      return fields.length
        ? `Mengisi form: ${fields.map((f) => f.label || f.name).join(', ')}`
        : 'Dimulai manual dengan tombol Jalankan';
    }
    case 'scheduleTrigger':
      return `Berjalan otomatis (${String(params.cron ?? '0 9 * * *')})`;
    case 'webhookTrigger':
      return workflowId ? `Menerima data dari /webhook/${workflowId}` : 'Menerima kiriman data eksternal';
    case 'httpRequest': {
      const url = String(params.url ?? '').trim();
      return url ? `Menghubungi ${url}` : 'Mengambil atau mengirim data ke URL';
    }
    case 'if': {
      const op = String(params.operator ?? 'equals');
      const left = String(params.left ?? '').replace(/\{\{\s*json\.([^}\s]+)\s*\}\}/g, '$1').trim() || 'data';
      if (op === 'exists') return `Jika kolom "${left}" tersedia`;
      const right = params.right === undefined ? '…' : String(params.right);
      return `Jika ${left} ${OP_LABEL[op] ?? op} ${right}`;
    }
    case 'merge':
      return 'Menyatukan semua cabang jalur masuk';
    case 'code': {
      const raw = String(params.code ?? '');
      const firstLine = raw.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
      if (firstLine.startsWith('//')) return firstLine.replace(/^\/\/\s*/, '');
      return 'Mengolah dan merapikan data dengan skrip';
    }
    case 'llm': {
      const model = String(params.model ?? '').trim();
      return model ? `Memproses teks dengan AI (${model})` : 'Memproses teks dengan Asisten AI';
    }
    case 'agent': {
      const tools = Array.isArray(params.tools) ? (params.tools as { name?: string }[]) : [];
      return tools.length ? `AI bekerja dengan ${tools.length} alat bantu` : 'Agen AI menjawab otomatis';
    }
    case 'executeWorkflow': {
      const wf = String(params.workflowId ?? '').trim();
      return wf ? `Memanggil alur "${wf}"` : 'Menjalankan alur kerja lain';
    }
    case 'knowledge': {
      const op = String(params.operation ?? 'search');
      const col = String(params.collection ?? '').trim();
      const opText = op === 'upsert' ? 'Menyimpan ke' : op === 'delete' ? 'Menghapus dari' : 'Mencari di';
      return col ? `${opText} koleksi "${col}"` : 'Mengelola dokumen pengetahuan';
    }
    case 'approval':
      return 'Menunggu persetujuan manusia';
    case 'result':
      return 'Menetapkan hasil akhir alur kerja';
  }
}
