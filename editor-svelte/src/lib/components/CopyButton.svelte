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
  class="inline-flex items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 font-sans text-[11px] font-medium text-ink-muted hover:border-pine-700 hover:text-ink"
>
  <Icon icon={copied ? 'lucide:check' : 'lucide:copy'} class="size-3" />
  {copied ? 'Disalin' : 'Salin'}
</button>
