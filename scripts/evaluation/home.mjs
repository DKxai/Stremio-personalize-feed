// Run from a built checkout. Only the TMDB transport and snapshot storage are simulated.
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const compiled = path => import(pathToFileURL(resolve('dist', path)));
const { FeedService } = await compiled('apps/api/services/feed.js');
const { TmdbClient } = await compiled('packages/metadata/tmdb.js');
const { LiveLibrary } = await compiled('packages/metadata/live-library.js');
const profile = {id:'bench', version:1, genres:['Drama'], favorites:[], likes:[], dislikes:[], watched:[]};
const samples = [];
for (let trial = 0; trial < 15; trial++) {
  const rows = new Map();
  const store = { read: async key => rows.get(key), write: async (key,value) => rows.set(key, structuredClone(value)) };
  let calls = 0;
  const fixed = () => new Date('2026-11-28T12:00:00Z');
  const client = new TmdbClient({token:'fixture'}, undefined, async input => {
    const url = new URL(input);
    const id = Number(url.pathname.split('/').at(-1));
    await delay(100);
    calls++;
    if (url.pathname.includes('/discover/')) {
      const offset = 20 * (Number(url.searchParams.get('page') || 1) - 1);
      return Response.json({total_pages:10, results:Array.from({length:20}, (_,i) => ({id:offset+i+1}))});
    }
    return Response.json({title:'Film '+id, release_date:'2025-01-01', external_ids:{imdb_id:'tt'+(1000000+id)}, genres:[{id:18}], vote_count:100, vote_average:8});
  });
  const service = new FeedService(new LiveLibrary(client, undefined, fixed), undefined, () => +fixed(), store, undefined, true);
  const page = skip => service.page(profile,'movie','recommended',{skip});
  const start = performance.now();
  const first = await page(0);
  const cold = performance.now()-start, firstCalls = calls;
  const warmStart = performance.now();
  await page(0);
  const warm = performance.now()-warmStart;
  const ids = new Set(first.map(t=>t.id));
  const scrollStart = performance.now();
  let next = await page(ids.size);
  const scroll = performance.now()-scrollStart, scrollCount = next.length;
  while (ids.size < 30) {
    const prev = ids.size;
    for (const title of next) ids.add(title.id);
    if (prev === ids.size) throw new Error('Cursor did not advance');
    if (ids.size < 30) next = await page(ids.size);
  }
  samples.push({cold,warm,scroll,to30:performance.now()-start,firstCount:first.length,firstCalls,scrollCount});
  await service.close();
  client.close();
}
const metrics = Object.fromEntries(Object.keys(samples[0]).map(k=>{
  const sorted = samples.map(s=>s[k]).sort((a,b)=>a-b);
  return [k,{p50:+sorted[7].toFixed(2),p95:+sorted[14].toFixed(2)}];
}));
console.log(JSON.stringify({trials:samples.length, metrics},null,2));
