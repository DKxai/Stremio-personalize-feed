import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as pause} from 'node:timers/promises';
import {createHub} from '../server.js';
import {addon,collect,merge} from '../addon.js';
import {cache} from '../catalog.js';
import {storage} from '../db.js';
import {picks} from '../picks.js';

function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'kai-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}
async function start(t,load){
  const dir=temp(t),server=createHub(join(dir,'test.sqlite'),load);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  return {dir,api:(url,opt)=>fetch('http://127.0.0.1:'+server.address().port+url,opt)};
}
test('home makes no server fetches; compressed assets and revalidation',async t=>{
  let count=0;const {api}=await start(t,()=>count++);
  const r=await api('/',{headers:{'accept-encoding':'br'}}),html=await r.text();
  assert.equal(r.headers.get('content-encoding'),'br');
  let bytes=+r.headers.get('content-length');
  assert(html.includes('<style>:root'));
  assert(html.includes("<script>'use strict';"));
  assert(!html.includes('INLINE_APP'));
  assert.equal((await api('/',{headers:{'if-none-match':r.headers.get('etag')}})).status,304);
  const script=html.match(/<script>([^]*?)<\/script>/)[1];
  const hash=(await import('node:crypto')).createHash('sha256').update(script).digest('base64');
  assert(r.headers.get('content-security-policy').includes(hash));
  t.diagnostic('HTML+JS+CSS Brotli '+bytes+' bytes');assert(bytes<20000);
  assert.equal(count,0);assert.equal((await api('/data/setup.txt')).status,404);
});
test('profiles isolate saves, resume, remove, reject malformed requests',async t=>{
  const {api}=await start(t);
  const profile=(key,data)=>api('/api/me',{method:data?'POST':'GET',headers:{authorization:'Bearer '+key.repeat(64),'content-type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await api('/api/me')).status,401);
  const media=picks[0];assert.equal((await profile('a',{op:'save',media,saved:true})).status,200);
  assert.deepEqual(await (await profile('b')).json(),[]);
  assert.equal((await profile('a',{op:'watch',media,video:'bad',seconds:9})).status,400);
  await profile('a',{op:'watch',media,video:media.id,seconds:39});
  const [m]=await (await profile('a')).json();assert(m.saved);assert.equal(m.seconds,39);
  await profile('a',{op:'clear'});assert.deepEqual(await (await profile('a')).json(),[]);
});
test('SQLite data survives restart and cache has bounded rows',t=>{
  const f=join(temp(t),'hub.sqlite');let s=storage(f);
  s.update('a',{op:'save',media:picks[0],saved:true});s.db.close();s=storage(f);
  assert(s.list('a')[0].saved);
  for(let i=0;i<270;i++)s.put(String(i),'[]',50);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM cache').get().n,240);s.db.close();
});
test('concurrent miss coalesces, stale fallback never waits',async()=>{
  const s=storage(':memory:');let n=0;
  const get=cache(s,async()=>{n++;await pause(30);return ['ok']});
  const spec={url:'key',ttl:60};
  const rows=await Promise.all(Array.from({length:30},()=>get(spec)));
  assert.equal(n,1);assert(rows.every(x=>x.value==='["ok"]'));
  s.put('key','["old"]',-1);assert.equal((await get(spec)).hit,'stale');await pause(50);s.db.close();
});
test('fast HTTPS, duplicate removal, abort laggard, provider failure',async()=>{
  let aborted=false;
  const a={url:'https://example.org/movie'};
  const data=await collect([async()=>[a,a],async()=>{throw Error()},signal=>new Promise(resolve=>signal.onabort=()=>{aborted=true;resolve([])})],15,1000);
  assert.deepEqual(data,[a]);assert(aborted);
  assert.deepEqual(merge([[{url:'javascript:bad'},a,{url:a.url}]]),[a]);
});
test('public manifest, private activation, invalidation and secret isolation',async t=>{
  const {dir,api}=await start(t,async()=>[]);
  const pin=readFileSync(join(dir,'setup.txt'),'utf8').trim();
  const setup=code=>api('/api/setup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pin:code,sources:[{kind:'film',url:'https://example.org/key/manifest.json'}],enabled:true})});
  assert.equal((await setup('x')).status,403);
  const pub=await (await api('/manifest.json')).json();
  assert(pub.catalogs.some(c=>c.id==='f1'));
  const path=(await (await setup(pin)).json()).path;
  const personal=await (await api(path)).json();
  assert(!JSON.stringify(personal).includes('example.org'));
  assert(personal.resources.some(r=>r.name==='stream'&&r.types.includes('movie')));
  await setup(pin);assert.equal((await api(path)).status,404);
  assert.equal((await api('/stream/movie/tt1234567.json')).status,404);
});
test('configured addon resolves episodes, sports sessions and VI/EN subtitles',async t=>{
  const s=storage(':memory:'),path=join(temp(t),'setup.txt'),urls=[];
  const a=addon(s,async()=>({value:'[{"id":"test","name":"Race","type":"tv"}]'}),picks,path,async url=>{
    urls.push(url);
    if(url.includes('/subtitles/'))return {subtitles:['eng','fra','vie'].map(lang=>({lang}))};
    if(url.includes('/meta/'))return {meta:{videos:[{id:'session:2'}]}};
    return {streams:[{url:'https://example.com/video'}]};
  });
  const k=a.setup(readFileSync(path,'utf8').trim(),[{url:'https://example.org/test/manifest.json',kind:'film'}],true);
  assert.equal((await a.handle('/stream/series/tt1234567:1:2.json',k)).streams.length,1);
  assert.equal(urls[0],'https://example.org/test/stream/series/tt1234567%3A1%3A2.json');
  assert.deepEqual((await a.handle('/subtitles/movie/tt1234567/videoSize=10.json')).subtitles.map(x=>x.lang),['vie','eng']);
  const id=(await a.handle('/catalog/tv/f1.json')).metas[0].id;
  assert.equal((await a.handle('/meta/tv/'+id+'.json')).meta.videos[0].id,'kai:sv:tv:session:2');
  s.db.close();
});

import {options,preset,pack,unpack,providers,scheduler,parseStream,rank,matches} from '../engine.js';
test('preset routes work without PIN and cannot smuggle in upstream URLs',async t=>{
  const {api}=await start(t);const c=options();
  assert.deepEqual(unpack(pack(c)),c);
  assert.throws(()=>options({parallel:200}));assert.throws(()=>unpack('1-2-3'));
  for(const name of ['fast','balanced','full',pack(c)]){
    const r=await api('/p/'+name+'/manifest.json');
    assert.equal(r.status,200);
    const m=await r.json();assert(m.resources.some(v=>v.name==='stream'&&v.types.includes('series')));
  }
  assert.equal((await api('/p/invalid/manifest.json')).status,404);
  const page=await api('/configure');const html=await page.text();
  assert(html.includes('Điều khiển nguồn phát')&&html.includes('Kiểm tra tốc độ'));
  assert(!html.includes('INLINE_'));
  const js=html.match(/<script>([^]*?)<\/script>/)[1];
  new Function(js);
  const h=(await import('node:crypto')).createHash('sha256').update(js).digest('base64');
  assert(page.headers.get('content-security-policy').includes(h));
});
test('engine excludes cam, ranks direct Vietnamese links and deduplicates across providers by hash and file',()=>{
  const hash='A'.repeat(40),cfg=options({limit:3});
  const inputs=[{infoHash:hash},{infoHash:hash.toLowerCase()},{infoHash:hash,fileIdx:2},
    {url:'https://fixture.org/one',name:'1080p • WEB-DL'},{url:'https://fixture.org/vi',title:'Vietsub 720p'},
    {url:'https://fixture.org/cam',title:'HDCAM'},{url:'http://fixture.org'}];
  const parsed=inputs.map(s=>parseStream(s,cfg)).filter(Boolean);
  assert.equal(parsed.length,5);assert.equal(rank(parsed,{limit:10}).length,4);
  const top=rank(parsed,cfg);assert.equal(top.length,3);assert.equal(top[0].url,inputs[4].url);
  assert.equal(parseStream(inputs[0],options({p2p:false})),null);
});
test('budget applies after filtering, concurrent callers share work, stalled workers stop',async()=>{
  let active=0,peak=0,calls=0;
  const source=(n,ms,row)=>({key:n,name:n,run:async signal=>{
    peak=Math.max(peak,++active);calls++;
    try{await pause(ms,undefined,{signal});return [row]}finally{active--}
  }});
  const tasks=[source('cam',2,{url:'https://one.test',name:'CAM'}),source('lag',5000,{}),source('ok',45,{url:'https://ok.test'})];
  const run=scheduler(),cfg=options({parallel:2,grace:10,timeout:1000});
  const [a,b]=await Promise.all([run('same',tasks,cfg),run('same',tasks,cfg)]);
  assert.equal(calls,3);assert.equal(peak,2);assert.equal(a.streams[0].url,'https://ok.test');
  assert.equal(a.trace[1].status,'early');assert.equal(a,b);assert(a.elapsed<900);
  assert((await run('same',tasks,cfg)).hit);assert.equal(calls,3);
});
test('repeated failures enter cooldown and a private provider has its own deadline',async()=>{
  const run=scheduler(),slow={key:'bad',name:'bad',timeout:20,run:()=>new Promise(()=>{})};
  const cfg=options();
  for(let i=0;i<3;i++){
    const r=await run('title'+i,[slow],cfg);
    assert.equal(r.trace[0].status,i===2?'cooldown':'timeout');
  }
});
test('native IMDb/title match checks season, episode and year',()=>{
  const m={name:'My Show',year:'2020'};
  assert(matches('My.Show.S02E04.mkv',m,'tt1234567:2:4'));
  assert(!matches('My.Show.S02E03.mkv',m,'tt1234567:2:4'));
  assert(matches('My Show - 04 [720p]',m,'tt1234567:1:4',true));
  assert(!matches('My Show - 04 [720p]',m,'tt1234567:2:4',true));
  assert(!matches('My Show (2000)',m,'tt1234567'));
  assert(matches('My Show (2020)',m,'tt1234567'));
});
test('RD key stays at RD, independent index adapters return matched items only',async()=>{
  let calls=0;
  const rows=providers({cfg:options({mask:96}),rd:'secret'},'series','tt1234567:1:3',
    async()=>({value:JSON.stringify({name:'X Show',genres:['Animation']})}),
    async(url,signal,key)=>{
      calls++;
      if(url.startsWith('https://api.real-debrid.com/')){
        assert.equal(key,'secret');
        return [{download:'https://fixture.test/3',filename:'X.Show.S01E03.mkv'},{download:'https://fixture.test/2',filename:'X.Show.S01E02.mkv'}];
      }
      assert.equal(key,undefined);
      if(url.includes('knaben'))return {hits:[{title:'X Show S01E03',hash:'a'.repeat(40)}]};
      return [{title:'X Show - 03',torrent_hash:'b'.repeat(40)}];
    });
  const r=await scheduler()('test',rows,options());
  assert.equal(calls,3);assert.equal(r.streams.length,3);
  assert.equal(r.streams[0].url,'https://fixture.test/3');
  assert(!JSON.stringify(r).includes('secret'));
});
test('authenticated updates preserve private link, isolate cached results, add subtitles',async t=>{
  const f=join(temp(t),'pin'),db=storage(':memory:');
  const a=addon(db,async()=>null,picks,f,async url=>{
    if(url.includes('subtitles'))return {subtitles:[{url:'https://s.test/1',lang:'vie'},{url:'https://s.test/2',lang:'fra'}]};
    return {streams:[{url:'https://'+new URL(url).host+'/one'}]};
  });
  const pin=readFileSync(f,'utf8').trim(),cfg=options({mask:0,subs:false});
  const sources=[{kind:'film',url:'https://first.test/manifest.json'},{kind:'subs',url:'https://more.test/manifest.json'}];
  const key=a.setup(pin,sources,true,cfg);
  assert.equal((await a.mix(key,'movie','tt1234567')).streams[0].url,'https://first.test/one');
  assert.equal((await a.handle('/subtitles/movie/tt1234567.json',key)).subtitles.length,1);
  sources[0].url='https://second.test/manifest.json';
  assert.equal(a.setup(pin,sources,true,cfg,null,key),key);
  assert.equal((await a.mix(key,'movie','tt1234567')).streams[0].url,'https://second.test/one');
  assert.equal(a.setup('wrong',sources,true,cfg,null,key),null);
  db.db.close();
});
