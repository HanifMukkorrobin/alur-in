<script lang="ts">
  import { LUCIDE_SUBSET, type LucideIconName } from '../icons.ts';

  type Props = {
    icon: string;
    class?: string;
  };

  let { icon, class: className = 'size-4' }: Props = $props();

  const body = $derived.by(() => {
    const key = (icon.startsWith('lucide:') ? icon.slice('lucide:'.length) : icon) as LucideIconName;
    return LUCIDE_SUBSET.icons[key]?.body ?? '';
  });
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 24 24"
  class={className}
  aria-hidden="true"
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {@html body}
</svg>
