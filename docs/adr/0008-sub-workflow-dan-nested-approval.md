# Sub-Workflow dan Nested Approval

Penambahan **Sub-Workflow Node** (`executeWorkflow`) memungkinkan sebuah **Workflow** memanggil **Workflow** lain secara internal tanpa melalui pola HTTP loopback `/webhook/*` (yang mewajibkan `webhookTrigger`, terkena batas waktu `WEBHOOK_TIMEOUT_MS`, tidak memiliki deteksi siklus lintas Workflow, dan tidak menyediakan tautan **Execution** anak maupun pilihan dropdown di Editor).

Keputusan desain:
1. **Eksekusi Internal & Mode Pemrosesan**: `executeWorkflow` memanggil Workflow target dengan **Trigger** jenis apa pun. Tersedia dua mode: `batch` (default: satu **Execution** anak menerima seluruh `items[]` sekaligus dan mengembalikan output anak sebagai **Item** keluar) dan `perItem` (satu **Execution** anak per Item masuk, dengan parameter opsional `field?` untuk menyisipkan hasil ke Item asli alih-alih menggantinya).
2. **Isolasi Credential Tetap Ketat**: Mengikuti [ADR 0004](0004-pemisahan-env-workflow-dan-engine.md), Workflow anak tetap membaca `workflows/<childId>.env` lalu fallback ke `workflows/.env`, dan tidak pernah mewarisi `.env` milik Workflow induk.
3. **Proteksi Rekursi Lintas Workflow**: Engine meneruskan `callStack` dan kedalaman eksekusi saat runtime. Pemanggilan ditolak jika `workflowId` sudah ada di `callStack` atau kedalaman melebihi `SUBWORKFLOW_MAX_DEPTH` (default `5`).
4. **Nested Pause / Resume (`Waiting`)**: Jika **Execution** anak berhenti di **Approval Node** (`waiting`), maka Node `executeWorkflow` dan **Execution** induk ikut berstatus `waiting`. State tunggu disimpan deterministik di SQLite (`parentExecutionId`, `parentNodeId`, `waitingChildExecutionId`, serta `completedOutputs` dan `nextItemIndex` pada mode `perItem`) sehingga tahan restart ([ADR 0003](0003-execution-bisa-jeda-di-approval.md)). Ketika `POST /executions/:childId/approve` menyelesaikan Execution anak (`success` maupun `failed`), engine otomatis melanjutkan Execution induk secara berantai.
5. **Tool Workflow pada Agent Node**: **Agent Node** (`agent`) dapat mendefinisikan **Tool** dengan `kind: "workflow"` memakai proteksi `callStack` dan `SUBWORKFLOW_MAX_DEPTH` yang sama. Khusus panggilan dari Tool Agent, jika Execution anak berhenti `waiting`, Tool mengembalikan objek `{ error, childExecutionId }` ke model (karena loop LLM tidak dapat dijeda di tengah panggilan Tool).

## Considered Options

- **Memakai pola lama `httpRequest` ke `/webhook/:id` saja.** Ditolak karena mewajibkan `webhookTrigger`, terkena `WEBHOOK_TIMEOUT_MS` saat sub-alur menjalankan LLM/Agent, tidak mendeteksi siklus `A -> B -> A`, dan tidak mendukung navigasi induk-anak di Editor.
- **Menolak `Approval Node` bersarang di Sub-Workflow (langsung `failed`).** Ditolak karena komposisi Workflow modular tetap membutuhkan alur persetujuan manusia di dalam sub-alur.
- **Menyimpan promise atau state tunggu induk di memori.** Ditolak karena melanggar prinsip ketahanan restart pada [ADR 0003](0003-execution-bisa-jeda-di-approval.md).

## Consequences

- `POST /executions/:parentId/approve` mengembalikan `409` dengan pesan yang merujuk `waitingChildExecutionId` (keputusan persetujuan selalu dilakukan pada Execution anak yang memiliki **Approval Node**).
- Notifikasi `waiting` (`NOTIFY_WEBHOOK_URL`) dikirim untuk Execution anak yang berhenti di **Approval Node**, bukan dikirim ganda untuk Execution induk.
- Editor dapat menampilkan tautan navigasi langsung antara Execution induk dan anak beserta tombol untuk memutuskan Approval di sub-workflow.
