<script lang="ts">
  import type { ToolCall } from '../catalog.ts';

  type Props = {
    calls: ToolCall[];
    onOpenExecution: (id: string) => void;
  };

  let { calls, onOpenExecution }: Props = $props();
</script>

<div class="space-y-1.5">
  <div class="text-[12px] font-semibold text-ink">Panggilan Tool ({calls.length})</div>
  {#if calls.length === 0}
    <p class="text-[12px] text-ink-muted">Model menjawab tanpa memanggil Tool.</p>
  {/if}
  {#each calls as c, i (i)}
    <details class="rounded-[5px] border border-border bg-surface-subtle">
      <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 font-mono text-[11px]">
        <span class="truncate text-ink">Item {c.item} · {c.name}</span>
        <span class={c.status >= 200 && c.status < 400 ? 'text-ok' : 'text-fail'}>{c.status || 'error'}</span>
      </summary>
      {#if c.childExecutionId}
        <div class="flex items-center justify-between border-t border-border bg-surface px-2.5 py-1.5 text-[11px]">
          <span class="truncate font-mono text-ink-muted">Execution anak: {c.childExecutionId}</span>
          <button
            type="button"
            onclick={() => onOpenExecution(c.childExecutionId!)}
            class="shrink-0 rounded border border-border-strong bg-canvas px-2 py-0.5 font-semibold text-ink hover:border-pine-700"
          >
            Buka
          </button>
        </div>
      {/if}
      <pre class="max-h-48 overflow-auto border-t border-border bg-surface p-2 font-mono text-[11px] text-ink">{JSON.stringify(
          { args: c.args, response: c.response },
          null,
          2,
        )}</pre>
    </details>
  {/each}
</div>
