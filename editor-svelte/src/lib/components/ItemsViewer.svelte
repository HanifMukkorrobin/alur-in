<script lang="ts">
  import type { Item } from '../catalog.ts';
  import CopyButton from './CopyButton.svelte';
  import Icon from './Icon.svelte';

  type Props = {
    label: string;
    items: Item[];
  };

  let { label, items }: Props = $props();
  const formatted = $derived(JSON.stringify(items, null, 2));
</script>

<details open={items.length <= 3} class="group rounded-[5px] border border-border bg-surface-subtle">
  <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[12px] font-semibold text-ink">
    <span class="flex items-center gap-1.5">
      <Icon icon="lucide:chevron-down" class="size-3.5 text-ink-muted transition-transform -rotate-90 group-open:rotate-0" />
      <span>{label}</span>
    </span>
    <span class="rounded bg-canvas px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-muted tabular-nums">
      {items.length} item
    </span>
  </summary>
  <div class="border-t border-border bg-surface p-2">
    <div class="mb-1.5 flex justify-end">
      <CopyButton value={formatted} label={`Salin JSON ${label}`} />
    </div>
    <pre class="max-h-60 overflow-auto rounded bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink">{formatted}</pre>
  </div>
</details>
