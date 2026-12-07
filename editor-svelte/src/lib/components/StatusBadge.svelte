<script lang="ts">
  import Icon from './Icon.svelte';

  type Props = {
    status: 'running' | 'success' | 'failed' | 'skipped' | 'waiting';
  };

  let { status }: Props = $props();

  const styleMap = {
    waiting: 'bg-[#CCFBF1] text-[#115E59] border-[#99F6E4]',
    success: 'bg-[#DCFCE7] text-[#166534] border-[#BBF7D0]',
    failed: 'bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]',
    skipped: 'bg-[#E2E8F0] text-[#334155] border-[#CBD5E1]',
    running: 'bg-[#FFEDD5] text-[#9A3412] border-[#FED7AA]',
  } as const;
</script>

<span class="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold {styleMap[status]}">
  {#if status === 'running'}
    <Icon icon="lucide:loader-circle" class="size-3 animate-spin" />
  {/if}
  {status}
</span>
