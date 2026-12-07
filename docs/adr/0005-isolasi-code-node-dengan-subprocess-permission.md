# Isolasi Code Node Menggunakan Subprocess dan Node Permission Model

Sebelumnya `Code Node` menjalankan JavaScript user secara in-process lewat `node:vm`. Selain rantai prototype `vm` dikenal dapat ditembus untuk mengakses `process` dan filesystem server, loop atau alokasi memori besar (`new Uint8Array(...)`) di dalam `Code Node` dapat menghabiskan heap proses utama dan mematikan seluruh engine.

Mulai Fase 6, setiap eksekusi `Code Node` dijalankan di **subprocess Node terpisah** (`child_process.spawn(process.execPath, ...)`) dengan pertahanan berlapis tanpa dependensi eksternal tambahan:
1. Flag `--permission` (Node Permission Model bawaan Node 22+) tanpa izin baca/tulis file (`--allow-fs-*`), sehingga akses ke filesystem, `child_process`, `worker_threads`, dan native addon ditolak di level runtime (`ERR_ACCESS_DENIED`).
2. `env: {}` serta pembersihan `process.env` dan penghapusan global jaringan (`fetch`, `WebSocket`, `EventSource`) sebelum kode user dievaluasi.
3. Context V8 dibuat dari `Object.create(null)` dengan `{ codeGeneration: { strings: false, wasm: false } }`, sementara input `items` dikirim sebagai string JSON primitif dan di-parse di dalam context VM untuk memutus jembatan prototype ke outer realm.
4. Batas memori `--max-old-space-size` (`CODE_MAX_MEMORY_MB`, default 64 MB) dan penghentian paksa `SIGKILL` saat melewati `CODE_TIMEOUT_MS` (default 1000 ms).

## Considered Options

- **Library native `isolated-vm`.** Ditolak karena menambah ketergantungan kompilasi C++ yang rentan patah saat upgrade versi mayor Node (mis. Node 26) dan bertentangan dengan prinsip minim dependensi.
- **`node:worker_threads` dengan `resourceLimits`.** Ditolak karena worker thread dalam satu proses tidak memiliki isolasi `--permission` tersendiri dan masih berbagi akses filesystem proses utama bila `vm` ditembus.

## Consequences

- Overhead sekitar ~35–45 ms per eksekusi `Code Node` untuk spawn proses Node lokal, yang sangat memadai untuk beban kerja orkestrasi Workflow sambil menutup celah RCE dan OOM tanpa dependensi pihak ketiga.
- Jika engine kelak ditulis ulang di Go ([ADR 0001](0001-engine-portable-ke-go.md)), semantik eksternal `Code Node` (`items` masuk → array objek keluar, batas waktu & memori ketat, tanpa akses jaringan/filesystem/env) tetap identik dan dapat dipenuhi oleh runtime JS embedded seperti `goja` tanpa modul OS.
