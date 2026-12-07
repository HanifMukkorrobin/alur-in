<script lang="ts">
  import { BaseEdge, getBezierPath, type EdgeProps } from '@xyflow/svelte';

  let { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style, markerEnd, data }: EdgeProps =
    $props();

  const [edgePath] = $derived(
    getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    }),
  );

  const isRunningEdge = $derived(Boolean((data as { running?: boolean } | undefined)?.running));
</script>

<BaseEdge {id} path={edgePath} {style} {markerEnd} />

{#if isRunningEdge}
  <circle class="edge-packet" r="5" fill="#0284C7" stroke="#FFFFFF" stroke-width="2">
    <animateMotion dur="0.95s" repeatCount="indefinite" path={edgePath} />
  </circle>
{/if}
