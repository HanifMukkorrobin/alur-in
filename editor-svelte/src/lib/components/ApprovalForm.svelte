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
    return `inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-[11px] font-semibold transition-colors ${
      active
        ? tone === 'ok'
          ? 'border-ok bg-ok text-white'
          : 'border-fail bg-fail text-white'
        : 'border-border-strong bg-surface text-ink hover:border-pine-700'
    }`;
  }
</script>

<div class="space-y-3 rounded-[6px] border border-[#99F6E4] bg-[#F0FDFA] p-3">
  <div class="flex items-center justify-between gap-2">
    <span class="text-[12px] font-semibold text-[#115E59]">Menunggu keputusan · {run.input.length} Item</span>
    <div class="flex gap-1">
      <button type="button" onclick={() => (choice = run.input.map(() => 'approved'))} class={toggleClass(false, 'ok')}>
        Setujui semua
      </button>
      <button type="button" onclick={() => (choice = run.input.map(() => 'rejected'))} class={toggleClass(false, 'fail')}>
        Tolak semua
      </button>
    </div>
  </div>

  <ul class="space-y-2">
    {#each run.input as item, i (i)}
      <li class="rounded-[5px] border border-border bg-surface p-2.5">
        <div class="flex items-start justify-between gap-2">
          <span class="font-mono text-[11px] font-semibold text-ink-muted">Item {i}</span>
          <div class="flex shrink-0 gap-1">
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
          <p class="mt-1.5 text-[13px] text-ink">{run.meta.messages[i]}</p>
        {/if}
        <pre class="mt-1.5 max-h-32 overflow-auto rounded bg-canvas p-2 font-mono text-[11px] text-ink">{JSON.stringify(
            item,
            null,
            2,
          )}</pre>
      </li>
    {/each}
  </ul>

  <button
    type="button"
    onclick={submit}
    disabled={!ready || sending}
    class="inline-flex w-full items-center justify-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
  >
    <Icon icon={sending ? 'lucide:loader-circle' : 'lucide:send'} class="size-3.5 {sending ? 'animate-spin' : ''}" />
    {ready ? 'Kirim keputusan & lanjutkan' : `Putuskan semua Item (${decidedCount}/${run.input.length})`}
  </button>
</div>
