import { z } from 'zod';
import { generateText, isStepCount, jsonSchema, Output, tool, type LanguageModel } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { KNOWN_PROVIDERS, type HttpTool, type Node, type NodeType } from './schema.ts';
import { runIsolatedCode } from './code-runner.ts';
import { assertSafeUrl, envInt, readLimitedText, safeFetch } from './net.ts';

export type Item = Record<string, unknown>;
/** Item keluar per nama Output. */
export type Outputs = Record<string, Item[]>;
/** Pembaca Credential terisolasi milik satu Workflow. */
export type GetCredential = (name: string) => string;

// ---------- Expression ----------

// Hanya `{{ json }}` atau `{{ json.<path> }}` yang dianggap Expression; teks `{{ ... }}` lain dibiarkan utuh.
// `-` ikut diizinkan supaya key seperti header `x-signature` bisa dibaca.
const EXPR = /\{\{\s*(json(?:\.[\w-]+)*)\s*\}\}/g;
const WHOLE = /^\{\{\s*(json(?:\.[\w-]+)*)\s*\}\}$/;

function lookup(path: string, item: Item): unknown {
  const [root, ...rest] = path.split('.');
  if (root !== 'json') return undefined;
  let v: unknown = item;
  for (const key of rest) {
    if (v == null || typeof v !== 'object' || !Object.hasOwn(v, key)) return undefined;
    v = (v as Record<string, unknown>)[key];
  }
  return v;
}

/**
 * Isi Expression `{{ json.path }}` dari Item saat ini, rekursif ke objek/array.
 * String yang seluruhnya satu Expression mengembalikan nilai mentah (angka tetap angka);
 * selain itu disisipkan sebagai teks (path tidak ada → "", non-string → JSON).
 */
export function resolve(value: unknown, item: Item): unknown {
  if (typeof value === 'string') {
    const whole = value.match(WHOLE);
    if (whole) return lookup(whole[1], item);
    return value.replace(EXPR, (_, path) => {
      const v = lookup(path, item);
      return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, item)]));
  }
  return value;
}

export const str = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));

// ---------- Batas waktu ----------

/**
 * Jalankan `run` dengan AbortSignal berbatas waktu. Batas (ms) dibaca dari env `name` saat dipakai.
 * Jika terlewati, error diganti pesan Bahasa Indonesia apa pun bentuk error aslinya.
 */
async function withTimeout<T>(name: string, fallback: number, what: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ms = envInt(name, fallback);
  const signal = AbortSignal.timeout(ms);
  const timedOut = () => new Error(`${what} melewati batas waktu ${ms} ms`);
  // Race: tetap berhenti walau `run` (mis. Provider) tidak menghormati signal.
  const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(timedOut()), { once: true }));
  try {
    return await Promise.race([run(signal), aborted]);
  } catch (e) {
    throw signal.aborted ? timedOut() : e;
  }
}
const HTTP_TIMEOUT: [string, number] = ['HTTP_TIMEOUT_MS', 30_000];
const LLM_TIMEOUT: [string, number] = ['LLM_TIMEOUT_MS', 120_000];
const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

// ---------- Credential & Provider ----------

/** Header untuk credential: tanpa `header` → `authorization: Bearer <nilai>`, selain itu nilai mentah ke header itu. */
function authHeader(getCred: GetCredential, name: string, header?: string): { headers: Record<string, string>; sensitive: string[] } {
  const secret = getCred(name);
  return header
    ? { headers: { [header]: secret }, sensitive: [header] }
    : { headers: { authorization: `Bearer ${secret}` }, sensitive: ['authorization'] };
}

type ProviderFactory = (model: string, apiKey?: string, baseUrl?: string) => LanguageModel;

const baseProviders: Record<string, ProviderFactory> = {
  openai: (model, apiKey) => {
    if (!apiKey) throw new Error('provider "openai" butuh params.credential');
    return createOpenAI({
      apiKey,
      ...(process.env.OPENAI_BASE_URL && { baseURL: process.env.OPENAI_BASE_URL }),
      fetch: (url, init) => safeFetch(String(url), { ...init, sensitiveHeaders: ['authorization'] }),
    })(model);
  },
  anthropic: (model, apiKey) => {
    if (!apiKey) throw new Error('provider "anthropic" butuh params.credential');
    return createAnthropic({
      apiKey,
      fetch: (url, init) => safeFetch(String(url), { ...init, sensitiveHeaders: ['x-api-key', 'authorization'] }),
    })(model);
  },
  ollama: (model) =>
    createOpenAICompatible({
      name: 'ollama',
      baseURL: process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434/v1',
      fetch: (url, init) => safeFetch(String(url), init),
    }).chatModel(model),
  // Endpoint OpenAI-compatible apa pun (mis. proxy 9router, vLLM, LiteLLM). Memakai chat completions,
  // bukan Responses API (/v1/responses) yang dipakai `openai` default dan sering tidak didukung proxy.
  // `stream: false` eksplisit: sebagian proxy membalas SSE jika `stream` tidak dikirim, dan AI SDK gagal "Invalid JSON response".
  'custom-url': (model, apiKey, baseUrl) =>
    createOpenAICompatible({
      name: 'custom-url',
      baseURL: baseUrl!,
      apiKey,
      supportsStructuredOutputs: true,
      transformRequestBody: (body) => ({ stream: false, ...body }),
      fetch: (url, init) => safeFetch(String(url), { ...init, sensitiveHeaders: ['authorization'] }),
    }).chatModel(model),
};

/** Nama provider → model AI SDK. Sinkron otomatis dengan `KNOWN_PROVIDERS` di `schema.ts`. */
export const providers: Record<string, ProviderFactory> = new Proxy(baseProviders, {
  set(target, key, value) {
    if (typeof key === 'string') KNOWN_PROVIDERS.add(key);
    return Reflect.set(target, key, value);
  },
  deleteProperty(target, key) {
    if (typeof key === 'string') KNOWN_PROVIDERS.delete(key);
    return Reflect.deleteProperty(target, key);
  },
});

type LlmParams = Extract<Node, { type: 'llm' }>['params'];

async function languageModel(params: LlmParams, getCred: GetCredential): Promise<LanguageModel> {
  const make = providers[params.provider];
  if (!make) throw new Error(`provider "${params.provider}" tidak dikenal (tersedia: ${Object.keys(providers).join(', ')})`);
  if (params.provider === 'custom-url' && params.baseUrl) await assertSafeUrl(params.baseUrl);
  return make(params.model, params.credential ? getCred(params.credential) : undefined, params.baseUrl);
}

const prompts = (params: LlmParams, item: Item) => ({
  prompt: str(resolve(params.prompt, item)),
  system: params.system === undefined ? undefined : str(resolve(params.system, item)),
  ...(params.output === 'json' && { output: Output.object({ schema: jsonSchema(params.schema as object) }) }),
  ...(params.maxRetries !== undefined && { maxRetries: params.maxRetries }),
  ...(params.reasoning !== undefined && { reasoning: params.reasoning }),
});

/** Jumlah token semua Item di `meta.usage`; referensi sama, supaya tetap tercatat walau node gagal di tengah. */
function trackUsage(meta: Record<string, unknown>) {
  const usage = { inputTokens: 0, outputTokens: 0 };
  meta.usage = usage;
  return (t: { inputTokens?: number; outputTokens?: number }) => {
    usage.inputTokens += t.inputTokens ?? 0;
    usage.outputTokens += t.outputTokens ?? 0;
  };
}

/** Satu panggilan Tool milik Agent, dicatat di Execution. */
export type ToolCall = { item: number; name: string; args: unknown; status: number; response: unknown; childExecutionId?: string };

/** Hasil eksekusi Sub-Workflow untuk Tool Agent atau ExecuteWorkflow Node. */
export type SubWorkflowResult = {
  id: string;
  status: 'waiting' | 'success' | 'failed';
  output: Item[];
  error?: string;
};

/** Konteks runtime opsional dari engine untuk Node yang memanggil Sub-Workflow atau Knowledge. */
export type RunContext = {
  runSubWorkflow: (workflowId: string, items: Item[], itemIndex?: number) => Promise<SubWorkflowResult>;
  knowledge?: {
    search: (collection: string, query: string, topK: number) => Promise<unknown>;
    upsert: (collection: string, docId: string, content: string) => Promise<unknown>;
    deleteDoc: (collection: string, docId: string) => Promise<unknown>;
  };
};

/** Panggil endpoint Tool. Error HTTP/jaringan dikembalikan ke model sebagai hasil, bukan dilempar. */
async function callTool(t: HttpTool, args: Record<string, unknown>, item: Item, getCred: GetCredential): Promise<{ status: number; response: unknown }> {
  try {
    // URL ikut di dalam try: URL tidak valid / diblokir SSRF juga dikembalikan ke model dan tercatat.
    const url = new URL(str(resolve(t.url, item)));
    const headers = new Headers();
    const sensitiveHeaders: string[] = [];
    if (t.credential) {
      const auth = authHeader(getCred, t.credential, t.credentialHeader);
      for (const [k, v] of Object.entries(auth.headers)) headers.set(k, v);
      sensitiveHeaders.push(...auth.sensitive);
    }
    let body: string | undefined;
    if (t.method === 'GET') for (const [k, v] of Object.entries(args)) url.searchParams.set(k, str(v));
    else {
      body = JSON.stringify(args);
      headers.set('content-type', 'application/json');
    }
    const maxBytes = envInt('MAX_RESPONSE_BYTES', DEFAULT_MAX_RESPONSE_BYTES);
    const { res, text } = await withTimeout(...HTTP_TIMEOUT, `tool "${t.name}"`, async (signal) => {
      const res = await safeFetch(url, { method: t.method, headers, body, signal, sensitiveHeaders });
      const text = await readLimitedText(res.body, maxBytes, `respons tool "${t.name}"`, res.headers.get('content-length'));
      return { res, text };
    });
    let data: unknown = text;
    if (res.headers.get('content-type')?.toLowerCase().includes('json') && text) {
      try {
        data = JSON.parse(text);
      } catch {
        // Pertahankan teks mentah dan res.status asli jika gateway membalas non-JSON ber-header JSON.
        data = text;
      }
    }
    return { status: res.status, response: res.status >= 400 ? { error: `HTTP ${res.status}`, body: data } : data };
  } catch (e) {
    return { status: 0, response: { error: (e as Error).message } };
  }
}

// ---------- Node ----------

/**
 * Pembuat pemeriksa hasil `output: json` terhadap `schema` node. Konversi dilakukan sekali per node.
 * Semua Provider diperiksa, termasuk `custom-url` yang hanya di-parse oleh AI SDK.
 */
function jsonChecker(schema: unknown): (value: unknown) => void {
  let zod: z.ZodType;
  try {
    zod = z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]);
  } catch (e) {
    throw new Error(`schema tidak didukung untuk validasi hasil json: ${(e as Error).message}`);
  }
  return (value) => {
    const r = zod.safeParse(value);
    if (r.success) return;
    const i = r.error.issues[0];
    throw new Error(`hasil json tidak sesuai schema: ${i.path.join('.') || '(root)'}: ${i.message}`);
  };
}

function toFiniteNumber(v: unknown): number | null {
  if (v == null || typeof v === 'boolean' || typeof v === 'object') return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function isEqualValue(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  return str(a) === str(b);
}

const toItem = (v: unknown): Item => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Item) : { value: v });

/** `meta` = data tambahan untuk catatan node di Execution (misalnya panggilan Tool). */
type Run<T extends NodeType> = (
  params: Extract<Node, { type: T }>['params'],
  items: Item[],
  meta: Record<string, unknown>,
  getCred: GetCredential,
  ctx?: RunContext,
) => Promise<Outputs>;
// approval dan executeWorkflow ditangani langsung oleh engine karena dapat menghentikan Execution.
type Runners = { [T in Exclude<NodeType, 'approval' | 'executeWorkflow'>]: Run<T> };

export const runners: Runners = {
  manualTrigger: async (_, items) => ({ main: items }),
  webhookTrigger: async (_, items) => ({ main: items }),
  scheduleTrigger: async (_, items) => ({ main: items }),
  // Result tidak punya Output; engine memakai Item masuknya sebagai output Execution.
  result: async () => ({}),

  async httpRequest(params, items, _meta, getCred) {
    const out: Item[] = [];
    const maxBytes = envInt('MAX_RESPONSE_BYTES', DEFAULT_MAX_RESPONSE_BYTES);
    for (const item of items) {
      // Hanya field yang memang mendukung Expression yang di-resolve (bukan credential/method/field/retry).
      const rawUrl = str(resolve(params.url, item));
      const resolvedHeaders = params.headers ? (resolve(params.headers, item) as Record<string, unknown>) : undefined;
      const resolvedBody = params.body === undefined ? undefined : resolve(params.body, item);
      const resolvedQuery = params.query ? (resolve(params.query, item) as Record<string, unknown>) : undefined;

      const headers = new Headers();
      if (resolvedHeaders) {
        for (const [k, v] of Object.entries(resolvedHeaders)) {
          if (v != null) headers.set(k, str(v));
        }
      }
      const sensitiveHeaders: string[] = [];
      if (params.credential) {
        const auth = authHeader(getCred, params.credential, params.credentialHeader);
        for (const [k, v] of Object.entries(auth.headers)) headers.set(k, v);
        sensitiveHeaders.push(...auth.sensitive);
      }

      let body: string | undefined;
      if (resolvedBody !== undefined) {
        body = typeof resolvedBody === 'string' ? resolvedBody : JSON.stringify(resolvedBody);
        if (typeof resolvedBody !== 'string' && !headers.has('content-type')) {
          headers.set('content-type', 'application/json');
        }
      }
      const url = new URL(rawUrl);
      for (const [k, v] of Object.entries(resolvedQuery ?? {})) if (v != null) url.searchParams.set(k, str(v));

      const send = () =>
        withTimeout(...HTTP_TIMEOUT, `HTTP ${params.method} ${rawUrl}`, async (signal) => {
          const res = await safeFetch(url, { method: params.method, headers, body, signal, sensitiveHeaders });
          const text = await readLimitedText(res.body, maxBytes, `respons HTTP dari ${rawUrl}`, res.headers.get('content-length'));
          return { res, text };
        });

      // Retry per Item: error jaringan/timeout, 429, dan >= 500 diulang; 4xx lain & error SSRF/batas ukuran langsung gagal.
      let sent: Awaited<ReturnType<typeof send>>;
      for (let tries = 1; ; tries++) {
        let error: Error;
        let again = true;
        try {
          sent = await send();
          if (sent.res.status < 400) break;
          error = new Error(`HTTP ${sent.res.status} dari ${rawUrl}: ${sent.text.slice(0, 200)}`);
          again = sent.res.status === 429 || sent.res.status >= 500;
        } catch (e) {
          error = e as Error;
          if (/skema URL|kredensial|metadata|terlarang|admin internal|jaringan privat|melebihi batas/i.test(error.message)) {
            again = false;
          }
        }
        if (!params.retry || !again || tries > params.retry.count) {
          throw params.retry ? new Error(`${error.message} (gagal setelah ${tries} percobaan)`) : error;
        }
        await new Promise((r) => setTimeout(r, params.retry!.delayMs));
      }
      const { res, text } = sent;
      const isJson = res.headers.get('content-type')?.toLowerCase().includes('json');
      let data: unknown = text;
      if (isJson && text) {
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error(`respons dari ${rawUrl} ber-header JSON tetapi isinya bukan JSON valid`);
        }
      }
      const response = { status: res.status, headers: Object.fromEntries(res.headers), body: data };
      if (params.field) out.push({ ...item, [params.field]: response });
      else if (Array.isArray(data)) out.push(...data.map(toItem));
      else out.push(response);
    }
    return { main: out };
  },

  async if(params, items) {
    const out: Outputs = { true: [], false: [] };
    for (const item of items) {
      const left = resolve(params.left, item);
      const right = resolve(params.right, item);
      let pass: boolean;
      switch (params.operator) {
        case 'equals':
          pass = isEqualValue(left, right);
          break;
        case 'notEquals':
          pass = !isEqualValue(left, right);
          break;
        case 'contains':
          pass = Array.isArray(left)
            ? left.some((v) => isEqualValue(v, right))
            : left != null && right != null && str(left).includes(str(right));
          break;
        case 'gt': {
          const a = toFiniteNumber(left);
          const b = toFiniteNumber(right);
          pass = a !== null && b !== null && a > b;
          break;
        }
        case 'lt': {
          const a = toFiniteNumber(left);
          const b = toFiniteNumber(right);
          pass = a !== null && b !== null && a < b;
          break;
        }
        case 'exists':
          pass = left != null && left !== '';
          break;
      }
      out[pass ? 'true' : 'false'].push(item);
    }
    return out;
  },

  merge: async (_, items) => ({ main: items }),

  async code(params, items) {
    const result = await runIsolatedCode(params.code, items);
    return { main: result.map(toItem) };
  },

  async llm(params, items, meta, getCred) {
    const model = await languageModel(params, getCred);
    const addUsage = trackUsage(meta);
    const check = params.output === 'json' ? jsonChecker(params.schema) : undefined;
    const out: Item[] = [];
    for (const item of items) {
      const r = await withTimeout(...LLM_TIMEOUT, 'LLM', (abortSignal) => generateText({ model, ...prompts(params, item), abortSignal }));
      addUsage(r.totalUsage);
      check?.(r.output);
      out.push({ ...item, [params.field]: params.output === 'json' ? r.output : r.text });
    }
    return { main: out };
  },

  async knowledge(params, items, _meta, _getCred, ctx) {
    if (!ctx?.knowledge) throw new Error('konteks knowledge tidak tersedia');
    const out: Item[] = [];
    for (const item of items) {
      const collection = str(resolve(params.collection, item)).trim();
      if (!collection) throw new Error('params.collection tidak boleh kosong');
      let result: unknown;
      if (params.operation === 'search') {
        const query = str(resolve(params.query ?? '', item));
        result = await ctx.knowledge.search(collection, query, params.topK);
      } else if (params.operation === 'upsert') {
        const docId = str(resolve(params.docId ?? '', item)).trim();
        const content = str(resolve(params.content ?? '', item));
        result = await ctx.knowledge.upsert(collection, docId, content);
      } else {
        const docId = str(resolve(params.docId ?? '', item)).trim();
        result = await ctx.knowledge.deleteDoc(collection, docId);
      }
      out.push({ ...item, [params.field]: result });
    }
    return { main: out };
  },

  async agent(params, items, meta, getCred, ctx) {
    const model = await languageModel(params, getCred);
    // Cek credential Tool HTTP di depan: error di dalam execute ditelan AI SDK dan dikirim ke model.
    for (const t of params.tools) if (t.kind === 'http' && t.credential) getCred(t.credential);
    const toolCalls: ToolCall[] = [];
    meta.toolCalls = toolCalls; // referensi sama, supaya tetap tercatat walau node gagal di tengah
    const addUsage = trackUsage(meta);
    const check = params.output === 'json' ? jsonChecker(params.schema) : undefined;
    const out: Item[] = [];
    for (const [index, item] of items.entries()) {
      const tools = Object.fromEntries(
        params.tools.map((t) => [
          t.name,
          tool({
            description: t.description,
            inputSchema: jsonSchema<Record<string, unknown>>(
              (t.kind === 'knowledge'
                ? {
                    type: 'object',
                    properties: { query: { type: 'string', description: 'Kata kunci atau pertanyaan pencarian' } },
                    required: ['query'],
                  }
                : t.inputSchema) as object,
            ),
            execute: async (args) => {
              if (t.kind === 'knowledge') {
                let status = 0;
                let response: unknown;
                try {
                  if (!ctx?.knowledge) throw new Error('konteks knowledge tidak tersedia');
                  const query = str(args?.query ?? '');
                  response = await ctx.knowledge.search(t.collection, query, t.topK);
                  status = 200;
                } catch (e) {
                  status = 0;
                  response = { error: (e as Error).message };
                }
                toolCalls.push({ item: index, name: t.name, args, status, response });
                return response;
              }
              if (t.kind === 'workflow') {
                let status = 0;
                let response: unknown;
                let childExecutionId: string | undefined;
                try {
                  if (!ctx) throw new Error('konteks sub-workflow tidak tersedia');
                  const child = await ctx.runSubWorkflow(t.workflowId, [toItem(args ?? {})], index);
                  childExecutionId = child.id;
                  if (child.status === 'success') {
                    status = 200;
                    response = child.output.length === 1 ? child.output[0] : child.output;
                  } else if (child.status === 'waiting') {
                    status = 409;
                    response = { error: `workflow "${t.workflowId}" berhenti menunggu persetujuan`, childExecutionId: child.id };
                  } else {
                    status = 0;
                    response = { error: child.error ?? 'sub-workflow gagal', childExecutionId: child.id };
                  }
                } catch (e) {
                  status = 0;
                  response = { error: (e as Error).message };
                }
                toolCalls.push({ item: index, name: t.name, args, status, response, ...(childExecutionId && { childExecutionId }) });
                return response;
              }
              const result = await callTool(t, args ?? {}, item, getCred);
              toolCalls.push({ item: index, name: t.name, args, ...result });
              return result.response;
            },
          }),
        ]),
      );
      // Batas waktu LLM berlaku untuk seluruh loop Agent per Item; tiap Tool punya batas HTTP sendiri.
      const r = await withTimeout(...LLM_TIMEOUT, 'agent', (abortSignal) =>
        generateText({ model, ...prompts(params, item), tools, stopWhen: isStepCount(params.maxSteps), abortSignal }),
      );
      addUsage(r.totalUsage);
      if (r.finishReason === 'tool-calls') throw new Error(`agent belum memberi jawaban akhir setelah ${params.maxSteps} langkah`);
      check?.(r.output);
      out.push({ ...item, [params.field]: params.output === 'json' ? r.output : r.text });
    }
    return { main: out };
  },
};
