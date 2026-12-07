import { BaseEdge, getBezierPath, type EdgeProps } from '@xyflow/react';

export function AlurEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps) {
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const isRunningEdge = Boolean((data as { running?: boolean } | undefined)?.running);

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} />
      {isRunningEdge && (
        <circle className="edge-packet" r="5" fill="#0284C7" stroke="#FFFFFF" strokeWidth="2">
          <animateMotion dur="0.95s" repeatCount="indefinite" path={edgePath} />
        </circle>
      )}
    </>
  );
}
