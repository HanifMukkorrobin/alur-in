import type { Execution, ExecutionSummary, Item, NodeRun } from './catalog.ts';

export type ExecutionEvent =
  | { type: 'subscribed' | 'unsubscribed'; workflowId?: string; executionId?: string }
  | { type: 'pong' }
  | { type: 'execution.started'; workflowId: string; executionId: string; execution: ExecutionSummary }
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
  | { type: 'node.started'; workflowId: string; executionId: string; nodeId: string; run: NodeRun }
  | { type: 'node.finished'; workflowId: string; executionId: string; nodeId: string; run: NodeRun; output?: Item[] }
  | { type: 'execution.deleted'; workflowId: string; executionId: string }
  | { type: 'executions.cleared'; workflowId: string; deletedIds: string[]; deleted: number };

export function applyExecutionEvent(exec: Execution, ev: ExecutionEvent): Execution {
  if (!('executionId' in ev) || ev.executionId !== exec.id) return exec;
  if (ev.type === 'node.started' || ev.type === 'node.finished') {
    return {
      ...exec,
      nodes: { ...exec.nodes, [ev.nodeId]: ev.run },
      ...(ev.type === 'node.finished' && ev.output !== undefined && { output: ev.output }),
    };
  }
  if (ev.type === 'execution.updated') {
    return {
      ...exec,
      status: ev.status,
      ...(ev.output !== undefined && { output: ev.output }),
      ...(ev.error !== undefined && { error: ev.error }),
      ...(ev.finishedAt !== undefined && { finishedAt: ev.finishedAt }),
    };
  }
  if (ev.type === 'execution.finished') {
    return {
      ...exec,
      status: ev.status,
      output: ev.output,
      ...(ev.error !== undefined && { error: ev.error }),
      ...(ev.finishedAt !== undefined && { finishedAt: ev.finishedAt }),
    };
  }
  return exec;
}

export type ExecutionSocket = {
  setWorkflow: (workflowId: string | null) => void;
  setExecution: (executionId: string | null) => void;
  isConnected: () => boolean;
  close: () => void;
};

export function createExecutionSocket(opts: {
  onEvent: (ev: ExecutionEvent) => void;
  onOpen?: () => void;
}): ExecutionSocket {
  let ws: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let activeWorkflowId: string | null = null;
  let activeExecutionId: string | null = null;

  const send = (msg: Record<string, unknown>) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  };

  const connect = () => {
    if (closed || typeof WebSocket === 'undefined') return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${proto}//${location.host}/api/ws`);
    ws = socket;

    socket.onopen = () => {
      if (closed || ws !== socket) {
        socket.close();
        return;
      }
      attempt = 0;
      if (activeWorkflowId) send({ type: 'subscribe', workflowId: activeWorkflowId });
      if (activeExecutionId) send({ type: 'subscribe', executionId: activeExecutionId });
      opts.onOpen?.();
    };

    socket.onmessage = (e) => {
      try {
        const parsed = JSON.parse(String(e.data)) as ExecutionEvent;
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          opts.onEvent(parsed);
        }
      } catch {
        // Abaikan pesan tidak valid.
      }
    };

    socket.onclose = () => {
      if (ws === socket) ws = null;
      if (closed) return;
      const delay = Math.min(10_000, 500 * Math.pow(2, attempt++));
      retryTimer = setTimeout(connect, delay);
    };

    socket.onerror = () => {
      // Penanganan reconnect dilakukan di onclose.
    };
  };

  connect();

  return {
    setWorkflow(id) {
      if (id === activeWorkflowId) return;
      if (activeWorkflowId) send({ type: 'unsubscribe', workflowId: activeWorkflowId });
      activeWorkflowId = id;
      if (activeWorkflowId) send({ type: 'subscribe', workflowId: activeWorkflowId });
    },
    setExecution(id) {
      if (id === activeExecutionId) return;
      if (activeExecutionId) send({ type: 'unsubscribe', executionId: activeExecutionId });
      activeExecutionId = id;
      if (activeExecutionId) send({ type: 'subscribe', executionId: activeExecutionId });
    },
    isConnected: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
      ws = null;
    },
  };
}
