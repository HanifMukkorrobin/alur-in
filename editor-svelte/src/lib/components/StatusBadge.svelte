<script lang="ts">
  import Icon from './Icon.svelte';

  type Props = {
    status: 'running' | 'success' | 'failed' | 'skipped' | 'waiting';
  };

  let { status }: Props = $props();

  const meta = {
    waiting: {
      cls: 'bg-[#CCFBF1] text-[#0F766E] border-[#99F6E4]',
      label: 'Menunggu Persetujuan',
    },
    success: {
      cls: 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]',
      label: 'Selesai',
    },
    failed: {
      cls: 'bg-[#FEE2E2] text-[#B91C1C] border-[#FECACA]',
      label: 'Gagal',
    },
    skipped: {
      cls: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
      label: 'Dilewati',
    },
    running: {
      cls: 'bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]',
      label: 'Berjalan…',
    },
  } as const;
</script>

<span
  title={`Status teknis: ${status}`}
  class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold {meta[status].cls}"
>
  {#if status === 'running'}
    <Icon icon="lucide:loader-circle" class="size-3 animate-spin" />
  {:else if status === 'success'}
    <Icon icon="lucide:circle-check" class="size-3" />
  {:else if status === 'failed'}
    <Icon icon="lucide:circle-x" class="size-3" />
  {:else if status === 'waiting'}
    <Icon icon="lucide:user-check" class="size-3" />
  {:else}
    <Icon icon="lucide:circle-slash" class="size-3" />
  {/if}
  <span>{meta[status].label}</span>
</span>
