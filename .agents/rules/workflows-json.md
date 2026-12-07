---
trigger: glob
globs: "**/workflows/*.json, **/engine/test/fixtures/*.json"
---

# Aturan File Workflow JSON (`workflows/` & `engine/test/fixtures/`)

- Setiap file harus valid terhadap `schema/workflow.schema.json` (`additionalProperties: false` berlaku di root, node, `params`, `position`, dan `connections[]`).
- Nama file adalah `<id>.json` dengan `<id>` cocok pola `/^[\w-]+$/`. **Jangan** menuliskan field `id` workflow di dalam objek JSON root.
- **Aturan Graph (ADR 0002)**:
  - Wajib memiliki **tepat 1 Trigger** (`manualTrigger`, `webhookTrigger`, atau `scheduleTrigger`) tanpa Connection masuk.
  - Paling banyak **1 Result Node** (`result`, tanpa Output).
  - Semua Node selain `merge` hanya boleh punya **maksimal 1 Connection masuk**.
  - Graph harus bebas cycle (DAG).
  - `connections[].output` harus sesuai Output milik node asal (`true`/`false` untuk `if`; `approved`/`rejected` untuk `approval`; `main` untuk lainnya; `result` tidak punya Output).
- **Expression & Credential**:
  - Expression wajib memakai format `{{ json.<path> }}` (bukan `{{ $json.<path> }}` dan tanpa ekspresi JS).
  - Parameter `credential` harus berisi **nama environment variable** (mis. `"OPENAI_API_KEY"`), jangan pernah menaruh secret/API key mentah.
- **Posisi Canvas**:
  - Untuk file di `workflows/*.json` yang dibuka di editor, sertakan `position: { x, y }` pada setiap node dengan jarak horizontal yang rapi (sekitar 240–260 px) agar terbaca baik di React Flow.
  - Untuk `llm`/`agent` dengan `output: "json"`, wajib menyertakan `params.schema` berupa JSON Schema yang valid (ditolak saat validasi jika tidak ada).
