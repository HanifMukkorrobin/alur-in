<script lang="ts">
  import Icon from './Icon.svelte';

  type Props = {
    value: string;
    label: string;
  };

  let { value, label }: Props = $props();
  let copied = $state(false);

  function copy() {
    void navigator.clipboard?.writeText(value);
    copied = true;
    setTimeout(() => {
      copied = false;
    }, 1400);
  }
</script>

<button
  type="button"
  onclick={copy}
  aria-label={label}
  class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-sans text-[11px] font-semibold transition-all active:scale-[0.97] {copied
    ? 'border-[#BBF7D0] bg-[#DCFCE7] text-ok'
    : 'border-border bg-surface text-ink-muted hover:border-transit hover:text-transit'}"
>
  <Icon icon={copied ? 'lucide:check' : 'lucide:copy'} class="size-3" />
  {copied ? 'Tersalin' : 'Salin'}
</button>
