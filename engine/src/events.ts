import type { Execution, NodeRun } from './engine.ts';
import type { Item } from './nodes.ts';

export type ExecutionSummary = Pick<Execution, 'id' | 'workflowId' | 'status' | 'startedAt' | 'finishedAt'>;

export type ExecutionEvent =
  | {
      type: 'execution.started';
      workflowId: string;
      executionId: string;
      execution: ExecutionSummary;
    }
  | {
      type: 'execution.updated';
      workflowId: string;
      executionId: string;
      execution: ExecutionSummary;
      status: Execution['status'];
      output?: Item[];
      error?: string;
      finishedAt?: string;
    }
  | {
      type: 'execution.finished';
      workflowId: string;
      executionId: string;
      execution: ExecutionSummary;
      status: Execution['status'];
      output: Item[];
      error?: string;
      finishedAt?: string;
    }
  | {
      type: 'node.started';
      workflowId: string;
      executionId: string;
      nodeId: string;
      run: NodeRun;
    }
  | {
      type: 'node.finished';
      workflowId: string;
      executionId: string;
      nodeId: string;
      run: NodeRun;
      output?: Item[];
    }
  | {
      type: 'execution.deleted';
      workflowId: string;
      executionId: string;
    }
  | {
      type: 'executions.cleared';
      workflowId: string;
      deletedIds: string[];
      deleted: number;
    };

export type EventListener = (event: ExecutionEvent) => void;

export type EventBus = {
  emit: (event: ExecutionEvent) => void;
  subscribe: (listener: EventListener) => () => void;
};

export function toExecutionSummary(exec: Execution): ExecutionSummary {
  return {
    id: exec.id,
    workflowId: exec.workflowId,
    status: exec.status,
    startedAt: exec.startedAt,
    ...(exec.finishedAt !== undefined && { finishedAt: exec.finishedAt }),
  };
}

export function createEventBus(): EventBus {
  const listeners = new Set<EventListener>();
  return {
    emit(event) {
      for (const listener of listeners) {
        try {
          listener(event);
        } catch (err) {
          console.error(`event listener error: ${err instanceof Error ? err.message : err}`);
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
