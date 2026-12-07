<script lang="ts">
  import type { ToolCall } from '../catalog.ts';

  type Props = {
    calls: ToolCall[];
    onOpenExecution: (id: string) => void;
  };

  let { calls, onOpenExecution }: Props = $props();
</script>

<div class="space-y-2">
  <div class="text-[12px] font-bold text-ink">Alat Bantu yang Dipakai AI ({calls.length})</div>
  {#if calls.length === 0}
    <p class="rounded-[8px] border border-border bg-surface-subtle px-3 py-2 text-[12px] text-ink-muted">
      AI langsung menjawab tanpa perlu memanggil alat bantu tambahan.
    </p>
  {/if}
  {#each calls as c, i (i)}
    <details class="rounded-[10px] border border-border bg-surface-subtle">
      <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-mono text-[11px] font-semibold">
        <span class="truncate text-ink">Data #{c.item + 1} · {c.name}</span>
        <span class="rounded-full px-2 py-0.5 {c.status >= 200 && c.status < 400 ? 'bg-[#DCFCE7] text-ok' : 'bg-[#FEE2E2] text-fail'}">
          {c.status || 'error'}
        </span>
      </summary>
      {#if c.childExecutionId}
        <div class="flex items-center justify-between border-t border-border bg-surface px-3 py-2 text-[11px]">
          <span class="truncate font-mono text-ink-muted">Execution anak: {c.childExecutionId}</span>
          <button
            type="button"
            onclick={() => onOpenExecution(c.childExecutionId!)}
            class="shrink-0 rounded-full border border-border-strong bg-canvas px-2.5 py-0.5 font-semibold text-ink hover:border-transit hover:text-transit"
          >
            Buka
          </button>
        </div>
      {/if}
      <pre class="max-h-48 overflow-auto border-t border-border bg-surface p-2.5 font-mono text-[11px] text-ink">{JSON.stringify(
          { args: c.args, response: c.response },
          null,
          2,
        )}</pre>
    </details>
  {/each}
</div>
