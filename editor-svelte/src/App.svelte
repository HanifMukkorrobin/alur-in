<script lang="ts">
  import { SvelteFlowProvider } from '@xyflow/svelte';
  import EditorShell from './lib/components/EditorShell.svelte';
</script>

<SvelteFlowProvider>
  <EditorShell />
</SvelteFlowProvider>
