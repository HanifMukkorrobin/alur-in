import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@iconify/react';
import {
  CATALOG,
  CATEGORIES,
  CATEGORY_META,
  NODE_TYPES,
  TONE_CLASSES,
  type ExecutionSummary,
  type NodeType,
} from './catalog.ts';

const ID_PATTERN = /^[\w-]+$/;

type Props = {
  workflows: { id: string; name: string | null }[];
  workflowsFailed: boolean;
  workflowId: string | null;
  executions: ExecutionSummary[];
  activeExecId: string | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenWorkflow: (id: string) => void;
  onCreateWorkflow: (id: string) => void;
  onAddNode: (type: NodeType) => void;
  onOpenExecution: (id: string) => void;
  onDeleteExecution: (id: string) => Promise<void>;
  onClearExecutions: () => Promise<void>;
};

const darkFocus = 'focus-visible:outline-2 focus-visible:outline-pine-200 focus-visible:outline-offset-2';

const statusText = (s: ExecutionSummary['status']) =>
  s === 'success' ? 'Selesai' : s === 'failed' ? 'Gagal' : s === 'waiting' ? 'Persetujuan' : 'Berjalan';

export function Sidebar({
  workflows,
  workflowsFailed,
  workflowId,
  executions,
  activeExecId,
  mobileOpen,
  onCloseMobile,
  onOpenWorkflow,
  onCreateWorkflow,
  onAddNode,
  onOpenExecution,
  onDeleteExecution,
  onClearExecutions,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [draftId, setDraftId] = useState('');
  const [createError, setCreateError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmDeleteExecId, setConfirmDeleteExecId] = useState<string | null>(null);
  const [deletingExecId, setDeletingExecId] = useState<string | null>(null);

  useEffect(() => {
    setConfirmClear(false);
    setConfirmDeleteExecId(null);
  }, [workflowId]);

  const clearableCount = executions.filter((e) => e.status === 'success' || e.status === 'failed').length;

  const submitCreate = (e: FormEvent) => {
    e.preventDefault();
    const id = draftId.trim();
    if (!id) return setCreateError('ID workflow wajib diisi');
    if (!ID_PATTERN.test(id)) return setCreateError('Gunakan huruf, angka, _ atau -');
    const existing = workflows.find((w) => w.id.toLowerCase() === id.toLowerCase());
    if (existing) return setCreateError(`Workflow "${existing.id}" sudah ada`);
    onCreateWorkflow(id);
    setDraftId('');
    setCreateError('');
    setCreating(false);
  };

  return (
    <aside
      aria-label="Navigasi Workflow"
      className={`rail-scroll fixed inset-y-0 left-0 z-30 flex w-[264px] shrink-0 flex-col border-r border-pine-950 bg-pine-900 text-[#F1F5F9] transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
        mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
      }`}
    >
      <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-white/10 px-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-[10px] bg-transit text-white shadow-xs">
            <Icon icon="lucide:route" className="size-4" />
          </span>
          <div>
            <span className="block text-[16px] font-extrabold leading-tight tracking-tight text-white">alur-in</span>
            <span className="block text-[11px] font-medium text-[#94A3B8]">Peta Alur Otomatis</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup menu kiri"
          className={`rounded-[8px] p-1.5 text-pine-100 hover:bg-pine-800 hover:text-white lg:hidden ${darkFocus}`}
        >
          <Icon icon="lucide:x" className="size-4" />
        </button>
      </div>

      <div className="rail-scroll flex-1 overflow-y-auto px-3 py-3.5">
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[12px] font-bold text-white">Daftar Alur Kerja</h2>
            <button
              type="button"
              onClick={() => {
                setCreating((v) => !v);
                setCreateError('');
              }}
              className={`inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-white transition-all hover:bg-white/20 active:scale-[0.97] ${darkFocus}`}
            >
              <Icon icon={creating ? 'lucide:x' : 'lucide:plus'} className="size-3" />
              {creating ? 'Batal' : 'Buat Baru'}
            </button>
          </div>

          {creating && (
            <form onSubmit={submitCreate} className="animate-panel-enter mb-2.5 rounded-[10px] border border-white/15 bg-pine-800/90 p-2.5">
              <label className="block text-[11px] font-semibold text-pine-100">
                Nama singkat (ID alur)
                <input
                  autoFocus
                  value={draftId}
                  onChange={(e) => {
                    setDraftId(e.target.value);
                    setCreateError('');
                  }}
                  placeholder="mis. balas-tiket"
                  className="mt-1 w-full rounded-[8px] border border-white/25 bg-pine-900 px-2.5 py-1.5 font-mono text-[12px] text-white placeholder:text-[#94A3B8] focus:outline-2 focus:outline-pine-200 focus:outline-offset-1"
                />
              </label>
              {createError && <p className="mt-1 text-[11px] font-medium text-[#FCA5A5]">{createError}</p>}
              <div className="mt-2 flex justify-end">
                <button
                  type="submit"
                  className={`rounded-[8px] bg-transit px-3 py-1 text-[11px] font-bold text-white transition-all hover:bg-transit-hover active:scale-[0.97] ${darkFocus}`}
                >
                  Mulai Buat Alur
                </button>
              </div>
            </form>
          )}

          <ul className="space-y-1">
            {workflows.map((w) => {
              const active = w.id === workflowId;
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenWorkflow(w.id);
                      onCloseMobile();
                    }}
                    className={`w-full rounded-[9px] px-2.5 py-1.5 text-left transition-all active:scale-[0.99] ${darkFocus} ${
                      active
                        ? 'bg-transit text-white shadow-sm ring-1 ring-white/25'
                        : 'text-[#E2E8F0] hover:bg-pine-800 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-bold">{w.name ?? w.id}</span>
                      {active && <span className="size-2 shrink-0 rounded-full bg-white" />}
                    </div>
                    <div className={`truncate font-mono text-[10px] ${active ? 'text-[#E0F2FE]' : 'text-[#94A3B8]'}`}>{w.id}</div>
                  </button>
                </li>
              );
            })}
            {workflows.length === 0 && (
              <li className="rounded-[9px] border border-dashed border-white/20 px-2.5 py-2 text-[12px] text-[#CBD5E1]">
                {workflowsFailed ? 'Gagal memuat daftar Workflow. Pastikan server engine aktif.' : 'Belum ada alur tersimpan. Klik "Buat Baru".'}
              </li>
            )}
          </ul>
        </section>

        {workflowId && (
          <>
            <section className="mt-4 border-t border-white/10 pt-3.5">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-[12px] font-bold text-white">Tambah Langkah</h2>
                <span className="text-[10px] text-[#94A3B8]">Klik untuk tambah</span>
              </div>
              {CATEGORIES.map((category) => (
                <div key={category} className="mb-2.5 last:mb-0">
                  <h3 className="mb-1 text-[10px] font-bold text-[#94A3B8]">{CATEGORY_META[category].title}</h3>
                  <div className="grid grid-cols-2 gap-1.5">
                    {NODE_TYPES.filter((type) => CATALOG[type].category === category).map((type) => {
                      const spec = CATALOG[type];
                      const tone = TONE_CLASSES[spec.tone];
                      return (
                        <button
                          key={type}
                          type="button"
                          onClick={() => {
                            onAddNode(type);
                            onCloseMobile();
                          }}
                          title={`${spec.friendlyLabel} (${spec.label}) — ${spec.plainHint}`}
                          className={`group flex items-center gap-1.5 rounded-[8px] border border-white/10 bg-pine-800/80 px-2 py-1.5 text-left transition-all hover:border-white/25 hover:bg-pine-800 active:scale-[0.97] ${darkFocus}`}
                        >
                          <span className={`flex size-5 shrink-0 items-center justify-center rounded-[6px] ${tone.header}`}>
                            <Icon icon={spec.icon} className="size-3" />
                          </span>
                          <span className="min-w-0 truncate text-[11px] font-bold text-white">{spec.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>

            <section className="mt-4 border-t border-white/10 pt-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-[12px] font-bold text-white">Riwayat Jalan</h2>
                <div className="flex items-center gap-1.5">
                  {clearableCount > 0 && !confirmClear && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(true);
                        setConfirmDeleteExecId(null);
                      }}
                      title="Hapus semua riwayat selesai (success/failed)"
                      className={`rounded-full border border-white/20 px-2 py-0.5 text-[10px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#FCA5A5]/60 hover:bg-pine-800 hover:text-white ${darkFocus}`}
                    >
                      Bersihkan
                    </button>
                  )}
                  <Icon icon="lucide:clock" className="size-3.5 text-[#94A3B8]" />
                </div>
              </div>
              {confirmClear && (
                <div className="animate-panel-enter mb-2 flex items-center justify-between gap-2 rounded-[8px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2.5 py-1.5 text-[11px]">
                  <span className="text-[#FECACA]">Hapus {clearableCount} riwayat?</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={clearing}
                      onClick={async () => {
                        setClearing(true);
                        try {
                          await onClearExecutions();
                          setConfirmClear(false);
                        } finally {
                          setClearing(false);
                        }
                      }}
                      className={`rounded bg-fail px-2 py-0.5 font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 ${darkFocus}`}
                    >
                      {clearing ? '…' : 'Hapus'}
                    </button>
                    <button
                      type="button"
                      disabled={clearing}
                      onClick={() => setConfirmClear(false)}
                      className={`rounded px-1.5 py-0.5 text-[#CBD5E1] hover:bg-pine-800 ${darkFocus}`}
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
              <ul className="space-y-1">
                {executions.map((e) => {
                  const active = e.id === activeExecId;
                  const confirmingWait = confirmDeleteExecId === e.id;
                  const deleting = deletingExecId === e.id;
                  return (
                    <li key={e.id} className="space-y-1">
                      <div className="group flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onOpenExecution(e.id);
                            onCloseMobile();
                          }}
                          className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[11px] tabular-nums transition-all active:scale-[0.99] ${darkFocus} ${
                            active
                              ? 'bg-transit text-white ring-1 ring-white/25'
                              : 'bg-pine-800/40 text-[#E2E8F0] hover:bg-pine-800 hover:text-white'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <Icon
                              icon={
                                e.status === 'success'
                                  ? 'lucide:circle-check'
                                  : e.status === 'failed'
                                    ? 'lucide:circle-x'
                                    : e.status === 'waiting'
                                      ? 'lucide:user-check'
                                      : 'lucide:loader-circle'
                              }
                              className={`size-3.5 shrink-0 ${
                                e.status === 'success'
                                  ? 'text-[#4ADE80]'
                                  : e.status === 'failed'
                                    ? 'text-[#FCA5A5]'
                                    : e.status === 'waiting'
                                      ? 'text-[#5EEAD4]'
                                      : 'animate-spin text-pine-100'
                              }`}
                            />
                            <span className="truncate font-mono">{new Date(e.startedAt).toLocaleTimeString('id-ID')}</span>
                          </span>
                          <span
                            className={`shrink-0 font-semibold ${
                              active
                                ? 'text-white'
                                : e.status === 'success'
                                  ? 'text-[#86EFAC]'
                                  : e.status === 'failed'
                                    ? 'text-[#FCA5A5]'
                                    : e.status === 'waiting'
                                      ? 'text-[#5EEAD4]'
                                      : 'text-pine-100'
                            }`}
                          >
                            {statusText(e.status)}
                          </span>
                        </button>
                        {e.status !== 'running' && (
                          <button
                            type="button"
                            disabled={deleting}
                            aria-label={`Hapus execution ${e.id}`}
                            title="Hapus riwayat execution"
                            onClick={async () => {
                              if (e.status === 'waiting') {
                                setConfirmDeleteExecId(confirmingWait ? null : e.id);
                                return;
                              }
                              setDeletingExecId(e.id);
                              try {
                                await onDeleteExecution(e.id);
                              } finally {
                                setDeletingExecId(null);
                              }
                            }}
                            className={`shrink-0 rounded-[8px] p-1 text-[#94A3B8] opacity-75 transition-colors hover:bg-pine-800 hover:text-[#FCA5A5] hover:opacity-100 disabled:opacity-40 ${darkFocus}`}
                          >
                            <Icon icon="lucide:trash" className="size-3.5" />
                          </button>
                        )}
                      </div>
                      {confirmingWait && (
                        <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2 py-1 text-[11px]">
                          <span className="text-[#FECACA]">Hapus waiting?</span>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={async () => {
                                setDeletingExecId(e.id);
                                try {
                                  await onDeleteExecution(e.id);
                                  setConfirmDeleteExecId(null);
                                } finally {
                                  setDeletingExecId(null);
                                }
                              }}
                              className={`rounded bg-fail px-2 py-0.5 font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 ${darkFocus}`}
                            >
                              {deleting ? '…' : 'Hapus'}
                            </button>
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => setConfirmDeleteExecId(null)}
                              className={`rounded px-1.5 py-0.5 text-[#CBD5E1] hover:bg-pine-800 ${darkFocus}`}
                            >
                              Batal
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
                {executions.length === 0 && <li className="px-1 py-1 text-[12px] text-[#94A3B8]">Belum pernah dijalankan.</li>}
              </ul>
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
