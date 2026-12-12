import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Profile, Title } from '../packages/shared/types.js';
import type { LibrarySource } from '../packages/metadata/live-library.js';
import { FeedService } from '../apps/api/services/feed.js';
import { HomeSnapshots, homeKey, type HomeSnapshot, type SnapshotStore } from '../apps/api/services/home-snapshot.js';
import { HomeWarmer } from '../apps/api/services/home-warmer.js';
import { PerformanceMetrics, PriorityScope, PriorityScheduler, withScope } from '../packages/shared/performance.js';

const profile:Profile={id:'owner',version:1,genres:['Drama'],favorites:[],likes:[],dislikes:[],watched:[]};
const titles=Array.from({length:40},(_,i):Title=>({id:'tt'+(1000000+i),name:'Film '+i,type:'movie',year:2025,releaseDate:'2025-01-01',genres:['Drama'],cast:[],directors:[],keywords:[],quality:.8,popularity:.5,originalLanguage:'ko'}));
class MemoryStore implements SnapshotStore {
  rows=new Map<string,unknown>();
  async read(key:string){return this.rows.get(key);}
  async write(key:string,value:unknown){this.rows.set(key,structuredClone(value));}
}
const makeSource=(onCall:()=>void):LibrarySource=>({
  mode:'tmdb',
  async candidates(){onCall();return {titles:titles.slice(0,16),source:'tmdb',revision:'one',more:true};},
  async homeCandidates(){onCall();return {titles:titles.slice(0,16),source:'tmdb',revision:'one',more:true};},
  async discoverPage(){onCall();return {titles:titles.slice(0,40),more:false};},
  async search(){return [];},async resolve(){return undefined;}
});
test('materialized first page survives restart; exact offset continues without duplicate; profile version and user isolate cache',async()=>{
  const store=new MemoryStore();const metrics=new PerformanceMetrics();let calls=0;
  const source=makeSource(()=>calls++);const now=()=>Date.UTC(2026,10,28,12);
  const first=new FeedService(source,undefined,now,store,metrics);
  const initial=await first.page(profile,'movie','recommended',{skip:0});
  assert.equal(initial.length,16);assert.equal(calls,1);
  await first.close();
  const restarted=new FeedService(source,undefined,now,store,metrics);
  const restored=await restarted.page(profile,'movie','recommended',{skip:0});
  assert.deepEqual(restored,initial);assert.equal(calls,1);
  const second=await restarted.page(profile,'movie','recommended',{skip:initial.length});
  assert.equal(second.length,24);assert.equal(new Set([...initial,...second].map(t=>t.id)).size,40);
  const changed=await restarted.page({...profile,version:2,dislikes:[initial[0]!.id]},'movie','recommended',{skip:0});
  assert(!changed.some(t=>t.id===initial[0]!.id));assert.equal(calls,3);
  await restarted.page({...profile,id:'another'},'movie','recommended',{skip:0});assert.equal(calls,4);
  assert.equal(metrics.snapshot().counters['home.disk_hit'],1);
  await restarted.close();
});
test('stale snapshot is returned without awaiting refresh; refresh is coalesced, staged and retains stale on failure',async()=>{
  let now=Date.UTC(2026,10,28,12);const store=new MemoryStore(),metrics=new PerformanceMetrics();
  const cache=new HomeSnapshots(store,metrics,()=>now);
  const identity={profile,type:'movie' as const,catalog:'recommended' as const};
  const old:HomeSnapshot={titles:titles.slice(0,16),nextPage:1,finished:false,generatedAt:now};
  await cache.save(identity,old);now+=21*60_000;
  assert.deepEqual(await cache.read(identity),old);assert(!cache.fresh(identity,old));
  let release!:(s:HomeSnapshot)=>void;const next={...old,titles:titles.slice(16,32),generatedAt:now};
  assert(cache.stage(identity,()=>new Promise(resolve=>{release=resolve;})));
  assert(!cache.stage(identity,async()=>next));assert.deepEqual(await cache.read(identity),old);
  release(next);
  for(let i=0;i<20&&!metrics.snapshot().latency['home.refresh'];i++)await new Promise(r=>setImmediate(r));
  assert.deepEqual(cache.take(identity),next);
  now+=21*60_000;
  assert(cache.stage(identity,async()=>{throw Error('upstream');}));
  for(let i=0;i<20&&metrics.snapshot().latency['home.refresh']?.count!==2;i++)await new Promise(r=>setImmediate(r));
  assert.deepEqual(await cache.read(identity),next);
  assert(!cache.stage(identity,async()=>next));
  await cache.close();
});
test('diversity only rearranges initial page, keeps every title and respects user scope',()=>{
  const cache=new HomeSnapshots(new MemoryStore(),new PerformanceMetrics());
  const id={profile,type:'movie' as const,catalog:'recommended' as const};
  cache.observe(id,titles.slice(0,8));
  const input=titles.slice(0,35);
  const output=cache.diversify({...id,catalog:'anime'},input,['recommended']);
  assert.deepEqual(output.slice(0,8).map(t=>t.id),titles.slice(8,16).map(t=>t.id));
  assert.deepEqual(output.slice(30),input.slice(30));assert.equal(new Set(output.map(t=>t.id)).size,35);
  assert.deepEqual(cache.diversify({...id,profile:{...profile,id:'other'},catalog:'anime'},input,['recommended']),input);
  assert.deepEqual(cache.diversify({...id,catalog:'trending'},input,['recommended']),input);
  assert.notEqual(homeKey({...id,catalog:'anime-episodes'},Date.UTC(2026,10,28,12)),homeKey({...id,catalog:'anime-episodes'},Date.UTC(2026,10,29,12)));
});
test('scope promotion lets a user joining a queued background request take interactive priority',async()=>{
  const scheduler=new PriorityScheduler(2,8,1000);
  let release!:()=>void;
  const blocker=scheduler.run('block','background',()=>new Promise<void>(r=>{release=r;}));
  const scope=new PriorityScope('background');
  const order:string[]=[];
  await Promise.resolve();
  const job=withScope(scope,()=>scheduler.run('shared','background',async()=>{order.push('shared');}));
  scope.promote('interactive');
  await job;assert.deepEqual(order,['shared']);release();await blocker;scheduler.close();
});
test('warmer prefetches at most two metadata entries per recommended row and rechecks profile',async()=>{
  let lookups=0,pre=0;
  const feed={warm:async()=>titles} as unknown as FeedService;
  const metrics=new PerformanceMetrics();
  const warmer=new HomeWarmer(feed,async()=>{lookups++;return profile;},async()=>{pre++;return null;},metrics);
  warmer.touch(profile);await warmer.tick();assert.equal(lookups,1);assert.equal(pre,2);
  await warmer.tick();assert.equal(lookups,2);assert.equal(pre,4);
  await warmer.close();await warmer.tick();assert.equal(pre,4);
});

test('Discover returns a useful partial page, prepares next page and preserves retry offsets',async()=>{
  let calls=0;
  const source:LibrarySource={...makeSource(()=>{}),async discoverPage(_p,_t,_c,page){
    calls++;
    return {titles:titles.slice((page-1)*16,page*16),more:page<3};
  }};
  const service=new FeedService(source,undefined,Date.now,undefined,new PerformanceMetrics(),true);
  try {
    const request=(skip:number)=>service.page(profile,'movie','animation',{skip,genre:'Tất cả'});
    // Use animation rows with the genre metadata expected by the engine.
    for(const t of titles) t.genres=['Animation'];
    const first=await request(0);
    assert.equal(first.length,16);assert.equal(calls,1);
    for(let i=0;i<100 && calls<3;i++)await new Promise(r=>setTimeout(r,10));
    assert.equal(calls,3);
    assert.deepEqual(await request(0),first);
    const next=await request(first.length);assert.equal(next.length,24);
    assert.equal(new Set([...first,...next].map(t=>t.id)).size,40);
    assert.deepEqual(await request(40),[]);
  } finally {await service.close();for(const t of titles)t.genres=['Drama'];}
});

test('source slice cursor continues within a single source page and preserves exact offsets',async()=>{
  let calls:Array<[number,number|undefined]>=[];
  const source:LibrarySource={...makeSource(()=>{}),async discoverPage(_p,_t,_c,page,_g,_country,offset){
    calls.push([page,offset]);
    const start=(page-1)*24+(offset??0);
    const end=Math.min(start+12,page*24,titles.length);
    return {titles:titles.slice(start,end),more:end<titles.length,nextOffset:end<page*24 && end<titles.length?(offset??0)+12:undefined};
  }};
  const service=new FeedService(source,undefined,Date.now,undefined,new PerformanceMetrics(),true);
  try {
    for(const t of titles)t.genres=['Animation'];
    let offset=0;const all:Title[]=[];
    while(offset<40){const page=await service.page(profile,'movie','animation',{skip:offset,genre:'Tất cả'});assert(page.length);all.push(...page);offset+=page.length;}
    assert.deepEqual(calls,[[1,0],[1,12],[2,0],[2,12]]);
    assert.equal(new Set(all.map(t=>t.id)).size,40);
  }finally{await service.close();for(const t of titles)t.genres=['Drama'];}
});

test('a changed source round after restart recovers newly inserted titles before the stored offset', async () => {
  const store = new MemoryStore();
  const oldOrder = '1'.repeat(64), newOrder = '2'.repeat(64);
  const offsets: Array<number|undefined> = [];
  const source: LibrarySource = {
    ...makeSource(()=>{}),
    async homeCandidates() {
      return {titles:titles.slice(0,8), source:'tmdb', revision:'old', more:true, nextOffset:8, sourceOrder:oldOrder};
    },
    async discoverPage(_profile,_type,_id,_page,_genre,_country,offset) {
      offsets.push(offset);
      const reordered = [titles[39]!,...titles.slice(0,39)];
      return {titles:offset === undefined ? reordered : reordered.slice(offset), more:false, sourceOrder:newOrder};
    },
  };
  const firstService = new FeedService(source,undefined,Date.now,store);
  const first = await firstService.page(profile,'movie','recommended',{skip:0});
  await firstService.close();
  const nextService = new FeedService(source,undefined,Date.now,store);
  try {
    const next = await nextService.page(profile,'movie','recommended',{skip:first.length});
    const last = await nextService.page(profile,'movie','recommended',{skip:first.length+next.length});
    assert.deepEqual(offsets,[8,undefined]);
    assert.equal(new Set([...first,...next,...last].map(t=>t.id)).size,40);
  } finally {await nextService.close();}
});

test('Home fills a sparse first screen after exclusions and keeps the retry identical', async () => {
  const restricted={...profile, watched:titles.slice(0,7).map(t=>t.id)};
  const source:LibrarySource={
    ...makeSource(()=>{}),
    async homeCandidates(){return {titles:titles.slice(0,8),source:'tmdb',revision:'one',more:true,nextOffset:8};},
    async discoverPage(){return {titles:titles.slice(8,14),more:false};},
  };
  const feed=new FeedService(source,undefined,Date.now,new MemoryStore());
  try {
    const first=await feed.page(restricted,'movie','recommended',{skip:0});
    assert.equal(first.length,7);
    assert(first.every(t=>!restricted.watched.includes(t.id)));
    assert.deepEqual(await feed.page(restricted,'movie','recommended',{skip:0}),first);
    assert.deepEqual(await feed.page(restricted,'movie','recommended',{skip:7}),[]);
  } finally {await feed.close();}
});

test('Home paints while remote history and snapshot writes are blocked', async t => {
  const gate = Promise.withResolvers<void>();
  let calls = 0, lookups = 0, writes = 0;
  const store = new MemoryStore();
  store.write = async () => { writes++; await gate.promise; };
  const source = makeSource(() => calls++);
  source.resolve = async () => { lookups++; await gate.promise; return undefined; };
  const feed = new FeedService(source, undefined, Date.now, store);
  const viewer = { ...profile, dislikes: [titles[0]!.id], watched: titles.slice(1,5).map(f => f.id) };
  const started = performance.now();
  const timer = setTimeout(() => gate.resolve(), 1500);
  try {
    const [a,b] = await Promise.all([0,1].map(() => feed.page(viewer,'movie','recommended',{skip:0})));
    t.diagnostic('Home row ready in ' + Math.round(performance.now()-started) + ' ms');
    assert.equal(calls,1);
    assert.equal(lookups,2);
    assert.equal(writes,1);
    assert.deepEqual(a,b);
    assert.equal(a!.length,11);
    assert.ok(a!.every(item => !viewer.dislikes.includes(item.id) && !viewer.watched.includes(item.id)));
  } finally {
    clearTimeout(timer);
    gate.resolve();
    await feed.close();
  }
});
