<script lang="ts">
  import type { Item } from '../catalog.ts';
  import CopyButton from './CopyButton.svelte';
  import Icon from './Icon.svelte';

  type Props = {
    label: string;
    items: Item[];
  };

  let { label, items }: Props = $props();
  let viewMode = $state<'easy' | 'json'>('easy');
  const formatted = $derived(JSON.stringify(items, null, 2));

  function formatValue(val: unknown): { text: string; long: boolean } {
    if (val === null || val === undefined) return { text: '— (kosong)', long: false };
    if (typeof val === 'boolean') return { text: val ? 'Ya (true)' : 'Tidak (false)', long: false };
    if (typeof val === 'number') return { text: String(val), long: false };
    if (typeof val === 'string') return { text: val || '""', long: val.length > 60 || val.includes('\n') };
    const s = JSON.stringify(val);
    return { text: s, long: s.length > 60 };
  }
</script>

<details open={items.length <= 3} class="group rounded-[10px] border border-border bg-surface-subtle">
  <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-[12px] font-bold text-ink transition-colors hover:bg-canvas/70">
    <span class="flex items-center gap-2">
      <Icon icon="lucide:chevron-down" class="size-3.5 text-ink-muted transition-transform duration-200 -rotate-90 group-open:rotate-0" />
      <span>{label}</span>
    </span>
    <span class="rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-muted tabular-nums">
      {items.length} data
    </span>
  </summary>

  <div class="border-t border-border bg-surface p-3">
    <div class="mb-2.5 flex items-center justify-between gap-2">
      <div class="inline-flex rounded-[8px] border border-border bg-surface-subtle p-0.5 text-[11px] font-semibold">
        <button
          type="button"
          onclick={() => (viewMode = 'easy')}
          class="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 transition-colors {viewMode === 'easy'
            ? 'bg-surface text-transit shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:eye" class="size-3" />
          Ringkasan Mudah
        </button>
        <button
          type="button"
          onclick={() => (viewMode = 'json')}
          class="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 transition-colors {viewMode === 'json'
            ? 'bg-surface text-transit shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:braces" class="size-3" />
          JSON Teknis
        </button>
      </div>

      <CopyButton value={formatted} label={`Salin JSON ${label}`} />
    </div>

    {#if items.length === 0}
      <p class="rounded-[8px] border border-dashed border-border bg-surface-subtle px-3 py-2.5 text-center text-[12px] text-ink-muted">
        Tidak ada data pada bagian ini.
      </p>
    {:else if viewMode === 'easy'}
      <div class="animate-panel-enter space-y-2.5">
        {#each items as item, idx (idx)}
          {@const entries = Object.entries(item)}
          <div class="rounded-[8px] border border-border bg-surface-subtle p-2.5">
            <div class="mb-1.5 flex items-center justify-between text-[11px] font-bold text-ink-muted">
              <span>Data #{idx + 1}</span>
              <span class="font-mono text-[10px]">{entries.length} kolom</span>
            </div>
            {#if entries.length === 0}
              <p class="text-[12px] text-ink-muted">Data kosong ({'{}'})</p>
            {:else}
              <dl class="space-y-1.5">
                {#each entries as [k, v] (k)}
                  {@const formattedVal = formatValue(v)}
                  <div class="rounded-[6px] border border-border/70 bg-surface px-2.5 py-1.5 text-[12px] {formattedVal.long ? 'space-y-1' : 'flex items-baseline justify-between gap-3'}">
                    <dt class="shrink-0 font-semibold text-ink-muted">{k}</dt>
                    <dd class="{formattedVal.long ? 'whitespace-pre-wrap break-words text-[12px] leading-relaxed' : 'truncate font-medium'} text-ink">
                      {formattedVal.text}
                    </dd>
                  </div>
                {/each}
              </dl>
            {/if}
          </div>
        {/each}
      </div>
    {:else}
      <pre class="animate-panel-enter max-h-60 overflow-auto rounded-[8px] border border-border bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink">{formatted}</pre>
    {/if}
  </div>
</details>
