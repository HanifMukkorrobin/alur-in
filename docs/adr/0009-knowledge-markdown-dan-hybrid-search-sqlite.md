# Knowledge Markdown dan Hybrid Search di SQLite

Untuk mendukung basis pengetahuan (*retrieval*) bagi **LLM Node** dan **Agent Node** tanpa merusak kesederhanaan PoC maupun batasan lintas stack `engine/` (Node) dan `engine-py/` (Python), engine menyimpan **Knowledge** murni dalam format Markdown dan mengindeksnya di SQLite.

Keputusan desain:
1. **Penyimpanan File Markdown + Metadata Koleksi**: Dokumen disimpan sebagai file Markdown UTF-8 di `knowledge/<collectionId>/<docId>.md`, dengan metadata **Koleksi** di `knowledge/<collectionId>/_meta.json`. Engine tetap bebas dari data binary maupun parser PDF/DOCX: konversi format dokumen lain dijalankan lewat pipeline Workflow sendiri (misalnya `Trigger -> HTTP Request` ke layanan eksternal konverter PDF-to-Markdown berbasis URL/referensi `-> Knowledge Node` mode `upsert`).
2. **Chunking Markdown Deterministik**: Dokumen dipecah berdasarkan hierarki heading Markdown (`#` sampai `######`, mengabaikan heading di dalam blok kode fenced ```` ``` ````) dengan mempertahankan *breadcrumb heading* (`H1 > H2 > H3`). Bagian yang melebihi `KNOWLEDGE_MAX_CHUNK_CHARS` (default `1500`) dipecah per paragraf dengan overlap `KNOWLEDGE_CHUNK_OVERLAP_CHARS` (default `150`).
3. **Indeks SQLite Terpisah & Hybrid Search**: Indeks disimpan di `KNOWLEDGE_DB_PATH` (default `engine/data/knowledge.db`) menggunakan SQLite FTS5 (`unicode61`) dan tabel chunk. Pencarian menggabungkan skor FTS5 BM25 dan *in-memory cosine similarity* vektor embedding melalui *Reciprocal Rank Fusion* (RRF, $k = 60$).
4. **Konfigurasi Embedding Opsional per Koleksi**: Konfigurasi `embedding` (`provider`, `model`, `baseUrl?`, `credential?`) disimpan opsional di level **Koleksi** (`_meta.json`) agar dimensi vektor seragam di satu koleksi. Jika `embedding` kosong, pencarian otomatis jatuh ke FTS5 murni; jika konfigurasi `embedding` diubah, koleksi di-re-index ulang.
5. **Akses DAG dan Agentic RAG yang Patuh ADR 0002**: Knowledge diakses melalui **Knowledge Node** (`knowledge`) dengan operasi `search`, `upsert`, dan `delete` (output `search` berbentuk `{ context, chunks }` di `params.field`, default `"knowledge"`), serta melalui **Tool** berjenis `kind: "knowledge"` pada **Agent Node** tanpa menambah port khusus sub-node di canvas ([ADR 0002](0002-satu-input-per-node-kecuali-merge.md)).

## Considered Options

- **Menerima upload PDF/DOCX langsung di engine dan mem-parsing di Node/Python.** Ditolak karena melanggar batasan tanpa data binary ([SPEC.md](../SPEC.md)), perilaku parser PDF berbeda antara Node dan Python, serta memperberat runtime PoC.
- **Memakai Vector DB eksternal (Qdrant/pgvector) atau ekstensi native (`sqlite-vec`).** Ditolak untuk skala PoC ringan karena menambah dependensi infrastruktur serta risiko inkonsistensi native binding lintas OS/runtime; *in-memory cosine similarity* untuk ribuan chunk berjalan dalam hitungan milidetik.
- **Menyambungkan `Knowledge Node` ke port khusus di bawah `Agent Node` ala n8n.** Ditolak karena melanggar aturan satu input per Node ([ADR 0002](0002-satu-input-per-node-kecuali-merge.md)) dan memaksa dua jenis **Connection** yang berbeda.

## Consequences

- `{{ json.knowledge.context }}` dapat langsung ditempel ke prompt **LLM Node** atau **Agent Node** tanpa `Code Node`, sementara `{{ json.knowledge.chunks }}` menyediakan metadata sumber (`docId`, `heading`, `score`).
- Paritas penuh antara `engine/` (`node:sqlite`) dan `engine-py/` (`sqlite3`) terjaga tanpa dependensi eksternal baru.
- `topK` dibatasi (default `5`, maksimal `20`) agar snapshot **Execution** di SQLite tetap ramping, dan akses dari `Agent Node` yang memiliki Tool HTTP/Workflow perlu mempertimbangkan risiko *indirect prompt injection*.
