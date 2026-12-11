// Reproduce a concurrent cold Home burst with disjoint result sets and fixed transport latency.
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const compiled = path => import(pathToFileURL(resolve(process.argv[2] || 'dist', path)));
const { FeedService } = await compiled('apps/api/services/feed.js');
const { TmdbClient } = await compiled('packages/metadata/tmdb.js');
const { LiveLibrary } = await compiled('packages/metadata/live-library.js');
const profile = {id:'bench', version:1, genres:['Drama'], favorites:[], likes:[], dislikes:[], watched:[]};
const shelves = ['recommended','lang-ko','lang-en','lang-ja','lang-zh','anime'];
const samples = [];
for (let trial = 0; trial < 12; trial++) {
  const items = new Map();
  let calls = 0;
  const client = new TmdbClient({token:'fixture'}, undefined, async input => {
    const url = new URL(input);
    calls++;
    await delay(25);
    if (url.pathname.includes('/discover/')) {
      const language = url.searchParams.get('with_original_language') || 'en';
      const anime = url.searchParams.get('with_genres') === '16';
      const results = Array.from({length:20}, () => {
        const id = items.size + 1;
        items.set(id, {name:'Film '+id, first_air_date:'2024-01-01', original_language:language,
          origin_country:[anime?'JP':'US'], external_ids:{imdb_id:'tt'+(1000000+id)}, genres:[{id:anime?16:18}]});
        return {id};
      });
      return Response.json({total_pages:1,results});
    }
    return Response.json(items.get(Number(url.pathname.split('/').at(-1))));
  });
  const store = {read:async()=>undefined,write:async()=>{}};
  const feed = new FeedService(new LiveLibrary(client),undefined,Date.now,store);
  const start = performance.now();
  const times = await Promise.all(shelves.map(async shelf=>{
    const titles = await feed.page(profile,'series',shelf,{skip:0});
    if (!titles.length) throw Error('Unexpected empty row: '+shelf);
    return performance.now()-start;
  }));
  samples.push({recommended:times[0],all:Math.max(...times),calls});
  await feed.close();
  client.close();
}
for (const key of Object.keys(samples[0])) {
  const sorted=samples.map(row=>row[key]).sort((a,b)=>a-b);
  console.log(key,'median',Math.round((sorted[5]+sorted[6])/2),'p95',Math.round(sorted[11]));
}
