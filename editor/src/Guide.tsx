import { useEffect, useRef } from 'react';
import { Icon } from '@iconify/react';
import { CATALOG, CATEGORIES, CATEGORY_META, NODE_TYPES, TONE_CLASSES, type NodeType } from './catalog.ts';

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

export function GuideDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-labelledby="guide-title"
      className="m-auto w-[min(760px,calc(100vw-2rem))] max-h-[min(86vh,840px)] overflow-hidden rounded-[14px] border border-border bg-surface p-0 text-ink shadow-2xl backdrop:bg-pine-950/45"
    >
      <div className="flex max-h-[min(86vh,840px)] flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-[10px] bg-transit text-white">
              <Icon icon="lucide:book-open" className="size-4" />
            </span>
            <div>
              <h2 id="guide-title" className="text-[16px] font-extrabold text-ink">
                Panduan Singkat alur-in
              </h2>
              <p className="text-[12px] text-ink-muted">Cara menyusun alur kerja, menghubungkan langkah, dan membaca hasilnya.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panduan"
            className="rounded-[8px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </header>

        <div className="space-y-5 overflow-y-auto px-5 py-4">
          <section className="pt-0">
            <h3 className="mb-2 flex items-center gap-2 text-[14px] font-bold text-ink">
              <Icon icon="lucide:rocket" className="size-4 text-transit" />
              4 Langkah Mudah Memulai
            </h3>
            <ol className="list-decimal space-y-2 pl-5 text-[13px] leading-relaxed text-ink-muted marker:font-bold marker:text-transit">
              <li>
                Pilih alur kerja di panel kiri atau klik <b className="text-ink">Buat Baru</b>. Alur baru otomatis diawali langkah{' '}
                <b className="text-ink">Mulai Manual</b> (<code className="rounded bg-canvas px-1 font-mono text-[12px] text-ink">mulai</code>).
              </li>
              <li>
                Klik blok langkah di bagian <b className="text-ink">Tambah Langkah ke Peta</b>, lalu tarik garis dari titik kanan kartu ke titik kiri kartu tujuan.
              </li>
              <li>
                Klik salah satu kartu untuk mengisi pengaturannya di panel kanan. Perubahan teks otomatis tersimpan begitu Anda selesai mengetik dan klik di luar kolom.
              </li>
              <li>
                Klik area kosong peta untuk membuka <b className="text-ink">Ringkasan Alur</b>, isi data awal bila perlu, lalu klik{' '}
                <b className="text-ink">Jalankan</b>. Status tiap langkah dan hasilnya langsung terlihat di peta maupun panel kanan.
              </li>
            </ol>
          </section>

          <section className="border-t border-border pt-4">
            <h3 className="mb-2.5 flex items-center gap-2 text-[14px] font-bold text-ink">
              <Icon icon="lucide:shapes" className="size-4 text-transit" />
              Mengenal Jenis Langkah (Node)
            </h3>
            <div className="grid gap-4 text-[13px] leading-relaxed text-ink-muted sm:grid-cols-3">
              {CATEGORIES.map((category) => (
                <div key={category} className="rounded-[10px] border border-border bg-surface-subtle p-3">
                  <h4 className="mb-2 text-[12px] font-extrabold text-ink">{CATEGORY_META[category].title}</h4>
                  <ul className="space-y-2.5">
                    {NODE_TYPES.filter((type) => CATALOG[type].category === category).map((type) => (
                      <li key={type}>
                        <div className="flex items-center gap-1.5 text-[12px] font-bold text-ink">
                          <span className={`size-2.5 shrink-0 rounded-full ${TONE_CLASSES[CATALOG[type].tone].dot}`} />
                          <Icon icon={CATALOG[type].icon} className="size-3.5 shrink-0" />
                          <span>{CATALOG[type].friendlyLabel}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">{NODE_HELP[type]}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          <section className="border-t border-border pt-4">
            <h3 className="mb-2 flex items-center gap-2 text-[14px] font-bold text-ink">
              <Icon icon="lucide:braces" className="size-4 text-transit" />
              Mengambil Nilai Data Sebelumnya (Expression)
            </h3>
            <p className="text-[13px] leading-relaxed text-ink-muted">
              Di dalam kolom teks atau prompt AI, Anda dapat menyisipkan nilai dari langkah sebelumnya menggunakan tanda{' '}
              <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">{'{{ json.nama_field }}'}</code>{' '}
              (misalnya <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">{'{{ json.pesan }}'}</code> atau{' '}
              <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">{'{{ json.user.name }}'}</code>).
            </p>
          </section>

          <section className="border-t border-border pt-4">
            <h3 className="mb-2 flex items-center gap-2 text-[14px] font-bold text-ink">
              <Icon icon="lucide:key-round" className="size-4 text-transit" />
              Keamanan Kunci API (Credential)
            </h3>
            <p className="text-[13px] leading-relaxed text-ink-muted">
              Jangan menuliskan API key secara langsung di alur kerja. Tulis nama kuncinya saja (mis.{' '}
              <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">OPENAI_API_KEY</code>) lalu simpan nilainya di file{' '}
              <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">workflows/.env</code>.
            </p>
          </section>
        </div>
      </div>
    </dialog>
  );
}
