<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte';
  import { CATALOG, TONE_CLASSES, summarizeParams } from '../catalog.ts';
  import { getCanvasView, type FlowNode } from '../canvas-context.ts';
  import Icon from './Icon.svelte';

  let { id, data, selected }: NodeProps<FlowNode> = $props();

  const view = getCanvasView();

  const spec = $derived(CATALOG[data.type]);
  const tone = $derived(TONE_CLASSES[spec.tone]);
  const run = $derived(view.exec?.nodes[id]);
  const outCount = $derived(run?.output ? Object.values(run.output).flat().length : 0);
  const hasError = $derived(view.errorNodes.has(id));
  const isSkipped = $derived(run?.status === 'skipped');
  const isRunning = $derived(run?.status === 'running');
  const summary = $derived(summarizeParams(data.type, data.params, view.workflowId ?? undefined));
  const multiOutput = $derived(spec.outputs.length > 1);

  const borderClass = $derived(
    hasError
      ? 'border-2 border-fail bg-[#FEF2F2] shadow-[0_3px_10px_rgba(220,38,38,0.14)]'
      : isRunning
        ? 'border-2 border-coral bg-[#FFF7F5] shadow-[0_3px_12px_rgba(200,75,49,0.18)]'
        : selected
          ? 'border-2 border-pine-900 bg-surface shadow-[0_4px_12px_rgba(27,59,47,0.14)]'
          : isSkipped
            ? 'border border-dashed border-[#64748B] bg-[#F8FAFC] shadow-[0_1px_2px_rgba(22,36,29,0.04)]'
            : 'border border-border-strong bg-surface shadow-[0_1px_3px_rgba(22,36,29,0.06)] hover:border-pine-700',
  );

  const headerClass = $derived(
    isSkipped && !hasError ? 'bg-[#E2E8F0] text-[#334155] border-[#CBD5E1]' : tone.header,
  );
</script>

<div class="alur-node relative min-w-[216px] max-w-[256px] rounded-[6px] transition-[border-color,box-shadow,background-color] duration-200 ease-out {borderClass}">
  <div class="flex items-center justify-between gap-2 rounded-t-[5px] border-b px-2.5 py-1.5 text-[11px] font-semibold tracking-wide {headerClass}">
    <span class="flex items-center gap-1.5 truncate">
      <Icon icon={spec.icon} class="size-3.5 shrink-0" />
      <span class="truncate">{spec.label}</span>
    </span>
    <span class="font-mono text-[10px] uppercase">
      {multiOutput ? spec.outputs.join('/') : (spec.outputs[0] ?? 'akhir')}
    </span>
  </div>

  <div class="relative px-3 py-2.5 {multiOutput ? 'min-h-[58px] pr-14' : ''}">
    {#if !spec.trigger}
      <Handle type="target" position={Position.Left} style="top: 50%;" />
    {/if}

    <div class="flex items-center justify-between gap-2">
      <span class="truncate font-mono text-[13px] font-semibold {isSkipped ? 'text-[#334155]' : 'text-ink'}">{id}</span>
      {#if hasError}
        <Icon icon="lucide:circle-exclamation-point" class="size-4 shrink-0 text-fail" />
      {/if}
    </div>
    <p
      class="mt-1 truncate {summary.mono ? 'font-mono text-[11px]' : 'font-sans text-[12px]'} {isSkipped ? 'text-[#475569]' : 'text-ink-muted'}"
    >
      {summary.text}
    </p>

    {#each spec.outputs as outputName, index (outputName)}
      {@const top =
        spec.outputs.length === 1
          ? '50%'
          : `${28 + index * (44 / Math.max(1, spec.outputs.length - 1))}%`}
      {#if multiOutput}
        <span
          style="top: {top};"
          class="pointer-events-none absolute right-3 -translate-y-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold {outputName === 'true' || outputName === 'approved'
            ? 'bg-[#DCFCE7] text-[#166534]'
            : outputName === 'rejected'
              ? 'bg-[#FEE2E2] text-[#991B1B]'
              : 'bg-[#E2E8F0] text-[#334155]'}"
        >
          {outputName}
        </span>
      {/if}
      <Handle id={outputName} type="source" position={Position.Right} style="top: {top};" />
    {/each}
  </div>

  {#if run}
    <div class="flex items-center justify-between gap-2 rounded-b-[5px] border-t border-border/80 bg-surface-subtle/70 px-3 py-1.5 font-mono text-[11px] tabular-nums">
      {#if run.status === 'running'}
        <span class="inline-flex items-center gap-1 font-medium text-[#9A3412]">
          <Icon icon="lucide:loader-circle" class="size-3.5 animate-spin" />
          running
        </span>
      {:else if run.status === 'success'}
        <span class="inline-flex items-center gap-1 font-medium text-ok">
          <Icon icon="lucide:circle-check" class="size-3.5" />
          success
        </span>
      {:else if run.status === 'failed'}
        <span class="inline-flex items-center gap-1 font-medium text-fail">
          <Icon icon="lucide:circle-x" class="size-3.5" />
          failed
        </span>
      {:else if run.status === 'waiting'}
        <span class="inline-flex items-center gap-1 font-medium text-[#0F766E]">
          <Icon icon="lucide:user-check" class="size-3.5" />
          waiting
        </span>
      {:else if run.status === 'skipped'}
        <span class="inline-flex items-center gap-1 font-medium text-[#475569]">
          <Icon icon="lucide:circle-slash" class="size-3.5" />
          skipped
        </span>
      {/if}
      <span class={isSkipped ? 'text-[#475569]' : 'text-ink-muted'}>
        {run.status === 'success' ? `${run.input.length} → ${outCount} item` : `${run.input.length} item`}
      </span>
    </div>
  {/if}
</div>
