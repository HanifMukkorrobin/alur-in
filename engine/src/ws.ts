import type http from 'node:http';
import type { Duplex } from 'node:stream';
import type { ServerType } from '@hono/node-server';
import { WebSocket, WebSocketServer } from 'ws';
import { extractHostname, isOriginAllowed, LOOPBACK_HOSTS } from './app.ts';
import type { EventBus, ExecutionEvent } from './events.ts';
import { safeEqual } from './net.ts';
import { ID } from './store.ts';

type Subscription = {
  workflowIds: Set<string>;
  executionIds: Set<string>;
};

type ClientMessage = {
  type?: unknown;
  workflowId?: unknown;
  executionId?: unknown;
};

function rejectUpgrade(socket: Duplex, status: number, reason: string) {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function headerValue(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

function matchesSubscription(sub: Subscription, event: ExecutionEvent): boolean {
  if (sub.workflowIds.has(event.workflowId)) return true;
  if ('executionId' in event && sub.executionIds.has(event.executionId)) return true;
  return false;
}

/** Pasang server WebSocket `/ws` pada HTTP server dengan validasi Host, Origin, & ENGINE_API_KEY. */
export function attachWebSocket(server: ServerType, events: EventBus) {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Map<WebSocket, Subscription>();

  const unsubEvents = events.subscribe((event) => {
    const payload = JSON.stringify(event);
    for (const [ws, sub] of clients) {
      if (ws.readyState === WebSocket.OPEN && matchesSubscription(sub, event)) {
        ws.send(payload);
      }
    }
  });

  wss.on('connection', (ws, req) => {
    const sub: Subscription = { workflowIds: new Set(), executionIds: new Set() };
    try {
      const url = new URL(req.url ?? '/ws', 'http://localhost');
      const initialWf = url.searchParams.get('workflowId');
      if (initialWf && ID.test(initialWf)) sub.workflowIds.add(initialWf);
      const initialExec = url.searchParams.get('executionId');
      if (initialExec) sub.executionIds.add(initialExec);
    } catch {
      // Abaikan query tidak valid.
    }
    clients.set(ws, sub);

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      const wfId = typeof msg.workflowId === 'string' && ID.test(msg.workflowId) ? msg.workflowId : undefined;
      const execId = typeof msg.executionId === 'string' && msg.executionId.length > 0 ? msg.executionId : undefined;

      if (msg.type === 'subscribe') {
        if (wfId) sub.workflowIds.add(wfId);
        if (execId) sub.executionIds.add(execId);
        ws.send(JSON.stringify({ type: 'subscribed', ...(wfId && { workflowId: wfId }), ...(execId && { executionId: execId }) }));
      } else if (msg.type === 'unsubscribe') {
        if (wfId) sub.workflowIds.delete(wfId);
        if (execId) sub.executionIds.delete(execId);
        ws.send(JSON.stringify({ type: 'unsubscribed', ...(wfId && { workflowId: wfId }), ...(execId && { executionId: execId }) }));
      } else if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
    });
    ws.on('error', () => {
      clients.delete(ws);
    });
  });

  (server as http.Server).on('upgrade', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }
    if (pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    const bindHost = (process.env.HOST ?? '127.0.0.1').toLowerCase();
    if (LOOPBACK_HOSTS.has(bindHost)) {
      const reqHost = extractHostname(headerValue(req.headers.host) ?? '');
      if (!reqHost || !LOOPBACK_HOSTS.has(reqHost)) {
        rejectUpgrade(socket, 403, 'Forbidden');
        return;
      }
    }

    const origin = headerValue(req.headers.origin);
    if (origin !== undefined && !isOriginAllowed(origin)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const expectedKey = process.env.ENGINE_API_KEY;
    if (expectedKey) {
      const auth = headerValue(req.headers.authorization);
      const bearer = auth?.match(/^Bearer\s+(.+)$/i)?.[1];
      const given = headerValue(req.headers['x-engine-key']) ?? bearer ?? '';
      if (!given || !safeEqual(given, expectedKey)) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  return {
    close() {
      unsubEvents();
      for (const ws of clients.keys()) {
        ws.close();
      }
      clients.clear();
      wss.close();
    },
  };
}
