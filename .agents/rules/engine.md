---
trigger: glob
globs: "**/engine/**/*.ts, **/schema/workflow.schema.json"
---

# Aturan Engine & Kontrak Schema (`engine/`)

## TypeScript Native Execution
- File di `engine/` dijalankan langsung oleh Node (`node src/main.ts`) tanpa compile step, dengan `erasableSyntaxOnly: true`, `verbatimModuleSyntax: true`, dan `allowImportingTsExtensions: true`.
- Wajib menyertakan ekstensi `.ts` pada setiap import lokal (mis. `import { validate } from './schema.ts';`).
- Wajib memakai `import type` untuk semua import yang hanya digunakan sebagai tipe.
- Dilarang memakai fitur non-erasable TypeScript seperti `enum`, `namespace`, atau constructor parameter properties (`constructor(private x: number)`).

## Schema & Validasi (`engine/src/schema.ts`)
- Definisikan node dan workflow memakai `z.strictObject` dan `z.discriminatedUnion('type', [...])` agar property liar langsung ditolak.
- Jaga agar `TRIGGERS` dan `OUTPUTS` selalu lengkap untuk setiap `NodeType`.
- Semua error validasi harus berbentuk `{ message, node?, connection? }` (`node` = `id` node, `connection` = indeks 0-based di `connections[]`) dengan pesan Bahasa Indonesia yang jelas.
- Topological sort (`validate`) memakai algoritma Kahn yang menjaga urutan stabil berdasarkan `nodes[]`.
- Setiap perubahan pada `engine/src/schema.ts` wajib diikuti `cd engine && npm run gen:schema` untuk memperbarui `schema/workflow.schema.json`, lalu menyinkronkan `editor/src/catalog.ts`. Jangan pernah mengedit `schema/workflow.schema.json` secara manual.

## Node Runners & Keamanan (`engine/src/nodes.ts`, `net.ts`, `code-runner.ts`)
- `resolve(value, item)` hanya mengevaluasi `{{ json }}` atau `{{ json.<path> }}` secara rekursif (teks `{{ lainnya }}` dibiarkan utuh, bukan `$json`, bukan JS); segmen path boleh berisi `-` dan `lookup` wajib memakai `Object.hasOwn`.
- Credential dibaca lewat `store.getCredential(workflowId, name)` dari `<workflowsDir>/<workflowId>.env` lalu `<workflowsDir>/.env` tanpa restart engine dan **tanpa fallback ke `process.env`** (ADR 0004). Provider `openai` dan `anthropic` wajib memiliki `params.credential`.
- Seluruh panggilan HTTP keluar wajib melalui `safeFetch` + `readLimitedText` (`net.ts`) untuk menegakkan proteksi SSRF, validasi redirect (pelucutan header auth lintas origin), dan batas `MAX_RESPONSE_BYTES`, dibungkus `withTimeout` (`HTTP_TIMEOUT_MS` / `LLM_TIMEOUT_MS`).
- `httpRequest`: hanya resolve `url`, `headers`, `body`, dan `query`; gunakan `Headers` case-insensitive; anggap status `>= 400` sebagai error; `retry` mengulang per Item untuk error jaringan/timeout/`429`/`>= 500` (bukan error SSRF/batas ukuran).
- `code`: jalankan lewat `runIsolatedCode` (`code-runner.ts`) di subprocess `node --permission` dengan `env: {}`, global jaringan dihapus, context V8 `Object.create(null)` (`codeGeneration: { strings: false, wasm: false }`), batas RAM `CODE_MAX_MEMORY_MB`, dan batas waktu `CODE_TIMEOUT_MS` (ADR 0005).
- `llm`: gunakan map `providers` dan Vercel AI SDK v7 (`generateText`). Untuk `output: 'json'`, `params.schema` wajib (dicek di `validate`) dan gunakan `Output.object({ schema: jsonSchema(params.schema as object) })` — jangan gunakan `generateObject` (deprecated di v7). Hasil `output: 'json'` selalu divalidasi lewat `jsonChecker` (`z.fromJSONSchema`, dikonversi sekali per node) untuk semua Provider. Proses Item secara berurutan dan sisipkan hasil ke `{ ...item, [params.field]: value }`.

## Execution, Store, & HTTP API (`engine.ts`, `store.ts`, `app.ts`)
- `execute()`: simpan record `running` (beserta snapshot `workflow`) ke SQLite sebelum loop node; catat `skipped` untuk node non-trigger yang menerima 0 Item; pada error node pertama, catat `failed` pada node + Execution dan `break` tanpa mencatat node berikutnya; Approval → `waiting` lalu `resume()` dari catatan SQLite (ADR 0003); `exec.output` = Item masuk Result jika ada, selain itu gabungan semua Output dari node terakhir yang `success`; node yang dijalankan runner (`success`/`failed`) mencatat `startedAt` + `durationMs`, dan `llm`/`agent` mencatat `meta.usage` `{ inputTokens, outputTokens }` (tetap tercatat walau gagal).
- `engine.ts`: `notify()` mengirim `POST` ke `NOTIFY_WEBHOOK_URL` (jika di-set) saat Execution `failed`/`waiting`; dikirim di latar belakang (`void`, tidak menahan respons) dengan batas `HTTP_TIMEOUT_MS`, error hanya `console.error`.
- `scheduler.ts`: `createScheduler(store, watchDir?)` memantau folder workflow lewat `fs.watch` (debounce per id) dan memanggil `sync(id)`; `stopAll()` menutup watcher.
- `store.ts`: `pruneExecutions(days)` menghapus Execution `success`/`failed` lama. Validasi `ID = /^[\w-]+$/` mencegah path traversal pada `<id>.json` dan `<id>.env`. Penulisan `<id>.json` dilakukan secara atomik (`tmp` + `renameSync`), dan JSON rusak melempar `CorruptWorkflowError` (`400`). Gunakan `node:sqlite` (`DatabaseSync`) dengan mode `WAL`, `busy_timeout = 5000`, dan parameterized queries.
- `main.ts`: default listen `127.0.0.1` (`HOST` untuk override) dengan graceful shutdown `SIGINT`/`SIGTERM`.
- `app.ts`: lindungi semua route non-`/webhook/*` terhadap DNS rebinding (`Host`), CSRF (`Origin` / `Sec-Fetch-Site`), `ENGINE_API_KEY` opsional, dan batas `MAX_BODY_BYTES` (`413`). Endpoint `/webhook/:workflowId` menerapkan `WEBHOOK_TIMEOUT_MS` (`504`) tanpa menghentikan Execution di background, dan mencocokkan `x-alur-secret` dengan `store.getCredential(id, secret)` via `safeEqual` (SHA-256 `timingSafeEqual`).

## Pengujian (`engine/test/engine.test.ts`)
- Tulis integration test menggunakan `node:test` dan `node:assert/strict` yang memanggil HTTP API (`app.request`) terhadap fixture JSON di `engine/test/fixtures/`.
- Pengecualian yang sudah ada (tidak portable ke Go, tandai jika menambah): test `expression` memanggil `resolve` langsung, test schedule/restart/migrasi memakai `createStore`/`createScheduler`, test Fase 5 (retensi & watcher memakai `createStore`/`createScheduler`, notifikasi mengubah `process.env`), dan provider `mock` disuntik ke `providers`.
- Jangan menambah unit test fungsi internal agar test suite dan fixture tetap portable jika engine ditulis ulang dalam Go (ADR 0001).
- Mock HTTP target dengan `http.createServer` lokal dan mock LLM dengan `MockLanguageModelV4` dari `ai/test` via `providers.mock`.
- Test provider asli (`ALUR_IN_LLM_TEST=1`) harus tetap opt-in (`{ skip: !process.env.ALUR_IN_LLM_TEST }`).

## Verifikasi Wajib
Setelah mengedit file di `engine/`, selalu jalankan:
```bash
cd engine && npm run typecheck && npm test
```
