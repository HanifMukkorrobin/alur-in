<script lang="ts">
  import { untrack } from 'svelte';
  import type { Decision, NodeRun } from '../catalog.ts';
  import Icon from './Icon.svelte';

  type Props = {
    run: NodeRun;
    onDecide: (d: Decision) => Promise<void>;
  };

  let { run, onDecide }: Props = $props();

  let choice = $state<('approved' | 'rejected' | null)[]>(untrack(() => run.input.map(() => null)));
  let sending = $state(false);

  const ready = $derived(choice.every(Boolean));
  const decidedCount = $derived(choice.filter(Boolean).length);

  function pick(i: number, v: 'approved' | 'rejected') {
    choice = choice.map((x, j) => (j === i ? v : x));
  }

  async function submit() {
    sending = true;
    try {
      await onDecide({
        approved: choice.flatMap((c, i) => (c === 'approved' ? [i] : [])),
        rejected: choice.flatMap((c, i) => (c === 'rejected' ? [i] : [])),
      });
    } finally {
      sending = false;
    }
  }

  function toggleClass(active: boolean, tone: 'ok' | 'fail') {
    return `inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-all active:scale-[0.97] ${
      active
        ? tone === 'ok'
          ? 'border-ok bg-ok text-white shadow-xs'
          : 'border-fail bg-fail text-white shadow-xs'
        : 'border-border-strong bg-surface text-ink hover:border-transit'
    }`;
  }
</script>

<div class="animate-panel-enter space-y-3 rounded-[12px] border border-[#99F6E4] bg-[#F0FDFA] p-3.5">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div class="flex items-center gap-1.5 text-[12px] font-bold text-[#0F766E]">
      <Icon icon="lucide:user-check" class="size-4" />
      <span>Perlu Keputusan Anda · {run.input.length} data</span>
    </div>
    <div class="flex gap-1.5">
      <button type="button" onclick={() => (choice = run.input.map(() => 'approved'))} class={toggleClass(false, 'ok')}>
        Setujui semua
      </button>
      <button type="button" onclick={() => (choice = run.input.map(() => 'rejected'))} class={toggleClass(false, 'fail')}>
        Tolak semua
      </button>
    </div>
  </div>

  <ul class="space-y-2.5">
    {#each run.input as item, i (i)}
      <li class="rounded-[10px] border border-border bg-surface p-3 shadow-xs">
        <div class="flex items-center justify-between gap-2">
          <span class="rounded-full bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-bold text-ink-muted">Data #{i + 1}</span>
          <div class="flex shrink-0 gap-1.5">
            <button
              type="button"
              onclick={() => pick(i, 'approved')}
              class={toggleClass(choice[i] === 'approved', 'ok')}
              aria-pressed={choice[i] === 'approved'}
            >
              <Icon icon="lucide:check" class="size-3" /> Setujui
            </button>
            <button
              type="button"
              onclick={() => pick(i, 'rejected')}
              class={toggleClass(choice[i] === 'rejected', 'fail')}
              aria-pressed={choice[i] === 'rejected'}
            >
              <Icon icon="lucide:x" class="size-3" /> Tolak
            </button>
          </div>
        </div>
        {#if run.meta?.messages?.[i]}
          <p class="mt-2 rounded-[8px] bg-[#F0FDFA] px-2.5 py-2 text-[13px] font-medium text-ink">{run.meta.messages[i]}</p>
        {/if}
        <dl class="mt-2 space-y-1 text-[12px]">
          {#each Object.entries(item).slice(0, 4) as [k, v] (k)}
            <div class="flex items-baseline justify-between gap-2 rounded bg-surface-subtle px-2 py-1">
              <dt class="shrink-0 font-semibold text-ink-muted">{k}</dt>
              <dd class="truncate text-ink">{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
            </div>
          {/each}
        </dl>
      </li>
    {/each}
  </ul>

  <button
    type="button"
    onclick={submit}
    disabled={!ready || sending}
    class="inline-flex w-full items-center justify-center gap-1.5 rounded-[8px] bg-transit px-3 py-2 text-[13px] font-bold text-white shadow-xs transition-all hover:bg-transit-hover active:scale-[0.98] disabled:opacity-50"
  >
    <Icon icon={sending ? 'lucide:loader-circle' : 'lucide:send'} class="size-3.5 {sending ? 'animate-spin' : ''}" />
    {ready ? 'Kirim Keputusan & Lanjutkan Alur' : `Pilih keputusan untuk semua data (${decidedCount}/${run.input.length})`}
  </button>
</div>
