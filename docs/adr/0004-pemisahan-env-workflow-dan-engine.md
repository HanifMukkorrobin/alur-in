# Pemisahan Environment Workflow dan Environment Engine

Sebelumnya seluruh secret (`Credential`) milik Workflow dan konfigurasi server disimpan bersama di `engine/.env` yang hanya dimuat saat proses engine start (`--env-file-if-exists=.env`). Akibatnya, setiap kali menambah Workflow baru yang membutuhkan API key atau secret webhook baru, engine harus di-restart—yang membuat Execution lain yang sedang `running` terputus dan ditandai `failed`. Selain itu, Workflow dapat membaca variabel environment milik engine/OS bila namanya diketahui.

Mulai Fase 6:
1. **`engine/.env`** (dan `process.env` proses) khusus menyimpan konfigurasi operasional server (`PORT`, `HOST`, `ENGINE_API_KEY`, `NOTIFY_WEBHOOK_URL`, batas waktu, dll.).
2. **`workflows/.env`** menyimpan **Credential** bersama lintas Workflow, dan **`workflows/<id>.env`** menyimpan **Credential** khusus satu Workflow (meng-override key bernama sama di `workflows/.env`).
3. Pembacaan `.env` Workflow dilakukan langsung dari disk melalui `util.parseEnv` bawaan Node setiap kali Credential dibutuhkan, tanpa me-restart engine, dan **terisolasi ketat** (tidak pernah jatuh ke `process.env` milik engine).

## Considered Options

- **Fallback ke `process.env` bila key tidak ada di `workflows/.env`.** Ditolak karena membuka celah kebocoran rahasia operasional engine (`ENGINE_API_KEY`, `NOTIFY_WEBHOOK_URL`, kredensial host OS) ke dalam Workflow.
- **Menyimpan & mengedit secret lewat database/HTTP API.** Ditolak untuk menjaga kesederhanaan PoC (tanpa manajemen kunci enkripsi master) dan memastikan nilai secret tidak pernah melewati jaringan HTTP Editor.
- **Mengizinkan `{{ env.NAMA }}` di dalam Expression.** Ditolak karena nilai secret akan tersalin ke `Item`, tercatat permanen di SQLite `executions.db`, dan berpotensi terkirim keluar lewat respons Webhook.

## Consequences

- Menambah atau memutar (rotate) Credential untuk Workflow baru maupun lama berlaku seketika tanpa restart engine.
- `GET /workflows/:id/credentials` hanya mengembalikan daftar nama key beserta cakupan (`workflow` atau `shared`), tidak pernah nilainya.
- Provider `openai` dan `anthropic` wajib mencantumkan `params.credential` agar SDK tidak diam-diam membaca `process.env`.
