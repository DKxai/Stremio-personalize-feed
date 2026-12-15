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
