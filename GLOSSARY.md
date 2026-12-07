# alur-in

Engine workflow riset (PoC) terinspirasi n8n: user merakit **Workflow** dari **Node** bawaan, termasuk node AI, lalu menjalankannya.

## Language

### Struktur workflow

**Workflow**:
Graph berarah tanpa siklus (DAG) berisi **Node** yang dihubungkan **Connection**, dimulai dari satu **Trigger**.
_Avoid_: flow, pipeline, scenario, automation

**Node**:
Satu langkah dalam **Workflow** yang menjalankan satu jenis operasi (HTTP request, kondisi, AI, kode, dll.).
_Avoid_: step, block, action, task

**Output**:
Jalur keluar bernama pada sebuah **Node**, misalnya `true`/`false` pada If, atau `main` untuk node berjalur tunggal. Merujuk ke jalurnya, bukan ke data yang keluar.
_Avoid_: port, handle, output index

**Connection**:
Sambungan berarah dari sebuah **Output** satu **Node** ke **Node** lain. Tidak boleh membentuk siklus. Tiap **Node** menerima paling banyak satu **Connection** masuk, kecuali **Merge Node**.
_Avoid_: edge, link, wire

**Item**:
Satu objek JSON yang mengalir lewat **Connection**. Sebuah **Node** menerima dan menghasilkan daftar **Item**, dan umumnya bekerja sekali per **Item**.
_Avoid_: record, row, message, payload

**Expression**:
Template `{{ path.ke.field }}` di parameter **Node** yang diisi dari **Item** yang sedang diproses saat **Execution**. Hanya berisi path ke field, bukan kode, dan tidak bisa membaca **Item** milik **Node** lain.
_Avoid_: formula, script, binding

**Credential**:
Nama referensi ke sebuah secret (misalnya API key) yang nilainya disimpan di luar **Workflow**.
_Avoid_: secret, key, token (saat merujuk ke referensinya)

**Trigger**:
**Node** awal yang memulai sebuah **Execution**. Jenisnya: manual, webhook, dan schedule.
_Avoid_: starter, entry point

### Jenis node khusus

**LLM Node**:
**Node** yang melakukan satu panggilan ke model bahasa lewat sebuah **Provider**, dengan prompt dan data sebagai input, teks atau JSON sebagai output.
_Avoid_: AI node, agent, chatbot node

**Agent Node**:
**Node** yang membiarkan model bahasa memanggil **Tool** berulang kali sampai tugasnya selesai, lewat sebuah **Provider**.
_Avoid_: AI agent, bot, assistant

**Tool**:
Kemampuan yang boleh dipanggil **Agent Node**, didefinisikan di parameternya dengan nama, deskripsi, dan input schema.
_Avoid_: function, action, plugin

**Approval Node**:
**Node** yang menghentikan **Execution** sampai seseorang memutuskan apakah **Item** yang masuk disetujui atau ditolak.
_Avoid_: review, gate, human step

**Result Node**:
**Node** akhir yang menandai **Item** mana yang menjadi hasil sebuah **Execution**. Paling banyak satu per **Workflow**, dan tidak punya **Output**.
_Avoid_: output node, end node, response node

**Provider**:
Layanan model bahasa yang dipanggil **LLM Node**, misalnya OpenAI, Anthropic, model lokal via Ollama, atau endpoint OpenAI-compatible lewat `custom-url` (mis. proxy 9router). Bisa diganti tanpa mengubah **Workflow** selain parameternya.
_Avoid_: vendor, backend, model host

**Merge Node**:
Satu-satunya **Node** yang boleh menerima lebih dari satu **Connection** masuk. Dipakai untuk menggabungkan cabang.
_Avoid_: join, combine

**Code Node**:
**Node** berisi potongan JavaScript tulisan user untuk mentransformasi data.
_Avoid_: function node, script node

### Runtime

**Execution**:
Satu kali jalannya sebuah **Workflow** dari **Trigger** sampai selesai atau gagal, beserta salinan **Workflow** yang dipakai saat itu dan catatan **Item** masuk/keluar tiap **Node**.
_Avoid_: run, job, instance

**Waiting**:
Status **Execution** yang sedang berhenti di sebuah **Approval Node** dan menunggu keputusan.
_Avoid_: paused, pending, suspended

**Skipped**:
Status **Node** dalam sebuah **Execution** yang tidak dijalankan karena tidak menerima **Item** sama sekali. Status ini menurun ke semua **Node** di bawahnya, kecuali **Merge Node** yang masih menerima **Item** dari input lain.
_Avoid_: ignored, inactive, disabled
