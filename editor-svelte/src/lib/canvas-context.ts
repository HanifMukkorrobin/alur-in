import { getContext, setContext } from 'svelte';
import type { Node } from '@xyflow/svelte';
import type { Execution, NodeType } from './catalog.ts';

export type FlowNode = Node<{ type: NodeType; params: Record<string, unknown> }, 'alur'>;

export type CanvasView = {
  readonly exec: Execution | null;
  readonly errorNodes: Set<string>;
  readonly workflowId: string | null;
  readonly stepIndexMap: Map<string, number>;
};

const CANVAS_VIEW_KEY = Symbol('alur-canvas-view');

export function setCanvasView(view: CanvasView): void {
  setContext(CANVAS_VIEW_KEY, view);
}

export function getCanvasView(): CanvasView {
  return getContext<CanvasView>(CANVAS_VIEW_KEY);
}
