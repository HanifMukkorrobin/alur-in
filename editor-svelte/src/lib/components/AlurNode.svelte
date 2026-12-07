<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte';
  import { CATALOG, TONE_CLASSES, humanizeNodeId, plainSummary } from '../catalog.ts';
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
  const isWaiting = $derived(run?.status === 'waiting');
  const isSuccess = $derived(run?.status === 'success');
  const stepNum = $derived(view.stepIndexMap.get(id));
  const friendlyTitle = $derived(humanizeNodeId(id));
  const summaryText = $derived(plainSummary(data.type, data.params, view.workflowId ?? undefined));
  const multiOutput = $derived(spec.outputs.length > 1);

  const cardShellClass = $derived(
    hasError
      ? 'border-2 border-fail bg-[#FEF2F2] shadow-[0_6px_18px_rgba(220,38,38,0.16)]'
      : isRunning
        ? 'border-2 border-transit bg-surface animate-running-ring'
        : isWaiting
          ? 'border-2 border-[#0F766E] bg-surface animate-waiting-ring'
          : selected
            ? `border-2 border-transit bg-surface shadow-[0_10px_24px_rgba(2,132,199,0.16)] ring-4 ${tone.ring}`
            : isSkipped
              ? 'border-2 border-dashed border-border-strong bg-surface-subtle/90 opacity-80 shadow-none'
              : 'border border-border-strong bg-surface shadow-[0_4px_14px_rgba(15,23,42,0.06)] hover:border-transit hover:shadow-[0_10px_24px_rgba(2,132,199,0.12)]',
  );

  const headerClass = $derived(
    isSkipped && !hasError ? 'bg-[#E2E8F0] text-[#334155] border-[#CBD5E1]' : tone.header,
  );
</script>

<div class="alur-node animate-node-enter relative min-w-[236px] max-w-[276px] rounded-[14px] transition-[border-color,box-shadow,background-color,opacity] duration-200 ease-out {cardShellClass}">
  <div class="flex items-center justify-between gap-2 rounded-t-[12px] border-b px-3 py-2 text-[12px] font-bold {headerClass}">
    <span class="flex min-w-0 items-center gap-1.5">
      <Icon icon={spec.icon} class="size-3.5 shrink-0" />
      <span class="truncate">{spec.friendlyLabel}</span>
    </span>
    {#if stepNum !== undefined}
      <span class="shrink-0 rounded-full bg-black/20 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
        {String(stepNum).padStart(2, '0')}
      </span>
    {/if}
  </div>

  <div class="alur-node-surface relative px-3.5 py-3 {multiOutput ? 'min-h-[68px] pr-24' : ''}">
    {#if !spec.trigger}
      <Handle type="target" position={Position.Left} style="top: 50%;" />
    {/if}

    <div class="flex items-center justify-between gap-2">
      <span class="truncate text-[14px] font-extrabold {isSkipped ? 'text-[#475569]' : 'text-ink'}">{friendlyTitle}</span>
      {#if hasError}
        <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FEE2E2] px-1.5 py-0.5 text-[10px] font-bold text-fail">
          <Icon icon="lucide:circle-exclamation-point" class="size-3" />
          Periksa
        </span>
      {:else}
        <span class="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted ring-1 ring-border">
          {id}
        </span>
      {/if}
    </div>

    <p
      class="mt-1.5 line-clamp-2 text-[12px] leading-snug {isSkipped ? 'text-[#64748B]' : 'text-ink-muted'}"
      title={summaryText}
    >
      {summaryText}
    </p>

    {#each spec.outputs as outputName, index (outputName)}
      {@const top =
        spec.outputs.length === 1
          ? '50%'
          : `${30 + index * (42 / Math.max(1, spec.outputs.length - 1))}%`}
      {@const label = spec.outputLabels?.[outputName] ?? outputName}
      {#if multiOutput}
        <span
          style="top: {top};"
          class="pointer-events-none absolute right-3 -translate-y-1/2 rounded-full border px-2 py-0.5 text-[10px] font-bold {outputName === 'true' || outputName === 'approved'
            ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#15803D]'
            : outputName === 'rejected'
              ? 'border-[#FECACA] bg-[#FEE2E2] text-[#B91C1C]'
              : 'border-border bg-surface-subtle text-ink-muted'}"
        >
          {label}
        </span>
      {/if}
      <Handle id={outputName} type="source" position={Position.Right} style="top: {top};" />
    {/each}
  </div>

  {#if run}
    <div class="relative overflow-hidden rounded-b-[12px] border-t border-border bg-surface-subtle px-3.5 py-2 text-[11px] tabular-nums">
      {#if isRunning}
        <div class="animate-progress-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-transit/15 to-transparent"></div>
      {/if}
      <div class="relative flex items-center justify-between gap-2">
        {#if isRunning}
          <span class="inline-flex items-center gap-1.5 font-bold text-transit">
            <Icon icon="lucide:loader-circle" class="size-3.5 animate-spin" />
            Sedang berjalan…
          </span>
        {:else if isSuccess}
          <span class="inline-flex items-center gap-1.5 font-bold text-ok">
            <Icon icon="lucide:circle-check" class="size-3.5" />
            Selesai
          </span>
        {:else if run.status === 'failed'}
          <span class="inline-flex items-center gap-1.5 font-bold text-fail">
            <Icon icon="lucide:circle-x" class="size-3.5" />
            Gagal
          </span>
        {:else if isWaiting}
          <span class="inline-flex items-center gap-1.5 font-bold text-[#0F766E]">
            <Icon icon="lucide:user-check" class="size-3.5" />
            Menunggu Anda
          </span>
        {:else if isSkipped}
          <span class="inline-flex items-center gap-1.5 font-semibold text-[#64748B]">
            <Icon icon="lucide:circle-slash" class="size-3.5" />
            Dilewati
          </span>
        {/if}

        <span class="rounded-full bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-muted ring-1 ring-border">
          {#if isSuccess}
            {run.input.length} → {outCount} data
          {:else}
            {run.input.length} data
          {/if}
        </span>
      </div>
    </div>
  {/if}
</div>
