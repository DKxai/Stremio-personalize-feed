import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sports, SportsHub, hlsEdge, isEventLive } from '../apps/api/services/sports.js';

const now = Date.parse('2026-12-11T19:00:00Z');
const event = {id:'streamed:football-match-123',name:'A vs B',category:'football',releaseInfo:'LIVE',description:'LIVE NOW'};
const fixture = (n:number) => ['#EXTM3U','#EXT-X-TARGETDURATION:4','#EXT-X-MEDIA-SEQUENCE:'+n,'#EXTINF:4,',n+'.ts'].join('\n');
const manifest='https://sports.example/private/manifest.json';

const highfly = () => Response.json({catalogs:[
  {id:'sports_live',type:'sport',name:'Live Now'},{id:'sports_today',type:'sport',name:'Today'},
]});

test('Live Now omits always-on TV, recorded, delayed, future and expired matches',()=>{
  assert(isEventLive(event,now));
  assert(!isEventLive(event,now,{...event,description:'Postponed'}));
  assert(!isEventLive({...event,released:'2026-12-12T19:00:00Z'},now,event));
  for (const id of ['leaf:sky-sports-f1','recap:match','unexpected:1']) assert(!isEventLive({...event,id},now));
  for (const description of ['LIVE NOW · Postponed','LIVE NOW · Replay','Live IPTV Recording · LIVE NOW','OFFLINE','Today']) {
    assert(!isEventLive({...event,description},now));
  }
  for (const releaseInfo of ['11 Dec 2026 · 19:30 UTC','11 Dec 2026 · 12:00 UTC']) {
    assert(!isEventLive(event,now,{...event,releaseInfo}));
  }
  assert(isEventLive(event,now,{...event,releaseInfo:'11 Dec 2026 · 18:30 UTC'}));
});
test('HLS frozen, stale, future and finite playlists fail closed',()=>{
  assert.equal(hlsEdge(fixture(10),now)?.edge,11);
  for (const data of ['<html>login</html>',fixture(1)+'\n#EXT-X-ENDLIST',fixture(2)+'\n#EXT-X-PLAYLIST-TYPE:VOD',
    fixture(2).replace('#EXTINF','#EXT-X-PROGRAM-DATE-TIME:2026-12-11T18:01:00Z\n#EXTINF'),
    fixture(2).replace('#EXTINF','#EXT-X-PROGRAM-DATE-TIME:2026-12-11T20:01:00Z\n#EXTINF')]) {
    assert.equal(hlsEdge(data,now),undefined);
  }
});
test('Sports verifies a moving variant, coalesces probes and drops ended events on recheck',async()=>{
  let clock=now, counter=0, finished=false, segments=0;
  const fetcher:typeof fetch = async (input,options)=>{
    const url=new URL(String(input));
    assert.equal(options?.redirect,'error');
    if (url.pathname.endsWith('/manifest.json')) return highfly();
    if (url.pathname.includes('/catalog/')) return Response.json({metas:finished ? [] : [event,event,{...event,id:'leaf:tv'}]});
    if (url.pathname.includes('/stream/')) return Response.json({streams:[{name:'Feed',url:'https://cdn.example/index.m3u8'}]});
    if (url.pathname==='/index.m3u8') return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=12000\nlow.m3u8');
    if (url.pathname==='/low.m3u8') return new Response(fixture(++counter));
    assert.equal(url.pathname,'/2.ts');
    segments++;
    return new Response(new Uint8Array([0x47,0,1,2]),{status:206});
  };
  const sports=new Sports(manifest,['https://cdn.example'],fetcher,()=>clock,async()=>{});
  const [a,b]=await Promise.all([sports.events(false),sports.events(false)]);
  assert.deepEqual(a,b);
  assert.equal(a.length,1);
  assert.equal(a[0]?.group,'Bóng đá');
  assert.equal(counter,2);
  assert.equal(segments,1);
  assert.equal((await sports.play(a[0]!.id)).length,1);
  finished=true;
  clock+=30000;
  assert.deepEqual(await sports.play(a[0]!.id),[]);
});
test('No Live entry for locked sources, missing segments, blocked origins, or static HLS',async()=>{
  for (const mode of ['setup','blocked','frozen','no-segment','html','fake-segment']) {
    let probes=0;
    const sports=new Sports(manifest,[],async input=>{
      const path=new URL(String(input)).pathname;
      if (path.endsWith('/manifest.json')) return highfly();
      if (path.includes('/catalog/')) return Response.json({metas:[event]});
      if (path.includes('/stream/')) return Response.json({streams:[{name:mode==='setup'?'Please reinstall the addon':'Match',
        url:mode==='blocked'?'https://untrusted.example/list':'https://sports.example/list'}]});
      probes++;
      if (path==='/list') return new Response(fixture(mode==='frozen'?1:probes));
      if (mode==='fake-segment') return new Response('<html>login</html>',{headers:{'Content-Type':'application/octet-stream'}});
      return mode==='html'?new Response('login'):new Response('',{status:404});
    },()=>now,async()=>{});
    assert.deepEqual(await sports.events(false),[],mode);
    if (mode==='blocked'||mode==='setup') assert.equal(probes,0);
  }
});
test('replays use advertised Recaps only, hide score and image, and never probe live playlists',async()=>{
  const sports=new Sports(manifest,[],async input=>{
    const path=new URL(String(input)).pathname;
    if (path.endsWith('/manifest.json')) return Response.json({catalogs:[{id:'sports_recaps',type:'sport',name:'Recaps'}]});
    if (path.endsWith('/sports_recaps.json')) return Response.json({metas:[{id:'recap:42',name:'A 3-1 B',poster:'https://img.example/score'}]});
    return Response.json({streams:[{name:'Replay',url:'https://sports.example/replay.mp4'}]});
  });
  const [first]=await sports.events(true);
  const preview=sports.preview(first!);
  assert.equal(preview.name,'A • B');
  assert.equal(preview.poster,undefined);
  assert.equal((await sports.play(preview.id)).length,1);
});

test('StremVerse loads required genres, includes F1 missing from All, and never probes an unknown CDN',async()=>{
  const calls:string[]=[];
  const id='stremevent_merged_'+'a'.repeat(300);
  const data={url:'https://cdn.example/stream.m3u8',behaviorHints:{notWebReady:true}};
  const extra=[{name:'genre',options:['All','Motorsport'],isRequired:true}];
  const source=new Sports(manifest,[],async input=>{
    const path=new URL(String(input)).pathname;
    calls.push(path);
    if (path.endsWith('/manifest.json')) return Response.json({catalogs:[
      {type:'tv',id:'stremverse_live_events',extra},
      {type:'tv',id:'stremverse_replays',extra},
      {type:'tv',id:'stremverse_highlights',extra},
    ]});
    if (path.endsWith('/stremverse_live_events/genre=All.json')) return Response.json({metas:[
      {id,name:'Premier League'},{id:'bad',name:'Scheduled'},{id:'fake',name:'F1',live:false},
    ]});
    if (path.endsWith('/stremverse_replays/genre=Motorsport.json')) return Response.json({metas:[
      {id:'replay_f1_1',name:'Abu Dhabi Grand Prix'},
    ]});
    if (path.includes('/stremverse_replays/genre=All')) return Response.json({metas:[{id:'replay_2',name:'A 3-1 B'}]});
    if (path.includes('/catalog/')) return Response.json({metas:[]});
    if (path.endsWith('/stream/tv/'+id+'.json')) return Response.json({streams:[data,{url:'http://bad.example'}]});
    throw Error('Unexpected request');
  },()=>now,undefined,false,false,'StremVerse');
  const hub=new SportsHub([source]);
  const [live,replays]=await Promise.all([hub.events(false,true),hub.events(true,true)]);
  assert.equal(calls.filter(c=>c.endsWith('manifest.json')).length,1);
  assert.equal(calls.length,6);
  assert.equal(live.length,1);
  assert.equal(live[0]?.group,'Bóng đá');
  assert.equal(replays.length,2);
  assert.equal(replays[0]?.group,'F1');
  assert.match(hub.preview(live[0]!).description,/Live theo nguồn/);
  const [a,b]=await Promise.all([hub.play(live[0]!.id),hub.play(live[0]!.id)]);
  assert.deepEqual(a,b);
  assert.equal(a.length,1);
  assert.deepEqual(a[0]?.behaviorHints,data.behaviorHints);
  assert.equal(calls.length,7);
  assert.equal(hub.stats().verified,0);
});

test('Studio Formulio replays resolve only released videos from the selected series, despite a failed provider',async()=>{
  const id='hpytt0202605';
  const episode=id+':23:10';
  const calls:string[]=[];
  const broken=new Sports(manifest,[],async()=>new Response('',{status:503}),()=>now,undefined,false,false,'Broken');
  const studio=new Sports(manifest,[],async input=>{
    const path=new URL(String(input)).pathname;
    calls.push(path);
    if (path.endsWith('/manifest.json')) return Response.json({catalogs:[
      {type:'series',id:'instance.formulio-series',name:'Formulio'},
      {type:'series',id:'ordinary-replays',name:'Shows'},
    ]});
    if (path.endsWith('/catalog/series/instance.formulio-series.json')) return Response.json({metas:[{id,name:'Sky F1 UHD'}]});
    if (path.endsWith('/meta/series/'+id+'.json')) return Response.json({meta:{id,videos:[
      {id:episode,title:'F1 Abu Dhabi Race',released:'2026-12-05'},
      {id:id+':24:10',title:'Next Race',released:'2027-01-01'},
      {id:'another:23:10',title:'Different show'},
    ]}});
    if (path.endsWith('/stream/series/'+encodeURIComponent(episode)+'.json')) return Response.json({streams:[
      {url:'https://media.example/race.mp4'}, {url:'https://example.org/configure',name:'Please configure'},
    ]});
    throw Error('Unexpected request');
  },()=>now,undefined,true,true,'Studio');
  const hub=new SportsHub([broken,studio]);
  const events=await hub.events(true);
  assert.equal(calls.length,3);
  assert.equal(events.length,1);
  assert.equal(events[0]!.group,'F1');
  assert(hub.stats().failed);
  assert.equal((await hub.play(events[0]!.id))[0]?.url,'https://media.example/race.mp4');
  assert.equal(calls.length,4);
});

test('a slow replay catalog cannot delay live results, and finishes in the shared cache',async()=>{
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let reads=0;
  const source=new Sports(manifest,[],async input=>{
    const path=new URL(String(input)).pathname;
    if (path.endsWith('/manifest.json')) return Response.json({catalogs:[
      {type:'sport',id:'sports_live'},{type:'sport',id:'sports_recaps'},
    ]});
    if (path.endsWith('/sports_live.json')) return Response.json({metas:[{...event,description:''}]});
    reads++;
    await gate;
    return Response.json({metas:[{id:'recap:10',name:'Replay'}]});
  },()=>now);
  const hub=new SportsHub([source]);
  hub.warm();
  const first=await hub.browse();
  release();
  assert.equal(first.live.length,1);
  assert.equal(first.replays.length,0);
  assert(hub.stats().refreshing);
  assert.equal((await hub.browse()).replays.length,1);
  assert.equal(reads,1);
});

test('a fast football replay does not end a filtered F1 search before the racing source arrives',async()=>{
  const provider=(racing:boolean)=>new Sports(manifest,[],async input=>{
    if (String(input).endsWith('manifest.json')) {
      return Response.json({catalogs:[{type:'tv',id:'replays'}]});
    }
    if (racing) await new Promise(resolve=>setTimeout(resolve,350));
    return Response.json({metas:[{id:racing?'f1':'football',name:racing?'Grand Prix':'Premier League'}]});
  },()=>now);
  const hub=new SportsHub([provider(false),provider(true)]);
  const events=await hub.events(true,false,'F1');
  assert.deepEqual(events.map(e=>e.item.id),['f1']);
});
