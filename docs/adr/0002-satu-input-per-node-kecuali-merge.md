# Satu Connection masuk per Node; penggabungan hanya lewat Merge Node

Berbeda dengan n8n, sebuah Node hanya boleh punya satu Connection masuk. Cabang yang perlu digabung harus lewat Merge Node eksplisit. Alasannya: semantik eksekusi jadi jelas dan mudah ditelusuri di riwayat Execution. Kalau semua node boleh punya banyak input, muncul pertanyaan sulit: apakah node harus menunggu cabang yang tidak pernah jalan, misalnya cabang false dari sebuah If?

## Considered Options

- Node mana pun boleh punya banyak input dan menunggu semua input selesai. Ditolak karena alasan di atas.
