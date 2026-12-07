import { createContext, useContext } from 'react';
import { Icon } from '@iconify/react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { CATALOG, TONE_CLASSES, humanizeNodeId, plainSummary, type Execution, type NodeType } from './catalog.ts';

export type FlowNode = Node<{ type: NodeType; params: Record<string, unknown> }, 'alur'>;

export const CanvasViewContext = createContext<{
  exec: Execution | null;
  errorNodes: Set<string>;
  workflowId: string | null;
  stepIndexMap: Map<string, number>;
}>({
  exec: null,
  errorNodes: new Set(),
  workflowId: null,
  stepIndexMap: new Map(),
});

export function AlurNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { exec, errorNodes, workflowId, stepIndexMap } = useContext(CanvasViewContext);
  const spec = CATALOG[data.type];
  const tone = TONE_CLASSES[spec.tone];
  const run = exec?.nodes[id];
  const outCount = run?.output ? Object.values(run.output).flat().length : 0;
  const hasError = errorNodes.has(id);
  const isSkipped = run?.status === 'skipped';
  const isRunning = run?.status === 'running';
  const isWaiting = run?.status === 'waiting';
  const isSuccess = run?.status === 'success';
  const stepNum = stepIndexMap.get(id);
  const friendlyTitle = humanizeNodeId(id);
  const summaryText = plainSummary(data.type, data.params, workflowId ?? undefined);
  const multiOutput = spec.outputs.length > 1;

  const cardShellClass = hasError
    ? 'border-2 border-fail bg-[#FEF2F2] shadow-[0_6px_18px_rgba(220,38,38,0.16)]'
    : isRunning
      ? 'border-2 border-transit bg-surface animate-running-ring'
      : isWaiting
        ? 'border-2 border-[#0F766E] bg-surface animate-waiting-ring'
        : selected
          ? `border-2 border-transit bg-surface shadow-[0_10px_24px_rgba(2,132,199,0.16)] ring-4 ${tone.ring}`
          : isSkipped
            ? 'border-2 border-dashed border-border-strong bg-surface-subtle/90 opacity-80 shadow-none'
            : 'border border-border-strong bg-surface shadow-[0_4px_14px_rgba(15,23,42,0.06)] hover:border-transit hover:shadow-[0_10px_24px_rgba(2,132,199,0.12)]';

  const headerClass = isSkipped && !hasError ? 'bg-[#E2E8F0] text-[#334155] border-[#CBD5E1]' : tone.header;

  return (
    <div
      className={`alur-node animate-node-enter relative min-w-[236px] max-w-[276px] rounded-[14px] transition-[border-color,box-shadow,background-color,opacity] duration-200 ease-out ${cardShellClass}`}
    >
      <div className={`flex items-center justify-between gap-2 rounded-t-[12px] border-b px-3 py-2 text-[12px] font-bold ${headerClass}`}>
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon icon={spec.icon} className="size-3.5 shrink-0" />
          <span className="truncate">{spec.friendlyLabel}</span>
        </span>
        {stepNum !== undefined && (
          <span className="shrink-0 rounded-full bg-black/20 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
            {String(stepNum).padStart(2, '0')}
          </span>
        )}
      </div>

      <div className={`alur-node-surface relative px-3.5 py-3 ${multiOutput ? 'min-h-[68px] pr-24' : ''}`}>
        {!spec.trigger && <Handle type="target" position={Position.Left} style={{ top: '50%' }} />}

        <div className="flex items-center justify-between gap-2">
          <span className={`truncate text-[14px] font-extrabold ${isSkipped ? 'text-[#475569]' : 'text-ink'}`}>{friendlyTitle}</span>
          {hasError ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FEE2E2] px-1.5 py-0.5 text-[10px] font-bold text-fail">
              <Icon icon="lucide:circle-exclamation-point" className="size-3" />
              Periksa
            </span>
          ) : (
            <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted ring-1 ring-border">
              {id}
            </span>
          )}
        </div>
        <p
          title={summaryText}
          className={`mt-1.5 line-clamp-2 text-[12px] leading-snug ${isSkipped ? 'text-[#64748B]' : 'text-ink-muted'}`}
        >
          {summaryText}
        </p>

        {spec.outputs.map((outputName, index) => {
          const top =
            spec.outputs.length === 1
              ? '50%'
              : `${30 + index * (42 / Math.max(1, spec.outputs.length - 1))}%`;
          const label = spec.outputLabels?.[outputName] ?? outputName;
          return (
            <div key={outputName}>
              {multiOutput && (
                <span
                  style={{ top }}
                  className={`pointer-events-none absolute right-3 -translate-y-1/2 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                    outputName === 'true' || outputName === 'approved'
                      ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#15803D]'
                      : outputName === 'rejected'
                        ? 'border-[#FECACA] bg-[#FEE2E2] text-[#B91C1C]'
                        : 'border-border bg-surface-subtle text-ink-muted'
                  }`}
                >
                  {label}
                </span>
              )}
              <Handle id={outputName} type="source" position={Position.Right} style={{ top }} />
            </div>
          );
        })}
      </div>

      {run && (
        <div className="relative overflow-hidden rounded-b-[12px] border-t border-border bg-surface-subtle px-3.5 py-2 text-[11px] tabular-nums">
          {isRunning && (
            <div className="animate-progress-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-transit/15 to-transparent" />
          )}
          <div className="relative flex items-center justify-between gap-2">
            {isRunning && (
              <span className="inline-flex items-center gap-1.5 font-bold text-transit">
                <Icon icon="lucide:loader-circle" className="size-3.5 animate-spin" />
                Sedang berjalan…
              </span>
            )}
            {isSuccess && (
              <span className="inline-flex items-center gap-1.5 font-bold text-ok">
                <Icon icon="lucide:circle-check" className="size-3.5" />
                Selesai
              </span>
            )}
            {run.status === 'failed' && (
              <span className="inline-flex items-center gap-1.5 font-bold text-fail">
                <Icon icon="lucide:circle-x" className="size-3.5" />
                Gagal
              </span>
            )}
            {isWaiting && (
              <span className="inline-flex items-center gap-1.5 font-bold text-[#0F766E]">
                <Icon icon="lucide:user-check" className="size-3.5" />
                Menunggu Anda
              </span>
            )}
            {isSkipped && (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#64748B]">
                <Icon icon="lucide:circle-slash" className="size-3.5" />
                Dilewati
              </span>
            )}
            <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-muted ring-1 ring-border">
              {isSuccess ? `${run.input.length} → ${outCount} data` : `${run.input.length} data`}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
