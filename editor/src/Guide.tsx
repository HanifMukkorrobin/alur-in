import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '@iconify/react';
import { CATALOG, CATEGORIES, NODE_TYPES, TONE_CLASSES, type NodeType } from './catalog.ts';

// Record lengkap: menambah NodeType baru di catalog.ts memaksa deskripsinya ditulis di sini juga.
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

function Section({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="mb-2 flex items-center gap-2 text-[13px] font-bold text-ink">
        <Icon icon={icon} className="size-4 text-pine-800" />
        {title}
      </h3>
      <div className="space-y-2 text-[13px] leading-relaxed text-ink-muted">{children}</div>
    </section>
  );
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-canvas px-1 py-0.5 font-mono text-[12px] text-ink">{children}</code>
);

/** Popup panduan memakai alur-in. Memakai <dialog> bawaan: Esc, fokus, dan backdrop ditangani browser. */
export function GuideDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // Klik di area backdrop (di luar kotak konten) menutup popup.
      onClick={(e) => e.target === e.currentTarget && onClose()}
      aria-labelledby="guide-title"
      className="m-auto w-[min(720px,calc(100vw-2rem))] max-h-[min(85vh,820px)] overflow-hidden rounded-[8px] border border-border bg-surface p-0 text-ink shadow-2xl backdrop:bg-pine-950/45"
    >
      <div className="flex max-h-[min(85vh,820px)] flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-[5px] bg-pine-900 text-pine-100">
              <Icon icon="lucide:book-open" className="size-4" />
            </span>
            <div>
              <h2 id="guide-title" className="text-[15px] font-bold text-ink">
                Panduan alur-in
              </h2>
              <p className="text-[12px] text-ink-muted">Merakit Workflow, menjalankannya, dan membaca Execution.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panduan"
            className="rounded-[5px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </header>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <Section icon="lucide:rocket" title="Mulai cepat">
            <ol className="list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-ink">
              <li>
                Klik <b className="text-ink">Baru</b> di sidebar, isi id (huruf, angka, <Code>_</Code>, <Code>-</Code>), lalu{' '}
                <b className="text-ink">Buat Workflow</b>. Workflow baru sudah berisi Manual Trigger <Code>mulai</Code>.
              </li>
              <li>
                Tambah Node dari bagian <b className="text-ink">Tambah Node</b> di sidebar.
              </li>
              <li>
                Tarik Connection dari titik Output di sisi kanan Node ke Node tujuan. If punya Output <Code>true</Code>/
                <Code>false</Code>, Approval punya <Code>approved</Code>/<Code>rejected</Code>.
              </li>
              <li>Klik Node untuk mengedit parameternya di panel kanan. Nilai teks dipakai saat kamu keluar dari field.</li>
              <li>
                Klik area kosong kanvas untuk membuka <b className="text-ink">Inspektor Workflow</b>, isi{' '}
                <b className="text-ink">Input Run</b>, lalu klik <b className="text-ink">Jalankan</b>. Workflow selalu disimpan
                dulu; jika tidak valid, Node atau Connection yang bermasalah ditandai merah dan tidak dijalankan.
              </li>
              <li>
                Setiap Node menampilkan status dan jumlah Item. Klik Node untuk melihat Item masuk/keluar. Execution lama bisa
                dibuka lagi dari <b className="text-ink">Riwayat Execution</b>.
              </li>
            </ol>
          </Section>

          <Section icon="lucide:shapes" title="Jenis Node">
            <div className="grid gap-3 sm:grid-cols-3">
              {CATEGORIES.map((category) => (
                <div key={category}>
                  <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">{category}</h4>
                  <ul className="space-y-2">
                    {NODE_TYPES.filter((type) => CATALOG[type].category === category).map((type) => (
                      <li key={type}>
                        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                          <span className={`size-2 shrink-0 rounded-[2px] ${TONE_CLASSES[CATALOG[type].tone].dot}`} />
                          <Icon icon={CATALOG[type].icon} className="size-3.5 shrink-0" />
                          {CATALOG[type].label}
                        </div>
                        <p className="mt-0.5 text-[12px] leading-snug">{NODE_HELP[type]}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Section>

          <Section icon="lucide:braces" title="Expression">
            <p>
              Parameter teks bisa membaca field dari Item yang sedang diproses dengan <Code>{'{{ json.field }}'}</Code>.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Field bertingkat: <Code>{'{{ json.user.name }}'}</Code>; elemen array: <Code>{'{{ json.tags.0 }}'}</Code>; key
                dengan tanda hubung: <Code>{'{{ json.headers.x-signature }}'}</Code>.
              </li>
              <li>
                Jika seluruh parameter hanya satu Expression, tipe aslinya dipertahankan (angka tetap angka, objek tetap objek).
              </li>
              <li>
                Bukan JavaScript dan bukan <Code>$json</Code>. Expression tidak bisa membaca Item milik Node lain; gabungkan
                dulu dengan Merge atau olah dengan Code.
              </li>
            </ul>
          </Section>

          <Section icon="lucide:ruler" title="Aturan Workflow">
            <ul className="list-disc space-y-1 pl-5">
              <li>Tepat satu Trigger (Manual, Webhook, atau Schedule), tanpa Connection masuk.</li>
              <li>Setiap Node hanya boleh punya satu Connection masuk, kecuali Merge.</li>
              <li>Connection tidak boleh membentuk putaran (cycle). Paling banyak satu Result.</li>
              <li>
                LLM dan Agent dengan output <Code>json</Code> wajib diisi JSON Schema.
              </li>
              <li>
                Node yang tidak menerima Item berstatus <b className="text-ink">skipped</b>, dan status ini menurun ke Node di
                bawahnya.
              </li>
            </ul>
          </Section>

          <Section icon="lucide:user-check" title="Approval, Webhook, dan Schedule">
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Saat sampai di Approval, Execution berstatus <b className="text-ink">waiting</b>. Pilih Setujui/Tolak untuk
                tiap Item di panel atas, lalu klik <b className="text-ink">Kirim keputusan &amp; lanjutkan</b>.
              </li>
              <li>
                Webhook: kirim request ke engine di <Code>/webhook/&lt;id-workflow&gt;</Code>. Item berisi{' '}
                <Code>method</Code>, <Code>headers</Code>, <Code>query</Code>, dan <Code>body</Code>; respons berisi output
                Execution.
              </li>
              <li>
                Schedule: isi cron 5 atau 6 bagian, mis. <Code>0 9 * * 1-5</Code> = 09.00 hari kerja. Jadwal yang terlewat
                saat engine mati tidak disusul.
              </li>
            </ul>
          </Section>

          <Section icon="lucide:key-round" title="Credential (.env Workflow)">
            <p>
              Isi parameter Credential dengan <b className="text-ink">nama key</b>, mis. <Code>OPENAI_API_KEY</Code>. Simpan
              nilainya di <Code>workflows/.env</Code> (untuk dipakai bersama semua Workflow) atau{' '}
              <Code>workflows/&lt;id&gt;.env</Code> (khusus satu Workflow). Perubahan berlaku langsung{' '}
              <b className="text-ink">tanpa restart engine</b> dan terisolasi dari <Code>engine/.env</Code>. Jangan pernah menulis
              API key mentah di dalam Workflow.
            </p>
          </Section>
        </div>
      </div>
    </dialog>
  );
}
