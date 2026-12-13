import { createHash } from 'node:crypto';
import type { Response } from 'express';

type End = 'done' | 'timeout' | 'failed';
type Listener<T> = (value: T | undefined, end?: End) => void;
type Job<T> = {
  latest?: T;
  end?: End;
  read: (ready: (value: T) => boolean) => Promise<T | undefined>;
  subscribe: (notify: Listener<T>) => () => void;
};

// Retain only the newest complete snapshot. Scope it to the effective account,
// requesting IP, variants and resource arguments, never a title alone.
export function snapshotPool<T>(
  max: number,
  budget: number,
  ttl: number,
  retain: (value: T) => boolean = () => true
) {
  const jobs = new Map<string, Job<T>>();
  return (
    scope: unknown[],
    load: (publish: (value: T) => void) => Promise<void>
  ) => {
    const key = createHash('sha256')
      .update(JSON.stringify(scope))
      .digest('hex');
    const existing = jobs.get(key);
    if (existing) return existing;
    const listeners = new Set<Listener<T>>();
    const job: Job<T> = {
      read(ready) {
        return new Promise((resolve) => {
          const check: Listener<T> = (value, end) => {
            if (end || (value && ready(value))) {
              listeners.delete(check);
              resolve(value);
            }
          };
          listeners.add(check);
          check(job.latest, job.end);
        });
      },
      subscribe(notify) {
        if (!job.end) listeners.add(notify);
        if (job.latest) notify(job.latest);
        if (job.end) notify(undefined, job.end);
        return () => {
          listeners.delete(notify);
        };
      },
    };
    if (jobs.size >= max) {
      const stale = [...jobs].find(([, j]) => j.end);
      if (!stale) {
        job.end = 'failed';
        return job;
      }
      jobs.delete(stale[0]);
    }
    jobs.set(key, job);
    const publish = (value: T) => {
      if (job.end) return;
      job.latest = value;
      for (const listener of listeners) listener(value);
    };
    const finish = (end: End) => {
      if (job.end) return;
      clearTimeout(timer);
      job.end = end;
      for (const listener of listeners) listener(job.latest, end);
      listeners.clear();
      if (!job.latest || !retain(job.latest) || end === 'failed')
        jobs.delete(key);
      else
        setTimeout(() => {
          if (jobs.get(key) === job) jobs.delete(key);
        }, ttl).unref();
    };
    const timer = setTimeout(() => finish('timeout'), budget);
    timer.unref();
    void Promise.resolve()
      .then(() => load(publish))
      .then(
        () => finish('done'),
        () => finish('failed')
      );
    return job;
  };
}

export function pipeSnapshots<T>(
  res: Response,
  job: Job<T>,
  format: (value: T) => object
) {
  res.vary('Accept').set({
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'private, no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const start = performance.now();
  const unsubscribe = job.subscribe((value, end) => {
    if (res.destroyed || res.writableEnded) return;
    try {
      const event = end ? { [end]: true } : format(value!);
      res.write(
        JSON.stringify({
          ...event,
          ms: Math.round(performance.now() - start),
        }) + '\n'
      );
      if (end) res.end();
    } catch {
      res.end('{"failed":true}\n');
    }
  });
  res.once('close', unsubscribe);
}
