# Execution bisa jeda di Approval Node dan dilanjutkan dari state tersimpan

Approval Node membuat Execution tidak lagi selalu "sekali jalan". Saat sampai di Approval Node, **seluruh** Execution berhenti dengan status `waiting`, termasuk cabang lain yang belum jalan. Ini konsekuensi dari eksekusi berurutan dalam urutan topologis. Setelah keputusan masuk, Execution dilanjutkan dari node berikutnya.

State untuk melanjutkan tidak disimpan di memori. State dibangun ulang dari catatan Item keluar per node yang memang sudah tersimpan di SQLite. Dengan begitu, Execution yang menunggu tetap bisa dilanjutkan setelah engine restart, dan tidak ada batas waktu tunggu.

## Considered Options

- **Menyimpan promise yang menunggu di memori.** Ditolak karena semua Execution yang menunggu hilang saat engine restart, padahal approval bisa butuh berjam-jam.
- **Hanya cabang yang kena Approval yang berhenti, cabang lain jalan terus.** Ditolak karena butuh eksekusi paralel antar cabang, yang sengaja ditunda.

## Consequences

- Webhook yang Execution-nya kena Approval langsung membalas `202` + execution id, tidak menunggu sampai 30 detik.
- Node yang dijalankan ulang setelah resume harus bisa dijalankan dari Item tercatat saja, tanpa state lain di memori.
