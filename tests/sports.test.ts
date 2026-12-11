import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sports, hlsEdge, isEventLive } from '../apps/api/services/sports.js';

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
