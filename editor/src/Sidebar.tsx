import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@iconify/react';
import { CATALOG, CATEGORIES, NODE_TYPES, TONE_CLASSES, type ExecutionSummary, type NodeType } from './catalog.ts';
import { GuideDialog } from './Guide.tsx';
import { KnowledgeDialog } from './KnowledgeDialog.tsx';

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
  knowledgeCount: number;
  onKnowledgeChanged: () => void;
};

const darkFocus = 'focus-visible:outline-2 focus-visible:outline-pine-100 focus-visible:outline-offset-2';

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
  knowledgeCount,
  onKnowledgeChanged,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [draftId, setDraftId] = useState('');
  const [createError, setCreateError] = useState('');
  const [guideOpen, setGuideOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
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
    if (!id) return setCreateError('Id wajib diisi');
    if (!ID_PATTERN.test(id)) return setCreateError('Hanya huruf, angka, _ dan -');
    // Disk macOS/Windows tidak membedakan huruf besar-kecil: id beda huruf akan menimpa file yang sama.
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
      className={`rail-scroll fixed inset-y-0 left-0 z-30 flex w-[256px] shrink-0 flex-col border-r border-pine-950 bg-pine-900 text-[#ECF2EE] transition-transform duration-200 lg:static lg:translate-x-0 ${
        mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
      }`}
    >
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/12 px-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 items-center justify-center rounded-[5px] bg-pine-800 text-pine-100 ring-1 ring-white/15">
            <Icon icon="lucide:workflow" className="size-4" />
          </span>
          <span className="text-[16px] font-bold tracking-tight text-white">alur-in</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="rounded border border-white/25 px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider text-pine-100">
            INDEX
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup menu kiri"
            className={`rounded p-1 text-pine-100 hover:bg-pine-800 hover:text-white lg:hidden ${darkFocus}`}
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </div>
      </div>

      <div className="rail-scroll flex-1 overflow-y-auto px-3.5 py-4">
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-pine-100">Workflow</h2>
            <button
              type="button"
              onClick={() => {
                setCreating((v) => !v);
                setCreateError('');
              }}
              className={`inline-flex items-center gap-1 rounded border border-white/25 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:border-pine-100 hover:bg-pine-800 ${darkFocus}`}
            >
              <Icon icon={creating ? 'lucide:x' : 'lucide:plus'} className="size-3" />
              {creating ? 'Batal' : 'Baru'}
            </button>
          </div>

          {creating && (
            <form onSubmit={submitCreate} className="mb-3 rounded-[5px] border border-white/20 bg-pine-950/85 p-2.5">
              <label className="block text-[11px] font-medium text-pine-100">
                Id workflow baru
                <input
                  autoFocus
                  value={draftId}
                  onChange={(e) => {
                    setDraftId(e.target.value);
                    setCreateError('');
                  }}
                  placeholder="mis. ringkas-berita"
                  className="mt-1 w-full rounded border border-white/30 bg-pine-900 px-2 py-1 font-mono text-[12px] text-white placeholder:text-pine-100/80 focus:outline-2 focus:outline-pine-100 focus:outline-offset-1"
                />
              </label>
              {createError && <p className="mt-1 text-[11px] text-[#FCA5A5]">{createError}</p>}
              <div className="mt-2 flex justify-end gap-1.5">
                <button
                  type="submit"
                  className={`rounded bg-coral px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-coral-hover ${darkFocus}`}
                >
                  Buat Workflow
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
                    className={`w-full rounded-[5px] px-2.5 py-2 text-left transition-colors ${darkFocus} ${
                      active
                        ? 'bg-pine-800 text-white ring-1 ring-pine-200/40'
                        : 'text-[#ECF2EE] hover:bg-pine-800/55 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium">{w.name ?? w.id}</span>
                      {active && <span className="size-2 shrink-0 rounded-full bg-[#E58C6F]" />}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-pine-200">{w.id}</div>
                  </button>
                </li>
              );
            })}
            {workflows.length === 0 && (
              <li className="rounded border border-dashed border-white/20 px-2.5 py-2 text-[12px] text-pine-100">
                {workflowsFailed ? 'Gagal memuat daftar Workflow. Engine tidak terjangkau.' : 'Belum ada Workflow tersimpan.'}
              </li>
            )}
          </ul>
        </section>

        {workflowId && (
          <>
            <section className="mt-6 border-t border-white/12 pt-4">
              <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-pine-100">
                Tambah Node
              </h2>
              {CATEGORIES.map((category) => (
              <div key={category} className="mb-2.5 last:mb-0">
              <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-pine-200">{category}</h3>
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
                      title={spec.label}
                      className={`flex items-center gap-1.5 rounded-[5px] border border-white/16 bg-white/[0.07] px-2 py-1.5 text-left text-[12px] font-medium text-[#ECF2EE] transition-colors hover:border-pine-200/60 hover:bg-white/[0.14] ${darkFocus}`}
                    >
                      <span className={`size-2 shrink-0 rounded-[2px] ${tone.dot}`} />
                      <Icon icon={spec.icon} className="size-3.5 shrink-0 text-pine-100" />
                      <span className="truncate">{spec.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
              </div>
              ))}
            </section>

            <section className="mt-6 border-t border-white/12 pt-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-pine-100">
                  Riwayat Execution
                </h2>
                <div className="flex items-center gap-1.5">
                  {clearableCount > 0 && !confirmClear && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(true);
                        setConfirmDeleteExecId(null);
                      }}
                      title="Hapus semua riwayat selesai (success/failed)"
                      className={`rounded border border-white/25 px-1.5 py-0.5 text-[10px] font-semibold text-pine-100 transition-colors hover:border-[#FCA5A5]/60 hover:bg-pine-800 hover:text-white ${darkFocus}`}
                    >
                      Bersihkan
                    </button>
                  )}
                  <Icon icon="lucide:clock" className="size-3.5 text-pine-200" />
                </div>
              </div>
              {confirmClear && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-[5px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2.5 py-1.5 text-[11px]">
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
                      className={`rounded px-1.5 py-0.5 text-pine-100 hover:bg-pine-800 ${darkFocus}`}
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
                          className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-left font-mono text-[11px] tabular-nums transition-colors ${darkFocus} ${
                            active
                              ? 'bg-pine-800 text-white ring-1 ring-pine-200/40'
                              : 'text-[#ECF2EE] hover:bg-pine-800/55 hover:text-white'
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
                                  ? 'text-[#86EFAC]'
                                  : e.status === 'failed'
                                    ? 'text-[#FCA5A5]'
                                    : e.status === 'waiting'
                                      ? 'text-[#5EEAD4]'
                                      : 'animate-spin text-pine-100'
                              }`}
                            />
                            <span className="truncate">{new Date(e.startedAt).toLocaleTimeString('id-ID')}</span>
                          </span>
                          <span
                            className={`shrink-0 text-[10px] font-semibold ${
                              e.status === 'success'
                                ? 'text-[#86EFAC]'
                                : e.status === 'failed'
                                  ? 'text-[#FCA5A5]'
                                  : e.status === 'waiting'
                                    ? 'text-[#5EEAD4]'
                                    : 'text-pine-100'
                            }`}
                          >
                            {e.status}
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
                            className={`shrink-0 rounded p-1 text-pine-200 opacity-75 transition-colors hover:bg-pine-800 hover:text-[#FCA5A5] hover:opacity-100 disabled:opacity-40 ${darkFocus}`}
                          >
                            <Icon icon="lucide:trash" className="size-3.5" />
                          </button>
                        )}
                      </div>
                      {confirmingWait && (
                        <div className="flex items-center justify-between gap-2 rounded-[5px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2 py-1 text-[11px]">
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
                              className={`rounded px-1.5 py-0.5 text-pine-100 hover:bg-pine-800 ${darkFocus}`}
                            >
                              Batal
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
                {executions.length === 0 && (
                  <li className="px-1 py-1 text-[12px] text-pine-100/85">Belum ada Execution.</li>
                )}
              </ul>
            </section>
          </>
        )}
      </div>

      <div className="shrink-0 space-y-2 border-t border-white/12 px-3.5 py-3">
        <button
          type="button"
          onClick={() => setKnowledgeOpen(true)}
          aria-haspopup="dialog"
          className={`flex w-full items-center justify-between rounded-[5px] border border-white/25 px-2.5 py-1.5 text-[12px] font-semibold text-white transition-colors hover:border-pine-100 hover:bg-pine-800 ${darkFocus}`}
        >
          <span className="inline-flex items-center gap-2">
            <Icon icon="lucide:database" className="size-3.5" />
            Knowledge
          </span>
          <span className="rounded bg-white/15 px-1.5 font-mono text-[10px] tabular-nums">{knowledgeCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          aria-haspopup="dialog"
          className={`flex w-full items-center justify-center gap-2 rounded-[5px] border border-white/25 px-2.5 py-1.5 text-[12px] font-semibold text-white transition-colors hover:border-pine-100 hover:bg-pine-800 ${darkFocus}`}
        >
          <Icon icon="lucide:book-open" className="size-3.5" />
          Panduan
        </button>
      </div>
      <KnowledgeDialog open={knowledgeOpen} onClose={() => setKnowledgeOpen(false)} onChanged={onKnowledgeChanged} />
      <GuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />
    </aside>
  );
}
