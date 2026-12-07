import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { createEventBus } from './events.ts';
import { createKnowledgeStore } from './knowledge.ts';
import { createStore } from './store.ts';
import { flushNotifications, notify } from './engine.ts';
import { envInt, setActiveEnginePort } from './net.ts';
import { createScheduler } from './scheduler.ts';
import { attachWebSocket } from './ws.ts';

const root = path.resolve(import.meta.dirname, '../..');
const workflowsDir = process.env.WORKFLOWS_DIR ?? path.join(root, 'workflows');
const store = createStore({
  workflowsDir,
  dbPath: process.env.DB_PATH ?? path.join(root, 'engine/data/executions.db'),
});
const knowledge = createKnowledgeStore({
  knowledgeDir: process.env.KNOWLEDGE_DIR ?? path.join(root, 'knowledge'),
  dbPath: process.env.KNOWLEDGE_DB_PATH ?? path.join(root, 'engine/data/knowledge.db'),
  getSharedCredential: store.getSharedCredential,
});
void knowledge.syncAll().catch((err) => console.error(`knowledge sync awal gagal: ${err instanceof Error ? err.message : err}`));
knowledge.startWatch();
for (const e of store.interrupted) void notify(e, 'failed'); // Execution yang terputus saat engine mati
const port = envInt('PORT', 5050);
setActiveEnginePort(port);
// Default hanya dari mesin ini. Gunakan ENGINE_API_KEY jika membuka HOST=0.0.0.0 ke jaringan.
const hostname = process.env.HOST ?? '127.0.0.1';

const events = createEventBus();
const scheduler = createScheduler(store, workflowsDir, knowledge, events);
scheduler.syncAll();

let retentionTimer: NodeJS.Timeout | undefined;
const days = Number(process.env.EXECUTION_RETENTION_DAYS);
if (Number.isInteger(days) && days > 0) {
  const prune = () => console.log(`retensi: ${store.pruneExecutions(days)} Execution lama dihapus`);
  prune();
  retentionTimer = setInterval(prune, 24 * 3_600_000);
  retentionTimer.unref();
} else if (process.env.EXECUTION_RETENTION_DAYS?.trim()) {
  console.warn(`EXECUTION_RETENTION_DAYS="${process.env.EXECUTION_RETENTION_DAYS}" tidak valid (harus bilangan bulat > 0); retensi Execution dimatikan`);
}

const server = serve({ fetch: createApp(store, scheduler, knowledge, events).fetch, port, hostname }, () =>
  console.log(`alur-in engine di http://${hostname}:${port}`),
);
const ws = attachWebSocket(server, events);

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  scheduler.stopAll();
  knowledge.stopWatch();
  if (retentionTimer) clearInterval(retentionTimer);
  ws.close();
  server.close(async () => {
    await flushNotifications();
    knowledge.close();
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
