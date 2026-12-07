import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { validate } from './schema.ts';
import { checkDecision, execute, resume, waitingNode, type Decision } from './engine.ts';
import { CorruptWorkflowError, ID, type Store } from './store.ts';
import type { Item } from './nodes.ts';
import { envInt, PayloadTooLargeError, readLimitedText, safeEqual } from './net.ts';
import type { Scheduler } from './scheduler.ts';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function extractHostname(hostOrUrl: string): string | null {
  try {
    const raw = hostOrUrl.trim();
    return new URL(raw.includes('://') ? raw : `http://${raw}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isOriginAllowed(origin: string): boolean {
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

export function createApp(store: Store, scheduler?: Scheduler) {
  const app = new Hono();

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
    if (err instanceof CorruptWorkflowError) return c.json({ error: err.message, errors: [{ message: err.message }] }, 400);
    if (err instanceof HTTPException) return err.res ?? c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: err.message }, 500);
  });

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
    return c.json(await execute(store, id, v, items));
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
    const run = execute(store, id, v, [item], executionId);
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
    // Dari sini sampai resume() menyimpan status running tidak boleh ada await, supaya panggilan ganda ditolak 409.
    const exec = store.getExecution(c.req.param('id'));
    if (!exec) return c.json({ error: 'execution tidak ditemukan' }, 404);
    const nodeId = exec.status === 'waiting' ? waitingNode(exec) : undefined;
    if (!nodeId) return c.json({ error: `execution berstatus ${exec.status}, bukan waiting` }, 409);
    const problem = checkDecision(exec.nodes[nodeId].input.length, d);
    if (problem) return c.json({ error: problem }, 400);
    const v = validate(exec.workflow); // snapshot, bukan file terbaru
    if (!v.ok) return c.json({ errors: v.errors }, 400);
    return c.json(await resume(store, exec, v.order, d));
  });

  return app;
}
