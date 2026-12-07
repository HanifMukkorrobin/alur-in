import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createApp } from '../src/app.ts';
import { createStore } from '../src/store.ts';
import { createScheduler } from '../src/scheduler.ts';
import { providers, resolve } from '../src/nodes.ts';
import { notify, type Execution } from '../src/engine.ts';

// Fixture workflow JSON + hasil yang diharapkan di sini sengaja hanya lewat HTTP API,
// supaya tetap berlaku jika engine ditulis ulang (ADR 0001).

const fixtures = path.join(import.meta.dirname, 'fixtures');
let server: http.Server;
let baseUrl: string;
let workflowsDir: string;
let app: ReturnType<typeof createApp>;
// Jumlah request ke /flaky dan /400; direset oleh test yang memakainya.
let hits = { flaky: 0, bad: 0, limit: 0 };

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };

before(async () => {
  // Server lokal tujuan node httpRequest.
  server = http.createServer((req, res) => {
    if (req.url?.startsWith('/cuaca')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ kota: new URL(req.url, 'http://x').searchParams.get('kota'), suhu: 24 }));
    } else if (req.url === '/lambat') {
      setTimeout(() => res.end('lambat'), 1000);
    } else if (req.url?.startsWith('/echo-query')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Object.fromEntries(new URL(req.url, 'http://x').searchParams)));
    } else if (req.url === '/flaky') {
      // 500 dua kali, lalu 200.
      res.statusCode = hits.flaky++ < 2 ? 500 : 200;
      res.end(res.statusCode === 200 ? 'pulih' : 'sementara rusak');
    } else if (req.url === '/limit') {
      // 429 dua kali, lalu 200.
      res.statusCode = hits.limit++ < 2 ? 429 : 200;
      res.end(res.statusCode === 200 ? 'longgar' : 'terlalu banyak');
    } else if (req.url?.startsWith('/auth')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ authorization: req.headers.authorization, apiKey: req.headers['x-api-key'] }));
    } else if (req.url === '/400') {
      hits.bad++;
      res.statusCode = 400;
      res.end('salah');
    } else if (req.url === '/articles') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify([{ title: 'A', content: 'isi a' }, { title: 'B', content: 'isi b' }]));
    } else {
      res.statusCode = 500;
      res.end('rusak');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Provider "mock":
  // - "text" menggemakan prompt, "json" membalas JSON tetap;
  // - "agent:<tool>" memanggil <tool> sekali lalu menjawab dengan hasilnya;
  // - "agent-loop:<tool>" selalu memanggil <tool> (tidak pernah selesai);
  // - "gagal-sekali" melempar error yang bisa diulang pada panggilan pertama, lalu seperti "text";
  // - "gagal-kedua" melempar error pada panggilan kedua (Item kedua), lalu seperti "text".
  providers.mock = (model) => {
    let calls = 0;
    return new MockLanguageModelV4({
      doGenerate: async ({ prompt }) => {
        const [kind, toolName] = model.split(':');
        if (kind === 'lambat') await new Promise((r) => setTimeout(r, 1000));
        if (kind === 'gagal-sekali' && calls++ === 0) {
          throw new APICallError({ message: 'provider sementara gagal', url: 'mock', requestBodyValues: {}, isRetryable: true, responseHeaders: { 'retry-after-ms': '0' } });
        }
        if (kind === 'gagal-kedua' && calls++ === 1) throw new Error('provider gagal di Item kedua');
        if (kind === 'agent' || kind === 'agent-loop') {
          const toolMsg = prompt.findLast((m) => m.role === 'tool');
          const part = toolMsg && Array.isArray(toolMsg.content) ? toolMsg.content[0] : undefined;
          if (kind === 'agent' && part?.type === 'tool-result') {
            const out = part.output as { value?: unknown };
            return { content: [{ type: 'text', text: `jawaban(${JSON.stringify(out.value)})` }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
          }
          return {
            content: [{ type: 'tool-call', toolCallId: `c${prompt.length}`, toolName, input: JSON.stringify({ kota: 'Bandung' }) }],
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
            usage,
            warnings: [],
          };
        }
        const user = prompt.find((m) => m.role === 'user');
        const text = user && Array.isArray(user.content) && user.content[0]?.type === 'text' ? user.content[0].text : '';
        return {
          content: [{ type: 'text', text: model === 'json' ? '{"sentiment":"positif"}' : `ringkasan(${text})` }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage,
          warnings: [],
        };
      },
    });
  };

  workflowsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-test-'));
  app = createApp(createStore({ workflowsDir, dbPath: ':memory:' }));
  for (const f of fs.readdirSync(fixtures)) {
    const res = await put(f.replace('.json', ''), JSON.parse(fs.readFileSync(path.join(fixtures, f), 'utf8')));
    assert.equal(res.status, 200, `fixture ${f}: ${await res.text()}`);
  }
});

after(() => server.close());

const put = (id: string, wf: unknown) =>
  app.request(`/workflows/${id}`, { method: 'PUT', body: JSON.stringify(wf), headers: { 'content-type': 'application/json' } });
const run = async (id: string, body?: unknown): Promise<Execution> => {
  const res = await app.request(`/workflows/${id}/run`, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
  assert.equal(res.status, 200);
  return res.json() as Promise<Execution>;
};

test('trigger -> http -> llm -> code', async () => {
  const e = await run('ringkas-artikel', { baseUrl });
  assert.equal(e.status, 'success', e.error);
  assert.equal(e.nodes.ringkas.input.length, 2);
  assert.deepEqual(e.output, [
    { title: 'A', summary: 'ringkasan(Ringkas: isi a)' },
    { title: 'B', summary: 'ringkasan(Ringkas: isi b)' },
  ]);
});

test('if + merge menggabungkan dua cabang', async () => {
  const e = await run('cabang', [{ score: 80 }, { score: 20 }]);
  assert.equal(e.status, 'success', e.error);
  assert.deepEqual(e.nodes.cek.output, { true: [{ score: 80 }], false: [{ score: 20 }] });
  assert.deepEqual(e.output, [{ score: 80, hasil: 'lulus' }, { score: 20, hasil: 'gagal' }]);
});

test('cabang tanpa item ditandai skipped, merge tetap jalan', async () => {
  const e = await run('cabang', { score: 90 });
  assert.equal(e.status, 'success', e.error);
  assert.equal(e.nodes['tandai-gagal'].status, 'skipped');
  assert.equal(e.nodes.gabung.status, 'success');
  assert.deepEqual(e.output, [{ score: 90, hasil: 'lulus' }]);
});

test('llm output json masuk ke field', async () => {
  const e = await run('llm-json', { text: 'mantap' });
  assert.equal(e.status, 'success', e.error);
  assert.deepEqual(e.output, [{ text: 'mantap', analisis: { sentiment: 'positif' } }]);
});

test('webhook membalas output node terakhir', async () => {
  const res = await app.request('/webhook/webhook-echo?x=1', { method: 'POST', body: JSON.stringify({ a: 1 }) });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { echo: { a: 1 }, x: '1', method: 'POST' });
  assert.equal((await app.request('/webhook/ringkas-artikel', { method: 'POST' })).status, 404);
  assert.equal((await app.request('/webhook/tidak-ada')).status, 404);
});

test('workflow tidak valid ditolak saat disimpan', async () => {
  const t = (id: string, type = 'code') => ({ id, type, params: type === 'code' ? { code: 'return items' } : {} });
  const cases: [string, unknown, RegExp, (string | number)?][] = [
    ['schema', { name: 'x', nodes: [{ id: 'a', type: 'tidakAda', params: {} }], connections: [] }, /nodes/, 'a'],
    ['dua trigger', { name: 'x', nodes: [t('a', 'manualTrigger'), t('b', 'webhookTrigger')], connections: [] }, /tepat 1 trigger/],
    ['output salah', { name: 'x', nodes: [t('a', 'manualTrigger'), t('b')], connections: [{ from: 'a', output: 'true', to: 'b' }] }, /tidak punya output "true"/, 0],
    ['node tidak ada', { name: 'x', nodes: [t('a', 'manualTrigger')], connections: [{ from: 'a', to: 'z' }] }, /"z" tidak ada/],
    ['dua input', { name: 'x', nodes: [t('a', 'manualTrigger'), t('b'), t('c'), t('d')], connections: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'c', to: 'd' }] }, /hanya merge/, 'd'],
    ['custom-url tanpa baseUrl', { name: 'x', nodes: [t('a', 'manualTrigger'), { id: 'l', type: 'llm', params: { provider: 'custom-url', model: 'm', prompt: 'p' } }], connections: [{ from: 'a', to: 'l' }] }, /butuh params.baseUrl/, 'l'],
    ['json tanpa schema', { name: 'x', nodes: [t('a', 'manualTrigger'), { id: 'l', type: 'llm', params: { provider: 'mock', model: 'json', prompt: 'p', output: 'json' } }], connections: [{ from: 'a', to: 'l' }] }, /butuh params.schema/, 'l'],
    ['cycle', { name: 'x', nodes: [t('a', 'manualTrigger'), t('b'), t('c'), t('m', 'merge')], connections: [{ from: 'a', to: 'm' }, { from: 'm', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'm' }] }, /cycle/, 'm'],
  ];
  for (const [label, wf, expected, target] of cases) {
    const res = await put('invalid', wf);
    assert.equal(res.status, 400, label);
    const { errors } = (await res.json()) as { errors: { message: string; node?: string; connection?: number }[] };
    assert.ok(errors.some((e) => expected.test(e.message)), `${label}: ${errors.map((e) => e.message).join(' | ')}`);
    if (target !== undefined) assert.ok(errors.some((e) => (typeof target === 'string' ? e.node === target : e.connection === target)), `${label}: target`);
  }
  assert.equal((await app.request('/workflows/invalid')).status, 404);
  assert.equal((await put('..%2Fluar', { name: 'x', nodes: [], connections: [] })).status, 400);
});

test('node gagal menghentikan execution', async () => {
  const wf = (second: unknown) => ({
    name: 'gagal',
    nodes: [{ id: 'mulai', type: 'manualTrigger', params: {} }, second, { id: 'akhir', type: 'code', params: { code: 'return items' } }],
    connections: [{ from: 'mulai', to: 'x' }, { from: 'x', to: 'akhir' }],
  });
  const failures: [unknown, RegExp][] = [
    [{ id: 'x', type: 'code', params: { code: "throw new Error('meledak')" } }, /meledak/],
    [{ id: 'x', type: 'code', params: { code: 'while (true) {}' } }, /timed out/],
    [{ id: 'x', type: 'httpRequest', params: { url: '{{ json.baseUrl }}/rusak' } }, /HTTP 500/],
    [{ id: 'x', type: 'httpRequest', params: { url: '{{ json.baseUrl }}/lambat' } }, /HTTP GET .*melewati batas waktu 100 ms/],
    [{ id: 'x', type: 'llm', params: { provider: 'mock', model: 'lambat', prompt: 'hi' } }, /LLM melewati batas waktu 100 ms/],
    [{ id: 'x', type: 'llm', params: { provider: 'mock', model: 'text', prompt: 'hi', credential: 'ALUR_IN_TIDAK_ADA' } }, /credential "ALUR_IN_TIDAK_ADA"/],
  ];
  process.env.HTTP_TIMEOUT_MS = process.env.LLM_TIMEOUT_MS = '100';
  try {
    for (const [node, expected] of failures) {
      assert.equal((await put('gagal', wf(node))).status, 200);
      const e = await run('gagal', { baseUrl });
    assert.equal(e.status, 'failed');
    assert.equal(e.nodes.x.status, 'failed');
      assert.match(e.error!, expected);
      assert.equal(e.nodes.akhir, undefined);
    }
  } finally {
    delete process.env.HTTP_TIMEOUT_MS;
    delete process.env.LLM_TIMEOUT_MS;
  }
});

test('execution tersimpan beserta snapshot workflow', async () => {
  const e = await run('cabang', { score: 1 });
  const list = (await (await app.request('/executions?workflowId=cabang')).json()) as { id: string }[];
  assert.equal(list[0].id, e.id);
  const saved = (await (await app.request(`/executions/${e.id}`)).json()) as Execution;
  assert.equal(saved.workflow.name, 'Cabang if + merge');
  assert.deepEqual(saved.nodes, e.nodes);
});

test('expression', () => {
  const item = { n: 5, user: { name: 'Ani' }, tags: ['a'] };
  assert.equal(resolve('{{ json.n }}', item), 5);
  assert.equal(resolve('Halo {{ json.user.name }}, {{ json.tags }} {{ json.hilang }}!', item), 'Halo Ani, ["a"] !');
  assert.deepEqual(resolve({ a: ['{{ json.user }}'] }, item), { a: [{ name: 'Ani' }] });
  assert.equal(resolve('{{ $json.n }}', item), '{{ $json.n }}');
  assert.equal(resolve('{{ json.headers.x-signature }}', { headers: { 'x-signature': 'abc' } }), 'abc');
});

test('provider asli (opt-in: ALUR_IN_LLM_TEST=1 + OPENAI_API_KEY)', { skip: !process.env.ALUR_IN_LLM_TEST }, async () => {
  const envPath = path.join(workflowsDir, 'provider-asli.env');
  fs.writeFileSync(envPath, `OPENAI_API_KEY=${process.env.OPENAI_API_KEY ?? ''}\n`);
  try {
    const wf = {
      name: 'provider asli',
      nodes: [
        { id: 'mulai', type: 'manualTrigger', params: {} },
        { id: 'tanya', type: 'llm', params: { provider: 'openai', model: 'gpt-4o-mini', credential: 'OPENAI_API_KEY', prompt: 'Balas hanya kata: {{ json.kata }}' } },
      ],
      connections: [{ from: 'mulai', to: 'tanya' }],
    };
    assert.equal((await put('provider-asli', wf)).status, 200);
    const e = await run('provider-asli', { kata: 'pisang' });
    assert.equal(e.status, 'success', e.error);
    assert.match(String(e.output[0].llm), /pisang/i);
  } finally {
    fs.rmSync(envPath, { force: true });
  }
});

test('provider custom-url memakai baseUrl, chat completions + credential', async () => {
  let req: { url?: string; auth?: string; body?: { model: string; stream?: boolean } } = {};
  const proxy = http.createServer(async (r, res) => {
    let raw = '';
    for await (const chunk of r) raw += chunk;
    req = { url: r.url, auth: r.headers.authorization, body: JSON.parse(raw) };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      id: 'c1', object: 'chat.completion', created: 0, model: req.body?.model,
      choices: [{ index: 0, message: { role: 'assistant', content: 'halo dari proxy' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }));
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  const envPath = path.join(workflowsDir, 'custom-url.env');
  fs.writeFileSync(envPath, 'ALUR_IN_TEST_CUSTOM_KEY=kunci-uji\n');
  try {
    const wf = {
      name: 'custom-url',
      nodes: [
        { id: 'mulai', type: 'manualTrigger', params: {} },
        {
          id: 'tanya',
          type: 'llm',
          params: {
            provider: 'custom-url',
            baseUrl: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/v1`,
            model: 'cc/claude-sonnet-4-6',
            credential: 'ALUR_IN_TEST_CUSTOM_KEY',
            prompt: 'hai',
          },
        },
      ],
      connections: [{ from: 'mulai', to: 'tanya' }],
    };
    assert.equal((await put('custom-url', wf)).status, 200);
    const e = await run('custom-url');
    assert.equal(e.status, 'success', e.error);
    assert.deepEqual(e.output, [{ llm: 'halo dari proxy' }]);
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.auth, 'Bearer kunci-uji');
    assert.equal(req.body?.model, 'cc/claude-sonnet-4-6');
    assert.equal(req.body?.stream, false, 'stream: false eksplisit supaya proxy tidak membalas SSE');
  } finally {
    fs.rmSync(envPath, { force: true });
    proxy.close();
  }
});

// ---------- Fase 3 ----------

const approve = (id: string, body: unknown) =>
  app.request(`/executions/${id}/approve`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

test('result menentukan output execution', async () => {
  const lulus = await run('hasil-cabang', [{ score: 80 }, { score: 10 }]);
  assert.equal(lulus.status, 'success', lulus.error);
  assert.deepEqual(lulus.output, [{ score: 80, hasil: 'lulus' }]);
  assert.deepEqual(lulus.nodes.hasil.output, {});

  const gagal = await run('hasil-cabang', { score: 10 });
  assert.equal(gagal.nodes.hasil.status, 'skipped');
  assert.deepEqual(gagal.output, []);

  const dua = { name: 'x', nodes: [{ id: 'a', type: 'manualTrigger', params: {} }, { id: 'r1', type: 'result', params: {} }, { id: 'r2', type: 'result', params: {} }], connections: [] };
  const res = await put('dua-result', dua);
  assert.equal(res.status, 400);
  const { errors } = (await res.json()) as { errors: { message: string; node?: string }[] };
  assert.deepEqual(errors.map((e) => e.node), ['r1', 'r2']);
});

test('approval menghentikan execution lalu lanjut per item', async () => {
  const items = [{ judul: 'A' }, { judul: 'B' }, { judul: 'C' }];
  const e = await run('persetujuan', items);
  assert.equal(e.status, 'waiting');
  assert.equal(e.finishedAt, undefined);
  assert.equal(e.nodes.tinjau.status, 'waiting');
  assert.deepEqual(e.nodes.tinjau.input, items);
  assert.deepEqual(e.nodes.tinjau.meta?.messages, ['Terbitkan A?', 'Terbitkan B?', 'Terbitkan C?']);
  assert.equal(e.nodes.terbit, undefined);

  assert.equal((await approve(e.id, { approved: [0], rejected: [1] })).status, 400, 'item 2 belum diputuskan');
  assert.equal((await approve(e.id, { approved: [0, 1], rejected: [1, 2] })).status, 400, 'item 1 dua kali');
  assert.equal((await approve(e.id, { approved: [0, 9], rejected: [1, 2] })).status, 400, 'indeks di luar jangkauan');

  const res = await approve(e.id, { approved: [2, 0], rejected: [1] });
  assert.equal(res.status, 200);
  const done = (await res.json()) as Execution;
  assert.equal(done.status, 'success', done.error);
  assert.deepEqual(done.nodes.tinjau.output, { approved: [{ judul: 'A' }, { judul: 'C' }], rejected: [{ judul: 'B' }] });
  assert.deepEqual(done.output, [
    { judul: 'A', status: 'terbit' },
    { judul: 'C', status: 'terbit' },
    { judul: 'B', status: 'arsip' },
  ]);
  assert.equal((await approve(e.id, { approved: [0, 1, 2], rejected: [] })).status, 409);
});

test('approval bisa dilanjutkan setelah engine restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-restart-'));
  const opts = { workflowsDir: dir, dbPath: path.join(dir, 'e.db') };
  const wf = JSON.parse(fs.readFileSync(path.join(fixtures, 'persetujuan.json'), 'utf8'));
  const app1 = createApp(createStore(opts));
  await app1.request('/workflows/p', { method: 'PUT', body: JSON.stringify(wf) });
  const e = (await (await app1.request('/workflows/p/run', { method: 'POST', body: '{"judul":"A"}' })).json()) as Execution;
  assert.equal(e.status, 'waiting');

  const app2 = createApp(createStore(opts)); // koneksi DB baru, tanpa state memori dari app1
  const res = await app2.request(`/executions/${e.id}/approve`, { method: 'POST', body: '{"approved":[],"rejected":[0]}' });
  const done = (await res.json()) as Execution;
  assert.equal(done.status, 'success', done.error);
  assert.deepEqual(done.output, [{ judul: 'A', status: 'arsip' }]);
});

test('webhook yang kena approval membalas 202', async () => {
  const res = await app.request('/webhook/webhook-persetujuan', { method: 'POST', body: '{}' });
  assert.equal(res.status, 202);
  const body = (await res.json()) as { executionId: string; status: string };
  assert.equal(body.status, 'waiting');
  const saved = (await (await app.request(`/executions/${body.executionId}`)).json()) as Execution;
  assert.equal(saved.status, 'waiting');
});

test('schedule trigger berjalan sesuai cron dan berhenti saat workflow dihapus', async () => {
  const bad = { name: 'x', nodes: [{ id: 'jadwal', type: 'scheduleTrigger', params: { cron: 'bukan cron' } }], connections: [] };
  const res = await put('cron-rusak', bad);
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { errors: { node?: string }[] }).errors[0].node, 'jadwal');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-schedule-'));
  const store = createStore({ workflowsDir: dir, dbPath: ':memory:' });
  const scheduler = createScheduler(store);
  const sApp = createApp(store, scheduler);
  try {
    const wf = { name: 'tiap detik', nodes: [{ id: 'jadwal', type: 'scheduleTrigger', params: { cron: '* * * * * *' } }], connections: [] };
    assert.equal((await sApp.request('/workflows/tiap-detik', { method: 'PUT', body: JSON.stringify(wf) })).status, 200);
    await new Promise((r) => setTimeout(r, 2200));
    const list = store.listExecutions('tiap-detik');
    assert.ok(list.length >= 1, `harusnya ada execution, ada ${list.length}`);
    const first = store.getExecution(list[0].id)!;
    assert.equal(first.status, 'success');
    assert.match(String(first.output[0].firedAt), /^\d{4}-\d{2}-\d{2}T/);

    assert.equal((await sApp.request('/workflows/tiap-detik', { method: 'DELETE' })).status, 204);
    const count = store.listExecutions('tiap-detik').length;
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(store.listExecutions('tiap-detik').length, count, 'jadwal harus berhenti setelah workflow dihapus');
  } finally {
    scheduler.stopAll();
  }
});

test('agent memanggil tool HTTP dan mencatat panggilannya', async () => {
  const e = await run('agent-cuaca', { kota: 'Bandung', baseUrl });
  assert.equal(e.status, 'success', e.error);
  assert.equal(e.output[0].jawaban, 'jawaban({"kota":"Bandung","suhu":24})');
  assert.deepEqual(e.nodes.tanya.meta?.toolCalls, [
    { item: 0, name: 'cuaca', args: { kota: 'Bandung' }, status: 200, response: { kota: 'Bandung', suhu: 24 } },
  ]);
});

test('agent: error tool dikembalikan ke model, maxSteps habis menggagalkan node', async () => {
  const wf = (model: string, url: string, maxSteps?: number) => ({
    name: 'agent',
    nodes: [
      { id: 'mulai', type: 'manualTrigger', params: {} },
      {
        id: 'tanya',
        type: 'agent',
        params: { provider: 'mock', model, prompt: 'x', ...(maxSteps && { maxSteps }), tools: [{ name: 'cuaca', description: 'd', method: 'GET', url }] },
      },
    ],
    connections: [{ from: 'mulai', to: 'tanya' }],
  });

  assert.equal((await put('agent-x', wf('agent:cuaca', `${baseUrl}/rusak`))).status, 200);
  const rusak = await run('agent-x');
  assert.equal(rusak.status, 'success', rusak.error);
  const calls = rusak.nodes.tanya.meta?.toolCalls as { status: number }[];
  assert.equal(calls[0].status, 500);
  assert.match(String(rusak.output[0].llm), /HTTP 500/);

  assert.equal((await put('agent-x', wf('agent-loop:cuaca', `${baseUrl}/cuaca`, 2))).status, 200);
  const loop = await run('agent-x');
  assert.equal(loop.status, 'failed');
  assert.match(loop.error!, /setelah 2 langkah/);
  assert.equal((loop.nodes.tanya.meta?.toolCalls as unknown[]).length, 2, 'panggilan tool tetap tercatat saat node gagal');

  assert.equal((await put('agent-x', wf('agent:cuaca', 'bukan url'))).status, 200);
  const salahUrl = await run('agent-x');
  assert.equal(salahUrl.status, 'success', salahUrl.error);
  assert.equal((salahUrl.nodes.tanya.meta?.toolCalls as { status: number }[])[0].status, 0, 'URL tidak valid tetap tercatat');

  const dup = wf('agent:cuaca', `${baseUrl}/cuaca`) as { nodes: { params: { tools?: unknown[] } }[] };
  dup.nodes[1].params.tools = [...dup.nodes[1].params.tools!, ...dup.nodes[1].params.tools!];
  assert.equal((await put('agent-x', dup)).status, 400);
});

test('execution running ditandai failed saat engine start; DB lama dimigrasi', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-store-'));
  const dbPath = path.join(dir, 'e.db');
  // DB format lama: tanpa kolom status/finished_at.
  const old = new DatabaseSync(dbPath);
  old.exec('CREATE TABLE executions (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, started_at TEXT NOT NULL, data TEXT NOT NULL)');
  const base = { workflowId: 'w', workflow: { name: 'w', nodes: [], connections: [] }, nodes: {}, output: [] };
  const insert = old.prepare('INSERT INTO executions VALUES (?, ?, ?, ?)');
  insert.run('selesai', 'w', '2026-01-01T00:00:00.000Z', JSON.stringify({ ...base, id: 'selesai', status: 'success', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z' }));
  insert.run('putus', 'w', '2026-01-02T00:00:00.000Z', JSON.stringify({ ...base, id: 'putus', status: 'running', startedAt: '2026-01-02T00:00:00.000Z' }));
  old.close();

  const store = createStore({ workflowsDir: dir, dbPath });
  assert.deepEqual(store.listExecutions('w').map((e) => [e.id, e.status, Boolean(e.finishedAt)]), [
    ['putus', 'failed', true],
    ['selesai', 'success', true],
  ]);
  assert.match(store.getExecution('putus')!.error!, /engine berhenti/);
});

// ---------- Fase 4 ----------
// Test Fase 4 di bawah mengubah process.env dan memakai mode mock khusus, jadi tidak portable ke engine Go (lihat aturan pengecualian di .agents/rules/engine.md).

/** Workflow manual -> satu node `x`. */
const single = (x: unknown) => ({ name: 'satu node', nodes: [{ id: 'mulai', type: 'manualTrigger', params: {} }, x], connections: [{ from: 'mulai', to: 'x' }] });

test('httpRequest field mempertahankan Item asli, array tidak dipecah, query ter-encode', async () => {
  const e = await run('http-perkaya', [{ baseUrl, q: 'a&b #c' }, { baseUrl, q: 'dua' }]);
  assert.equal(e.status, 'success', e.error);
  assert.equal(e.output.length, 2, 'satu Item masuk -> satu Item keluar');
  const [first] = e.output as { baseUrl: string; q: string; artikel: { status: number; body: unknown }; cari: { body: unknown } }[];
  assert.equal(first.q, 'a&b #c');
  assert.equal(first.artikel.status, 200);
  assert.deepEqual(first.artikel.body, [{ title: 'A', content: 'isi a' }, { title: 'B', content: 'isi b' }]);
  assert.deepEqual(first.cari.body, { q: 'a&b #c', n: '2' }, 'null dilewati, angka jadi teks');
});

test('httpRequest credentialHeader mengirim nilai mentah, tanpa itu Bearer', async () => {
  const sharedEnv = path.join(workflowsDir, '.env');
  fs.writeFileSync(sharedEnv, 'ALUR_IN_TEST_HTTP_KEY=kunci-uji\n');
  try {
    const node = (extra: object) => ({ id: 'x', type: 'httpRequest', params: { url: '{{ json.baseUrl }}/auth', credential: 'ALUR_IN_TEST_HTTP_KEY', ...extra } });
    assert.equal((await put('http-auth', single(node({ credentialHeader: 'x-api-key' })))).status, 200);
    const mentah = await run('http-auth', { baseUrl });
    assert.deepEqual(mentah.output[0].body, { apiKey: 'kunci-uji' });

    assert.equal((await put('http-auth', single(node({})))).status, 200);
    const bearer = await run('http-auth', { baseUrl });
    assert.deepEqual(bearer.output[0].body, { authorization: 'Bearer kunci-uji' });

    // Tool Agent dengan credentialHeader mengirim nilai mentah ke header yang sama.
    const agent = { name: 'agent auth', nodes: [{ id: 'mulai', type: 'manualTrigger', params: {} }, { id: 'tanya', type: 'agent', params: { provider: 'mock', model: 'agent:auth', prompt: 'x', tools: [{ name: 'auth', description: 'd', method: 'GET', url: '{{ json.baseUrl }}/auth', credential: 'ALUR_IN_TEST_HTTP_KEY', credentialHeader: 'x-api-key' }] } }], connections: [{ from: 'mulai', to: 'tanya' }] };
    assert.equal((await put('http-auth-agent', agent)).status, 200);
    const tool = await run('http-auth-agent', { baseUrl });
    assert.equal(tool.status, 'success', tool.error);
    assert.deepEqual(tool.nodes.tanya.meta?.toolCalls, [{ item: 0, name: 'auth', args: { kota: 'Bandung' }, status: 200, response: { apiKey: 'kunci-uji' } }]);
  } finally {
    fs.rmSync(sharedEnv, { force: true });
  }
});

test('httpRequest retry: 5xx diulang, 4xx tidak', async () => {
  const node = (path: string, count: number) => ({ id: 'x', type: 'httpRequest', params: { url: `{{ json.baseUrl }}${path}`, retry: { count, delayMs: 5 } } });

  hits = { flaky: 0, bad: 0, limit: 0 };
  assert.equal((await put('http-retry', single(node('/flaky', 2)))).status, 200);
  const pulih = await run('http-retry', { baseUrl });
  assert.equal(pulih.status, 'success', pulih.error);
  assert.equal(pulih.output[0].body, 'pulih');
  assert.equal(hits.flaky, 3);

  hits = { flaky: 0, bad: 0, limit: 0 };
  assert.equal((await put('http-retry', single(node('/flaky', 1)))).status, 200);
  const gagal = await run('http-retry', { baseUrl });
  assert.equal(gagal.status, 'failed');
  assert.match(gagal.error!, /HTTP 500 .*gagal setelah 2 percobaan/);

  assert.equal((await put('http-retry', single(node('/400', 3)))).status, 200);
  const salah = await run('http-retry', { baseUrl });
  assert.equal(salah.status, 'failed');
  assert.match(salah.error!, /HTTP 400 .*gagal setelah 1 percobaan/);
  assert.equal(hits.bad, 1, '4xx tidak diulang');
});

test('httpRequest retry: 429 diulang', async () => {
  hits = { flaky: 0, bad: 0, limit: 0 };
  assert.equal((await put('http-limit', single({ id: 'x', type: 'httpRequest', params: { url: '{{ json.baseUrl }}/limit', retry: { count: 2, delayMs: 5 } } }))).status, 200);
  const e = await run('http-limit', { baseUrl });
  assert.equal(e.status, 'success', e.error);
  assert.equal(e.output[0].body, 'longgar');
  assert.equal(hits.limit, 3, 'dua 429 lalu 200 = count + 1 request');
});

test('httpRequest retry: timeout diulang sampai batas percobaan', async () => {
  const lama = process.env.HTTP_TIMEOUT_MS;
  process.env.HTTP_TIMEOUT_MS = '100';
  try {
    assert.equal((await put('http-timeout', single({ id: 'x', type: 'httpRequest', params: { url: '{{ json.baseUrl }}/lambat', retry: { count: 2, delayMs: 5 } } }))).status, 200);
    const e = await run('http-timeout', { baseUrl });
    assert.equal(e.status, 'failed');
    assert.match(e.error!, /melewati batas waktu 100 ms \(gagal setelah 3 percobaan\)/);
  } finally {
    if (lama === undefined) delete process.env.HTTP_TIMEOUT_MS;
    else process.env.HTTP_TIMEOUT_MS = lama;
  }
});

test('llm maxRetries diteruskan ke AI SDK', async () => {
  const node = (maxRetries: number) => ({ id: 'x', type: 'llm', params: { provider: 'mock', model: 'gagal-sekali', prompt: 'hai', maxRetries } });
  assert.equal((await put('llm-retry', single(node(0)))).status, 200);
  const gagal = await run('llm-retry');
  assert.equal(gagal.status, 'failed');
  assert.match(gagal.error!, /provider sementara gagal/);

  assert.equal((await put('llm-retry', single(node(1)))).status, 200);
  const pulih = await run('llm-retry');
  assert.equal(pulih.status, 'success', pulih.error);
  assert.deepEqual(pulih.output, [{ llm: 'ringkasan(hai)' }]);
});

test('llm reasoning diteruskan ke AI SDK dan nilai tidak valid ditolak', async () => {
  const captured: unknown[] = [];
  providers['mock-reasoning'] = () =>
    new MockLanguageModelV4({
      doGenerate: async (opts) => {
        captured.push(opts.reasoning);
        return { content: [{ type: 'text', text: 'ok' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
      },
    });
  try {
    const node = (extra: object) => ({ id: 'x', type: 'llm', params: { provider: 'mock-reasoning', model: 'm', prompt: 'hai', ...extra } });
    assert.equal((await put('llm-reasoning', single(node({ reasoning: 'none' })))).status, 200);
    assert.equal((await run('llm-reasoning')).status, 'success');
    assert.equal(captured[0], 'none');

    assert.equal((await put('llm-reasoning', single(node({})))).status, 200);
    assert.equal((await run('llm-reasoning')).status, 'success');
    assert.equal(captured[1], undefined, 'tanpa param, reasoning tidak dikirim');

    assert.equal((await put('llm-reasoning', single(node({ reasoning: 'tanpa' })))).status, 400);
  } finally {
    delete providers['mock-reasoning'];
  }
});

test('webhook secret, header rahasia dibuang, form-urlencoded di-parse', async () => {
  const count = async () => ((await (await app.request('/executions?workflowId=webhook-rahasia')).json()) as unknown[]).length;
  const before = await count();
  const tanpaEnv = await app.request('/webhook/webhook-rahasia', { method: 'POST' });
  assert.equal(tanpaEnv.status, 500, 'env var secret belum di-set');
  assert.match(((await tanpaEnv.json()) as { error: string }).error, /ALUR_IN_TEST_WEBHOOK_SECRET/);

  const envPath = path.join(workflowsDir, 'webhook-rahasia.env');
  fs.writeFileSync(envPath, 'ALUR_IN_TEST_WEBHOOK_SECRET=rahasia-uji\n');
  try {
    assert.equal((await app.request('/webhook/webhook-rahasia', { method: 'POST' })).status, 401);
    assert.equal((await app.request('/webhook/webhook-rahasia', { method: 'POST', headers: { 'x-alur-secret': 'salah' } })).status, 401);
    assert.equal(await count(), before, 'request ditolak tidak membuat Execution');

    const res = await app.request('/webhook/webhook-rahasia', {
      method: 'POST',
      headers: { 'x-alur-secret': 'rahasia-uji', authorization: 'Bearer milik-pemanggil', 'proxy-authorization': 'Bearer proxy-uji', cookie: 'sesi=1', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'nama=Ani+B&kota=Bandung',
    });
    assert.equal(res.status, 200);
    const item = (await res.json()) as { headers: Record<string, string>; body: unknown };
    assert.deepEqual(item.body, { nama: 'Ani B', kota: 'Bandung' });
    for (const h of ['authorization', 'cookie', 'proxy-authorization', 'x-alur-secret']) assert.equal(item.headers[h], undefined, h);

    const [last] = (await (await app.request('/executions?workflowId=webhook-rahasia')).json()) as { id: string }[];
    const saved = (await (await app.request(`/executions/${last.id}`)).json()) as Execution;
    assert.doesNotMatch(JSON.stringify(saved), /milik-pemanggil|proxy-uji|rahasia-uji/,'secret tidak tersimpan di catatan Execution');
  } finally {
    fs.rmSync(envPath, { force: true });
  }
});

test('catatan node berisi durasi dan token usage', async () => {
  const ok = await run('llm-json', { text: 'mantap' });
  assert.equal(ok.status, 'success', ok.error);
  assert.equal(typeof ok.nodes.nilai.durationMs, 'number');
  assert.match(String(ok.nodes.nilai.startedAt), /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(ok.nodes.nilai.meta?.usage, { inputTokens: 1, outputTokens: 1 });

  assert.equal((await put('gagal-durasi', single({ id: 'x', type: 'code', params: { code: "throw new Error('meledak')" } }))).status, 200);
  const gagal = await run('gagal-durasi');
  assert.equal(gagal.nodes.x.status, 'failed');
  assert.equal(typeof gagal.nodes.x.durationMs, 'number');

  assert.equal((await put('llm-usage-gagal', single({ id: 'x', type: 'llm', params: { provider: 'mock', model: 'gagal-kedua', prompt: '{{ json.text }}', maxRetries: 0 } }))).status, 200);
  const gagalDiTengah = await run('llm-usage-gagal', [{ text: 'a' }, { text: 'b' }]);
  assert.equal(gagalDiTengah.nodes.x.status, 'failed');
  assert.deepEqual(gagalDiTengah.nodes.x.meta?.usage, { inputTokens: 1, outputTokens: 1 }, 'usage Item pertama tetap tercatat');

  const skip = await run('cabang', { score: 90 });
  assert.equal(skip.nodes['tandai-gagal'].durationMs, undefined, 'node skipped tanpa durasi');
});

// ---------- Fase 5 ----------
// Test Fase 5 mengubah process.env dan memakai createStore/createScheduler langsung, jadi tidak portable ke engine Go (lihat aturan pengecualian di .agents/rules/engine.md).

test('notifikasi ke NOTIFY_WEBHOOK_URL untuk failed dan waiting, tidak untuk success', async () => {
  const received: Record<string, unknown>[] = [];
  const sink = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { received.push(JSON.parse(body)); res.end('ok'); });
  });
  await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r));
  const lama = process.env.NOTIFY_WEBHOOK_URL;
  process.env.NOTIFY_WEBHOOK_URL = `http://127.0.0.1:${(sink.address() as AddressInfo).port}/notify`;
  // Notifikasi dikirim di latar belakang, jadi tunggu body masuk dengan polling.
  const tunggu = async (kondisi: () => boolean) => {
    for (let t = 0; t < 50 && !kondisi(); t++) await new Promise((r) => setTimeout(r, 50));
  };
  try {
    assert.equal((await put('notif-gagal', single({ id: 'x', type: 'code', params: { code: "throw new Error('meledak')" } }))).status, 200);
    const gagal = await run('notif-gagal');
    await tunggu(() => received.length === 1);
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'failed');
    assert.equal(received[0].node, 'x');
    assert.equal(received[0].error, 'Error: meledak');
    assert.equal(received[0].executionId, gagal.id);
    assert.equal(received[0].text, 'Workflow "satu node" gagal di node "x": Error: meledak');
    assert.doesNotMatch(String(received[0].text), /\n/, 'text harus satu baris');

    const menunggu = await run('persetujuan', { judul: 'A' });
    assert.equal(menunggu.status, 'waiting');
    await tunggu(() => received.length === 2);
    assert.equal(received.length, 2);
    assert.equal(received[1].event, 'waiting');
    assert.equal(received[1].node, 'tinjau');

    const ok = await run('llm-json', { text: 'mantap' });
    assert.equal(ok.status, 'success');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(received.length, 2, 'success tidak memicu notifikasi');
  } finally {
    if (lama === undefined) delete process.env.NOTIFY_WEBHOOK_URL;
    else process.env.NOTIFY_WEBHOOK_URL = lama;
    sink.close();
  }
});

test('output json divalidasi terhadap schema', async () => {
  const node = (schema: unknown) => single({ id: 'x', type: 'llm', params: { provider: 'mock', model: 'json', prompt: 'hai', output: 'json', schema } });
  assert.equal((await put('json-cocok', node({ type: 'object', properties: { sentiment: { type: 'string' } }, required: ['sentiment'] }))).status, 200);
  const ok = await run('json-cocok');
  assert.equal(ok.status, 'success', ok.error);
  assert.deepEqual(ok.output, [{ llm: { sentiment: 'positif' } }]);

  assert.equal((await put('json-salah', node({ type: 'object', properties: { sentiment: { type: 'number' } }, required: ['sentiment'] }))).status, 200);
  const gagal = await run('json-salah');
  assert.equal(gagal.status, 'failed');
  assert.match(gagal.error!, /hasil json tidak sesuai schema: sentiment: /);

  const agent = (schema: unknown) => single({ id: 'x', type: 'agent', params: { provider: 'mock', model: 'json', prompt: 'hai', tools: [], output: 'json', schema } });
  assert.equal((await put('agent-json-cocok', agent({ type: 'object', properties: { sentiment: { type: 'string' } }, required: ['sentiment'] }))).status, 200);
  const agentOk = await run('agent-json-cocok');
  assert.equal(agentOk.status, 'success', agentOk.error);
  assert.deepEqual(agentOk.output, [{ llm: { sentiment: 'positif' } }]);

  assert.equal((await put('agent-json-salah', agent({ type: 'object', properties: { sentiment: { type: 'number' } }, required: ['sentiment'] }))).status, 200);
  const agentGagal = await run('agent-json-salah');
  assert.equal(agentGagal.status, 'failed');
  assert.match(agentGagal.error!, /hasil json tidak sesuai schema: sentiment: /);
});

test('pruneExecutions menghapus success/failed lama, bukan waiting atau yang baru', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-retensi-'));
  const store = createStore({ workflowsDir: dir, dbPath: ':memory:' });
  const hari = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const save = (id: string, status: Execution['status'], finishedAt?: string) =>
    store.saveExecution({ id, workflowId: 'w', status, startedAt: hari(40), finishedAt, workflow: { name: 'w', nodes: [], connections: [] }, nodes: {}, output: [] });
  save('lama-ok', 'success', hari(31));
  save('lama-gagal', 'failed', hari(45));
  save('lama-menunggu', 'waiting');
  save('baru', 'success', hari(1));
  assert.equal(store.pruneExecutions(30), 2);
  assert.deepEqual(store.listExecutions('w').map((e) => e.id).sort(), ['baru', 'lama-menunggu']);
});

test('scheduler memantau folder: file baru menjadwalkan, file dihapus menghentikan', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-watch-'));
  const store = createStore({ workflowsDir: dir, dbPath: ':memory:' });
  const scheduler = createScheduler(store, dir);
  try {
    const wf = { name: 'tiap detik', nodes: [{ id: 'jadwal', type: 'scheduleTrigger', params: { cron: '* * * * * *' } }], connections: [] };
    // fs.watch pada folder yang baru dibuat kadang melewatkan event pertama saat suite penuh berjalan (2/5 run gagal tanpa jeda ini);
    // di engine watcher sudah aktif sejak start.
    await new Promise((r) => setTimeout(r, 300));
    fs.writeFileSync(path.join(dir, 'dari-file.json'), JSON.stringify(wf)); // tanpa lewat API
    for (let t = 0; t < 50 && store.listExecutions('dari-file').length === 0; t++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(store.listExecutions('dari-file').length >= 1, 'file baru harus menjadwalkan workflow');

    fs.unlinkSync(path.join(dir, 'dari-file.json'));
    // Tunggu hitungan Execution stabil selama 1,5 s (maks 5 s), lalu pastikan tidak bertambah lagi.
    const hitung = () => store.listExecutions('dari-file').length;
    const batas = Date.now() + 5000;
    let terakhir = hitung();
    let sejak = Date.now();
    while (Date.now() - sejak < 1500 && Date.now() < batas) {
      await new Promise((r) => setTimeout(r, 100));
      if (hitung() !== terakhir) {
        terakhir = hitung();
        sejak = Date.now();
      }
    }
    const count = hitung();
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(hitung(), count, 'jadwal harus berhenti setelah file dihapus');
  } finally {
    scheduler.stopAll();
  }
});

test('syncAll tidak melempar walau ada file workflow rusak; workflow lain tetap terjadwal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-rusak-'));
  fs.writeFileSync(path.join(dir, 'rusak.json'), '{ bukan json');
  const wf = { name: 'tiap detik', nodes: [{ id: 'jadwal', type: 'scheduleTrigger', params: { cron: '* * * * * *' } }], connections: [] };
  fs.writeFileSync(path.join(dir, 'sehat.json'), JSON.stringify(wf));
  const store = createStore({ workflowsDir: dir, dbPath: ':memory:' });
  const scheduler = createScheduler(store);
  const err = test.mock.method(console, 'error', () => {});
  try {
    assert.doesNotThrow(() => scheduler.syncAll());
    assert.ok(err.mock.calls.some((c) => String(c.arguments[0]).startsWith('schedule "rusak":')), 'error file rusak harus di-log');
    for (let t = 0; t < 30 && store.listExecutions('sehat').length === 0; t++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(store.listExecutions('sehat').length >= 1, 'workflow sehat harus tetap terjadwal');
  } finally {
    scheduler.stopAll();
    err.mock.restore();
  }
});

test('pesan approval dari Expression objek di-JSON.stringify', async () => {
  const wf = {
    name: 'pesan objek',
    nodes: [{ id: 'mulai', type: 'manualTrigger', params: {} }, { id: 'tinjau', type: 'approval', params: { message: '{{ json.data }}' } }],
    connections: [{ from: 'mulai', to: 'tinjau' }],
  };
  assert.equal((await put('pesan-objek', wf)).status, 200);
  const e = await run('pesan-objek', { data: { a: 1 } });
  assert.deepEqual(e.nodes.tinjau.meta?.messages, ['{"a":1}']);
});

test('webhook ke workflow tidak valid dibalas 400 tanpa detail errors', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-invalid-'));
  fs.writeFileSync(path.join(dir, 'invalid.json'), JSON.stringify({ name: 'x', nodes: [], connections: [] }));
  const wApp = createApp(createStore({ workflowsDir: dir, dbPath: ':memory:' }));
  const res = await wApp.request('/webhook/invalid', { method: 'POST', body: '{}' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'workflow tidak valid' });
  assert.equal((await wApp.request('/webhook/tidak-ada', { method: 'POST', body: '{}' })).status, 404);
});

test('GET /executions membatasi jumlah lewat ?limit=, nilai tidak valid dibalas 400', async () => {
  for (let i = 0; i < 3; i++) await run('cabang', { score: i });
  const list = async (q: string) => app.request(`/executions?workflowId=cabang${q}`);
  assert.equal(((await (await list('&limit=2')).json()) as unknown[]).length, 2);
  assert.ok(((await (await list('')).json()) as unknown[]).length >= 3, 'tanpa limit memakai default 100');
  for (const bad of ['0', '1001', 'abc', '1.5', '-1']) {
    const res = await list(`&limit=${bad}`);
    assert.equal(res.status, 400, `limit=${bad}`);
    assert.deepEqual(await res.json(), { error: 'limit harus bilangan bulat 1..1000' });
  }
});

test('Execution terputus saat engine start dikirim sebagai notifikasi failed tanpa node', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alur-in-putus-'));
  const dbPath = path.join(dir, 'e.db');
  const old = new DatabaseSync(dbPath);
  old.exec(`CREATE TABLE executions (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, started_at TEXT NOT NULL, data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running', finished_at TEXT)`);
  const startedAt = '2026-01-02T00:00:00.000Z';
  const data = { id: 'putus', workflowId: 'w', status: 'running', startedAt, workflow: { name: 'Alur Putus', nodes: [], connections: [] }, nodes: {}, output: [] };
  old.prepare('INSERT INTO executions (id, workflow_id, started_at, data, status) VALUES (?, ?, ?, ?, ?)').run('putus', 'w', startedAt, JSON.stringify(data), 'running');
  old.close();

  const received: Record<string, unknown>[] = [];
  const sink = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { received.push(JSON.parse(body)); res.end('ok'); });
  });
  await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r));
  const lama = process.env.NOTIFY_WEBHOOK_URL;
  process.env.NOTIFY_WEBHOOK_URL = `http://127.0.0.1:${(sink.address() as AddressInfo).port}/notify`;
  try {
    const store = createStore({ workflowsDir: dir, dbPath });
    assert.deepEqual(store.interrupted.map((e) => e.id), ['putus']);
    await notify(store.interrupted[0], 'failed');
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'failed');
    assert.equal(received[0].executionId, 'putus');
    assert.equal('node' in received[0], false, 'tanpa field node');
    assert.equal(received[0].error, 'engine berhenti sebelum Execution selesai');
    assert.equal(received[0].text, 'Workflow "Alur Putus" gagal: engine berhenti sebelum Execution selesai');
  } finally {
    if (lama === undefined) delete process.env.NOTIFY_WEBHOOK_URL;
    else process.env.NOTIFY_WEBHOOK_URL = lama;
    sink.close();
  }
});

test('webhook timeout 504 menyertakan executionId yang cocok dengan catatan Execution', async () => {
  const lama = process.env.WEBHOOK_TIMEOUT_MS;
  process.env.WEBHOOK_TIMEOUT_MS = '50';
  try {
    const wf = {
      name: 'webhook lambat',
      nodes: [
        { id: 'masuk', type: 'webhookTrigger', params: {} },
        { id: 'tunggu', type: 'httpRequest', params: { url: `${baseUrl}/lambat` } },
      ],
      connections: [{ from: 'masuk', to: 'tunggu' }],
    };
    assert.equal((await put('webhook-lambat', wf)).status, 200);
    const res = await app.request('/webhook/webhook-lambat', { method: 'POST', body: '{}' });
    assert.equal(res.status, 504);
    const body = (await res.json()) as { error: string; executionId: string };
    assert.ok(body.executionId);
    assert.equal(((await (await app.request(`/executions/${body.executionId}`)).json()) as Execution).id, body.executionId);
    await new Promise((r) => setTimeout(r, 1200)); // biarkan Execution latar belakang selesai sebelum test berikutnya
  } finally {
    if (lama === undefined) delete process.env.WEBHOOK_TIMEOUT_MS;
    else process.env.WEBHOOK_TIMEOUT_MS = lama;
  }
});

// ---------- Fase 6: Pemisahan Env Workflow, Keamanan & Perbaikan Bug ----------

test('env workflow: workflows/.env + override workflows/<id>.env berlaku tanpa restart & terisolasi dari process.env', async () => {
  const sharedEnv = path.join(workflowsDir, '.env');
  const perWfEnv = path.join(workflowsDir, 'wf-a.env');
  process.env.ALUR_IN_ENGINE_SECRET_ONLY = 'milik-engine';
  fs.writeFileSync(sharedEnv, 'SHARED_KEY=nilai-bersama\nOVERRIDE_KEY=dari-bersama\n');
  fs.writeFileSync(perWfEnv, 'OVERRIDE_KEY=dari-wf-a\nKHUSUS_A=rahasia-a\n');
  try {
    const wfKey = (cred: string) =>
      single({ id: 'x', type: 'httpRequest', params: { url: '{{ json.baseUrl }}/auth', credential: cred, credentialHeader: 'x-api-key' } });
    assert.equal((await put('wf-a', wfKey('OVERRIDE_KEY'))).status, 200);
    assert.equal((await put('wf-b', wfKey('OVERRIDE_KEY'))).status, 200);

    // wf-a memakai override dari wf-a.env, sedangkan wf-b memakai nilai dari workflows/.env.
    assert.deepEqual((await run('wf-a', { baseUrl })).output[0].body, { apiKey: 'dari-wf-a' });
    assert.deepEqual((await run('wf-b', { baseUrl })).output[0].body, { apiKey: 'dari-bersama' });

    // Perubahan nilai di disk langsung terbaca pada Execution berikutnya tanpa membuat ulang store/app (tanpa restart engine).
    fs.writeFileSync(perWfEnv, 'OVERRIDE_KEY=diperbarui-tanpa-restart\nKHUSUS_A=rahasia-a\n');
    assert.deepEqual((await run('wf-a', { baseUrl })).output[0].body, { apiKey: 'diperbarui-tanpa-restart' });

    // Isolasi ketat: wf-b tidak bisa membaca KHUSUS_A milik wf-a, dan tidak ada workflow yang bisa membaca process.env engine.
    assert.equal((await put('wf-b', wfKey('KHUSUS_A'))).status, 200);
    assert.equal((await run('wf-b', { baseUrl })).status, 'failed');
    assert.equal((await put('wf-a', wfKey('ALUR_IN_ENGINE_SECRET_ONLY'))).status, 200);
    const engineLeak = await run('wf-a', { baseUrl });
    assert.equal(engineLeak.status, 'failed');
    assert.match(engineLeak.error!, /credential "ALUR_IN_ENGINE_SECRET_ONLY" tidak ditemukan/);

    // Endpoint daftar nama Credential hanya mengembalikan nama + scope (tanpa nilai secret).
    const credRes = await app.request('/workflows/wf-a/credentials');
    assert.equal(credRes.status, 200);
    const credBody = (await credRes.json()) as { credentials: { name: string; scope: string }[] };
    assert.deepEqual(credBody.credentials, [
      { name: 'KHUSUS_A', scope: 'workflow' },
      { name: 'OVERRIDE_KEY', scope: 'workflow' },
      { name: 'SHARED_KEY', scope: 'shared' },
    ]);
    assert.doesNotMatch(JSON.stringify(credBody), /rahasia-a|diperbarui-tanpa-restart|nilai-bersama/);

    // DELETE workflow hanya menghapus <id>.json, tidak menghapus <id>.env atau riwayat Execution.
    assert.equal((await app.request('/workflows/wf-a', { method: 'DELETE' })).status, 204);
    assert.equal(fs.existsSync(perWfEnv), true, 'file <id>.env tetap utuh setelah workflow dihapus');
    assert.ok(((await (await app.request('/executions?workflowId=wf-a')).json()) as unknown[]).length >= 1);
  } finally {
    delete process.env.ALUR_IN_ENGINE_SECRET_ONLY;
    fs.rmSync(sharedEnv, { force: true });
    fs.rmSync(perWfEnv, { force: true });
  }
});

test('keamanan SSRF: blokir non-http, cloud metadata, self-call admin engine, & strip auth saat redirect lintas origin', async () => {
  // Server B menerima target redirect dan mencatat apakah header authorization ikut terkirim.
  let targetAuth: string | undefined = 'belum';
  const targetSrv = http.createServer((req, res) => {
    targetAuth = req.headers.authorization;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((r) => targetSrv.listen(0, '127.0.0.1', r));
  const targetUrl = `http://127.0.0.1:${(targetSrv.address() as AddressInfo).port}`;

  // Server A melakukan redirect 302 ke Server B (beda origin karena port berbeda) atau ke metadata IP.
  const redirectSrv = http.createServer((req, res) => {
    res.statusCode = 302;
    res.setHeader('location', req.url === '/ke-metadata' ? 'http://169.254.169.254/latest/meta-data/' : `${targetUrl}/tujuan`);
    res.end();
  });
  await new Promise<void>((r) => redirectSrv.listen(0, '127.0.0.1', r));
  const redirectUrl = `http://127.0.0.1:${(redirectSrv.address() as AddressInfo).port}`;

  // Simulasikan port engine aktif untuk menguji blokir self-call admin vs izin /webhook/*.
  const adminSrv = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ path: req.url }));
  });
  await new Promise<void>((r) => adminSrv.listen(0, '127.0.0.1', r));
  const enginePort = (adminSrv.address() as AddressInfo).port;

  const sharedEnv = path.join(workflowsDir, '.env');
  fs.writeFileSync(sharedEnv, 'REDIRECT_TOKEN=rahasia-redirect\n');
  const oldPort = process.env.PORT;
  process.env.PORT = String(enginePort);
  try {
    const blockedUrls: [string, RegExp][] = [
      ['file:///etc/hosts', /skema URL "file:" tidak diizinkan/],
      ['http://user:pass@127.0.0.1/x', /kredensial user:password/],
      ['http://169.254.169.254/latest/meta-data/', /alamat terlarang "169\.254\.169\.254"/],
      ['http://[::ffff:169.254.169.254]/', /alamat terlarang/],
      ['http://metadata.google.internal/computeMetadata/v1/', /host metadata/],
      [`http://127.0.0.1:${enginePort}/workflows`, /endpoint admin internal engine/],
      [`${redirectUrl}/ke-metadata`, /alamat terlarang "169\.254\.169\.254"/],
    ];
    for (const [url, pattern] of blockedUrls) {
      assert.equal((await put('ssrf-cek', single({ id: 'x', type: 'httpRequest', params: { url } }))).status, 200);
      const e = await run('ssrf-cek');
      assert.equal(e.status, 'failed', url);
      assert.match(e.error!, pattern, url);
    }

    // Sub-workflow ke /webhook/* pada port engine aktif tetap diizinkan.
    assert.equal((await put('ssrf-subwf', single({ id: 'x', type: 'httpRequest', params: { url: `http://127.0.0.1:${enginePort}/webhook/anak` } }))).status, 200);
    const subOk = await run('ssrf-subwf');
    assert.equal(subOk.status, 'success', subOk.error);
    assert.deepEqual(subOk.output[0].body, { path: '/webhook/anak' });

    // Redirect lintas origin melucuti header Authorization agar token tidak bocor ke origin tujuan.
    assert.equal((await put('ssrf-redir', single({ id: 'x', type: 'httpRequest', params: { url: `${redirectUrl}/pindah`, credential: 'REDIRECT_TOKEN' } }))).status, 200);
    const redirOk = await run('ssrf-redir');
    assert.equal(redirOk.status, 'success', redirOk.error);
    assert.equal(targetAuth, undefined, 'header Authorization wajib dihapus saat pindah origin');

    // Mode BLOCK_PRIVATE_NETWORKS=1 memblokir loopback kecuali di-allowlist di ALLOWED_HOSTS.
    process.env.BLOCK_PRIVATE_NETWORKS = '1';
    assert.equal((await put('ssrf-priv', single({ id: 'x', type: 'httpRequest', params: { url: `${targetUrl}/cek` } }))).status, 200);
    const privBlocked = await run('ssrf-priv');
    assert.equal(privBlocked.status, 'failed');
    assert.match(privBlocked.error!, /BLOCK_PRIVATE_NETWORKS/);

    process.env.ALLOWED_HOSTS = new URL(targetUrl).host;
    const privAllowed = await run('ssrf-priv');
    assert.equal(privAllowed.status, 'success', privAllowed.error);
  } finally {
    delete process.env.BLOCK_PRIVATE_NETWORKS;
    delete process.env.ALLOWED_HOSTS;
    if (oldPort === undefined) delete process.env.PORT;
    else process.env.PORT = oldPort;
    fs.rmSync(sharedEnv, { force: true });
    targetSrv.close();
    redirectSrv.close();
    adminSrv.close();
  }
});

test('Code Node terisolasi di subprocess: tanpa akses fs, tanpa process.env, tanpa fetch, & aman dari OOM', async () => {
  process.env.ALUR_IN_HOST_SECRET = 'rahasia-host';
  const oldMem = process.env.CODE_MAX_MEMORY_MB;
  process.env.CODE_MAX_MEMORY_MB = '32';
  try {
    // 1. fetch dihapus & kode dinamis (Function constructor escape) ditolak oleh context V8.
    assert.equal((await put('code-cek', single({ id: 'x', type: 'code', params: { code: 'return [{ fetchType: typeof fetch }]' } }))).status, 200);
    const cekGlobal = await run('code-cek');
    assert.equal(cekGlobal.status, 'success', cekGlobal.error);
    assert.deepEqual(cekGlobal.output, [{ fetchType: 'undefined' }]);

    assert.equal(
      (await put('code-escape', single({ id: 'x', type: 'code', params: { code: 'const f = this.constructor.constructor("return process"); return [f()]' } }))).status,
      200,
    );
    const escapeRes = await run('code-escape');
    assert.equal(escapeRes.status, 'failed');
    assert.match(escapeRes.error!, /Code generation from strings disallowed/);

    // 2. Alokasi memori berlebih hanya mematikan subprocess Code Node, engine utama tetap sehat melayani request berikutnya.
    assert.equal(
      (await put('code-oom', single({ id: 'x', type: 'code', params: { code: 'const a = []; while (true) a.push(new Uint8Array(8_000_000));' } }))).status,
      200,
    );
    const oom = await run('code-oom');
    assert.equal(oom.status, 'failed');
    const masihHidup = await run('cabang', { score: 80 });
    assert.equal(masihHidup.status, 'success');
  } finally {
    delete process.env.ALUR_IN_HOST_SECRET;
    if (oldMem === undefined) delete process.env.CODE_MAX_MEMORY_MB;
    else process.env.CODE_MAX_MEMORY_MB = oldMem;
  }
});

test('keamanan API admin: CSRF/Origin, DNS rebinding Host, ENGINE_API_KEY, dan batas MAX_BODY_BYTES', async () => {
  // Origin asing, Origin null, Sec-Fetch-Site: cross-site, Host rebinding, dan form-urlencoded ditolak di API admin.
  assert.equal((await app.request('/workflows', { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await app.request('/workflows/cabang/run', { method: 'POST', headers: { origin: 'null' }, body: '{}' })).status, 403);
  assert.equal((await app.request('/workflows/cabang/run', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: '{}' })).status, 403);
  assert.equal((await app.request('http://evil.rebind.example:5050/workflows', { headers: { host: 'evil.rebind.example:5050' } })).status, 403);
  assert.equal(
    (await app.request('/workflows/cabang/run', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' })).status,
    415,
  );
  // Origin loopback (Editor Vite) diizinkan, dan /webhook/* tetap terbuka untuk Origin eksternal.
  assert.equal((await app.request('/workflows', { headers: { origin: 'http://localhost:5173' } })).status, 200);
  assert.equal((await app.request('/webhook/webhook-echo', { method: 'POST', headers: { origin: 'https://external.example' }, body: '{}' })).status, 200);

  // ENGINE_API_KEY mengunci endpoint admin tetapi tidak mengunci /webhook/*.
  process.env.ENGINE_API_KEY = 'kunci-admin-uji';
  try {
    assert.equal((await app.request('/workflows')).status, 401);
    assert.equal((await app.request('/workflows', { headers: { 'x-engine-key': 'salah' } })).status, 401);
    assert.equal((await app.request('/workflows', { headers: { 'x-engine-key': 'kunci-admin-uji' } })).status, 200);
    assert.equal((await app.request('/workflows', { headers: { authorization: 'Bearer kunci-admin-uji' } })).status, 200);
    assert.equal((await app.request('/webhook/webhook-echo', { method: 'POST', body: '{}' })).status, 200);
  } finally {
    delete process.env.ENGINE_API_KEY;
  }

  // Batas ukuran payload MAX_BODY_BYTES membalas 413.
  process.env.MAX_BODY_BYTES = '64';
  try {
    const besar = JSON.stringify({ data: 'x'.repeat(200) });
    assert.equal((await app.request('/workflows/cabang/run', { method: 'POST', body: besar })).status, 413);
    assert.equal((await app.request('/webhook/webhook-echo', { method: 'POST', body: besar })).status, 413);
  } finally {
    delete process.env.MAX_BODY_BYTES;
  }
});

test('perbaikan bug Expression, If Node, Approval tanpa Result, JSON rusak, & validasi ketat PUT', async () => {
  // 1. Expression non-json dibiarkan utuh, {{ json }} utuh, dan properti prototype ditolak.
  const item = { a: 1, arr: ['x'] };
  assert.equal(resolve('Halo {{ user.name }} & {{ json.a }}', item), 'Halo {{ user.name }} & 1');
  assert.equal(resolve('{{ user.name }}', item), '{{ user.name }}');
  assert.deepEqual(resolve('{{ json }}', item), item);
  assert.equal(resolve('{{ json.toString }}', item), undefined);
  assert.equal(resolve('{{ json.constructor }}', item), undefined);
  assert.equal(resolve('{{ json.__proto__ }}', item), undefined);
  assert.equal(resolve('{{ json.arr.map }}', item), undefined);
  assert.equal(resolve('{{ json.arr.0 }}', item), 'x');

  // 2. If Node: gt/lt menolak null/""/boolean/objek, dan equals membedakan null dari "" tapi menyamakan "5" dan 5.
  assert.equal((await put('if-ketat', single({ id: 'x', type: 'if', params: { left: '{{ json.v }}', operator: 'gt', right: -1 } }))).status, 200);
  const gtCheck = await run('if-ketat', [{ v: null }, { v: '' }, { v: false }, { v: {} }, { v: 0 }]);
  assert.deepEqual(gtCheck.nodes.x.output, {
    true: [{ v: 0 }],
    false: [{ v: null }, { v: '' }, { v: false }, { v: {} }],
  });

  assert.equal((await put('if-eq', single({ id: 'x', type: 'if', params: { left: '{{ json.v }}', operator: 'equals', right: '' } }))).status, 200);
  const eqEmpty = await run('if-eq', [{}, { v: null }, { v: '' }]);
  assert.deepEqual(eqEmpty.nodes.x.output, { true: [{ v: '' }], false: [{}, { v: null }] });

  assert.equal((await put('if-num', single({ id: 'x', type: 'if', params: { left: '{{ json.v }}', operator: 'equals', right: 5 } }))).status, 200);
  const eqNum = await run('if-num', [{ v: '5' }, { v: 5 }, { v: 6 }]);
  assert.deepEqual(eqNum.nodes.x.output, { true: [{ v: '5' }, { v: 5 }], false: [{ v: 6 }] });

  // 3. Approval tanpa Result Node ketika cabang hilir skipped + multi-Approval + double-approve paralel (409).
  const wfDuaApproval = {
    name: 'dua approval tanpa result',
    nodes: [
      { id: 'mulai', type: 'manualTrigger', params: {} },
      { id: 'a1', type: 'approval', params: {} },
      { id: 'a2', type: 'approval', params: {} },
    ],
    connections: [
      { from: 'mulai', to: 'a1' },
      { from: 'a1', output: 'approved', to: 'a2' },
    ],
  };
  assert.equal((await put('dua-approval', wfDuaApproval)).status, 200);
  const w1 = await run('dua-approval', [{ n: 1 }]);
  assert.equal(w1.status, 'waiting');
  // Jika ditolak semua, a2 menjadi skipped; exec.output harus berisi keluaran Approval a1 (bukan kosong/stale).
  const tolakSemua = (await (await approve(w1.id, { approved: [], rejected: [0] })).json()) as Execution;
  assert.equal(tolakSemua.status, 'success');
  assert.equal(tolakSemua.nodes.a2.status, 'skipped');
  assert.deepEqual(tolakSemua.output, [{ n: 1 }]);

  // Jika disetujui di a1, lanjut berhenti di a2; panggilan approve ganda paralel menghasilkan satu 200 dan satu 409.
  const w2 = await run('dua-approval', [{ n: 2 }]);
  const lanjutA2 = (await (await approve(w2.id, { approved: [0], rejected: [] })).json()) as Execution;
  assert.equal(lanjutA2.status, 'waiting');
  assert.equal(lanjutA2.nodes.a2.status, 'waiting');
  const [rA, rB] = await Promise.all([
    approve(w2.id, { approved: [0], rejected: [] }),
    approve(w2.id, { approved: [0], rejected: [] }),
  ]);
  assert.deepEqual([rA.status, rB.status].sort(), [200, 409]);

  // 4. File workflow JSON korup di disk membalas 400 (bukan 500) di GET, /run, dan /webhook.
  const corruptFile = path.join(workflowsDir, 'json-rusak.json');
  fs.writeFileSync(corruptFile, '{ rusak');
  try {
    assert.equal((await app.request('/workflows/json-rusak')).status, 400);
    assert.equal((await app.request('/workflows/json-rusak/run', { method: 'POST', body: '{}' })).status, 400);
    const whCorrupt = await app.request('/webhook/json-rusak', { method: 'POST', body: '{}' });
    assert.equal(whCorrupt.status, 400);
    assert.deepEqual(await whCorrupt.json(), { error: 'workflow tidak valid' });
  } finally {
    fs.rmSync(corruptFile, { force: true });
  }

  // 5. Validasi ketat PUT: provider tidak dikenal, openai tanpa credential, Connection duplikat, & JSON Schema rusak.
  assert.equal(
    (await put('bad-prov', single({ id: 'x', type: 'llm', params: { provider: 'opneai', model: 'm', prompt: 'p' } }))).status,
    400,
  );
  assert.equal(
    (await put('openai-tanpa-cred', single({ id: 'x', type: 'llm', params: { provider: 'openai', model: 'gpt-4o-mini', prompt: 'p' } }))).status,
    400,
  );
  assert.equal(
    (
      await put('dup-conn', {
        name: 'dup',
        nodes: [{ id: 'a', type: 'manualTrigger', params: {} }, { id: 'm', type: 'merge', params: {} }],
        connections: [{ from: 'a', to: 'm' }, { from: 'a', to: 'm' }],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await put('bad-schema', single({ id: 'x', type: 'llm', params: { provider: 'mock', model: 'json', prompt: 'p', output: 'json', schema: { type: 'bukan-tipe-json-schema' } } }))
    ).status,
    400,
  );
});

