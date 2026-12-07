<script lang="ts">
  import type { ToolCall } from '../catalog.ts';

  type Props = {
    calls: ToolCall[];
  };

  let { calls }: Props = $props();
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
      <pre class="max-h-48 overflow-auto border-t border-border bg-surface p-2 font-mono text-[11px] text-ink">{JSON.stringify(
          { args: c.args, response: c.response },
          null,
          2,
        )}</pre>
    </details>
  {/each}
</div>
