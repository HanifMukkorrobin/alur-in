import fs from 'node:fs';
import { Cron } from 'croner';
import { validate } from './schema.ts';
import { execute } from './engine.ts';
import type { EventBus } from './events.ts';
import type { KnowledgeStore } from './knowledge.ts';
import { ID, type Store } from './store.ts';

/**
 * Menjalankan workflow ber-Schedule Trigger. Jadwal yang terlewat saat engine mati tidak disusul,
 * dan Execution yang masih berjalan/menunggu tidak menahan jadwal berikutnya.
 */
export function createScheduler(store: Store, watchDir?: string, knowledge?: KnowledgeStore, events?: EventBus) {
  const jobs = new Map<string, { job: Cron; spec: string }>();

  /** Samakan jadwal satu workflow dengan isi file-nya (baru, berubah, atau dihapus) secara idempoten. */
  const sync = (id: string) => {
    let raw: unknown;
    try {
      raw = store.getWorkflow(id);
    } catch (e) {
      jobs.get(id)?.job.stop();
      jobs.delete(id);
      throw e;
    }
    const v = validate(raw);
    const trigger = v.ok ? v.order.find((n) => n.type === 'scheduleTrigger') : undefined;
    if (!v.ok || trigger?.type !== 'scheduleTrigger') {
      jobs.get(id)?.job.stop();
      jobs.delete(id);
      return;
    }
    const spec = `${trigger.params.cron}\0${trigger.params.timezone ?? ''}`;
    if (jobs.get(id)?.spec === spec) return;
    jobs.get(id)?.job.stop();
    const job = new Cron(trigger.params.cron, { timezone: trigger.params.timezone, protect: false }, async () => {
      try {
        const latest = validate(store.getWorkflow(id));
        if (!latest.ok) return;
        const exec = await execute(store, id, latest, [{ firedAt: new Date().toISOString() }], undefined, undefined, knowledge, events);
        if (exec.status === 'failed') console.error(`schedule "${id}": ${exec.error}`);
      } catch (e) {
        console.error(`schedule "${id}": ${(e as Error).message}`);
      }
    });
    jobs.set(id, { job, spec });
  };

  // Edit file di luar API (edit manual, git pull) ikut menyinkronkan jadwal. Debounce karena fs.watch sering mengirim event ganda.
  const timers = new Map<string, NodeJS.Timeout>();
  const watcher = watchDir
    ? fs.watch(watchDir, (_, filename) => {
        const id = filename?.endsWith('.json') ? filename.slice(0, -5) : undefined;
        if (!id || !ID.test(id)) return;
        clearTimeout(timers.get(id));
        timers.set(
          id,
          setTimeout(() => {
            timers.delete(id);
            try {
              sync(id);
            } catch (e) {
              console.error(`schedule "${id}": ${(e as Error).message}`);
            } // mis. JSON belum lengkap ditulis
          }, 200),
        );
      })
    : undefined;
  watcher?.on('error', (e) => console.error(`scheduler watch error: ${e.message}`));

  return {
    sync,
    // Satu file workflow rusak tidak boleh menggagalkan start engine atau jadwal workflow lain.
    syncAll: () =>
      store.listWorkflows().forEach((w) => {
        try {
          sync(w.id);
        } catch (e) {
          console.error(`schedule "${w.id}": ${(e as Error).message}`);
        }
      }),
    stopAll: () => {
      watcher?.close();
      timers.forEach(clearTimeout);
      timers.clear();
      jobs.forEach(({ job }) => job.stop());
      jobs.clear();
    },
  };
}

export type Scheduler = ReturnType<typeof createScheduler>;
