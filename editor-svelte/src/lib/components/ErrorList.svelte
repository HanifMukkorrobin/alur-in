<script lang="ts">
  import type { ValidationError } from '../catalog.ts';
  import Icon from './Icon.svelte';

  type Props = {
    title?: string;
    errors: ValidationError[];
    onFocusNode?: (id: string) => void;
  };

  let { title, errors, onFocusNode }: Props = $props();
</script>

{#if errors.length > 0}
  <div class="animate-panel-enter rounded-[10px] border border-fail/35 bg-[#FEF2F2] p-3.5">
    <div class="mb-2 flex items-center gap-2 text-[12px] font-bold text-fail">
      <Icon icon="lucide:circle-exclamation-point" class="size-4 shrink-0" />
      <span>{title ?? 'Ada yang perlu diperbaiki'} ({errors.length})</span>
    </div>
    <ul class="space-y-2 text-[12px] text-[#991B1B]">
      {#each errors as e, i (i)}
        <li class="flex items-start justify-between gap-2 rounded-[8px] border border-fail/20 bg-white/80 p-2">
          <span class="leading-snug">{e.message}</span>
          {#if e.node && onFocusNode}
            <button
              type="button"
              onclick={() => onFocusNode(e.node!)}
              title={`Sorot langkah ${e.node} di kanvas`}
              class="inline-flex shrink-0 items-center gap-1 rounded-full border border-fail/35 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-fail transition-colors hover:bg-[#FEE2E2]"
            >
              <Icon icon="lucide:crosshair" class="size-3" />
              {e.node}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/if}
