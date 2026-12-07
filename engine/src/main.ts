import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { createStore } from './store.ts';
import { flushNotifications, notify } from './engine.ts';
import { envInt, setActiveEnginePort } from './net.ts';
import { createScheduler } from './scheduler.ts';

const root = path.resolve(import.meta.dirname, '../..');
const workflowsDir = process.env.WORKFLOWS_DIR ?? path.join(root, 'workflows');
const store = createStore({
  workflowsDir,
  dbPath: process.env.DB_PATH ?? path.join(root, 'engine/data/executions.db'),
});
for (const e of store.interrupted) void notify(e, 'failed'); // Execution yang terputus saat engine mati
const port = envInt('PORT', 5050);
setActiveEnginePort(port);
// Default hanya dari mesin ini. Gunakan ENGINE_API_KEY jika membuka HOST=0.0.0.0 ke jaringan.
const hostname = process.env.HOST ?? '127.0.0.1';

const scheduler = createScheduler(store, workflowsDir);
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

const server = serve({ fetch: createApp(store, scheduler).fetch, port, hostname }, () =>
  console.log(`alur-in engine di http://${hostname}:${port}`),
);

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  scheduler.stopAll();
  if (retentionTimer) clearInterval(retentionTimer);
  server.close(async () => {
    await flushNotifications();
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
