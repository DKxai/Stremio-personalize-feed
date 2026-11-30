import { AsyncLocalStorage } from 'node:async_hooks';

export type Priority = 'interactive' | 'home' | 'background';
const priorities: Record<Priority, number> = { interactive: 0, home: 1, background: 2 };
const context = new AsyncLocalStorage<Priority>();
export const currentPriority = (): Priority => context.getStore() ?? 'home';
export const withPriority = <T>(priority: Priority, task: () => T): T => context.run(priority, task);

interface Stat { count: number; errors: number; samples: number[] }
export class PerformanceMetrics {
  private readonly values = new Map<string, Stat>();
  private readonly counters = new Map<string, number>();
  increment(name: string) { if (this.counters.has(name) || this.counters.size < 80) this.counters.set(name, (this.counters.get(name) ?? 0) + 1); }
  record(name: string, ms: number, failed = false) {
    if (!this.values.has(name) && this.values.size >= 40) return;
    const stat = this.values.get(name) ?? { count: 0, errors: 0, samples: [] };
    stat.count++; if (failed) stat.errors++;
    stat.samples.push(Math.max(0, ms)); if (stat.samples.length > 128) stat.samples.shift();
    this.values.set(name, stat);
  }
  snapshot() {
    return { counters: Object.fromEntries(this.counters), latency: Object.fromEntries([...this.values].map(([name, stat]) => {
      const sorted = [...stat.samples].sort((a,b) => a-b);
      const percentile = (p: number) => Math.round(sorted[Math.max(0, Math.ceil(sorted.length*p)-1)] ?? 0);
      return [name, { count: stat.count, errors: stat.errors, samples: sorted.length, p50: percentile(.5), p95: percentile(.95) }];
    })) };
  }
}

export class AdaptiveTimeout {
  private readonly samples = new Map<string, number[]>();
  private readonly penalties = new Map<string, number>();
  constructor(private readonly initial = 8000, private readonly minimum = 2500, private readonly maximum = 10000) {}
  budget(group: string) {
    const values = this.samples.get(group) ?? [];
    const penalty = this.penalties.get(group) ?? 0;
    if (values.length < 8) return Math.min(this.maximum, this.initial + penalty);
    const sorted = [...values].sort((a,b)=>a-b);
    const p95 = sorted[Math.ceil(sorted.length*.95)-1]!;
    return Math.min(this.maximum, Math.max(this.minimum, Math.ceil(p95 * 1.8 + 500 + penalty)));
  }
  observe(group: string, ms: number, outcome: 'success' | 'timeout' | 'error') {
    if (outcome === 'timeout') this.penalties.set(group, Math.min(this.maximum, (this.penalties.get(group) ?? 0) + 1500));
    if (outcome !== 'success') return;
    const values = this.samples.get(group) ?? [];
    values.push(ms); if (values.length > 32) values.shift();
    this.samples.set(group, values);
    this.penalties.set(group, Math.max(0, (this.penalties.get(group) ?? 0) - 250));
  }
}
interface Job {
  key: string; priority: Priority; enqueued: number; timer: ReturnType<typeof setTimeout>;
  start: () => void; reject: (error: Error) => void;
}
export class SchedulerOverloaded extends Error { constructor() { super('Upstream queue capacity or deadline exceeded'); } }

/** Bounded queue. Interactive jobs can use every slot; background uses at most one. */
export class PriorityScheduler {
  private active = 0;
  private background = 0;
  private readonly queue: Job[] = [];
  private closed = false;
  constructor(private readonly slots = 4, private readonly maxQueued = 128, private readonly waitMs = 12000, private readonly metrics?: PerformanceMetrics, private readonly label = 'upstream') {}
  run<T>(key: string, priority: Priority, work: () => Promise<T>): Promise<T> {
    if (this.closed || this.queue.length >= this.maxQueued) return Promise.reject(new SchedulerOverloaded());
    return new Promise<T>((resolve, reject) => {
      const job: Job = { key, priority, enqueued: Date.now(), reject, timer: undefined!, start: () => {
        clearTimeout(job.timer);
        const low = job.priority === 'background';
        this.active++; if (low) this.background++;
        this.metrics?.record(this.label + '.queue', Date.now() - job.enqueued);
        void Promise.resolve().then(() => withPriority(job.priority, work)).then(resolve, reject).finally(() => {
          this.active--; if (low) this.background--; this.drain();
        });
      }};
      job.timer = setTimeout(() => {
        const index = this.queue.indexOf(job);
        if (index < 0) return;
        this.queue.splice(index, 1); this.metrics?.increment(this.label + '.queue_timeout');
        reject(new SchedulerOverloaded()); this.drain();
      }, this.waitMs);
      this.queue.push(job); this.drain();
    });
  }
  promote(key: string, priority: Priority) {
    for (const job of this.queue) if (job.key === key && priorities[priority] < priorities[job.priority]) job.priority = priority;
    this.drain();
  }
  private drain() {
    while (!this.closed && this.active < this.slots) {
      let best = -1;
      for (let i=0;i<this.queue.length;i++) {
        const job = this.queue[i]!;
        if (job.priority === 'background' && (this.background >= 1 || this.active >= Math.max(1,this.slots-1))) continue;
        if (best < 0 || priorities[job.priority] < priorities[this.queue[best]!.priority]) best = i;
      }
      if (best < 0) break;
      this.queue.splice(best,1)[0]!.start();
    }
  }
  close() {
    this.closed = true;
    for (const job of this.queue.splice(0)) { clearTimeout(job.timer); job.reject(new SchedulerOverloaded()); }
  }
  stats() { return { active: this.active, queued: this.queue.length, background: this.background }; }
}
