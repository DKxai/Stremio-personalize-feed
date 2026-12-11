import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdaptiveTimeout, PriorityScheduler, PerformanceMetrics } from '../packages/shared/performance.js';

test('priority queue reserves capacity and promotes queued work before lower priority jobs', async () => {
  const order: string[] = [];
  const scheduler = new PriorityScheduler(2, 8, 1000);
  let release!: () => void;
  const blocker = scheduler.run('block','background',()=>new Promise<void>(resolve=>{release=resolve;}));
  const low = scheduler.run('low','background',async()=>{order.push('low');});
  await Promise.resolve();
  let unblock!: () => void;
  const normal = scheduler.run('normal','home',()=>new Promise<void>(resolve=>{unblock=resolve;}));
  await Promise.resolve();
  const second = scheduler.run('second','home',async()=>{order.push('second');});
  const high = scheduler.run('high','interactive',async()=>{order.push('high');});
  scheduler.promote('low','interactive');
  unblock();
  await Promise.all([normal,low,high,second]);
  assert.deepEqual(order,['low','high','second']);
  release(); await blocker; scheduler.close();
});
test('adaptive timeout has warmup, bounds and failure recovery; metrics have percentiles',()=>{
  const timeout = new AdaptiveTimeout();
  assert.equal(timeout.budget('detail'),8000);
  for(let i=0;i<8;i++) timeout.observe('detail',100,'success');
  assert.equal(timeout.budget('detail'),2500);
  timeout.observe('detail',2500,'timeout');
  assert(timeout.budget('detail')>=2500);
  for(let i=0;i<20;i++) timeout.observe('detail',10000,'timeout');
  assert.equal(timeout.budget('detail'),10000);
  const metrics=new PerformanceMetrics();
  for(let i=1;i<=100;i++) metrics.record('catalog',i,i===100);
  assert.deepEqual(metrics.snapshot().latency.catalog,{count:100,errors:1,samples:100,p50:50,p95:95});
});

test('interactive requests outrank first recommendations which outrank ordinary shelves',async()=>{
  const queue=new PriorityScheduler(1,8,1000);
  const order:string[]=[];
  let release!:()=>void;
  const blocker=queue.run('first','home',()=>new Promise<void>(resolve=>{release=resolve;}));
  await Promise.resolve();
  const tasks=(['home','recommended','interactive'] as const).map(p=>queue.run(p,p,async()=>{order.push(p);}));
  release();
  await Promise.all([blocker,...tasks]);
  assert.deepEqual(order,['interactive','recommended','home']);
  queue.close();
});
