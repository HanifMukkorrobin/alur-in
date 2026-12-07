import { useEffect, useId, useState, type Dispatch, type SetStateAction } from 'react';
import { Icon } from '@iconify/react';
import type { Edge } from '@xyflow/react';
import {
  CATALOG,
  TONE_CLASSES,
  type CredentialInfo,
  type Decision,
  type Execution,
  type Field,
  type Item,
  type KnowledgeCollectionSummary,
  type NodeRun,
  type RunField,
  type ToolCall,
  type ValidationError,
} from './catalog.ts';
import type { FlowNode } from './AlurNode.tsx';

type Props = {
  workflowId: string;
  workflows: { id: string; name: string | null }[];
  collections: KnowledgeCollectionSummary[];
  node: FlowNode | null;
  nodes: FlowNode[];
  setNodes: Dispatch<SetStateAction<FlowNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  setSelectedId: (id: string | null) => void;
  onFocusNode: (id: string) => void;
  onOpenExecution: (id: string) => void;
  errors: ValidationError[];
  exec: Execution | null;
  credentials: CredentialInfo[];
  runInput: string;
  setRunInput: (v: string) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  /** Kirim keputusan Approval untuk Execution yang sedang `waiting`. */
  onDecide: (d: Decision) => Promise<void>;
  /** Hapus Execution yang sedang dilihat. */
  onDeleteExecution?: (id: string) => Promise<void>;
};

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={label}
      className="inline-flex items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 font-sans text-[11px] font-medium text-ink-muted hover:border-pine-700 hover:text-ink"
    >
      <Icon icon={copied ? 'lucide:check' : 'lucide:copy'} className="size-3" />
      {copied ? 'Disalin' : 'Salin'}
    </button>
  );
}

function Items({ label, items }: { label: string; items: Item[] }) {
  const formatted = JSON.stringify(items, null, 2);
  return (
    <details open={items.length <= 3} className="group rounded-[5px] border border-border bg-surface-subtle">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[12px] font-semibold text-ink">
        <span className="flex items-center gap-1.5">
          <Icon icon="lucide:chevron-down" className="size-3.5 text-ink-muted transition-transform -rotate-90 group-open:rotate-0" />
          <span>{label}</span>
        </span>
        <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-muted tabular-nums">
          {items.length} item
        </span>
      </summary>
      <div className="border-t border-border bg-surface p-2">
        <div className="mb-1.5 flex justify-end">
          <CopyButton value={formatted} label={`Salin JSON ${label}`} />
        </div>
        <pre className="max-h-60 overflow-auto rounded bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink">
          {formatted}
        </pre>
      </div>
    </details>
  );
}

function ErrorList({
  title,
  errors,
  onFocusNode,
}: {
  title?: string;
  errors: ValidationError[];
  onFocusNode?: (id: string) => void;
}) {
  if (errors.length === 0) return null;
  return (
    <div className="rounded-[5px] border border-fail/35 bg-[#FEF2F2] p-3">
      <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-fail">
        <Icon icon="lucide:circle-exclamation-point" className="size-4 shrink-0" />
        <span>
          {title ?? 'Error Validasi'} ({errors.length})
        </span>
      </div>
      <ul className="space-y-1.5 text-[12px] text-[#991B1B]">
        {errors.map((e, i) => (
          <li key={i} className="flex items-start justify-between gap-2">
            <span className="leading-snug">{e.message}</span>
            {e.node && onFocusNode && (
              <button
                type="button"
                onClick={() => onFocusNode(e.node!)}
                title={`Fokus ke node ${e.node}`}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-fail/35 bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-fail hover:bg-[#FEE2E2]"
              >
                <Icon icon="lucide:crosshair" className="size-3" />
                {e.node}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatusBadge({ status }: { status: 'running' | 'success' | 'failed' | 'skipped' | 'waiting' }) {
  const styles = {
    waiting: 'bg-[#CCFBF1] text-[#115E59] border-[#99F6E4]',
    success: 'bg-[#DCFCE7] text-[#166534] border-[#BBF7D0]',
    failed: 'bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]',
    skipped: 'bg-[#E2E8F0] text-[#334155] border-[#CBD5E1]',
    running: 'bg-[#FFEDD5] text-[#9A3412] border-[#FED7AA]',
  }[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${styles}`}>
      {status === 'running' && <Icon icon="lucide:loader-circle" className="size-3 animate-spin" />}
      {status}
    </span>
  );
}

/** Form Prompt dari `fields` Manual Trigger. Nilainya langsung ditulis ke JSON input run. */
function RunForm({ fields, runInput, setRunInput }: { fields: RunField[]; runInput: string; setRunInput: (v: string) => void }) {
  let parsed: Record<string, unknown> = {};
  try {
    const p = JSON.parse(runInput || '{}');
    if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p;
  } catch {
    // JSON lama tidak valid: mulai dari form kosong.
  }
  // Hanya field yang dideklarasikan; sisa JSON input lama tidak ikut terkirim.
  const values = Object.fromEntries(fields.map((f) => [f.name, parsed[f.name] ?? '']));
  const normalized = JSON.stringify(values, null, 2);
  // Samakan JSON yang dikirim Jalankan dengan isi form.
  useEffect(() => {
    if (normalized !== runInput) setRunInput(normalized);
  }, [normalized, runInput, setRunInput]);
  const set = (name: string, v: string) => setRunInput(JSON.stringify({ ...values, [name]: v }, null, 2));
  const inputClass =
    'mt-1 w-full rounded-[5px] border border-border-strong bg-surface-subtle px-2.5 py-1.5 text-[13px] text-ink focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30';
  return (
    <div className="space-y-3">
      {fields.map((f) => (
        <label key={f.name} className="block">
          <span className="text-[12px] font-semibold text-ink">{f.label || f.name}</span>
          {f.kind === 'textarea' ? (
            <textarea rows={5} value={String(values[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} className={inputClass} />
          ) : (
            <input value={String(values[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} className={inputClass} />
          )}
        </label>
      ))}
      <small className="block text-[11px] text-ink-muted">Form dari parameter Manual Trigger; hasilnya 1 Item.</small>
    </div>
  );
}

/** Keputusan per Item untuk Approval Node yang sedang `waiting`. */
function ApprovalForm({ run, onDecide }: { run: NodeRun; onDecide: (d: Decision) => Promise<void> }) {
  const [choice, setChoice] = useState<('approved' | 'rejected' | null)[]>(() => run.input.map(() => null));
  const [sending, setSending] = useState(false);
  const pick = (i: number, v: 'approved' | 'rejected') => setChoice((c) => c.map((x, j) => (j === i ? v : x)));
  const ready = choice.every(Boolean);
  const submit = async () => {
    setSending(true);
    try {
      await onDecide({
        approved: choice.flatMap((c, i) => (c === 'approved' ? [i] : [])),
        rejected: choice.flatMap((c, i) => (c === 'rejected' ? [i] : [])),
      });
    } finally {
      setSending(false);
    }
  };
  const toggle = (active: boolean, tone: 'ok' | 'fail') =>
    `inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-[11px] font-semibold transition-colors ${
      active
        ? tone === 'ok'
          ? 'border-ok bg-ok text-white'
          : 'border-fail bg-fail text-white'
        : 'border-border-strong bg-surface text-ink hover:border-pine-700'
    }`;

  return (
    <div className="space-y-3 rounded-[6px] border border-[#99F6E4] bg-[#F0FDFA] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-[#115E59]">Menunggu keputusan · {run.input.length} Item</span>
        <div className="flex gap-1">
          <button type="button" onClick={() => setChoice(run.input.map(() => 'approved'))} className={toggle(false, 'ok')}>
            Setujui semua
          </button>
          <button type="button" onClick={() => setChoice(run.input.map(() => 'rejected'))} className={toggle(false, 'fail')}>
            Tolak semua
          </button>
        </div>
      </div>
      <ul className="space-y-2">
        {run.input.map((item, i) => (
          <li key={i} className="rounded-[5px] border border-border bg-surface p-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold text-ink-muted">Item {i}</span>
              <div className="flex shrink-0 gap-1">
                <button type="button" onClick={() => pick(i, 'approved')} className={toggle(choice[i] === 'approved', 'ok')} aria-pressed={choice[i] === 'approved'}>
                  <Icon icon="lucide:check" className="size-3" /> Setujui
                </button>
                <button type="button" onClick={() => pick(i, 'rejected')} className={toggle(choice[i] === 'rejected', 'fail')} aria-pressed={choice[i] === 'rejected'}>
                  <Icon icon="lucide:x" className="size-3" /> Tolak
                </button>
              </div>
            </div>
            {run.meta?.messages?.[i] && <p className="mt-1.5 text-[13px] text-ink">{run.meta.messages[i]}</p>}
            <pre className="mt-1.5 max-h-32 overflow-auto rounded bg-canvas p-2 font-mono text-[11px] text-ink">{JSON.stringify(item, null, 2)}</pre>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={submit}
        disabled={!ready || sending}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
      >
        <Icon icon={sending ? 'lucide:loader-circle' : 'lucide:send'} className={`size-3.5 ${sending ? 'animate-spin' : ''}`} />
        {ready ? 'Kirim keputusan & lanjutkan' : `Putuskan semua Item (${choice.filter(Boolean).length}/${run.input.length})`}
      </button>
    </div>
  );
}

/** Panggilan Tool milik Agent Node, dicatat engine per Item. */
function ToolCalls({ calls, onOpenExecution }: { calls: ToolCall[]; onOpenExecution: (id: string) => void }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[12px] font-semibold text-ink">Panggilan Tool ({calls.length})</div>
      {calls.length === 0 && <p className="text-[12px] text-ink-muted">Model menjawab tanpa memanggil Tool.</p>}
      {calls.map((c, i) => (
        <details key={i} className="rounded-[5px] border border-border bg-surface-subtle">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 font-mono text-[11px]">
            <span className="truncate text-ink">
              Item {c.item} · {c.name}
            </span>
            <span className={c.status >= 200 && c.status < 400 ? 'text-ok' : 'text-fail'}>{c.status || 'error'}</span>
          </summary>
          {c.childExecutionId && (
            <div className="flex items-center justify-between border-t border-border bg-surface px-2.5 py-1.5 text-[11px]">
              <span className="font-mono text-ink-muted truncate">Execution anak: {c.childExecutionId}</span>
              <button
                type="button"
                onClick={() => onOpenExecution(c.childExecutionId!)}
                className="shrink-0 rounded border border-border-strong bg-canvas px-2 py-0.5 font-semibold text-ink hover:border-pine-700"
              >
                Buka
              </button>
            </div>
          )}
          <pre className="max-h-48 overflow-auto border-t border-border bg-surface p-2 font-mono text-[11px] text-ink">
            {JSON.stringify({ args: c.args, response: c.response }, null, 2)}
          </pre>
        </details>
      ))}
    </div>
  );
}

/** Field params. Nilai teks di-commit saat blur supaya JSON setengah jadi tidak langsung diparse. */
function ParamField({
  field,
  value,
  workflowId,
  workflows,
  collections,
  credentials,
  onChange,
}: {
  field: Field;
  value: unknown;
  workflowId: string;
  workflows: { id: string; name: string | null }[];
  collections: KnowledgeCollectionSummary[];
  credentials: CredentialInfo[];
  onChange: (v: unknown) => void;
}) {
  const listId = useId();
  const initial = value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(initial);
  }, [initial, focused]);

  const commit = (raw: string) => {
    if (raw === '' && field.optional) return onChange(undefined);
    if (field.kind === 'number') {
      const trimmed = raw.trim();
      if (trimmed === '' && field.optional) return onChange(undefined);
      const n = Number(trimmed);
      return onChange(trimmed !== '' && Number.isFinite(n) ? n : raw);
    }
    if (field.kind !== 'json') return onChange(raw);
    try {
      onChange(JSON.parse(raw));
    } catch {
      onChange(raw);
    }
  };

  let invalidJson = false;
  if (field.kind === 'json' && field.strictJson && text.trim() !== '') {
    try {
      JSON.parse(text);
    } catch {
      invalidJson = true;
    }
  }

  const inputClass =
    'mt-1 w-full rounded-[5px] border border-border-strong bg-surface-subtle px-2.5 py-1.5 text-[13px] text-ink transition-colors focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30';

  const credentialHint =
    field.kind === 'credential'
      ? credentials.length > 0
        ? `Tersedia (${credentials.length}): ${credentials.map((c) => (c.scope === 'workflow' ? `${c.name}*` : c.name)).join(', ')}`
        : `Simpan key di workflows/${workflowId}.env atau workflows/.env (tanpa restart engine)`
      : undefined;

  return (
    <label className="block">
      <span className="text-[12px] font-semibold text-ink">{field.label}</span>
      {field.kind === 'select' ? (
        <select value={String(value ?? '')} onChange={(e) => commit(e.target.value)} className={inputClass}>
          {field.options!.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : field.kind === 'workflow' ? (
        <select value={String(value ?? '')} onChange={(e) => commit(e.target.value)} className={`${inputClass} font-mono text-[12px]`}>
          <option value="">— Pilih Workflow —</option>
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name ? `${w.id} — ${w.name}` : w.id}
              {w.id === workflowId ? ' (workflow ini)' : ''}
            </option>
          ))}
        </select>
      ) : field.kind === 'collection' ? (
        <>
          <input
            list={listId}
            value={text}
            onFocus={() => setFocused(true)}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              setFocused(false);
              commit(text);
            }}
            placeholder="pilih atau tulis id koleksi"
            className={`${inputClass} font-mono text-[12px]`}
          />
          <datalist id={listId}>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.hasEmbedding ? 'Hybrid' : 'FTS5'})
              </option>
            ))}
          </datalist>
        </>
      ) : field.kind === 'number' ? (
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={1}
          value={text}
          onFocus={() => setFocused(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            setFocused(false);
            commit(text);
          }}
          className={`${inputClass} font-mono text-[12px]`}
        />
      ) : field.kind === 'credential' ? (
        <>
          <input
            list={listId}
            value={text}
            onFocus={() => setFocused(true)}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              setFocused(false);
              commit(text);
            }}
            placeholder="mis. OPENAI_API_KEY"
            className={`${inputClass} font-mono text-[12px]`}
          />
          <datalist id={listId}>
            {credentials.map((c) => (
              <option key={c.name} value={c.name}>
                {c.scope === 'workflow' ? `khusus ${workflowId}.env` : 'bersama (workflows/.env)'}
              </option>
            ))}
          </datalist>
        </>
      ) : field.kind === 'text' ? (
        <input
          value={text}
          onFocus={() => setFocused(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            setFocused(false);
            commit(text);
          }}
          className={`${inputClass} font-mono text-[12px]`}
        />
      ) : (
        <textarea
          rows={field.kind === 'code' ? 9 : 4}
          value={text}
          onFocus={() => setFocused(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            setFocused(false);
            commit(text);
          }}
          className={`${inputClass} ${field.kind === 'code' || field.kind === 'json' ? 'font-mono text-[12px]' : ''}`}
        />
      )}
      {invalidJson && <small className="mt-1 block text-[11px] font-medium text-fail">Format JSON belum valid.</small>}
      {credentialHint && <small className="mt-1 block font-mono text-[11px] text-ink-muted">{credentialHint}</small>}
      {field.hint && <small className="mt-1 block text-[11px] text-ink-muted">{field.hint}</small>}
    </label>
  );
}

export function Panel({
  workflowId,
  workflows,
  collections,
  node,
  nodes,
  setNodes,
  setEdges,
  setSelectedId,
  onFocusNode,
  onOpenExecution,
  errors,
  exec,
  credentials,
  runInput,
  setRunInput,
  mobileOpen,
  onCloseMobile,
  onDecide,
  onDeleteExecution,
}: Props) {
  const [idDraft, setIdDraft] = useState<{ for: string; value: string } | null>(null);
  const [renameError, setRenameError] = useState('');
  const [nodeTab, setNodeTab] = useState<'params' | 'items'>('params');
  const [wfTab, setWfTab] = useState<'input' | 'output'>('input');
  const [confirmDeleteExecId, setConfirmDeleteExecId] = useState<string | null>(null);
  const [deletingExec, setDeletingExec] = useState(false);

  let jsonError = '';
  try {
    JSON.parse(runInput || '{}');
  } catch {
    jsonError = 'Format JSON belum valid.';
  }

  const runFields = (() => {
    const trigger = nodes.find((n) => n.data.type === 'manualTrigger');
    const f = trigger?.data.params.fields;
    return Array.isArray(f) ? (f as RunField[]).filter((x) => x && typeof x.name === 'string' && x.name.trim() !== '') : [];
  })();
  const waitingAt = exec?.status === 'waiting' ? Object.keys(exec.nodes).find((id) => exec.nodes[id].status === 'waiting') : undefined;

  const shellClass = `fixed inset-y-0 right-0 z-30 flex w-[372px] max-w-[92vw] shrink-0 flex-col border-l border-border bg-surface transition-transform duration-200 lg:static lg:translate-x-0 ${
    mobileOpen ? 'translate-x-0 shadow-2xl' : 'translate-x-full'
  }`;

  if (!node) {
    return (
      <aside aria-label="Panel Workflow dan Execution" className={shellClass}>
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-bold text-ink">Inspektor Workflow</h2>
            {exec && <StatusBadge status={exec.status} />}
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup panel kanan"
            className="rounded p-1 text-ink-muted hover:bg-canvas hover:text-ink lg:hidden"
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </div>

        <div className="border-b border-border px-4 py-2.5">
          <div className="grid grid-cols-2 gap-1 rounded-[5px] bg-canvas p-1">
            <button
              type="button"
              onClick={() => setWfTab('input')}
              className={`flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors ${
                wfTab === 'input' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon icon="lucide:sliders-horizontal" className="size-3.5" />
              Input Run
            </button>
            <button
              type="button"
              onClick={() => setWfTab('output')}
              className={`flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors ${
                wfTab === 'output' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon icon="lucide:database" className="size-3.5" />
              Hasil Execution
              {exec && (
                <span className="rounded bg-canvas px-1.5 font-mono text-[10px] tabular-nums text-ink-muted">
                  {exec.output.length}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <ErrorList errors={errors} onFocusNode={onFocusNode} />

          {exec?.parentExecutionId && (
            <div className="flex items-center justify-between gap-2 rounded-[5px] border border-border bg-surface-subtle px-3 py-2 text-[12px] text-ink">
              <span className="truncate">
                Dipanggil oleh Execution <code className="font-mono font-semibold">{exec.parentExecutionId.slice(0, 8)}</code>
              </span>
              <button
                type="button"
                onClick={() => onOpenExecution(exec.parentExecutionId!)}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-border-strong bg-surface px-2 py-0.5 font-semibold hover:border-pine-700"
              >
                Buka Induk
              </button>
            </div>
          )}

          {waitingAt && (() => {
            const waitNodeDef = exec?.workflow.nodes.find((n) => n.id === waitingAt);
            const waitChildId = exec?.nodes[waitingAt]?.meta?.waitingChildExecutionId;
            if (waitNodeDef?.type === 'executeWorkflow' && waitChildId) {
              return (
                <div className="flex items-center justify-between gap-2 rounded-[5px] border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2.5 text-[12px] text-[#115E59]">
                  <span>
                    Menunggu Approval di Sub-Workflow pada <code className="font-mono font-semibold">{waitingAt}</code>.
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenExecution(waitChildId)}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-[#0D9488]/40 bg-white px-2 py-0.5 font-semibold hover:bg-[#CCFBF1]"
                  >
                    <Icon icon="lucide:user-check" className="size-3" /> Buka Approval di Sub-Workflow
                  </button>
                </div>
              );
            }
            return (
              <div className="flex items-center justify-between gap-2 rounded-[5px] border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2.5 text-[12px] text-[#115E59]">
                <span>
                  Execution menunggu keputusan di <code className="font-mono font-semibold">{waitingAt}</code>.
                </span>
                <button
                  type="button"
                  onClick={() => onFocusNode(waitingAt)}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-[#0D9488]/40 bg-white px-2 py-0.5 font-semibold hover:bg-[#CCFBF1]"
                >
                  <Icon icon="lucide:user-check" className="size-3" /> Putuskan
                </button>
              </div>
            );
          })()}

          {wfTab === 'input' ? (
            <>
              {runFields.length > 0 ? (
                <RunForm fields={runFields} runInput={runInput} setRunInput={setRunInput} />
              ) : (
                <div>
                  <label htmlFor="input-run-json" className="block text-[12px] font-semibold text-ink">
                    Input Run (JSON)
                  </label>
                  <textarea
                    id="input-run-json"
                    rows={8}
                    value={runInput}
                    onChange={(e) => setRunInput(e.target.value)}
                    className="mt-1.5 w-full rounded-[5px] border border-border-strong bg-surface-subtle p-2.5 font-mono text-[12px] leading-relaxed text-ink focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30"
                  />
                  {jsonError ? (
                    <p className="mt-1 text-[11px] font-medium text-fail">{jsonError}</p>
                  ) : (
                    <small className="mt-1 block text-[11px] text-ink-muted">
                      Objek menjadi 1 Item; array menjadi banyak Item.
                    </small>
                  )}
                </div>
              )}

              {exec && exec.status !== 'waiting' && (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-ink">Output Terakhir</span>
                    <StatusBadge status={exec.status} />
                  </div>
                  {exec.error && (
                    <p className="rounded-[5px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                      {exec.error}
                    </p>
                  )}
                  <Items label="Output Execution" items={exec.output} />
                </div>
              )}

              <p className="rounded-[5px] border border-dashed border-border-strong bg-surface-subtle px-3 py-2.5 text-[12px] text-ink-muted">
                Klik salah satu Node di kanvas untuk mengubah parameter dan memeriksa Input/Output Item Node tersebut.
              </p>
            </>
          ) : exec ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {new Date(exec.startedAt).toLocaleString('id-ID')}
                </span>
                <div className="flex items-center gap-1.5">
                  <StatusBadge status={exec.status} />
                  {onDeleteExecution && exec.status !== 'running' && confirmDeleteExecId !== exec.id && (
                    <button
                      type="button"
                      disabled={deletingExec}
                      onClick={async () => {
                        if (exec.status === 'waiting') {
                          setConfirmDeleteExecId(exec.id);
                          return;
                        }
                        setDeletingExec(true);
                        try {
                          await onDeleteExecution(exec.id);
                        } finally {
                          setDeletingExec(false);
                        }
                      }}
                      aria-label="Hapus Execution"
                      title="Hapus riwayat Execution ini"
                      className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-fail/50 hover:text-fail disabled:opacity-50"
                    >
                      <Icon icon="lucide:trash" className="size-3" />
                      Hapus
                    </button>
                  )}
                </div>
              </div>
              {onDeleteExecution && exec.status === 'waiting' && confirmDeleteExecId === exec.id && (
                <div className="flex items-center justify-between gap-2 rounded-[5px] border border-fail/35 bg-[#FEF2F2] px-2.5 py-1.5 text-[11px]">
                  <span className="font-medium text-fail">Hapus Execution waiting?</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={deletingExec}
                      onClick={async () => {
                        setDeletingExec(true);
                        try {
                          await onDeleteExecution(exec.id);
                          setConfirmDeleteExecId(null);
                        } finally {
                          setDeletingExec(false);
                        }
                      }}
                      className="rounded bg-fail px-2 py-0.5 font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
                    >
                      {deletingExec ? '…' : 'Hapus'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingExec}
                      onClick={() => setConfirmDeleteExecId(null)}
                      className="rounded px-1.5 py-0.5 font-medium text-ink-muted hover:text-ink"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
              {exec.error && (
                <p className="rounded-[5px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                  {exec.error}
                </p>
              )}
              <Items label="Output Execution" items={exec.output} />
            </div>
          ) : (
            <div className="rounded-[6px] border border-dashed border-border-strong bg-surface-subtle p-5 text-center">
              <Icon icon="lucide:database" className="mx-auto size-6 text-ink-muted" />
              <p className="mt-2 text-[13px] font-semibold text-ink">Belum ada Execution</p>
              <p className="mt-1 text-[12px] text-ink-muted">
                Tekan tombol Jalankan di toolbar atau pilih riwayat di sidebar kiri untuk melihat hasil Output.
              </p>
            </div>
          )}
        </div>
      </aside>
    );
  }

  const spec = CATALOG[node.data.type];
  const tone = TONE_CLASSES[spec.tone];
  const run = exec?.nodes[node.id];
  const outCount = run?.output ? Object.values(run.output).flat().length : 0;
  const id = idDraft?.for === node.id ? idDraft.value : node.id;
  const nodeErrors = errors.filter((e) => e.node === node.id);
  const otherErrors = errors.filter((e) => e.node !== node.id);

  const setParam = (key: string, value: unknown) =>
    setNodes((ns) =>
      ns.map((n) => {
        if (n.id !== node.id) return n;
        const params = { ...n.data.params };
        if (value === undefined) delete params[key];
        else params[key] = value;
        if (n.data.type === 'executeWorkflow' && key === 'mode' && value === 'batch') {
          delete params.field;
        }
        return { ...n, data: { ...n.data, params } };
      }),
    );

  const rename = () => {
    setIdDraft(null);
    const next = id.trim();
    if (next === node.id) {
      setRenameError('');
      return;
    }
    if (!/^[\w-]+$/.test(next)) {
      setRenameError('Id hanya boleh huruf, angka, _ dan -');
      return;
    }
    if (nodes.some((n) => n.id === next)) {
      setRenameError(`Id "${next}" sudah dipakai`);
      return;
    }
    setRenameError('');
    setNodes((ns) => ns.map((n) => (n.id === node.id ? { ...n, id: next } : n)));
    setEdges((es) => es.map((e) => ({ ...e, source: e.source === node.id ? next : e.source, target: e.target === node.id ? next : e.target })));
    setSelectedId(next);
  };

  const removeNode = () => {
    setNodes((ns) => ns.filter((n) => n.id !== node.id));
    setEdges((es) => es.filter((e) => e.source !== node.id && e.target !== node.id));
    setSelectedId(null);
  };

  return (
    <aside aria-label="Inspektor Node" className={shellClass}>
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`inline-flex size-7 shrink-0 items-center justify-center rounded-[5px] border ${tone.badge}`}>
            <Icon icon={spec.icon} className="size-4" />
          </span>
          <h2 className="truncate text-[14px] font-bold text-ink">{spec.label}</h2>
          <span className="truncate rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-muted">
            {node.id}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {run && <StatusBadge status={run.status} />}
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              onCloseMobile();
            }}
            aria-label="Tutup inspektor node"
            className="rounded p-1 text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </div>
      </div>

      <div className="border-b border-border px-4 py-2.5">
        <div className="grid grid-cols-2 gap-1 rounded-[5px] bg-canvas p-1">
          <button
            type="button"
            onClick={() => setNodeTab('params')}
            className={`flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors ${
              nodeTab === 'params' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Icon icon="lucide:sliders-horizontal" className="size-3.5" />
            Parameter
          </button>
          <button
            type="button"
            onClick={() => setNodeTab('items')}
            className={`flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors ${
              nodeTab === 'items' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Icon icon="lucide:database" className="size-3.5" />
            Data Item
            {run && (
              <span className="rounded bg-canvas px-1.5 font-mono text-[10px] tabular-nums text-ink-muted">
                {run.input.length}→{outCount}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {node.data.type === 'approval' && run?.status === 'waiting' && exec?.status === 'waiting' && (
          <ApprovalForm key={`${exec.id}:${node.id}`} run={run} onDecide={onDecide} />
        )}
        {node.data.type === 'executeWorkflow' && run?.status === 'waiting' && exec?.status === 'waiting' && run.meta?.waitingChildExecutionId && (
          <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[#99F6E4] bg-[#F0FDFA] p-3 text-[12px] text-[#115E59]">
            <span>Sub-Workflow sedang menunggu persetujuan.</span>
            <button
              type="button"
              onClick={() => onOpenExecution(run.meta!.waitingChildExecutionId!)}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-[#0D9488]/40 bg-white px-2.5 py-1 font-semibold hover:bg-[#CCFBF1]"
            >
              <Icon icon="lucide:user-check" className="size-3.5" /> Buka Approval di Sub-Workflow
            </button>
          </div>
        )}
        <ErrorList title="Error Node" errors={nodeErrors} />
        <ErrorList title="Error Workflow Lainnya" errors={otherErrors} onFocusNode={onFocusNode} />

        {nodeTab === 'params' ? (
          <>
            <label className="block">
              <span className="text-[12px] font-semibold text-ink">Id Node</span>
              <input
                value={id}
                onChange={(e) => {
                  setIdDraft({ for: node.id, value: e.target.value });
                  setRenameError('');
                }}
                onBlur={rename}
                className="mt-1 w-full rounded-[5px] border border-border-strong bg-surface-subtle px-2.5 py-1.5 font-mono text-[12px] text-ink focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30"
              />
              {renameError && <small className="mt-1 block text-[11px] font-medium text-fail">{renameError}</small>}
            </label>

            {node.data.type === 'webhookTrigger' && (
              <div className="flex items-center justify-between gap-2 rounded-[5px] border border-border bg-surface-subtle px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-ink-muted">Endpoint Webhook Engine</div>
                  <code className="block truncate font-mono text-[12px] text-ink">/webhook/{workflowId}</code>
                </div>
                <CopyButton value={`/webhook/${workflowId}`} label="Salin URL webhook" />
              </div>
            )}

            {spec.fields
              .filter((f) => {
                if (node.data.type === 'executeWorkflow' && f.key === 'field' && node.data.params.mode !== 'perItem') return false;
                if (node.data.type === 'knowledge') {
                  const op = String(node.data.params.operation ?? 'search');
                  if (op === 'search' && (f.key === 'docId' || f.key === 'content')) return false;
                  if (op === 'upsert' && (f.key === 'query' || f.key === 'topK')) return false;
                  if (op === 'delete' && (f.key === 'query' || f.key === 'topK' || f.key === 'content')) return false;
                }
                return true;
              })
              .map((f) => (
                <ParamField
                  key={`${node.id}:${f.key}`}
                  field={f}
                  value={node.data.params[f.key]}
                  workflowId={workflowId}
                  workflows={workflows}
                  collections={collections}
                  credentials={credentials}
                  onChange={(v) => setParam(f.key, v)}
                />
              ))}

            {spec.fields.length === 0 && node.data.type !== 'webhookTrigger' && (
              <p className="rounded-[5px] border border-dashed border-border-strong bg-surface-subtle px-3 py-2.5 text-[12px] text-ink-muted">
                Node ini tidak memiliki parameter tambahan.
              </p>
            )}

            <div className="border-t border-border pt-3">
              <button
                type="button"
                onClick={removeNode}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-[5px] border border-fail/35 bg-surface px-3 py-1.5 text-[12px] font-semibold text-fail transition-colors hover:bg-[#FEF2F2]"
              >
                <Icon icon="lucide:trash" className="size-3.5" />
                Hapus Node
              </button>
            </div>
          </>
        ) : run ? (
          <div className="space-y-3">
            {(run.durationMs !== undefined || run.meta?.usage) && (
              <p className="font-mono text-[11px] text-ink-muted">
                {[
                  run.durationMs !== undefined && `durasi ${run.durationMs} ms`,
                  run.meta?.usage && `token ${run.meta.usage.inputTokens}/${run.meta.usage.outputTokens}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {run.meta?.decision && (
              <p className="rounded-[5px] border border-border bg-surface-subtle px-3 py-2 font-mono text-[11px] text-ink-muted">
                Diputuskan: {run.meta.decision.approved.length} disetujui · {run.meta.decision.rejected.length} ditolak
              </p>
            )}
            {node.data.type === 'agent' && run.meta?.toolCalls && (
              <ToolCalls calls={run.meta.toolCalls} onOpenExecution={onOpenExecution} />
            )}
            {node.data.type === 'executeWorkflow' && run.meta?.childExecutions && (
              <div className="space-y-1.5">
                <div className="text-[12px] font-semibold text-ink">Execution Sub-Workflow ({run.meta.childExecutions.length})</div>
                {run.meta.childExecutions.map((c) => (
                  <div key={c.executionId} className="flex items-center justify-between gap-2 rounded-[5px] border border-border bg-surface-subtle px-2.5 py-1.5 text-[11px]">
                    <div className="min-w-0">
                      <div className="truncate font-mono font-semibold text-ink">
                        {c.itemIndex !== undefined ? `Item ${c.itemIndex} · ` : ''}
                        {c.workflowId}
                      </div>
                      <div className="truncate font-mono text-[10px] text-ink-muted">{c.executionId}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <StatusBadge status={c.status} />
                      <button
                        type="button"
                        onClick={() => onOpenExecution(c.executionId)}
                        className="rounded border border-border-strong bg-surface px-2 py-0.5 font-semibold text-ink hover:border-pine-700"
                      >
                        Buka
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {run.error && (
              <p className="rounded-[5px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                {run.error}
              </p>
            )}
            <Items label="Input" items={run.input} />
            {Object.entries(run.output ?? {}).map(([outputName, items]) => (
              <Items key={outputName} label={`Output ${outputName}`} items={items} />
            ))}
          </div>
        ) : (
          <div className="rounded-[6px] border border-dashed border-border-strong bg-surface-subtle p-5 text-center">
            <Icon icon="lucide:database" className="mx-auto size-6 text-ink-muted" />
            <p className="mt-2 text-[13px] font-semibold text-ink">Belum ada data Item</p>
            <p className="mt-1 text-[12px] text-ink-muted">
              Jalankan Workflow terlebih dulu untuk melihat daftar Item masuk dan keluar pada Node ini.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
