import { spawn } from 'node:child_process';
import { envInt, PayloadTooLargeError } from './net.ts';

// Skrip bootstrap yang dieksekusi di subprocess Node terpisah dengan `--permission` (tanpa --allow-fs-read/--allow-fs-write).
// Lapisan isolasi (ADR 0005):
// 1. Kernel Node Permission Model memblokir seluruh filesystem, child_process, worker_threads, dan native addon.
// 2. `env: {}` + penghapusan key `process.env` bawaan libc memastikan tidak ada secret di memori subprocess.
// 3. Global jaringan (`fetch`, `WebSocket`, `EventSource`) dihapus sebelum kode dieksekusi.
// 4. `vm.createContext(undefined, { codeGeneration: { strings: false, wasm: false } })` memutus jembatan prototype ke outer realm
//    (input dikirim sebagai string primitif lalu di-JSON.parse di dalam context VM), ditambah batas RAM `--max-old-space-size` & hard `SIGKILL`.
const BOOTSTRAP = `
const vm = require("node:vm");
for (const k of Object.keys(process.env)) delete process.env[k];
for (const k of ["fetch", "WebSocket", "EventSource"]) delete globalThis[k];
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { raw += c; });
process.stdin.on("end", () => {
  try {
    const { code, itemsJson, timeout } = JSON.parse(raw);
    const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
    const wrapper = vm.runInContext("(function (__itemsJson) { const items = JSON.parse(__itemsJson);\\n" + code + "\\n})", ctx, { timeout });
    const result = wrapper(itemsJson);
    if (!Array.isArray(result)) throw new Error("code harus me-return array objek");
    const json = JSON.stringify(result);
    if (json === undefined) throw new Error("code harus me-return array objek");
    process.stdout.write(json);
  } catch (e) {
    process.stderr.write(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
});
`;

/** Jalankan JS `Code Node` di subprocess terisolasi dan kembalikan array mentah hasil JSON. */
export async function runIsolatedCode(code: string, items: unknown[]): Promise<unknown[]> {
  const timeoutMs = envInt('CODE_TIMEOUT_MS', 1000);
  const maxMemoryMb = envInt('CODE_MAX_MEMORY_MB', 64);
  const maxBytes = envInt('MAX_RESPONSE_BYTES', 5 * 1024 * 1024);
  const itemsJson = JSON.stringify(items);
  const payload = JSON.stringify({ code, itemsJson, timeout: timeoutMs });
  if (Buffer.byteLength(payload, 'utf8') > maxBytes) {
    throw new PayloadTooLargeError('input Code Node', maxBytes);
  }

  return new Promise<unknown[]>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--permission', `--max-old-space-size=${maxMemoryMb}`, '-e', BOOTSTRAP],
      { env: {}, stdio: ['pipe', 'pipe', 'pipe'] },
    );

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let killedForTimeout = false;
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    // Tambahan toleransi startup proses di atas timeout sinkron VM; jika masih gantung/OOM, paksa SIGKILL.
    const timer = setTimeout(() => {
      killedForTimeout = true;
      child.kill('SIGKILL');
    }, timeoutMs + 500);

    child.on('error', (err) => finish(() => reject(err)));

    child.stdout.on('data', (chunk: Buffer) => {
      outBytes += chunk.byteLength;
      if (outBytes > maxBytes) {
        child.kill('SIGKILL');
        finish(() => reject(new PayloadTooLargeError('output Code Node', maxBytes)));
        return;
      }
      outChunks.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (errBytes < 16_384) {
        errChunks.push(chunk);
        errBytes += chunk.byteLength;
      }
    });

    child.on('close', (exitCode, signal) => {
      finish(() => {
        if (killedForTimeout) {
          reject(new Error(`Code Node melewati batas waktu ${timeoutMs} ms (timed out)`));
          return;
        }
        const stderr = Buffer.concat(errChunks).toString('utf8').trim();
        if (exitCode !== 0) {
          if (/FatalProcessOutOfMemory|heap out of memory/i.test(stderr) || signal === 'SIGABRT' || signal === 'SIGKILL') {
            reject(new Error(`Code Node dihentikan (batas memori ${maxMemoryMb} MB terlampaui atau proses dimatikan)`));
            return;
          }
          reject(new Error(stderr || `Code Node gagal dengan kode ${exitCode}`));
          return;
        }
        try {
          const parsed = JSON.parse(Buffer.concat(outChunks).toString('utf8')) as unknown;
          if (!Array.isArray(parsed)) {
            reject(new Error('code harus me-return array objek'));
            return;
          }
          resolve(parsed);
        } catch {
          reject(new Error('output Code Node bukan JSON valid'));
        }
      });
    });

    child.stdin.on('error', () => {});
    child.stdin.end(payload);
  });
}
