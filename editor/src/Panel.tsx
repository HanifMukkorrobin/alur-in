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
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-sans text-[11px] font-semibold transition-all active:scale-[0.97] ${
        copied
          ? 'border-[#BBF7D0] bg-[#DCFCE7] text-ok'
          : 'border-border bg-surface text-ink-muted hover:border-transit hover:text-transit'
      }`}
    >
      <Icon icon={copied ? 'lucide:check' : 'lucide:copy'} className="size-3" />
      {copied ? 'Tersalin' : 'Salin'}
    </button>
  );
}

function formatValue(val: unknown): { text: string; long: boolean } {
  if (val === null || val === undefined) return { text: '— (kosong)', long: false };
  if (typeof val === 'boolean') return { text: val ? 'Ya (true)' : 'Tidak (false)', long: false };
  if (typeof val === 'number') return { text: String(val), long: false };
  if (typeof val === 'string') return { text: val || '""', long: val.length > 60 || val.includes('\n') };
  const s = JSON.stringify(val);
  return { text: s, long: s.length > 60 };
}

function Items({ label, items }: { label: string; items: Item[] }) {
  const [viewMode, setViewMode] = useState<'easy' | 'json'>('easy');
  const formatted = JSON.stringify(items, null, 2);
  return (
    <details open={items.length <= 3} className="group rounded-[10px] border border-border bg-surface-subtle">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-[12px] font-bold text-ink transition-colors hover:bg-canvas/70">
        <span className="flex items-center gap-2">
          <Icon icon="lucide:chevron-down" className="size-3.5 text-ink-muted transition-transform duration-200 -rotate-90 group-open:rotate-0" />
          <span>{label}</span>
        </span>
        <span className="rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-muted tabular-nums">
          {items.length} data
        </span>
      </summary>
      <div className="border-t border-border bg-surface p-3">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="inline-flex rounded-[8px] border border-border bg-surface-subtle p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('easy')}
              className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 transition-colors ${
                viewMode === 'easy' ? 'bg-surface text-transit shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon icon="lucide:eye" className="size-3" />
              Ringkasan Mudah
            </button>
            <button
              type="button"
              onClick={() => setViewMode('json')}
              className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 transition-colors ${
                viewMode === 'json' ? 'bg-surface text-transit shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon icon="lucide:braces" className="size-3" />
              JSON Teknis
            </button>
          </div>
          <CopyButton value={formatted} label={`Salin JSON ${label}`} />
        </div>

        {items.length === 0 ? (
          <p className="rounded-[8px] border border-dashed border-border bg-surface-subtle px-3 py-2.5 text-center text-[12px] text-ink-muted">
            Tidak ada data pada bagian ini.
          </p>
        ) : viewMode === 'easy' ? (
          <div className="animate-panel-enter space-y-2.5">
            {items.map((item, idx) => {
              const entries = Object.entries(item);
              return (
                <div key={idx} className="rounded-[8px] border border-border bg-surface-subtle p-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-ink-muted">
                    <span>Data #{idx + 1}</span>
                    <span className="font-mono text-[10px]">{entries.length} kolom</span>
                  </div>
                  {entries.length === 0 ? (
                    <p className="text-[12px] text-ink-muted">Data kosong ({'{}'})</p>
                  ) : (
                    <dl className="space-y-1.5">
                      {entries.map(([k, v]) => {
                        const formattedVal = formatValue(v);
                        return (
                          <div
                            key={k}
                            className={`rounded-[6px] border border-border/70 bg-surface px-2.5 py-1.5 text-[12px] ${
                              formattedVal.long ? 'space-y-1' : 'flex items-baseline justify-between gap-3'
                            }`}
                          >
                            <dt className="shrink-0 font-semibold text-ink-muted">{k}</dt>
                            <dd
                              className={`${
                                formattedVal.long ? 'whitespace-pre-wrap break-words text-[12px] leading-relaxed' : 'truncate font-medium'
                              } text-ink`}
                            >
                              {formattedVal.text}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <pre className="animate-panel-enter max-h-60 overflow-auto rounded-[8px] border border-border bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink">
            {formatted}
          </pre>
        )}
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
    <div className="animate-panel-enter rounded-[10px] border border-fail/35 bg-[#FEF2F2] p-3.5">
      <div className="mb-2 flex items-center gap-2 text-[12px] font-bold text-fail">
        <Icon icon="lucide:circle-exclamation-point" className="size-4 shrink-0" />
        <span>
          {title ?? 'Ada yang perlu diperbaiki'} ({errors.length})
        </span>
      </div>
      <ul className="space-y-2 text-[12px] text-[#991B1B]">
        {errors.map((e, i) => (
          <li key={i} className="flex items-start justify-between gap-2 rounded-[8px] border border-fail/20 bg-white/80 p-2">
            <span className="leading-snug">{e.message}</span>
            {e.node && onFocusNode && (
              <button
                type="button"
                onClick={() => onFocusNode(e.node!)}
                title={`Sorot langkah ${e.node} di kanvas`}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-fail/35 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-fail transition-colors hover:bg-[#FEE2E2]"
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
  const meta = {
    waiting: { cls: 'bg-[#CCFBF1] text-[#0F766E] border-[#99F6E4]', label: 'Menunggu Persetujuan' },
    success: { cls: 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]', label: 'Selesai' },
    failed: { cls: 'bg-[#FEE2E2] text-[#B91C1C] border-[#FECACA]', label: 'Gagal' },
    skipped: { cls: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]', label: 'Dilewati' },
    running: { cls: 'bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]', label: 'Berjalan…' },
  }[status];
  return (
    <span
      title={`Status teknis: ${status}`}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.cls}`}
    >
      {status === 'running' && <Icon icon="lucide:loader-circle" className="size-3 animate-spin" />}
      {status === 'success' && <Icon icon="lucide:circle-check" className="size-3" />}
      {status === 'failed' && <Icon icon="lucide:circle-x" className="size-3" />}
      {status === 'waiting' && <Icon icon="lucide:user-check" className="size-3" />}
      {status === 'skipped' && <Icon icon="lucide:circle-slash" className="size-3" />}
      <span>{meta.label}</span>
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
  const values = Object.fromEntries(fields.map((f) => [f.name, parsed[f.name] ?? '']));
  const normalized = JSON.stringify(values, null, 2);
  useEffect(() => {
    if (normalized !== runInput) setRunInput(normalized);
  }, [normalized, runInput, setRunInput]);
  const set = (name: string, v: string) => setRunInput(JSON.stringify({ ...values, [name]: v }, null, 2));
  const inputClass =
    'mt-1.5 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-3 py-2 text-[13px] text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25';
  return (
    <div className="space-y-3">
      {fields.map((f) => (
        <label key={f.name} className="block">
          <span className="text-[12px] font-bold text-ink">{f.label || f.name}</span>
          {f.kind === 'textarea' ? (
            <textarea
              rows={5}
              value={String(values[f.name] ?? '')}
              onChange={(e) => set(f.name, e.target.value)}
              placeholder={`Isi ${f.label || f.name}…`}
              className={inputClass}
            />
          ) : (
            <input
              value={String(values[f.name] ?? '')}
              onChange={(e) => set(f.name, e.target.value)}
              placeholder={`Isi ${f.label || f.name}…`}
              className={inputClass}
            />
          )}
        </label>
      ))}
      <small className="block text-[11px] text-ink-muted">
        Isian form ini otomatis dikirim sebagai data awal saat Anda menekan Jalankan.
      </small>
    </div>
  );
}

/** Keputusan per Item untuk Approval Node yang sedang `waiting`. */
function ApprovalForm({ run, onDecide }: { run: NodeRun; onDecide: (d: Decision) => Promise<void> }) {
  const [choice, setChoice] = useState<('approved' | 'rejected' | null)[]>(() => run.input.map(() => null));
  const [sending, setSending] = useState(false);
  const pick = (i: number, v: 'approved' | 'rejected') => setChoice((c) => c.map((x, j) => (j === i ? v : x)));
  const ready = choice.every(Boolean);
  const decidedCount = choice.filter(Boolean).length;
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
    `inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-all active:scale-[0.97] ${
      active
        ? tone === 'ok'
          ? 'border-ok bg-ok text-white shadow-xs'
          : 'border-fail bg-fail text-white shadow-xs'
        : 'border-border-strong bg-surface text-ink hover:border-transit'
    }`;

  return (
    <div className="animate-panel-enter space-y-3 rounded-[12px] border border-[#99F6E4] bg-[#F0FDFA] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#0F766E]">
          <Icon icon="lucide:user-check" className="size-4" />
          <span>Perlu Keputusan Anda · {run.input.length} data</span>
        </div>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setChoice(run.input.map(() => 'approved'))} className={toggle(false, 'ok')}>
            Setujui semua
          </button>
          <button type="button" onClick={() => setChoice(run.input.map(() => 'rejected'))} className={toggle(false, 'fail')}>
            Tolak semua
          </button>
        </div>
      </div>
      <ul className="space-y-2.5">
        {run.input.map((item, i) => (
          <li key={i} className="rounded-[10px] border border-border bg-surface p-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-bold text-ink-muted">Data #{i + 1}</span>
              <div className="flex shrink-0 gap-1.5">
                <button
                  type="button"
                  onClick={() => pick(i, 'approved')}
                  className={toggle(choice[i] === 'approved', 'ok')}
                  aria-pressed={choice[i] === 'approved'}
                >
                  <Icon icon="lucide:check" className="size-3" /> Setujui
                </button>
                <button
                  type="button"
                  onClick={() => pick(i, 'rejected')}
                  className={toggle(choice[i] === 'rejected', 'fail')}
                  aria-pressed={choice[i] === 'rejected'}
                >
                  <Icon icon="lucide:x" className="size-3" /> Tolak
                </button>
              </div>
            </div>
            {run.meta?.messages?.[i] && (
              <p className="mt-2 rounded-[8px] bg-[#F0FDFA] px-2.5 py-2 text-[13px] font-medium text-ink">{run.meta.messages[i]}</p>
            )}
            <dl className="mt-2 space-y-1 text-[12px]">
              {Object.entries(item)
                .slice(0, 4)
                .map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-2 rounded bg-surface-subtle px-2 py-1">
                    <dt className="shrink-0 font-semibold text-ink-muted">{k}</dt>
                    <dd className="truncate text-ink">{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
                  </div>
                ))}
            </dl>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={submit}
        disabled={!ready || sending}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-[8px] bg-transit px-3 py-2 text-[13px] font-bold text-white shadow-xs transition-all hover:bg-transit-hover active:scale-[0.98] disabled:opacity-50"
      >
        <Icon icon={sending ? 'lucide:loader-circle' : 'lucide:send'} className={`size-3.5 ${sending ? 'animate-spin' : ''}`} />
        {ready ? 'Kirim Keputusan & Lanjutkan Alur' : `Pilih keputusan untuk semua data (${decidedCount}/${run.input.length})`}
      </button>
    </div>
  );
}

/** Panggilan Tool milik Agent Node, dicatat engine per Item. */
function ToolCalls({ calls, onOpenExecution }: { calls: ToolCall[]; onOpenExecution: (id: string) => void }) {
  return (
    <div className="space-y-2">
      <div className="text-[12px] font-bold text-ink">Alat Bantu yang Dipakai AI ({calls.length})</div>
      {calls.length === 0 && (
        <p className="rounded-[8px] border border-border bg-surface-subtle px-3 py-2 text-[12px] text-ink-muted">
          AI langsung menjawab tanpa perlu memanggil alat bantu tambahan.
        </p>
      )}
      {calls.map((c, i) => (
        <details key={i} className="rounded-[10px] border border-border bg-surface-subtle">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-mono text-[11px] font-semibold">
            <span className="truncate text-ink">
              Data #{c.item + 1} · {c.name}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 ${
                c.status >= 200 && c.status < 400 ? 'bg-[#DCFCE7] text-ok' : 'bg-[#FEE2E2] text-fail'
              }`}
            >
              {c.status || 'error'}
            </span>
          </summary>
          {c.childExecutionId && (
            <div className="flex items-center justify-between border-t border-border bg-surface px-3 py-2 text-[11px]">
              <span className="truncate font-mono text-ink-muted">Execution anak: {c.childExecutionId}</span>
              <button
                type="button"
                onClick={() => onOpenExecution(c.childExecutionId!)}
                className="shrink-0 rounded-full border border-border-strong bg-canvas px-2.5 py-0.5 font-semibold text-ink hover:border-transit hover:text-transit"
              >
                Buka
              </button>
            </div>
          )}
          <pre className="max-h-48 overflow-auto border-t border-border bg-surface p-2.5 font-mono text-[11px] text-ink">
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
    'mt-1.5 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-3 py-2 text-[13px] text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25';

  const credentialHint =
    field.kind === 'credential'
      ? credentials.length > 0
        ? `Kunci tersedia (${credentials.length}): ${credentials.map((c) => (c.scope === 'workflow' ? `${c.name}*` : c.name)).join(', ')}`
        : `Simpan kunci rahasia di workflows/${workflowId}.env atau workflows/.env (langsung aktif tanpa restart)`
      : undefined;

  return (
    <label className="block">
      <span className="flex items-center justify-between gap-2 text-[12px] font-bold text-ink">
        <span>{field.label}</span>
        {field.optional && (
          <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold text-ink-muted">Opsional</span>
        )}
      </span>
      {field.kind === 'select' ? (
        <select value={String(value ?? '')} onChange={(e) => commit(e.target.value)} className={inputClass}>
          {field.options!.map((o) => (
            <option key={o} value={o}>
              {o === '' ? '— Bawaan —' : o}
            </option>
          ))}
        </select>
      ) : field.kind === 'workflow' ? (
        <select value={String(value ?? '')} onChange={(e) => commit(e.target.value)} className={`${inputClass} font-mono text-[12px]`}>
          <option value="">— Pilih Alur Kerja Target —</option>
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name ? `${w.id} — ${w.name}` : w.id}
              {w.id === workflowId ? ' (alur ini)' : ''}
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
            placeholder="Pilih atau tulis ID koleksi dokumen"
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
      {invalidJson && (
        <small className="mt-1 block text-[11px] font-semibold text-fail">
          Format JSON belum lengkap atau ada tanda kutip/koma yang kurang.
        </small>
      )}
      {credentialHint && <small className="mt-1 block font-mono text-[11px] text-ink-muted">{credentialHint}</small>}
      {field.hint && <small className="mt-1 block text-[11px] leading-relaxed text-ink-muted">{field.hint}</small>}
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
  const [showRawInput, setShowRawInput] = useState(false);

  let jsonError = '';
  try {
    JSON.parse(runInput || '{}');
  } catch {
    jsonError = 'Format JSON belum valid. Pastikan tanda kutip dan kurung kurawal seimbang.';
  }

  const runFields = (() => {
    const trigger = nodes.find((n) => n.data.type === 'manualTrigger');
    const f = trigger?.data.params.fields;
    return Array.isArray(f) ? (f as RunField[]).filter((x) => x && typeof x.name === 'string' && x.name.trim() !== '') : [];
  })();
  const waitingAt = exec?.status === 'waiting' ? Object.keys(exec.nodes).find((id) => exec.nodes[id].status === 'waiting') : undefined;

  const shellClass = `fixed inset-y-0 right-0 z-30 flex w-[384px] max-w-[92vw] shrink-0 flex-col border-l border-border bg-surface transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
    mobileOpen ? 'translate-x-0 shadow-2xl' : 'translate-x-full'
  }`;

  if (!node) {
    return (
      <aside aria-label="Panel Workflow dan Execution" className={shellClass}>
        <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-border px-4">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-[8px] bg-transit-soft text-transit">
              <Icon icon="lucide:list-checks" className="size-4" />
            </span>
            <h2 className="text-[14px] font-extrabold text-ink">Ringkasan Alur</h2>
            {exec && <StatusBadge status={exec.status} />}
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup panel kanan"
            className="rounded-[8px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink lg:hidden"
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </div>

        <div className="border-b border-border px-4 py-2.5">
          <div className="grid grid-cols-2 gap-1 rounded-[10px] bg-canvas p-1">
            <button
              type="button"
              onClick={() => setWfTab('input')}
              className={`flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all ${
                wfTab === 'input' ? 'bg-surface text-transit shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon icon="lucide:sliders-horizontal" className="size-3.5" />
              Siapkan &amp; Jalankan
            </button>
            <button
              type="button"
              onClick={() => setWfTab('output')}
              className={`flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all ${
                wfTab === 'output' ? 'bg-surface text-transit shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon icon="lucide:database" className="size-3.5" />
              Hasil Alur
              {exec && (
                <span className="rounded-full bg-transit-soft px-1.5 font-mono text-[10px] font-bold tabular-nums text-transit">
                  {exec.output.length}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="animate-panel-enter flex-1 space-y-4 overflow-y-auto p-4">
          <ErrorList errors={errors} onFocusNode={onFocusNode} />

          {exec?.parentExecutionId && (
            <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2.5 text-[12px] text-ink">
              <span className="truncate">
                Bagian dari alur induk <code className="font-mono font-semibold">{exec.parentExecutionId.slice(0, 8)}</code>
              </span>
              <button
                type="button"
                onClick={() => onOpenExecution(exec.parentExecutionId!)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-strong bg-surface px-2.5 py-0.5 font-bold hover:border-transit hover:text-transit"
              >
                Buka Induk
              </button>
            </div>
          )}

          {waitingAt &&
            (() => {
              const waitNodeDef = exec?.workflow.nodes.find((n) => n.id === waitingAt);
              const waitChildId = exec?.nodes[waitingAt]?.meta?.waitingChildExecutionId;
              if (waitNodeDef?.type === 'executeWorkflow' && waitChildId) {
                return (
                  <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-3 text-[12px] text-[#0F766E]">
                    <span>
                      Sub-alur pada <code className="font-mono font-bold">{waitingAt}</code> sedang menunggu persetujuan Anda.
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenExecution(waitChildId)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#0F766E]/35 bg-white px-2.5 py-1 font-bold hover:bg-[#CCFBF1]"
                    >
                      <Icon icon="lucide:user-check" className="size-3" /> Buka Approval
                    </button>
                  </div>
                );
              }
              return (
                <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-3 text-[12px] text-[#0F766E]">
                  <span>
                    Alur berhenti sebentar di <code className="font-mono font-bold">{waitingAt}</code> untuk menunggu persetujuan.
                  </span>
                  <button
                    type="button"
                    onClick={() => onFocusNode(waitingAt)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0F766E] px-3 py-1 font-bold text-white transition-all hover:bg-[#115E59] active:scale-[0.97]"
                  >
                    <Icon icon="lucide:user-check" className="size-3" /> Putuskan
                  </button>
                </div>
              );
            })()}

          {wfTab === 'input' ? (
            <>
              {runFields.length > 0 ? (
                <div className="rounded-[12px] border border-border bg-surface-subtle p-3.5">
                  <h3 className="mb-2.5 text-[13px] font-bold text-ink">Data Awal untuk Alur Ini</h3>
                  <RunForm fields={runFields} runInput={runInput} setRunInput={setRunInput} />
                </div>
              ) : (
                <div className="rounded-[12px] border border-border bg-surface-subtle p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="input-run-json" className="text-[13px] font-bold text-ink">
                      Data Awal (Opsional)
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowRawInput((v) => !v)}
                      className="text-[11px] font-semibold text-transit hover:underline"
                    >
                      {showRawInput ? 'Sembunyikan JSON' : 'Edit JSON'}
                    </button>
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-muted">
                    Biarkan <code className="rounded bg-surface px-1 font-mono text-[11px] text-ink">{'{}'}</code> jika alur tidak memerlukan data khusus saat dimulai.
                  </p>
                  {(showRawInput || runInput.trim() !== '{}' || Boolean(jsonError)) && (
                    <>
                      <textarea
                        id="input-run-json"
                        rows={7}
                        value={runInput}
                        onChange={(e) => setRunInput(e.target.value)}
                        className="mt-2.5 w-full rounded-[8px] border border-border-strong bg-surface p-2.5 font-mono text-[12px] leading-relaxed text-ink focus:border-transit focus:outline-none focus:ring-2 focus:ring-transit/25"
                      />
                      {jsonError ? (
                        <p className="mt-1.5 text-[11px] font-semibold text-fail">{jsonError}</p>
                      ) : (
                        <small className="mt-1 block text-[11px] text-ink-muted">
                          1 objek menjadi 1 data; daftar array menjadi beberapa data sekaligus.
                        </small>
                      )}
                    </>
                  )}
                </div>
              )}

              {exec && exec.status !== 'waiting' && (
                <div className="space-y-2.5 border-t border-border pt-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-ink">Hasil Terakhir</span>
                    <StatusBadge status={exec.status} />
                  </div>
                  {exec.error && (
                    <p className="rounded-[8px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                      {exec.error}
                    </p>
                  )}
                  <Items label="Output Execution" items={exec.output} />
                </div>
              )}

              <div className="space-y-2 border-t border-border pt-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-bold text-ink">Urutan Langkah di Peta ({nodes.length})</h3>
                  <span className="text-[11px] text-ink-muted">Klik untuk sorot</span>
                </div>
                <ul className="space-y-1.5">
                  {nodes.map((n, i) => {
                    const nSpec = CATALOG[n.data.type];
                    const nTone = TONE_CLASSES[nSpec.tone];
                    const nRun = exec?.nodes[n.id];
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => onFocusNode(n.id)}
                          className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2 text-left transition-all hover:border-transit hover:bg-surface active:scale-[0.99]"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-white ${nTone.header}`}
                            >
                              {i + 1}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-[12px] font-bold text-ink">{nSpec.friendlyLabel}</span>
                              <span className="block truncate font-mono text-[10px] text-ink-muted">{n.id}</span>
                            </span>
                          </span>
                          {nRun ? (
                            <StatusBadge status={nRun.status} />
                          ) : (
                            <Icon icon="lucide:arrow-right" className="size-3.5 shrink-0 text-ink-muted" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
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
                      className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-muted transition-colors hover:border-fail/50 hover:text-fail disabled:opacity-50"
                    >
                      <Icon icon="lucide:trash" className="size-3" />
                      Hapus
                    </button>
                  )}
                </div>
              </div>
              {onDeleteExecution && exec.status === 'waiting' && confirmDeleteExecId === exec.id && (
                <div className="flex items-center justify-between gap-2 rounded-[8px] border border-fail/35 bg-[#FEF2F2] px-3 py-2 text-[11px]">
                  <span className="font-semibold text-fail">Hapus execution yang menunggu?</span>
                  <div className="flex shrink-0 items-center gap-1.5">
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
                <p className="rounded-[8px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                  {exec.error}
                </p>
              )}
              <Items label="Output Execution" items={exec.output} />
            </div>
          ) : (
            <div className="rounded-[12px] border border-dashed border-border-strong bg-surface-subtle p-6 text-center">
              <Icon icon="lucide:database" className="mx-auto size-7 text-transit" />
              <p className="mt-2.5 text-[13px] font-bold text-ink">Belum ada hasil dijalankan</p>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-muted">
                Tekan tombol <b className="text-ink">Jalankan</b> di bagian atas atau pilih salah satu riwayat di panel kiri untuk melihat hasilnya.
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
      setRenameError('Hanya boleh huruf, angka, garis bawah (_), atau tanda hubung (-)');
      return;
    }
    if (nodes.some((n) => n.id === next)) {
      setRenameError(`Nama "${next}" sudah dipakai langkah lain`);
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
      <div className="flex h-[60px] shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] ${tone.header}`}>
            <Icon icon={spec.icon} className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-extrabold leading-tight text-ink">{spec.friendlyLabel}</h2>
            <span className="block truncate font-mono text-[11px] text-ink-muted">
              {node.id} · {spec.label}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              onCloseMobile();
            }}
            aria-label="Tutup inspektor node"
            className="rounded-[8px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </div>
      </div>

      <div className="border-b border-border px-4 py-2.5">
        <div className="grid grid-cols-2 gap-1 rounded-[10px] bg-canvas p-1">
          <button
            type="button"
            onClick={() => setNodeTab('params')}
            className={`flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all ${
              nodeTab === 'params' ? 'bg-surface text-transit shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Icon icon="lucide:sliders-horizontal" className="size-3.5" />
            Pengaturan
          </button>
          <button
            type="button"
            onClick={() => setNodeTab('items')}
            className={`flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all ${
              nodeTab === 'items' ? 'bg-surface text-transit shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Icon icon="lucide:database" className="size-3.5" />
            Data &amp; Hasil
            {run && (
              <span className="rounded-full bg-transit-soft px-1.5 font-mono text-[10px] font-bold tabular-nums text-transit">
                {run.input.length}→{outCount}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="animate-panel-enter flex-1 space-y-4 overflow-y-auto p-4">
        <div className="flex items-start gap-2.5 rounded-[10px] border border-border bg-surface-subtle p-3">
          <Icon icon="lucide:info" className="mt-0.5 size-4 shrink-0 text-transit" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-[12px] leading-relaxed text-ink">{spec.plainHint}</p>
            {run && (
              <div className="flex items-center gap-2 pt-0.5">
                <StatusBadge status={run.status} />
              </div>
            )}
          </div>
        </div>

        {node.data.type === 'approval' && run?.status === 'waiting' && exec?.status === 'waiting' && (
          <ApprovalForm key={`${exec.id}:${node.id}`} run={run} onDecide={onDecide} />
        )}
        {node.data.type === 'executeWorkflow' && run?.status === 'waiting' && exec?.status === 'waiting' && run.meta?.waitingChildExecutionId && (
          <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#99F6E4] bg-[#F0FDFA] p-3 text-[12px] text-[#0F766E]">
            <span>Sub-Workflow sedang menunggu persetujuan.</span>
            <button
              type="button"
              onClick={() => onOpenExecution(run.meta!.waitingChildExecutionId!)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0F766E] px-2.5 py-1 font-bold text-white hover:bg-[#115E59]"
            >
              <Icon icon="lucide:user-check" className="size-3.5" /> Buka Approval
            </button>
          </div>
        )}
        <ErrorList title="Perlu Diperbaiki di Langkah Ini" errors={nodeErrors} />
        <ErrorList title="Error di Langkah Lain" errors={otherErrors} onFocusNode={onFocusNode} />

        {nodeTab === 'params' ? (
          <>
            <label className="block">
              <span className="text-[12px] font-bold text-ink">Nama Unik Langkah (Id Node)</span>
              <input
                value={id}
                onChange={(e) => {
                  setIdDraft({ for: node.id, value: e.target.value });
                  setRenameError('');
                }}
                onBlur={rename}
                className="mt-1.5 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-3 py-2 font-mono text-[12px] text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25"
              />
              {renameError ? (
                <small className="mt-1 block text-[11px] font-semibold text-fail">{renameError}</small>
              ) : (
                <small className="mt-1 block text-[11px] text-ink-muted">Dipakai untuk menandai langkah ini di peta alur.</small>
              )}
            </label>

            {node.data.type === 'webhookTrigger' && (
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-ink-muted">Alamat URL Pemicu Webhook</div>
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
              <p className="rounded-[10px] border border-dashed border-border-strong bg-surface-subtle px-3.5 py-3 text-[12px] text-ink-muted">
                Langkah ini bekerja otomatis — tidak ada pengaturan tambahan yang perlu diisi.
              </p>
            )}

            <div className="border-t border-border pt-3.5">
              <button
                type="button"
                onClick={removeNode}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-fail/35 bg-surface px-3 py-2 text-[12px] font-bold text-fail transition-all hover:bg-[#FEF2F2] active:scale-[0.98]"
              >
                <Icon icon="lucide:trash" className="size-3.5" />
                Hapus Langkah Ini
              </button>
            </div>
          </>
        ) : run ? (
          <div className="space-y-3">
            {(run.durationMs !== undefined || run.meta?.usage) && (
              <div className="flex flex-wrap gap-2">
                {run.durationMs !== undefined && (
                  <span className="rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">
                    Waktu: {run.durationMs} ms
                  </span>
                )}
                {run.meta?.usage && (
                  <span className="rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">
                    Token AI: {run.meta.usage.inputTokens} masuk / {run.meta.usage.outputTokens} keluar
                  </span>
                )}
              </div>
            )}
            {run.meta?.decision && (
              <p className="rounded-[8px] border border-border bg-surface-subtle px-3 py-2 text-[12px] font-semibold text-ink">
                Keputusan: {run.meta.decision.approved.length} disetujui · {run.meta.decision.rejected.length} ditolak
              </p>
            )}
            {node.data.type === 'agent' && run.meta?.toolCalls && (
              <ToolCalls calls={run.meta.toolCalls} onOpenExecution={onOpenExecution} />
            )}
            {node.data.type === 'executeWorkflow' && run.meta?.childExecutions && (
              <div className="space-y-1.5">
                <div className="text-[12px] font-bold text-ink">Sub-Alur yang Dipanggil ({run.meta.childExecutions.length})</div>
                {run.meta.childExecutions.map((c) => (
                  <div
                    key={c.executionId}
                    className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono font-semibold text-ink">
                        {c.itemIndex !== undefined ? `Data #${c.itemIndex + 1} · ` : ''}
                        {c.workflowId}
                      </div>
                      <div className="truncate font-mono text-[10px] text-ink-muted">{c.executionId}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <StatusBadge status={c.status} />
                      <button
                        type="button"
                        onClick={() => onOpenExecution(c.executionId)}
                        className="rounded-full border border-border-strong bg-surface px-2.5 py-0.5 font-bold text-ink hover:border-transit hover:text-transit"
                      >
                        Buka
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {run.error && (
              <p className="rounded-[8px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                {run.error}
              </p>
            )}
            <Items label="Data Masuk (Input)" items={run.input} />
            {Object.entries(run.output ?? {}).map(([outputName, items]) => {
              const friendlyOut = spec.outputLabels?.[outputName] ?? outputName;
              return <Items key={outputName} label={`Data Keluar (${friendlyOut})`} items={items} />;
            })}
          </div>
        ) : (
          <div className="rounded-[12px] border border-dashed border-border-strong bg-surface-subtle p-6 text-center">
            <Icon icon="lucide:database" className="mx-auto size-7 text-transit" />
            <p className="mt-2.5 text-[13px] font-bold text-ink">Belum ada data pada langkah ini</p>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-muted">
              Klik tombol <b className="text-ink">Jalankan</b> di bagian atas untuk melihat data masuk dan hasil keluar langkah ini.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
