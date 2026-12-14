import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SportsPool, parseSportsSources, Sports, hlsEdge, isEventLive } from '../apps/api/services/sports.js';

const now = Date.parse('2026-12-11T19:00:00Z');
const event = {id:'streamed:football-match-123',name:'A vs B',category:'football',releaseInfo:'LIVE',description:'LIVE NOW'};
const fixture = (n:number) => ['#EXTM3U','#EXT-X-TARGETDURATION:4','#EXT-X-MEDIA-SEQUENCE:'+n,'#EXTINF:4,',n+'.ts'].join('\n');
const manifest='https://sports.example/private/manifest.json';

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
test('multi-provider F1 merges active feeds, drops duplicates, replay and an offline provider',async()=>{
  const sources=parseSportsSources(JSON.stringify(['A','B','C'].map(name=>({name,manifest:'https://sports.example/'+name+'/manifest.json',type:'sport',live:'now'}))));
  const counts=new Map<string,number>();
  const race={...event,category:'F1',name:'Formula 1 Grand Prix',released:new Date(now-60000).toISOString()};
  assert(!isEventLive(event,now,undefined,true));
  assert(!isEventLive({...race,name:'F1 xem lại'},now,undefined,true));
  assert(!isEventLive({...race,released:new Date(now-6*3600000).toISOString()},now,undefined,true));
  const pool=new SportsPool(undefined,[],sources,async input=>{
    const {origin,pathname}=new URL(String(input));
    if(pathname.startsWith('/C/'))return new Response('',{status:503});
    if(pathname.includes('/catalog/'))return Response.json({metas:[{...race,id:'race-'+pathname[1]}]});
    if(pathname.includes('/stream/'))return Response.json({streams:[
      {url:origin+'/replay',name:'Replay'},{url:origin+'/'+pathname[1]+'/main'},{url:origin+'/alt'},{url:origin+'/alt'},
      {url:'https://other.example/test'}]});
    if(pathname.endsWith('.ts'))return new Response(new Uint8Array([0x47,0,1,2]));
    counts.set(pathname,1+(counts.get(pathname)??0));
    return new Response(fixture(counts.get(pathname)!));
  },()=>now,async()=>{});
  const events=await pool.events(false);
  assert.equal(events.length,1);
  const first=events[0]!;
  assert.equal(first.group,'F1');
  assert.equal(pool.preview(first).streamCount,3);
  assert.deepEqual((await pool.play(first.id)).map(s=>s.name),['A','B','A']);
  assert(!counts.has('/replay'));
  assert(pool.stats().sources[2]?.failed);
  assert(pool.stats().blockedOrigin);
  assert(!JSON.stringify(pool.stats()).includes('manifest.json'));
  assert.throws(()=>parseSportsSources(JSON.stringify([...sources,sources[0]])));
});

test('Studio merges live events across add-ons and resolves only on play, including metadata video IDs',async()=>{
  const sources=parseSportsSources(JSON.stringify(['one','two','down','archive'].map(name=>({
    name, manifest:'https://'+name+'.example/manifest.json',type:'tv',live:name==='archive'?'off':'auto',replay:'auto'
  }))));
  const calls:string[]=[];
  const fetcher:typeof fetch=async input=>{
    const {hostname,pathname}=new URL(String(input));
    calls.push(hostname+pathname);
    if(hostname==='down.example')throw Error('Unavailable');
    if(pathname==='/manifest.json')return Response.json({catalogs:hostname==='archive.example'
      ? [{type:'movie',id:'races',name:'Formula 1'}]
      : [{type:'tv',id:'stremverse_live_events',name:'Live events'},
        {type:'tv',id:'stremverse_replays',name:'Replay',extra:[{name:'genre',isRequired:true,options:['All','Motorsport']}]}]});
    if(pathname==='/catalog/tv/stremverse_live_events.json')return Response.json({metas:[
      {id:'race:1',name:'F1 Monza'}, {id:'2',name:'Preview'}, {id:'3',name:'Tennis',released:'2027-01-02T00:00:00Z'},
      {id:'4',name:'NBA Finals'}, {id:'5',name:'Offline'}]});
    if(pathname==='/catalog/movie/races.json')return Response.json({metas:[{id:'race:1',name:'Monza 2025'}]});
    if(pathname.endsWith('genre=All.json'))return Response.json({metas:[]});
    if(pathname.endsWith('genre=Motorsport.json'))return Response.json({metas:[{id:'race:1',name:'MotoGP',released:'2026-02-10'}]});
    if(pathname==='/stream/tv/race%3A1.json')return Response.json({streams:hostname==='one.example'?
      [{url:'https://media.example/play',behaviorHints:{proxyHeaders:{request:{Referer:'https://one.example'}}}},{url:'https://127.0.0.1/path'}]:[]});
    if(pathname==='/meta/tv/race%3A1.json')return Response.json({meta:{videos:[{id:'alt'}]}});
    if(pathname==='/stream/tv/alt.json')return Response.json({streams:[{ytId:'abcdefghijk'}]});
    throw Error('Unexpected path');
  };
  const pool=new SportsPool(undefined,[],sources,fetcher,()=>now,undefined,true);
  const [live,replays]=await Promise.all([pool.events(false),pool.events(true)]);
  assert.deepEqual(live.map(e=>e.group),['F1','Bóng rổ']);
  assert.deepEqual(replays.map(e=>e.group),['F1','Đua xe']);
  assert.equal(pool.stats().sources[2]?.failed,true);
  assert.equal(calls.filter(p=>p.endsWith('manifest.json')).length,4);
  assert(!calls.some(p=>p.includes('/stream/')||p.includes('/meta/')));
  assert.deepEqual(pool.preview(live[0]!).providers,['one','two']);
  const streams=await pool.play(live[0]!.id);
  assert.equal(streams.length,2);
  assert.ok(streams[0]?.behaviorHints);
  assert.equal(streams[1]?.ytId,'abcdefghijk');
  const limited=new SportsPool(undefined,[],[{...sources[0]!,includeGroups:['F1']},{...sources[1]!,includeGroups:['Bóng rổ']}],fetcher,()=>now,undefined,true);
  assert.deepEqual((await limited.events(false)).map(m=>limited.preview(m).providers),[['one'],['two']]);
  assert.deepEqual(await limited.events(true),[]);
  assert(limited.covers(sources[0]!.manifest,'tv','stremverse_live_events','Live events'));
  assert(!limited.covers(sources[0]!.manifest,'tv','iptv','IPTV'));
  assert(!limited.covers('https://unrelated.example/manifest.json','tv','live','Live'));
  assert.throws(()=>parseSportsSources(JSON.stringify([{...sources[0],includeGroups:['invalid']}])));

});

test('Studio live checks actual links, tries multiple child IDs and reuses the verified result when tapped',async()=>{
  let nowMs=now, calls=0;
  const fetcher:typeof fetch=async input=>{
    const {pathname}=new URL(String(input));
    if(pathname.endsWith('manifest.json'))return Response.json({catalogs:[{type:'tv',id:'tennis_live',name:'Live events'}]});
    if(pathname.includes('/catalog/'))return Response.json({metas:[
      {id:'tn:1',name:'ATP · Jan Kumstat vs Darwin Blanch'},
      {id:'tn:2',name:'ATP · Match without streams'},
    ]});
    if(pathname.endsWith('/meta/tv/tn%3A1.json'))return Response.json({meta:{videos:[{id:'empty'},{id:'court:2'}]}});
    if(pathname.includes('/meta/'))return Response.json({meta:{}});
    if(pathname.endsWith('/stream/tv/court%3A2.json')){
      calls++;
      return Response.json({streams:[{url:'https://media.example/court.m3u8',behaviorHints:{proxyHeaders:{request:{Referer:'https://media.example/'}}}}]});
    }
    if(pathname.includes('/stream/'))return Response.json({streams:[{externalUrl:'https://addon.example/configure'},{url:'https://127.0.0.1/invalid'}]});
    throw Error('Unexpected request');
  };
  const pool=new SportsPool(manifest,[],[],fetcher,()=>nowMs,undefined,true);
  const candidates=await pool.events(false);
  const [rows]=await Promise.all([pool.available(candidates),pool.available(candidates)]);
  assert.equal(rows.length,1);
  assert.equal(pool.stats().verified,1);
  assert.equal(pool.preview(rows[0]!).streamCount,1);
  nowMs+=28000;
  const [track]=await pool.play(rows[0]!.id);
  assert.equal(track?.url,'https://media.example/court.m3u8');
  assert.ok(track?.behaviorHints);
  assert.equal(calls,1);
});

test('public replay loads optional Motorsport even if All is empty, preserves ninth link and identifies the Grand Prix',async()=>{
  const {webSports}=await import('../apps/api/services/sports-web.js');
  const state={revision:0,rows:[],primaryEnabled:false,publicReplays:true,origins:[]};
  const {sources}=webSports(state);
  assert.equal(sources.length,1);
  assert.equal(webSports({...state,publicReplays:false}).sources.length,0);
  const fetcher:typeof fetch=async input=>{
    const url=new URL(String(input));
    if(url.pathname.endsWith('manifest.json'))return Response.json({catalogs:[{id:'stremverse_replays',type:'tv',name:'Replay',extra:[{name:'genre',options:['All','Motorsport']}]}]});
    if(url.pathname.includes('genre=Motorsport'))return Response.json({metas:[{id:'replay_f1_abc=',name:'Abu Dhabi Grand Prix',releaseInfo:'2026-12-06'}]});
    if(url.pathname.includes('/catalog/'))return Response.json({metas:[]});
    if(url.pathname.endsWith('replay_f1_abc%3D.json'))return Response.json({streams:Array.from({length:9},(_,i)=>({url:'https://media.example/'+i,title:i===8?'Race':'Practice '+i}))});
    throw Error('Unexpected request');
  };
  const pool=new SportsPool(undefined,[],sources,fetcher,()=>now,undefined,true);
  const [first]=await pool.events(true);
  assert.equal(first?.group,'F1');
  assert.equal(pool.preview(first!).name,'F1 · 2026 · Abu Dhabi Grand Prix');
  const streams=await pool.play(first!.id);
  assert.equal(streams.length,9);
  assert.equal(streams[0]?.title,'Race');
  assert.deepEqual(await pool.events(false),[]);
});

test('StremVerse live and replay switches are independent and an explicit feed takes precedence',async()=>{
  const {webSports}=await import('../apps/api/services/sports-web.js');
  const state={revision:0,rows:[],primaryEnabled:false,publicReplays:false,publicLive:true,origins:[]};
  const source=webSports(state).sources[0]!;
  assert.equal(source.live,'stremverse_live_events');
  assert.equal(source.replay,undefined);
  assert.equal(webSports({...state,publicLive:false}).sources.length,0);
  const row={...source,url:source.manifest,id:'sv',enabled:false,group:'addon' as const,links:[]};
  assert.equal(webSports({...state,rows:[row]}).sources.length,0);
});

test('Formulio opens the released F1 session ID, not the first video of its broadcaster',async()=>{
  const source={manifest,name:'Formulio',type:'series',live:'off',replay:'auto',origins:[]};
  const id='hpytt0202605',episode=id+':23:10';
  const paths:string[]=[];
  const pool=new SportsPool(undefined,[],[source],async input=>{
    const path=new URL(String(input)).pathname;
    paths.push(path);
    if(path.endsWith('/manifest.json'))return Response.json({catalogs:[{id:'formulio-series',type:'series',name:'Formulio'}]});
    if(path.endsWith('/catalog/series/formulio-series.json'))return Response.json({metas:[{id,name:'Sky F1 UHD'}]});
    if(path.endsWith('/meta/series/'+id+'.json'))return Response.json({meta:{id,videos:[
      {id:'different:23:10',title:'Other channel'},
      {id:id+':24:1',title:'Next race',released:'2027-02-01'},
      {id:episode,title:'F1 Abu Dhabi Race',released:'2026-12-05'},
    ]}});
    if(path.endsWith('/stream/series/'+encodeURIComponent(episode)+'.json'))return Response.json({streams:[{url:'https://media.example/race'}]});
    throw Error('Unexpected path');
  },()=>now,undefined,true);
  const events=await pool.directory(true,'F1');
  assert.equal(events.length,1);
  assert.equal(paths.length,3);
  assert.equal(events[0]!.item.id,episode);
  assert.equal((await pool.play(events[0]!.id))[0]?.url,'https://media.example/race');
  assert.equal(paths.length,4);
});

test('Studio lists live events before slow add-ons finish and opens no players on Home',async()=>{
  const sources=['one','two'].map(name=>({name,manifest:'https://'+name+'.example/manifest.json',type:'tv',live:'live',origins:[]}));
  let release!:()=>void,streams=0;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const pool=new SportsPool(undefined,[],sources,async input=>{
    const url=new URL(String(input));
    if(url.hostname==='two.example')await gate;
    if(url.pathname.endsWith('manifest.json'))return Response.json({catalogs:[{id:'live',type:'tv',name:'Live'}]});
    if(url.pathname.includes('/catalog/'))return Response.json({metas:[
      {id:'leaf:channel',name:'Channel'},
      {id:'a',name:url.hostname==='one.example'?'Premier League':'F1'},
      {id:'b',name:'Premier League'},
    ]});
    streams++;
    return Response.json({streams:[{url:'https://media.example/game'}]});
  },()=>now,undefined,true);
  const live=await pool.directory(false);
  assert(pool.stats().refreshing);
  assert.equal(live.length,2);
  assert.equal(streams,0);
  assert.match(pool.preview(live[0]!).description,/Live theo nguồn/);
  assert.equal((await pool.play(live[0]!.id)).length,1);
  release();
  assert.equal((await pool.directory(false,'F1'))[0]?.group,'F1');
  assert.equal(streams,1);
});

test('Studio can open an F1 replay while All on the same provider is still loading', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let catalogs = 0, streams = 0;
  const source = { name: 'StremVerse', manifest, type: 'tv', live: 'off', replay: 'auto', origins: [] };
  const pool = new SportsPool(undefined, [], [source], async input => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith('manifest.json')) return Response.json({ catalogs: [{
      type: 'tv', id: 'stremverse_replays',
      extra: [{ name: 'genre', isRequired: true, options: ['All', 'Motorsport'] }],
    }] });
    if (pathname.includes('/catalog/')) {
      catalogs++;
      if (pathname.endsWith('genre=All.json')) {
        await gate;
        return Response.json({ metas: [{ id: 'football', name: 'Premier League' }] });
      }
      return Response.json({ metas: [{ id: 'replay_f1_1', name: 'Monza' }] });
    }
    streams++;
    return Response.json({ streams: [{ url: 'https://media.example/race' }] });
  }, () => now, undefined, true);
  pool.warm();
  try {
    const [home, filtered] = await Promise.all([pool.directory(true), pool.directory(true, 'F1')]);
    assert.equal(pool.stats().refreshing, true);
    assert.equal(home.length, 1);
    assert.deepEqual(filtered.map(e => e.id), home.map(e => e.id));
    assert.equal(streams, 0);
    assert.equal((await pool.play(home[0]!.id))[0]?.url, 'https://media.example/race');
  } finally { release(); }
  assert.deepEqual((await pool.events(true)).map(e => e.group), ['F1', 'Bóng đá']);
  assert.equal(catalogs, 2);
  assert.equal(streams, 1);
});

test('Studio returns a playable live feed before a stalled backup and retains the late option', async () => {
  const sources = ['main', 'backup'].map(name => ({
    name, manifest: 'https://' + name + '.example/manifest.json', type: 'tv', live: 'live', origins: [],
  }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let streams = 0;
  const pool = new SportsPool(undefined, [], sources, async input => {
    const { hostname, pathname } = new URL(String(input));
    if (pathname.endsWith('manifest.json')) return Response.json({ catalogs: [{ type: 'tv', id: 'live' }] });
    if (pathname.includes('/catalog/')) return Response.json({ metas: [{ id: 'match', name: 'Premier League' }] });
    streams++;
    if (hostname === 'backup.example') await gate;
    return Response.json({ streams: [{ url: 'https://' + hostname + '/match' }] });
  }, () => now, undefined, true);
  const [match] = await pool.directory(false);
  // Never leave a failing test waiting on a provider that cannot complete.
  const guard = setTimeout(release, 1500);
  try {
    const [first, second] = await Promise.all([pool.play(match!.id), pool.play(match!.id)]);
    assert.deepEqual(first.map(s => s.name), ['main']);
    assert.deepEqual(second, first);
  } finally { clearTimeout(guard); release(); }
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual((await pool.play(match!.id)).map(s => s.name), ['main', 'backup']);
  assert.equal(streams, 2);
});
