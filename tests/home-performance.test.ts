import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LiveLibrary } from '../packages/metadata/live-library.js';
import { TmdbClient } from '../packages/metadata/tmdb.js';
import { FeedService } from '../apps/api/services/feed.js';
import { catalogViews } from '../packages/recommendation/views.js';
import type { Profile } from '../packages/shared/types.js';

const profile: Profile = { id:'perf', version:1, genres:['Drama'], favorites:[], likes:[], dislikes:[], watched:[] };
test('first recommended Home hydrates eight details and scroll can access the remaining first-round titles', async () => {
  let details = 0;
  const library = new LiveLibrary(new TmdbClient({ token:'test' }, undefined, async input => {
    const url = new URL(String(input));
    if (url.pathname.includes('/discover/')) {
      const offset = (Number(url.searchParams.get('page') ?? 1) - 1) * 20;
      return Response.json({ total_pages: 3, results: Array.from({ length:20 }, (_, i) => ({id: offset+i+1,genre_ids:[i===10?18:28]})) });
    }
    const id = Number(url.pathname.split('/').at(-1));
    details++;
    return Response.json({title:'Film '+id,release_date:'2026-01-01',external_ids:{imdb_id:'tt'+(1000000+id)},genres:[{id:18}],vote_count:100,vote_average:8,origin_country:['KR'],original_language:'ko'});
  }));
  const feed = new FeedService(library);
  const [first,duplicate] = await Promise.all([feed.page(profile,'movie','recommended',{skip:0}),feed.page(profile,'movie','recommended',{skip:0})]);
  assert.equal(first.length,8);
  assert(first.some(t=>t.id==="tt1000011"),"preferred genre beyond the first eight must enter the detail pool");
  assert.deepEqual(first,duplicate);
  assert.equal(details,8);
  const next = await feed.page(profile,'movie','recommended',{skip:first.length});
  assert(next.length > 0);
  assert.equal(new Set([...first,...next].map(t=>t.id)).size,first.length+next.length);
});
test('compact Home moves extra shelves into Discover and Gameshow is opt-in', () => {
  const normal = catalogViews();
  const compact = catalogViews({homeExtras:['compact-home','gameshow-home'],preferredLanguages:['ko','ja']});
  assert(compact.filter(v=>v.home).length < normal.filter(v=>v.home).length);
  assert(compact.find(v=>v.id==='gameshow')?.home);
  assert.equal(compact.find(v=>v.id==='lang-en')?.home,false);
  assert(compact.find(v=>v.id==='anime-episodes')?.home);
});

test('short Home reserves niche sources and scroll resumes after the same fused prefix across restart', async () => {
  const hydrated: number[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.includes('/discover/')) {
      const niche = url.searchParams.get('with_genres') === '16';
      const list = niche ? [91,92,93,94] : [1,2,3,4,5,6,7,8,9,10,11,12];
      return Response.json({total_pages:1,results:list.map(id=>({id}))});
    }
    const id = Number(url.pathname.split('/').at(-1));
    hydrated.push(id);
    return Response.json({title:'Film '+id, release_date:'2024-01-01', imdb_id:'tt'+(1000000+id), genres:[{id:18}]});
  };
  const rows = new Map<string,unknown>();
  const store = {read:async(key:string)=>rows.get(key), write:async(key:string,value:unknown)=>{rows.set(key,structuredClone(value));}};
  const build = () => new FeedService(new LiveLibrary(new TmdbClient({token:'fixture'},undefined,fetcher)),undefined,Date.now,store);
  const firstService=build();
  const first=await firstService.page(profile,'movie','recommended',{skip:0});
  assert.equal(first.length,8);
  assert(first.some(t=>t.id==='tt1000091'));
  const prefix = new Set(hydrated);
  await firstService.close();
  hydrated.length=0;
  const restored=build();
  try {
    assert.deepEqual(await restored.page(profile,'movie','recommended',{skip:0}),first);
    const second=await restored.page(profile,'movie','recommended',{skip:first.length});
    assert.equal(second.length,8);
    assert(hydrated.every(id=>!prefix.has(id)));
    assert.equal(new Set([...first,...second].map(t=>t.id)).size,16);
    assert.deepEqual(await restored.page(profile,'movie','recommended',{skip:16}),[]);
  } finally {await restored.close();}
});

test('history uses one shared local read and bounds remote lookups to recent evidence',async()=>{
  const ids=(prefix:number)=>Array.from({length:100},(_,i)=>'tt'+(prefix+i));
  const likes=ids(1000000),dislikes=ids(2000000),watched=ids(3000000);
  const p={...profile,likes,dislikes,watched};
  const batches:string[][]=[],lookups:string[]=[];
  const feed=new FeedService({
    mode:'tmdb', search:async()=>[],
    candidates:async()=>({titles:[],revision:'empty',source:'tmdb'}),
    cachedTitles:async ids=>{batches.push(ids);return [];},
    resolve:async id=>{lookups.push(id);return undefined;},
  });
  try {
    await Promise.all([feed.recommend(p,'movie','recommended'),feed.recommend(p,'series','recommended')]);
    assert.equal(batches.length,1);
    assert.equal(batches[0]!.length,64+24+40);
    assert.equal(lookups.length,8+4+8);
    assert(lookups.includes(dislikes[3]!));
    assert(!lookups.includes(likes[8]!));
  } finally {await feed.close();}
});

test('a missing history item cannot hold every Home row behind a slow remote lookup',async()=>{
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let calls=0;
  const {TITLES}=await import('../packages/metadata/fixtures.js');
  const batch={titles:TITLES.filter(t=>t.type==='movie').slice(0,12),revision:'warm',source:'tmdb' as const};
  const feed=new FeedService({
    mode:'tmdb',search:async()=>[],cachedTitles:async()=>[],
    resolve:async()=>{calls++; await gate;return undefined;},
    candidates:async()=>batch,homeCandidates:async()=>batch,
  },undefined,Date.now,undefined,undefined,true);
  const imported={...profile,likes:['tt9876543']};
  let deadline:ReturnType<typeof setTimeout>|undefined;
  try {
    const rows=await Promise.race([
      Promise.all([feed.page(imported,'movie','recommended',{skip:0}),feed.page(imported,'movie','gems',{skip:0})]),
      new Promise<never>((_,reject)=>{deadline=setTimeout(()=>reject(Error('Home stalled on history')),1500);}),
    ]);
    assert(rows[0].length>0);
    assert.equal(calls,1);
  } finally {clearTimeout(deadline);release();await feed.close();}
});
