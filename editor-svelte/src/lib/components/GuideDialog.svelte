<script lang="ts">
  import { CATALOG, CATEGORIES, CATEGORY_META, NODE_TYPES, TONE_CLASSES, type NodeType } from '../catalog.ts';
  import Icon from './Icon.svelte';

  type Props = {
    open: boolean;
    onClose: () => void;
  };

  let { open, onClose }: Props = $props();

  const NODE_HELP: Record<NodeType, string> = {
    manualTrigger: 'Mulai dari tombol Jalankan. Data awal diisi lewat formulir atau JSON.',
    webhookTrigger: 'Mulai otomatis saat aplikasi lain mengirim data ke /webhook/<id-workflow>.',
    scheduleTrigger: 'Mulai otomatis sesuai jadwal rutin (cron), selama engine aktif.',
    httpRequest: 'Menghubungi URL layanan web lain untuk mengambil atau mengirim data.',
    code: 'Menjalankan skrip JavaScript kustom untuk mengolah seluruh data sekaligus.',
    llm: 'Meminta model AI membaca, merangkum, atau menilai setiap data yang masuk.',
    agent: 'Asisten AI yang bisa memanggil alat bantu (API, sub-alur, atau dokumen) berulang kali.',
    executeWorkflow: 'Memanggil alur kerja lain di dalam engine dan meneruskan hasilnya.',
    knowledge: 'Mencari, menyimpan, atau menghapus catatan Markdown pada Koleksi Knowledge.',
    if: 'Memisahkan aliran data ke jalur "Ya" (true) atau "Tidak" (false) sesuai aturan.',
    merge: 'Menyatukan kembali beberapa cabang jalur yang terpisah menjadi satu aliran.',
    approval: 'Menghentikan alur sementara sampai manusia menyetujui atau menolak tiap data.',
    result: 'Menandai data yang tiba di titik ini sebagai hasil akhir alur kerja.',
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
  class="m-auto w-[min(760px,calc(100vw-2rem))] max-h-[min(86vh,840px)] overflow-hidden rounded-[14px] border border-border bg-surface p-0 text-ink shadow-2xl backdrop:bg-pine-950/45"
>
  <div class="flex max-h-[min(86vh,840px)] flex-col">
    <header class="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
      <div class="flex items-center gap-3">
        <span class="flex size-9 items-center justify-center rounded-[10px] bg-transit text-white">
          <Icon icon="lucide:book-open" class="size-4" />
        </span>
        <div>
          <h2 id="guide-title" class="text-[16px] font-extrabold text-ink">Panduan Singkat alur-in</h2>
          <p class="text-[12px] text-ink-muted">Cara menyusun alur kerja, menghubungkan langkah, dan membaca hasilnya.</p>
        </div>
      </div>
      <button
        type="button"
        onclick={onClose}
        aria-label="Tutup panduan"
        class="rounded-[8px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
      >
        <Icon icon="lucide:x" class="size-4" />
      </button>
    </header>

    <div class="space-y-5 overflow-y-auto px-5 py-4">
      <section class="pt-0">
        <h3 class="mb-2 flex items-center gap-2 text-[14px] font-bold text-ink">
          <Icon icon="lucide:rocket" class="size-4 text-transit" />
          4 Langkah Mudah Memulai
        </h3>
        <ol class="list-decimal space-y-2 pl-5 text-[13px] leading-relaxed text-ink-muted marker:font-bold marker:text-transit">
          <li>
            Pilih alur kerja di panel kiri atau klik <b class="text-ink">Buat Baru</b>. Alur baru otomatis diawali langkah
            <b class="text-ink">Mulai Manual</b> (<code class="rounded bg-canvas px-1 font-mono text-[12px] text-ink">mulai</code>).
          </li>
          <li>
            Klik blok langkah di bagian <b class="text-ink">Tambah Langkah ke Peta</b>, lalu tarik garis dari titik kanan kartu ke titik kiri kartu tujuan.
          </li>
          <li>
            Klik salah satu kartu untuk mengisi pengaturannya di panel kanan. Perubahan teks otomatis tersimpan begitu Anda selesai mengetik dan klik di luar kolom.
          </li>
          <li>
            Klik area kosong peta untuk membuka <b class="text-ink">Ringkasan Alur</b>, isi data awal bila perlu, lalu klik <b class="text-ink">Jalankan</b>. Status tiap langkah dan hasilnya langsung terlihat di peta maupun panel kanan.
          </li>
        </ol>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2.5 flex items-center gap-2 text-[14px] font-bold text-ink">
          <Icon icon="lucide:shapes" class="size-4 text-transit" />
          Mengenal Jenis Langkah (Node)
        </h3>
        <div class="grid gap-4 text-[13px] leading-relaxed text-ink-muted sm:grid-cols-3">
          {#each CATEGORIES as category (category)}
            <div class="rounded-[10px] border border-border bg-surface-subtle p-3">
              <h4 class="mb-2 text-[12px] font-extrabold text-ink">{CATEGORY_META[category].title}</h4>
              <ul class="space-y-2.5">
                {#each NODE_TYPES.filter((type) => CATALOG[type].category === category) as type (type)}
                  <li>
                    <div class="flex items-center gap-1.5 text-[12px] font-bold text-ink">
                      <span class="size-2.5 shrink-0 rounded-full {TONE_CLASSES[CATALOG[type].tone].dot}"></span>
                      <Icon icon={CATALOG[type].icon} class="size-3.5 shrink-0" />
                      <span>{CATALOG[type].friendlyLabel}</span>
                    </div>
                    <p class="mt-0.5 text-[11px] leading-snug text-ink-muted">{NODE_HELP[type]}</p>
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
        </div>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2 flex items-center gap-2 text-[14px] font-bold text-ink">
          <Icon icon="lucide:braces" class="size-4 text-transit" />
          Mengambil Nilai Data Sebelumnya (Expression)
        </h3>
        <p class="text-[13px] leading-relaxed text-ink-muted">
          Di dalam kolom teks atau prompt AI, Anda dapat menyisipkan nilai dari langkah sebelumnya menggunakan tanda
          <code class="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">{'{{ json.nama_field }}'}</code>
          (misalnya <code class="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">{'{{ json.pesan }}'}</code> atau
          <code class="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">{'{{ json.user.name }}'}</code>).
        </p>
      </section>

      <section class="border-t border-border pt-4">
        <h3 class="mb-2 flex items-center gap-2 text-[14px] font-bold text-ink">
          <Icon icon="lucide:key-round" class="size-4 text-transit" />
          Keamanan Kunci API (Credential)
        </h3>
        <p class="text-[13px] leading-relaxed text-ink-muted">
          Jangan menuliskan API key secara langsung di alur kerja. Tulis nama kuncinya saja (mis.
          <code class="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">OPENAI_API_KEY</code>) lalu simpan nilainya di file
          <code class="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">workflows/.env</code>.
        </p>
      </section>
    </div>
  </div>
</dialog>
