import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StreamBridge, parseChannels } from '../apps/api/services/stream.js';

test('bridge coalesces requests, keeps engine order and does not fetch invalid IDs', async () => {
  let calls = 0;
  const bridge = new StreamBridge('http://engine:3000/stremio/private/manifest.json', 1000, async input => {
    calls++;
    assert.equal(new URL(String(input)).pathname, '/stremio/private/stream/series/tt1234567%3A1%3A2.json');
    return Response.json({ streams: [{ name: 'first', url: 'https://example.com/first' }, { name: 'second', url: 'https://example.com/second' }] });
  });
  const [a,b] = await Promise.all([bridge.get('series','tt1234567:1:2'),bridge.get('series','tt1234567:1:2')]);
  assert.deepEqual(a,b); assert.equal(a[0]?.name,'first');
  assert.deepEqual(await bridge.get('series','tt1234567:1:2'),a);
  assert.deepEqual(await bridge.get('movie','../bad'),[]);
  assert.equal(calls,1);
});
test('channels are explicit, bounded and require HTTPS', () => {
  assert.deepEqual(parseChannels(),[]);
  assert.equal(parseChannels('[{"id":"f1","name":"Official","group":"f1","url":"https://example.com/live.m3u8"}]')[0]?.id,'pf-tv-f1');
  assert.throws(()=>parseChannels('[{"id":"f1","name":"Official","group":"f1","url":"file:///etc/passwd"}]'));
});

import { StreamRouter, defaults, parseRules, parseSources, selectStreams } from '../apps/api/services/sources.js';

test('tier fallback follows filtering and preserves original player hints',async()=>{
  const sources=parseSources(JSON.stringify([1,2,3].map(tier=>({tier,id:'s'+tier,name:'S'+tier,manifest:'https://s'+tier+'.example/manifest.json'}))));
  const calls:string[]=[];
  const router=new StreamRouter(sources,undefined,3000,async input=>{
    const host=new URL(String(input)).hostname;
    calls.push(host);
    return Response.json({streams:[{name:host==='s1.example'?'4K':'720p',url:'https://media.example/video',behaviorHints:{bingeGroup:'A'}}]});
  });
  const result=await router.get('movie','tt1234567',{...defaults,resolution:1080,label:true});
  assert.deepEqual(calls,['s1.example','s2.example']);
  assert.equal(result[0]?.name,'S2 · 720p');
  assert.deepEqual(result[0]?.behaviorHints,{bingeGroup:'A'});
  await router.get('movie','tt1234567',{...defaults,disabled:['s1','s2']});
  assert.equal(calls.at(-1),'s3.example');
});
test('native rules reject invalid inputs and sort, exclude and deduplicate',()=>{
  assert.throws(()=>parseRules({...defaults,limit:0}));
  assert.throws(()=>parseSources('[{"id":"x","name":"X","manifest":"http://localhost/manifest.json"}]'));
  const streams=[{name:'1080p',url:'a'},{name:'4K',url:'b'},{name:'720p VIE',url:'c'},{name:'720p VIE',url:'c'},
    {name:'CAM',url:'d'},{name:'4K VIE 30 GB',url:'e'}];
  const result=selectStreams([{name:'A',streams}],{...defaults,sort:'quality',prefer:'vie',exclude:'cam',maxGB:10});
  assert.deepEqual(result.map(s=>s.url),['c','b','a']);
});

test('a slow primary leaves time for fallback within the global search budget',async()=>{
  const sources=parseSources(JSON.stringify([1,2].map(tier=>({tier,id:'s'+tier,name:'S'+tier,manifest:'https://s'+tier+'.example/manifest.json'}))));
  const router=new StreamRouter(sources,undefined,500,async(input,init)=>{
    if (String(input).includes('s1.example')) {
      return new Promise((_,reject)=>{
        const timer=setTimeout(()=>reject(Error('timeout')),1000);
        init?.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(Error('aborted'));},{once:true});
      });
    }
    return Response.json({streams:[{name:'Fallback',url:'https://media.example/movie'}]});
  });
  assert.equal((await router.get('movie','tt1234567',defaults))[0]?.name,'Fallback');
});

import { nextEpisode, EpisodePrefetch } from '../apps/api/services/episodes.js';
import { PerformanceMetrics } from '../packages/shared/performance.js';

test('prefetch picks the next aired episode across seasons, never guesses IDs and reuses a stream search',async()=>{
  const id='tt1234567';
  const videos=['2:2','1:2','1:1','0:1','2:1'].map(no=>({id:id+':'+no,title:no,released:no==='2:2'?'2099-12-12':'2019-01-01'}));
  const meta={id,type:'series',name:'Show',videos};
  assert.equal(nextEpisode(meta,new Set()),id+':1:1');
  const watched=[id+':1:2'];
  assert.equal(nextEpisode(meta,new Set(watched)),id+':2:1');
  assert.equal(nextEpisode(meta,new Set([id+':2:1'])),undefined);
  let calls=0;
  const router=new StreamRouter([],'https://aio.example/manifest.json',1000,async()=>{
    calls++;
    return Response.json({streams:[{url:'https://media.example/episode'}]});
  });
  const warm=new EpisodePrefetch(new PerformanceMetrics());
  await warm.start(router,meta,async()=>defaults,async()=>watched);
  assert.equal(calls,0);
  await warm.start(router,meta,async()=>({...defaults,prefetch:true}),async()=>watched);
  assert.equal(calls,1);
  assert.equal((await router.get('series',id+':2:1',defaults)).length,1);
  assert.equal(calls,1);
});

test('quick search skips filtered answers, returns before stragglers and supports waiting for all',async()=>{
  const sources=parseSources(JSON.stringify(['slow','excluded','fast'].map(id=>({id,name:id,manifest:'https://'+id+'.example/manifest.json'}))));
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const router=new StreamRouter(sources,undefined,3000,async input=>{
    const name=new URL(String(input)).hostname.split('.')[0]!;
    if (name==='slow') await gate;
    return Response.json({streams:[{name,url:'https://media.example/'+name}]});
  });
  const rules={...defaults,exclude:'excluded'};
  const first=await router.get('series','tt1234567:1:1',rules);
  assert.deepEqual(first.map(s=>s.name),['fast']);
  release();
  const all=await router.get('series','tt1234567:1:1',{...rules,quick:false});
  assert.deepEqual(all.map(s=>s.name),['slow','fast']);
});

test('local Studio resolves an alias once and only to the original episode',async()=>{
  const base='http://127.0.0.1:7000';
  const path='/stremio/12345678-1234-1234-1234-123456789abc/key/v/hd/stream/series/tt1234567:1:2.json';
  for (const location of [path, 'https://other.example'+path, path.replace(':2.',':3.'),path+'?debug=1','/api/profile']) {
    let calls=0;
    const bridge=new StreamBridge(base+'/stremio/u/example/v/hd/manifest.json',1000,async (input,options)=>{
      calls++;
      if (calls===1) {
        assert.equal(options?.redirect,'manual');
        return new Response(null,{status:302,headers:{location}});
      }
      assert.equal(options?.redirect,'error');
      assert.equal(String(input),base+path);
      return Response.json({streams:[{url:'https://media.example/episode'}]});
    },undefined,48,true);
    assert.equal((await bridge.get('series','tt1234567:1:2')).length,location===path?1:0);
    assert.equal(calls,location===path?2:1);
  }
});

test('Studio diagnostics never count as a video or suppress a fallback tier',async()=>{
  const sources=parseSources('[{"id":"backup","name":"Backup","tier":2,"manifest":"https://backup.example/manifest.json"}]');
  const router=new StreamRouter(sources,'https://studio.example/manifest.json',3000,async input=>{
    if (String(input).includes('studio.example')) return Response.json({streams:[
      {streamData:{type:'error'}},{externalUrl:'https://github.com/Viren070/AIOStreams'},
      {streamData:{type:'statistic'}},{url:'https://addon.example/configure'},
    ]});
    return Response.json({streams:[{name:'Backup',url:'https://media.example/video'}]});
  });
  assert.equal((await router.get('movie','tt1234567',defaults))[0]?.name,'Backup');
});

test('an isolated failure does not silence other films, and a full search bypasses quick results',async()=>{
  const flags:string[]=[];
  const router=new StreamRouter([],'http://127.0.0.1:7000/stremio/abc/manifest.json',3000,async(input,options)=>{
    const quick=new Headers(options?.headers).get('X-Personal-Hub-Quick')!;
    flags.push(quick);
    if (String(input).includes('tt1111111')) throw Error('One failed title');
    if (String(input).includes('tt3333333')) return new Response('',{status:500});
    return Response.json({streams:[{name:'film '+quick,url:'https://media.example/file'}]});
  },undefined,true);
  assert.deepEqual(await router.get('movie','tt1111111',defaults),[]);
  assert.deepEqual(await router.get('movie','tt3333333',defaults),[]);
  const warm=new EpisodePrefetch(new PerformanceMetrics());
  await warm.movie(router,'tt2222222',async()=>({...defaults,prefetch:true}));
  assert.equal((await router.get('movie','tt2222222',defaults))[0]?.name,'film 1');
  assert.equal((await router.get('movie','tt2222222',{...defaults,exclude:'cam'}))[0]?.name,'film 0');
  assert.deepEqual(flags,['1','1','1','0']);
});
