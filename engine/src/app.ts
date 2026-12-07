import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { validate } from './schema.ts';
import { checkDecision, execute, finishResume, prepareResume, startExecute, waitingNode, type Decision } from './engine.ts';
import type { EventBus } from './events.ts';
import {
  createKnowledgeStore,
  KnowledgeNotFoundError,
  KnowledgeValidationError,
  type KnowledgeStore,
} from './knowledge.ts';
import { CorruptWorkflowError, ID, type Store } from './store.ts';
import type { Item } from './nodes.ts';
import { envInt, PayloadTooLargeError, readLimitedText, safeEqual } from './net.ts';
import type { Scheduler } from './scheduler.ts';

export const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function extractHostname(hostOrUrl: string): string | null {
  try {
    const raw = hostOrUrl.trim();
    return new URL(raw.includes('://') ? raw : `http://${raw}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isOriginAllowed(origin: string): boolean {
  const allowed = new Set(
    (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  if (allowed.has(origin.toLowerCase())) return true;
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isAsyncReq(c: Context): boolean {
  const v = c.req.query('async');
  return v === '1' || v === 'true';
}

export function createApp(store: Store, scheduler?: Scheduler, knowledgeArg?: KnowledgeStore, events?: EventBus) {
  const app = new Hono();
  const knowledge =
    knowledgeArg ??
    createKnowledgeStore({
      knowledgeDir: path.join(store.workflowsDir, '.knowledge'),
      dbPath: ':memory:',
      getSharedCredential: store.getSharedCredential,
    });

  const readBodyText = (c: Context) =>
    readLimitedText(c.req.raw.body, envInt('MAX_BODY_BYTES', 2 * 1024 * 1024), 'body request', c.req.header('content-length'));

  const workflowId = (c: Context, param = 'id') => {
    const id = c.req.param(param)!;
    if (!ID.test(id)) throw new HTTPException(400, { message: `id workflow tidak valid: "${id}"` });
    return id;
  };
  /** Muat + validasi workflow; 404 jika tidak ada, 400 jika file tidak valid atau rusak. */
  const load = (id: string) => {
    const raw = store.getWorkflow(id);
    if (raw === undefined) throw new HTTPException(404, { message: `workflow "${id}" tidak ditemukan` });
    const v = validate(raw);
    if (!v.ok) throw new HTTPException(400, { res: Response.json({ errors: v.errors }, { status: 400 }) });
    return v;
  };

  // Proteksi endpoint admin engine (semua selain `/webhook/*`): DNS rebinding, CSRF/Origin browser, dan ENGINE_API_KEY opsional.
  app.use('*', async (c, next) => {
    if (c.req.path === '/webhook' || c.req.path.startsWith('/webhook/')) return next();

    const bindHost = (process.env.HOST ?? '127.0.0.1').toLowerCase();
    if (LOOPBACK_HOSTS.has(bindHost)) {
      const headerHost = c.req.header('host');
      const reqHost = extractHostname(headerHost ?? c.req.url);
      if (!reqHost || !LOOPBACK_HOSTS.has(reqHost)) {
        return c.json({ error: 'header Host tidak diizinkan' }, 403);
      }
    }

    const origin = c.req.header('origin');
    if (origin !== undefined && !isOriginAllowed(origin)) {
      return c.json({ error: 'origin tidak diizinkan' }, 403);
    }
    const fetchSite = c.req.header('sec-fetch-site');
    if (fetchSite === 'cross-site' && (!origin || !isOriginAllowed(origin))) {
      return c.json({ error: 'request lintas situs ditolak' }, 403);
    }

    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(c.req.method)) {
      const ct = (c.req.header('content-type') ?? '').toLowerCase();
      if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
        return c.json({ error: 'content-type form tidak diizinkan pada API engine' }, 415);
      }
    }

    const expectedKey = process.env.ENGINE_API_KEY;
    if (expectedKey) {
      const bearer = c.req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
      const given = c.req.header('x-engine-key') ?? bearer ?? '';
      if (!given || !safeEqual(given, expectedKey)) {
        return c.json({ error: 'autentikasi engine diperlukan' }, 401);
      }
    }
    return next();
  });

  app.onError((err, c) => {
    if (err instanceof PayloadTooLargeError) return c.json({ error: err.message }, 413);
    if (err instanceof KnowledgeNotFoundError) return c.json({ error: err.message }, 404);
    if (err instanceof KnowledgeValidationError) return c.json({ error: err.message }, 400);
    if (err instanceof CorruptWorkflowError) return c.json({ error: err.message, errors: [{ message: err.message }] }, 400);
    if (err instanceof HTTPException) return err.res ?? c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: err.message }, 500);
  });

  app.get('/credentials', (c) => c.json({ credentials: store.listSharedCredentials() }));

  app.get('/workflows', (c) => c.json(store.listWorkflows()));

  app.get('/workflows/:id', (c) => {
    const wf = store.getWorkflow(workflowId(c));
    return wf === undefined ? c.json({ error: 'workflow tidak ditemukan' }, 404) : c.json(wf);
  });

  app.get('/workflows/:id/credentials', (c) => {
    const id = workflowId(c);
    return c.json({ credentials: store.listCredentials(id) });
  });

  app.put('/workflows/:id', async (c) => {
    const id = workflowId(c);
    const text = await readBodyText(c);
    let raw: unknown;
    try {
      raw = text ? JSON.parse(text) : undefined;
    } catch {
      raw = undefined;
    }
    const v = validate(raw);
    if (!v.ok) return c.json({ errors: v.errors }, 400);
    store.saveWorkflow(id, v.workflow);
    scheduler?.sync(id);
    return c.json(v.workflow);
  });

  app.delete('/workflows/:id', (c) => {
    const id = workflowId(c);
    if (!store.deleteWorkflow(id)) return c.json({ error: 'workflow tidak ditemukan' }, 404);
    scheduler?.sync(id);
    return c.body(null, 204);
  });

  // Body = Item awal: objek → 1 Item, array → banyak Item, kosong → [{}]. Berlaku untuk trigger apa pun.
  app.post('/workflows/:id/run', async (c) => {
    const id = workflowId(c);
    const v = load(id);
    const text = await readBodyText(c);
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return c.json({ error: 'body harus JSON' }, 400);
    }
    const items = (Array.isArray(body) ? body : [body]).map((b) => (b && typeof b === 'object' && !Array.isArray(b) ? b : { value: b })) as Item[];
    if (isAsyncReq(c)) {
      const { exec, done } = startExecute(store, id, v, items, undefined, undefined, knowledge, events, true);
      void done.catch((err) => console.error(`async run gagal: ${err instanceof Error ? err.message : err}`));
      return c.json(exec, 202);
    }
    return c.json(await execute(store, id, v, items, undefined, undefined, knowledge, events));
  });

  app.all('/webhook/:workflowId', async (c) => {
    const id = workflowId(c, 'workflowId');
    let raw: unknown;
    try {
      raw = store.getWorkflow(id);
    } catch (e) {
      if (e instanceof CorruptWorkflowError) return c.json({ error: 'workflow tidak valid' }, 400);
      throw e;
    }
    if (raw === undefined) return c.json({ error: `workflow "${id}" tidak ditemukan` }, 404);
    // Pemanggil webhook belum tentu tepercaya: jangan bocorkan detail validasi (id node, struktur).
    const v = validate(raw);
    if (!v.ok) return c.json({ error: 'workflow tidak valid' }, 400);
    const trigger = v.order.find((n) => n.type === 'webhookTrigger');
    if (!trigger) return c.json({ error: `workflow "${id}" tidak punya webhook trigger` }, 404);

    // Secret dicek dari environment workflow sebelum Execution dibuat; key tidak ada dibalas 500 tanpa stack trace.
    if (trigger.params.secret) {
      let secret: string;
      try {
        secret = store.getCredential(id, trigger.params.secret);
      } catch (e) {
        throw new HTTPException(500, { message: (e as Error).message });
      }
      const given = c.req.header('x-alur-secret') ?? '';
      if (!given || !safeEqual(given, secret)) return c.json({ error: 'header x-alur-secret tidak valid' }, 401);
    }

    const text = await readBodyText(c);
    let body: unknown = null;
    if (text && c.req.header('content-type')?.includes('application/x-www-form-urlencoded')) {
      body = Object.fromEntries(new URLSearchParams(text));
    } else if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    // Header rahasia pemanggil tidak masuk Item, jadi tidak tersimpan di catatan Execution.
    const headers = c.req.header();
    for (const h of ['authorization', 'cookie', 'proxy-authorization', 'x-alur-secret']) delete headers[h];
    const item: Item = { method: c.req.method, headers, query: c.req.query(), body };

    // Execution tetap berjalan dan tercatat walau respons sudah timeout. Batas dibaca saat dipakai, seperti withTimeout.
    const ms = envInt('WEBHOOK_TIMEOUT_MS', 30_000);
    const executionId = randomUUID();
    const run = execute(store, id, v, [item], executionId, undefined, knowledge, events);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((r) => {
      timer = setTimeout(() => r('timeout'), ms);
    });
    const exec = await Promise.race([run, timeout]).finally(() => clearTimeout(timer));
    if (exec === 'timeout') return c.json({ error: `workflow belum selesai setelah ${ms / 1000} detik`, executionId }, 504);
    if (exec.status === 'failed') return c.json({ error: exec.error, executionId: exec.id }, 500);
    if (exec.status === 'waiting') return c.json({ executionId: exec.id, status: exec.status }, 202);
    return c.json(exec.output.length === 1 ? exec.output[0] : exec.output);
  });

  app.get('/executions', (c) => {
    const raw = c.req.query('limit');
    const limit = raw === undefined || raw === '' ? 100 : Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return c.json({ error: 'limit harus bilangan bulat 1..1000' }, 400);
    return c.json(store.listExecutions(c.req.query('workflowId'), limit));
  });

  app.get('/executions/:id', (c) => {
    const e = store.getExecution(c.req.param('id'));
    return e ? c.json(e) : c.json({ error: 'execution tidak ditemukan' }, 404);
  });

  app.delete('/executions', (c) => {
    const wfId = c.req.query('workflowId') ?? '';
    if (!ID.test(wfId)) return c.json({ error: 'workflowId wajib diisi dan valid' }, 400);
    const deletedIds = store.clearExecutions(wfId);
    if (deletedIds.length > 0) {
      events?.emit({
        type: 'executions.cleared',
        workflowId: wfId,
        deletedIds,
        deleted: deletedIds.length,
      });
    }
    return c.json({ deleted: deletedIds.length });
  });

  app.delete('/executions/:id', (c) => {
    const id = c.req.param('id')!;
    const res = store.deleteExecution(id);
    if (res.status === 'not_found') return c.json({ error: 'execution tidak ditemukan' }, 404);
    if (res.status !== 'deleted') return c.json({ error: 'execution sedang berjalan dan tidak dapat dihapus' }, 409);
    events?.emit({
      type: 'execution.deleted',
      workflowId: res.workflowId,
      executionId: id,
    });
    return c.body(null, 204);
  });

  // Keputusan Approval per Item (ADR 0003). Body: { approved: number[], rejected: number[] } berisi indeks Item.
  app.post('/executions/:id/approve', async (c) => {
    const text = await readBodyText(c);
    let body: Partial<Decision> | null = null;
    try {
      body = text ? (JSON.parse(text) as Partial<Decision>) : null;
    } catch {
      body = null;
    }
    const d: Decision = { approved: body?.approved ?? [], rejected: body?.rejected ?? [] };
    if (!Array.isArray(d.approved) || !Array.isArray(d.rejected)) return c.json({ error: 'approved dan rejected harus array indeks' }, 400);
    // Dari sini sampai prepareResume() menyimpan status running tidak boleh ada await, supaya panggilan ganda ditolak 409.
    const exec = store.getExecution(c.req.param('id')!);
    if (!exec) return c.json({ error: 'execution tidak ditemukan' }, 404);
    const nodeId = exec.status === 'waiting' ? waitingNode(exec) : undefined;
    if (!nodeId) return c.json({ error: `execution berstatus ${exec.status}, bukan waiting` }, 409);
    const waitingWfNode = exec.workflow.nodes.find((n) => n.id === nodeId);
    if (waitingWfNode?.type === 'executeWorkflow') {
      const waitingChildId = String(exec.nodes[nodeId].meta?.waitingChildExecutionId ?? '');
      return c.json({ error: `execution sedang menunggu persetujuan sub-workflow "${waitingChildId}"` }, 409);
    }
    const problem = checkDecision(exec.nodes[nodeId].input.length, d);
    if (problem) return c.json({ error: problem }, 400);
    const v = validate(exec.workflow); // snapshot, bukan file terbaru
    if (!v.ok) return c.json({ errors: v.errors }, 400);
    const updated = prepareResume(store, exec, d, events);
    if (isAsyncReq(c)) {
      const snapshot = structuredClone(updated);
      void Promise.resolve()
        .then(() => finishResume(store, updated, v.order, knowledge, events))
        .catch((err) => console.error(`async approve gagal: ${err instanceof Error ? err.message : err}`));
      return c.json(snapshot, 202);
    }
    return c.json(await finishResume(store, updated, v.order, knowledge, events));
  });

  // ---------- HTTP API Knowledge (/knowledge/*) ----------

  app.get('/knowledge', (c) => c.json(knowledge.listCollections()));

  app.put('/knowledge/:collectionId', async (c) => {
    const text = await readBodyText(c);
    let raw: unknown;
    try {
      raw = text ? JSON.parse(text) : undefined;
    } catch {
      raw = undefined;
    }
    return c.json(await knowledge.putCollection(c.req.param('collectionId')!, raw));
  });

  app.delete('/knowledge/:collectionId', (c) => {
    if (!knowledge.deleteCollection(c.req.param('collectionId')!)) {
      return c.json({ error: 'koleksi tidak ditemukan' }, 404);
    }
    return c.body(null, 204);
  });

  app.get('/knowledge/:collectionId/docs', (c) => c.json(knowledge.listDocs(c.req.param('collectionId')!)));

  app.get('/knowledge/:collectionId/docs/:docId', (c) =>
    c.json(knowledge.getDoc(c.req.param('collectionId')!, c.req.param('docId')!)),
  );

  app.put('/knowledge/:collectionId/docs/:docId', async (c) => {
    const text = await readBodyText(c);
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      return c.json({ error: 'body harus JSON berisi { content }' }, 400);
    }
    if (!parsed || typeof parsed !== 'object' || typeof (parsed as { content?: unknown }).content !== 'string') {
      return c.json({ error: 'field "content" wajib bertipe string' }, 400);
    }
    return c.json(await knowledge.putDoc(c.req.param('collectionId')!, c.req.param('docId')!, (parsed as { content: string }).content));
  });

  app.delete('/knowledge/:collectionId/docs/:docId', (c) => {
    const res = knowledge.deleteDoc(c.req.param('collectionId')!, c.req.param('docId')!);
    if (!res.deleted) return c.json({ error: 'dokumen tidak ditemukan' }, 404);
    return c.body(null, 204);
  });

  app.post('/knowledge/:collectionId/search', async (c) => {
    const text = await readBodyText(c);
    let body: { query?: unknown; topK?: unknown } | undefined;
    try {
      body = text ? (JSON.parse(text) as { query?: unknown; topK?: unknown }) : undefined;
    } catch {
      return c.json({ error: 'body harus JSON' }, 400);
    }
    if (!body || typeof body.query !== 'string') {
      return c.json({ error: 'field "query" wajib bertipe string' }, 400);
    }
    const topK = body.topK === undefined ? 5 : Number(body.topK);
    return c.json(await knowledge.search(c.req.param('collectionId')!, body.query, topK));
  });

  return app;
}
