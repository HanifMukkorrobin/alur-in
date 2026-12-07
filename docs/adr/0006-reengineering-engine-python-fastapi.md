# Reengineering Engine ke Python FastAPI (`engine-py/`) Secara Side-by-Side

Untuk membuktikan portabilitas desain `alur-in` melampaui satu ekosistem bahasa ([ADR 0001](0001-engine-portable-ke-go.md)) sekaligus menyediakan implementasi engine berbasis Python untuk riset AI/workflow, engine direkayasa ulang ke **Python 3.12+/3.13 + FastAPI + Pydantic v2 + Uvicorn** di direktori `engine-py/`.

## Keputusan

1. **Strategi Side-by-Side (`engine-py/` di samping `engine/`)**:
   - Implementasi Node (`engine/`) dipertahankan utuh agar regresi tetap dapat dibandingkan dan kedua engine dapat diuji terhadap direktori `workflows/`, file `.env`, dan kontrak [schema/workflow.schema.json](../../schema/workflow.schema.json) yang sama.
2. **Validasi Schema via Pydantic v2 + `jsonschema` + `croniter`**:
   - Seluruh model Node memakai `ConfigDict(extra="forbid", strict=True)` agar tipe dan properti tak dikenal ditolak seketat `z.strictObject` di Zod v4.
   - Validasi JSON Schema (`llm`/`agent` `output: "json"` dan `inputSchema` Tool) memakai `jsonschema` Draft 2020-12.
   - Validasi cron 5/6-bagian memakai `croniter(..., second_at_beginning=...)` + `zoneinfo.ZoneInfo` agar kompatibel dengan `croner`.
3. **Adapter LLM/Agent Tipis (`openai` + `anthropic`) di atas `SafeSdkAsyncTransport`**:
   - Alih-alih memakai framework orkestrasi besar (mis. LangChain/PydanticAI) yang sulit di-lock terhadap aturan SSRF dan `stream: false`, engine memakai SDK resmi `openai` dan `anthropic` dengan transport `httpx2` kustom (`SafeSdkAsyncTransport`) yang menjalankan `assert_safe_url` sebelum setiap koneksi keluar.
4. **`Code Node` Tetap JavaScript via Subprocess `quickjs-ng` (`env={}`)**:
   - Mempertahankan kompatibilitas 100% dengan seluruh Workflow dan fixture JSON yang ada (termasuk `workflows/nala-helpdesk-triage.json`) tanpa memerlukan runtime Node.js.
   - Subprocess Python terisolasi spawned dengan `env={}`, menginstansiasi `quickjs.Context()` (ES2020 murni tanpa `fs`/`process`/`require`/`fetch`), serta menegakkan `set_memory_limit`, `set_time_limit`, `set_max_stack_size`, dan `SIGKILL` dari proses induk ([ADR 0005](0005-isolasi-code-node-dengan-subprocess-permission.md)).

## Considered Options

- **Mengubah `Code Node` dari JavaScript ke Python**: Ditolak karena memutus kompatibilitas seluruh Workflow & fixture JSON yang sudah ada.
- **Memakai `pydantic-ai` / `litellm` untuk LLM & Agent**: Ditolak karena menambah abstraksi berat dan menyulitkan injeksi proteksi SSRF pra-koneksi serta kontrol `stream: false` dan `meta.usage` saat gagal di tengah.
- **Mengganti `engine/` secara in-place**: Ditolak oleh user; pendekatan side-by-side menjaga acuan Node tetap utuh selama validasi lintas-stack.

## Consequences

- `engine-py/` memiliki paritas penuh Fase 1–6 (43/43 test integrasi non-opt-in lulus terhadap fixture yang sama dengan `engine/`).
- Kontrak sinkronisasi berkembang dari 3-titik menjadi **4-titik** (`engine/src/schema.ts` → `schema/workflow.schema.json` ↔ `engine-py/src/alur_engine/schema.py` ↔ `editor/` & `editor-svelte/`), diverifikasi oleh `engine-py/scripts/check_schema.py`.
- Pengembang membutuhkan `uv` dan Python `>=3.12` untuk menjalankan `engine-py/`.
