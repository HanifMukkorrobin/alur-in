# Engine harus bisa ditulis ulang di Go tanpa menyentuh editor

Engine ditulis di TypeScript, tapi ada kemungkinan nanti ditulis ulang di Go. Karena itu editor hanya berkomunikasi dengan engine lewat HTTP API, tidak pernah meng-import kode engine. Format workflow JSON juga didokumentasikan sebagai kontrak lintas bahasa (JSON Schema).

## Consequences

- **Expression** sengaja dibatasi ke path field (`{{ json.content }}`), tidak memakai JS penuh seperti n8n. Dengan begitu engine Go tidak perlu menjalankan JS untuk setiap parameter.
- **Code Node** tetap berisi JavaScript. Engine Go nanti butuh JS runtime embedded (misalnya goja) khusus untuk node ini.
- Abstraksi **Provider** memakai Vercel AI SDK di engine TS. Engine Go harus punya interface sendiri yang meniru bentuknya.
