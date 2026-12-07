<script lang="ts">
  import { CATALOG, CATEGORIES, NODE_TYPES, TONE_CLASSES, type NodeType } from '../catalog.ts';
  import Icon from './Icon.svelte';

  type Props = {
    open: boolean;
    onClose: () => void;
  };

  let { open, onClose }: Props = $props();

  const NODE_HELP: Record<NodeType, string> = {
    manualTrigger: 'Mulai dari tombol Jalankan. Item awal diambil dari Input Run (JSON atau form).',
    webhookTrigger: 'Mulai saat engine menerima request di /webhook/<id-workflow>.',
    scheduleTrigger: 'Mulai otomatis sesuai jadwal cron, selama engine menyala.',
    httpRequest: 'Memanggil URL sekali per Item. Respons array JSON dipecah jadi banyak Item.',
    code: 'Menjalankan JavaScript sekali untuk semua Item (variabel items); wajib return array objek.',
    llm: 'Memanggil model bahasa lewat Provider; hasilnya ditambahkan ke field Item.',
    agent: 'Model bahasa yang boleh memanggil Tool (HTTP, Sub-Workflow, atau Knowledge) berulang kali sampai selesai.',
    executeWorkflow: 'Menjalankan Workflow lain di dalam engine (mode batch atau perItem) dan meneruskan hasilnya.',
    knowledge: 'Mencari (search), menyimpan (upsert), atau menghapus (delete) dokumen Markdown pada Koleksi Knowledge.',
    if: 'Memisahkan Item ke Output true atau false berdasarkan kondisi.',
    merge: 'Satu-satunya Node yang boleh punya banyak Connection masuk; menggabungkan cabang.',
    approval: 'Menghentikan Execution sampai tiap Item disetujui atau ditolak.',
    result: 'Menandai Item mana yang menjadi hasil Execution dan respons webhook.',
  };

  let dialogEl: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (!dialogEl) return;
    if (open && !dialogEl.open) dialogEl.showModal();
    if (!open && dialogEl.open) dialogEl.close();
  });
</script>

<dialog
  bind:this={dialogEl}
  onclose={onClose}
  onclick={(e) => {
    if (e.target === e.currentTarget) onClose();
  }}
  aria-labelledby="guide-title"
  class="m-auto w-[min(720px,calc(100vw-2rem))] max-h-[min(85vh,820px)] overflow-hidden rounded-[8px] border border-border bg-surface p-0 text-ink shadow-2xl backdrop:bg-pine-950/45"
>
  <div class="flex max-h-[min(85vh,820px)] flex-col">
    <header class="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3.5">
      <div class="flex items-center gap-2.5">
        <span class="flex size-7 items-center justify-center rounded-[5px] bg-pine-900 text-pine-100">
          <Icon icon="lucide:book-open" class="size-4" />
        </span>
        <div>
          <h2 id="guide-title" class="text-[15px] font-bold text-ink">Panduan alur-in</h2>
          <p class="text-[12px] text-ink-muted">Merakit Workflow, menjalankannya, dan membaca Execution.</p>
        </div>
      </div>
      <button
        type="button"
        onclick={onClose}
        aria-label="Tutup panduan"
        class="rounded-[5px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
      >
        <Icon icon="lucide:x" class="size-4" />
      </button>
    </header>

    <div class="space-y-4 overflow-y-auto px-5 py-4">
      <section class="pt-0">
        <h3 class="mb-2 flex items-center gap-2 text-[13px] font-bold text-ink">
          <Icon icon="lucide:rocket" class="size-4 text-pine-800" />
          Mulai cepat
        </h3>
        <div class="space-y-2 text-[13px] leading-relaxed text-ink-muted">
          <ol class="list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-ink">
            <li>
              Klik <b class="text-ink">Baru</b> di sidebar, isi id (huruf, angka,
              <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">_</code>,
              <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">-</code>), lalu
              <b class="text-ink">Buat Workflow</b>. Workflow baru sudah berisi Manual Trigger
              <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">mulai</code>.
            </li>
            <li>Tambah Node dari bagian <b class="text-ink">Tambah Node</b> di sidebar.</li>
            <li>
              Tarik Connection dari titik Output di sisi kanan Node ke Node tujuan. If punya Output
              <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">true</code>/<code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">false</code>,
              Approval punya <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">approved</code>/<code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">rejected</code>.
            </li>
            <li>Klik Node untuk mengedit parameternya di panel kanan. Nilai teks dipakai saat kamu keluar dari field.</li>
            <li>
              Klik area kosong kanvas untuk membuka <b class="text-ink">Inspektor Workflow</b>, isi
              <b class="text-ink">Input Run</b>, lalu klik <b class="text-ink">Jalankan</b>. Workflow selalu disimpan dulu;
              jika tidak valid, Node atau Connection yang bermasalah ditandai merah dan tidak dijalankan.
            </li>
            <li>
              Setiap Node menampilkan status dan jumlah Item. Klik Node untuk melihat Item masuk/keluar. Execution lama bisa
              dibuka lagi dari <b class="text-ink">Riwayat Execution</b>.
            </li>
          </ol>
        </div>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2 flex items-center gap-2 text-[13px] font-bold text-ink">
          <Icon icon="lucide:shapes" class="size-4 text-pine-800" />
          Jenis Node
        </h3>
        <div class="grid gap-3 text-[13px] leading-relaxed text-ink-muted sm:grid-cols-3">
          {#each CATEGORIES as category (category)}
            <div>
              <h4 class="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">{category}</h4>
              <ul class="space-y-2">
                {#each NODE_TYPES.filter((type) => CATALOG[type].category === category) as type (type)}
                  <li>
                    <div class="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                      <span class="size-2 shrink-0 rounded-[2px] {TONE_CLASSES[CATALOG[type].tone].dot}"></span>
                      <Icon icon={CATALOG[type].icon} class="size-3.5 shrink-0" />
                      {CATALOG[type].label}
                    </div>
                    <p class="mt-0.5 text-[12px] leading-snug">{NODE_HELP[type]}</p>
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
        </div>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2 flex items-center gap-2 text-[13px] font-bold text-ink">
          <Icon icon="lucide:braces" class="size-4 text-pine-800" />
          Expression
        </h3>
        <div class="space-y-2 text-[13px] leading-relaxed text-ink-muted">
          <p>
            Parameter teks bisa membaca field dari Item yang sedang diproses dengan
            <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">{'{{ json.field }}'}</code>.
          </p>
          <ul class="list-disc space-y-1 pl-5">
            <li>
              Field bertingkat: <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">{'{{ json.user.name }}'}</code>;
              elemen array: <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">{'{{ json.tags.0 }}'}</code>;
              key dengan tanda hubung: <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">{'{{ json.headers.x-signature }}'}</code>.
            </li>
            <li>Jika seluruh parameter hanya satu Expression, tipe aslinya dipertahankan (angka tetap angka, objek tetap objek).</li>
            <li>
              Bukan JavaScript dan bukan <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">$json</code>.
              Expression tidak bisa membaca Item milik Node lain; gabungkan dulu dengan Merge atau olah dengan Code.
            </li>
          </ul>
        </div>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2 flex items-center gap-2 text-[13px] font-bold text-ink">
          <Icon icon="lucide:ruler" class="size-4 text-pine-800" />
          Aturan Workflow
        </h3>
        <ul class="list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-ink-muted">
          <li>Tepat satu Trigger (Manual, Webhook, atau Schedule), tanpa Connection masuk.</li>
          <li>Setiap Node hanya boleh punya satu Connection masuk, kecuali Merge.</li>
          <li>Connection tidak boleh membentuk putaran (cycle). Paling banyak satu Result.</li>
          <li>LLM dan Agent dengan output <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">json</code> wajib diisi JSON Schema.</li>
          <li>Node yang tidak menerima Item berstatus <b class="text-ink">skipped</b>, dan status ini menurun ke Node di bawahnya.</li>
        </ul>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2 flex items-center gap-2 text-[13px] font-bold text-ink">
          <Icon icon="lucide:user-check" class="size-4 text-pine-800" />
          Approval, Webhook, dan Schedule
        </h3>
        <ul class="list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-ink-muted">
          <li>
            Saat sampai di Approval, Execution berstatus <b class="text-ink">waiting</b>. Pilih Setujui/Tolak untuk tiap
            Item di panel atas, lalu klik <b class="text-ink">Kirim keputusan &amp; lanjutkan</b>.
          </li>
          <li>
            Webhook: kirim request ke engine di <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">/webhook/&lt;id-workflow&gt;</code>.
            Item berisi <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">method</code>,
            <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">headers</code>,
            <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">query</code>, dan
            <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">body</code>; respons berisi output Execution.
          </li>
          <li>
            Schedule: isi cron 5 atau 6 bagian, mis. <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">0 9 * * 1-5</code> = 09.00 hari kerja.
            Jadwal yang terlewat saat engine mati tidak disusul.
          </li>
        </ul>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2 flex items-center gap-2 text-[13px] font-bold text-ink">
          <Icon icon="lucide:key-round" class="size-4 text-pine-800" />
          Credential (.env Workflow)
        </h3>
        <p class="text-[13px] leading-relaxed text-ink-muted">
          Isi parameter Credential dengan <b class="text-ink">nama key</b>, mis.
          <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">OPENAI_API_KEY</code>. Simpan nilainya di
          <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">workflows/.env</code> (untuk dipakai bersama semua Workflow) atau
          <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">workflows/&lt;id&gt;.env</code> (khusus satu Workflow). Perubahan berlaku langsung
          <b class="text-ink">tanpa restart engine</b> dan terisolasi dari
          <code class="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">engine/.env</code>. Jangan pernah menulis API key mentah di dalam Workflow.
        </p>
      </section>
    </div>
  </div>
</dialog>
