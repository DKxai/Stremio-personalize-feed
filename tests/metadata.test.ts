import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCinemetaProvider } from '../packages/metadata/cinemeta.js';
import { TITLES } from '../packages/metadata/fixtures.js';

test('Cinemeta preserves episode IDs and caches valid responses', async () => {
  const title = TITLES.find(t => t.type === 'series')!;
  let calls = 0;
  const videos = [{ id: title.id + ':1:1', title:'Episode 1', season:1, episode:1 }];
  const provider = createCinemetaProvider((async () => {
    calls++; return new Response(JSON.stringify({ meta:{ id:title.id,type:title.type,name:title.name,videos } }));
  }) as typeof fetch);
  const first = await provider(title);
  assert.deepEqual(first?.videos, videos);
  await provider(title); assert.equal(calls, 1);
});

test('upstream failure falls back for a movie and never invents series episodes', async () => {
  const provider = createCinemetaProvider((async () => { throw new Error('offline'); }) as typeof fetch);
  const movie = TITLES.find(t => t.type === 'movie')!;
  assert.equal((await provider(movie))?.id, movie.id);
  assert.equal(await provider(TITLES.find(t => t.type === 'series')!), null);
});

test('TMDB Retry-After pauses queued lookups and still serves cached titles', async () => {
  const { TmdbClient } = await import('../packages/metadata/tmdb.js');
  let calls = 0;
  const client = new TmdbClient({ token: 'test' }, undefined, async input => {
    calls++;
    if (String(input).includes('/warm?')) return Response.json({ id: 1 });
    return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
  });
  await client.get('warm');
  const results = await Promise.allSettled(Array.from({ length: 18 }, (_, i) => client.get('cold/' + i)));
  assert(results.every(r => r.status === 'rejected'));
  assert(calls <= 5);
  const before = calls;
  await assert.rejects(client.get('other'));
  assert.deepEqual(await client.get('warm'), { id: 1 });
  assert.equal(calls, before);
});

test('series lookup shares one read, survives restart and refreshes stale episodes without blocking',async()=>{
  const id='tt1234567';
  let time=0, calls=0, release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const disk=new Map<string,unknown>();
  const store={read:async(key:string)=>disk.get(key),write:async(key:string,value:unknown)=>{disk.set(key,value);}};
  const fetcher:typeof fetch=async()=>{
    calls++;
    if (calls===2) await gate;
    return Response.json({meta:{name:'Show',type:'series',id,videos:[{id:id+':1:'+calls}]}});
  };
  const first=createCinemetaProvider(fetcher,store,undefined,()=>time);
  const [a,b]=await Promise.all([first.series!(id),first.series!(id)]);
  assert.equal(calls,1);
  assert.equal(a?.videos?.[0]?.id,id+':1:1');
  assert.deepEqual(a,b);
  const second=createCinemetaProvider(fetcher,store,undefined,()=>time);
  assert.deepEqual(await second.series!(id),a);
  assert.equal(calls,1);
  time+=16*60_000;
  assert.deepEqual(await second.series!(id),a);
  assert.equal(calls,2);
  release();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await second.series!(id))?.videos?.[0]?.id,id+':1:2');
  time+=25*3600_000;
  assert.equal((await second.series!(id))?.videos?.[0]?.id,id+':1:3');
});

test('empty or cross-series metadata is never cached as a valid episode list',async()=>{
  for (const videos of [[],[{id:'tt9999999:1:1'}]]) {
    const provider=createCinemetaProvider(async()=>Response.json({meta:{id:'tt1234567',name:'Show',type:'series',videos}}));
    assert.equal(await provider.series!('tt1234567'),null);
  }
});

test('movie details coalesce, reuse SQLite after restart and refresh in the background',async()=>{
  const id='tt1234567';
  let clock=0, calls=0, release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const entries=new Map<string,unknown>();
  const store={read:async(key:string)=>entries.get(key),write:async(key:string,value:unknown)=>{entries.set(key,value);}};
  const fetcher:typeof fetch=async()=>{
    calls++;
    if (calls===2) await gate;
    return Response.json({meta:{type:'movie',id,name:'Title '+calls}});
  };
  const make=()=>createCinemetaProvider(fetcher,store,undefined,()=>clock).movie!;
  const first=make();
  const [a,b]=await Promise.all([first(id),first(id)]);
  assert.equal(calls,1);
  assert.deepEqual(a,b);
  clock=3_600_100;
  const next=make();
  assert.deepEqual(await next(id),a);
  assert.equal(calls,2);
  release();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await next(id))?.name,'Title 2');
  assert.equal(await next('../bad'),null);
  assert.equal(await next('tt9999999'),null);
});
