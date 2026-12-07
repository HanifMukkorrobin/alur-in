import { createContext, useContext } from 'react';
import { Icon } from '@iconify/react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { CATALOG, TONE_CLASSES, summarizeParams, type Execution, type NodeType } from './catalog.ts';

export type FlowNode = Node<{ type: NodeType; params: Record<string, unknown> }, 'alur'>;

export const CanvasViewContext = createContext<{
  exec: Execution | null;
  errorNodes: Set<string>;
  workflowId: string | null;
}>({
  exec: null,
  errorNodes: new Set(),
  workflowId: null,
});

export function AlurNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { exec, errorNodes, workflowId } = useContext(CanvasViewContext);
  const spec = CATALOG[data.type];
  const tone = TONE_CLASSES[spec.tone];
  const run = exec?.nodes[id];
  const outCount = run?.output ? Object.values(run.output).flat().length : 0;
  const hasError = errorNodes.has(id);
  const isSkipped = run?.status === 'skipped';
  const isRunning = run?.status === 'running';
  const summary = summarizeParams(data.type, data.params, workflowId ?? undefined);
  const multiOutput = spec.outputs.length > 1;

  const borderClass = hasError
    ? 'border-2 border-fail bg-[#FEF2F2] shadow-[0_3px_10px_rgba(220,38,38,0.14)]'
    : isRunning
      ? 'border-2 border-coral bg-[#FFF7F5] shadow-[0_3px_12px_rgba(200,75,49,0.18)]'
      : selected
        ? 'border-2 border-pine-900 bg-surface shadow-[0_4px_12px_rgba(27,59,47,0.14)]'
        : isSkipped
          ? 'border border-dashed border-[#64748B] bg-[#F8FAFC] shadow-[0_1px_2px_rgba(22,36,29,0.04)]'
          : 'border border-border-strong bg-surface shadow-[0_1px_3px_rgba(22,36,29,0.06)] hover:border-pine-700';

  const headerClass = isSkipped && !hasError ? 'bg-[#E2E8F0] text-[#334155] border-[#CBD5E1]' : tone.header;

  return (
    <div className={`alur-node relative min-w-[216px] max-w-[256px] rounded-[6px] transition-[border-color,box-shadow,background-color] duration-200 ease-out ${borderClass}`}>
      <div className={`flex items-center justify-between gap-2 rounded-t-[5px] border-b px-2.5 py-1.5 text-[11px] font-semibold tracking-wide ${headerClass}`}>
        <span className="flex items-center gap-1.5 truncate">
          <Icon icon={spec.icon} className="size-3.5 shrink-0" />
          <span className="truncate">{spec.label}</span>
        </span>
        <span className="font-mono text-[10px] uppercase">
          {multiOutput ? spec.outputs.join('/') : (spec.outputs[0] ?? 'akhir')}
        </span>
      </div>

      <div className={`relative px-3 py-2.5 ${multiOutput ? 'min-h-[58px] pr-14' : ''}`}>
        {!spec.trigger && <Handle type="target" position={Position.Left} style={{ top: '50%' }} />}

        <div className="flex items-center justify-between gap-2">
          <span className={`truncate font-mono text-[13px] font-semibold ${isSkipped ? 'text-[#334155]' : 'text-ink'}`}>{id}</span>
          {hasError && <Icon icon="lucide:circle-exclamation-point" className="size-4 shrink-0 text-fail" />}
        </div>
        <p
          className={`mt-1 truncate ${
            summary.mono ? 'font-mono text-[11px]' : 'font-sans text-[12px]'
          } ${isSkipped ? 'text-[#475569]' : 'text-ink-muted'}`}
        >
          {summary.text}
        </p>

        {spec.outputs.map((outputName, index) => {
          const top =
            spec.outputs.length === 1
              ? '50%'
              : `${28 + index * (44 / Math.max(1, spec.outputs.length - 1))}%`;
          return (
            <div key={outputName}>
              {multiOutput && (
                <span
                  style={{ top }}
                  className={`pointer-events-none absolute right-3 -translate-y-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    outputName === 'true' || outputName === 'approved'
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : outputName === 'rejected'
                        ? 'bg-[#FEE2E2] text-[#991B1B]'
                        : 'bg-[#E2E8F0] text-[#334155]'
                  }`}
                >
                  {outputName}
                </span>
              )}
              <Handle id={outputName} type="source" position={Position.Right} style={{ top }} />
            </div>
          );
        })}
      </div>

      {run && (
        <div className="flex items-center justify-between gap-2 rounded-b-[5px] border-t border-border/80 bg-surface-subtle/70 px-3 py-1.5 font-mono text-[11px] tabular-nums">
          {run.status === 'running' && (
            <span className="inline-flex items-center gap-1 font-medium text-[#9A3412]">
              <Icon icon="lucide:loader-circle" className="size-3.5 animate-spin" />
              running
            </span>
          )}
          {run.status === 'success' && (
            <span className="inline-flex items-center gap-1 font-medium text-ok">
              <Icon icon="lucide:circle-check" className="size-3.5" />
              success
            </span>
          )}
          {run.status === 'failed' && (
            <span className="inline-flex items-center gap-1 font-medium text-fail">
              <Icon icon="lucide:circle-x" className="size-3.5" />
              failed
            </span>
          )}
          {run.status === 'waiting' && (
            <span className="inline-flex items-center gap-1 font-medium text-[#0F766E]">
              <Icon icon="lucide:user-check" className="size-3.5" />
              waiting
            </span>
          )}
          {run.status === 'skipped' && (
            <span className="inline-flex items-center gap-1 font-medium text-[#475569]">
              <Icon icon="lucide:circle-slash" className="size-3.5" />
              skipped
            </span>
          )}
          <span className={isSkipped ? 'text-[#475569]' : 'text-ink-muted'}>
            {run.status === 'success' ? `${run.input.length} → ${outCount} item` : `${run.input.length} item`}
          </span>
        </div>
      )}
    </div>
  );
}
