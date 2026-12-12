// Work the server does by itself on a timer (release expired options, raise reminders…).
// A module registers a job at load; main.ts starts the timers after the server listens. Tests call the job functions directly.
import { withOwner, withTenant } from '../core/db';
import { systemCtx, type WorkCtx } from '../core/http';

interface Job {
  name: string;
  everyMinutes: number;
  /** Runs once per active agency, in that agency's own transaction. */
  perAgency: (ctx: WorkCtx) => Promise<void>;
}

const jobs = new Map<string, Job>();
const timers: NodeJS.Timeout[] = [];

/** Register (or replace) a job. Keep each run short and safe to repeat. */
export function registerJob(name: string, everyMinutes: number, perAgency: (ctx: WorkCtx) => Promise<void>): void {
  jobs.set(name, { name, everyMinutes, perAgency });
}

/** Run one job now for every agency that is not closed. One agency failing does not stop the others. */
export async function runJob(name: string, log: (message: string) => void = () => undefined): Promise<void> {
  const job = jobs.get(name);
  if (!job) throw new Error(`Unknown job ${name}`);
  const agencies = await withOwner((db) => db.query<{ id: string }>(`SELECT id FROM agency WHERE status IN ('trial', 'active')`));
  for (const agency of agencies) {
    try {
      await withTenant(agency.id, null, async (db) => job.perAgency(await systemCtx(db, agency.id)));
    } catch (err) {
      log(`[job ${name}] agency ${agency.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

export function startJobs(log: (message: string) => void): void {
  for (const job of jobs.values()) {
    const tick = () => void runJob(job.name, log).catch((err) => log(`[job ${job.name}] ${err instanceof Error ? err.message : String(err)}`));
    const timer = setInterval(tick, job.everyMinutes * 60_000);
    timer.unref();
    timers.push(timer);
    // First run shortly after start, so a restart never delays the work by a whole period.
    setTimeout(tick, 15_000).unref();
  }
}

export function stopJobs(): void {
  for (const timer of timers) clearInterval(timer);
  timers.length = 0;
}

export function jobNames(): string[] {
  return [...jobs.keys()];
}
