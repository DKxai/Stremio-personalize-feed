import {randomBytes,createCipheriv,createDecipheriv,timingSafeEqual} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import {scheduler,providers,options,preset} from './engine.js';
import {digest} from './db.js';

const sv='https://stremverse1.alwaysdata.net';
const subs='https://opensubtitles-v3.strem.io';
const token=()=>randomBytes(32).toString('hex');
const baseManifest={id:'org.kaiplay.hub',version:'2.0.0',name:'KaiPlay',description:'Phim, thể thao và phụ đề Việt / Anh',types:['movie','series','tv']};
const sportRows={live:'live_events',replay:'replays/genre=All',f1:'replays/genre=Motorsport'};
const movieTypes=['movie','series'];
const mediaID=/^tt\d{5,10}(:\d{1,4}:\d{1,5})?$/;
const subLang=/^(vie|vi|eng|en|vietnamese|english)$/i;
export function merge(groups){
  const byId=new Map();
  for(const group of groups)for(const stream of group||[]){
    const key=stream?.url||stream?.externalUrl||stream?.infoHash&&stream.infoHash+':'+(stream.fileIdx??'');
    if(typeof key!=='string'||(!/^https:\/\//i.test(key)&&!/^([\da-f]{40}|[\da-f]{64}):\d*$/i.test(key)))continue;
    if(!byId.has(key))byId.set(key,stream);
  }
  const score=s=>(s.url?100:s.externalUrl?0:10)+(/1080p/i.test(s.name+' '+s.title)?5:0);
  return [...byId.values()].sort((a,b)=>score(b)-score(a)).slice(0,60);
}
// Wait for a useful result, then allow a short grace period for the remaining providers.
export async function collect(tasks,grace=650,max=6500){
  if(!tasks.length)return [];
  const abort=new AbortController(),rows=[];
  let timer,deadline;
  await new Promise(resolve=>{
    let left=tasks.length;
    deadline=setTimeout(resolve,max);
    for(const task of tasks)Promise.resolve().then(()=>task(abort.signal)).then(data=>{
      if(!Array.isArray(data)||abort.signal.aborted)return;
      rows.push(data);
      if(!timer&&data.some(t=>t?.url?.startsWith('https://')))timer=setTimeout(resolve,grace);
    }).catch(()=>{}).finally(()=>{if(!--left)resolve()});
  });
  clearTimeout(deadline);clearTimeout(timer);abort.abort();
  return merge(rows);
}
export function addon(store,get,picks,setupFile,provider=download){
  const {db}=store;
  db.exec('CREATE TABLE IF NOT EXISTS addon(id INTEGER PRIMARY KEY CHECK(id=1), encrypted BLOB NOT NULL)');
  const save=db.prepare('INSERT OR REPLACE INTO addon VALUES(1,?)');
  const find=db.prepare('SELECT encrypted FROM addon WHERE id=1');
  let pin;
  if(setupFile){
    try{pin=readFileSync(setupFile,'utf8').trim()}catch(e){
      if(e.code!=='ENOENT')throw e;
      pin=token().slice(0,24);writeFileSync(setupFile,pin+'\n',{flag:'wx',mode:0o600});
    }
  }
  let active=0;
  const run=scheduler();
  async function request(url,signal,rd){
    if(active>=10)throw Error('busy');
    active++;
    try{return await provider(url,signal,rd)}finally{active--}
  }
  function setup(code,sources,enabled,settings={mask:0},rd="",existing=""){
    if(!pin||typeof code!=='string'||!timingSafeEqual(Buffer.from(digest(pin)),Buffer.from(digest(code))))return null;
    if(!Array.isArray(sources)||sources.length>16)throw Error();
    const old=existing&&/^[a-f0-9]{64}$/.test(existing)?read(existing):null;
    if(existing&&!old)throw Error('Stale link');
    if(rd===null)rd=old?.rd||'';
    if(typeof rd!=='string'||(rd&&!/^[a-zA-Z0-9._~-]{12,256}$/.test(rd)))throw Error();
    const cfg=options(settings);
    if(sources.filter(s=>s.kind==='subs').length>5)throw Error();
    const config=sources.map(({url,kind,name,timeout})=>{
      const u=new URL(url);
      if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||!u.pathname.endsWith('/manifest.json')||url.length>8192||!['film','live','replay','subs'].includes(kind))throw Error();
      if(!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)||u.hostname.endsWith('.local'))throw Error();
      return {base:u.href.slice(0,-14),kind,name:String(name||u.hostname).slice(0,50),timeout:[1500,2500,4000,6000,9000].includes(timeout)?timeout:0};
    });
    const key=existing||token(),iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);
    const value=cipher.update(JSON.stringify({config,enabled,cfg,rd,revision:token().slice(0,12)}));
    const last=cipher.final();
    save.run(Buffer.concat([iv,cipher.getAuthTag(),value,last]));
    return key;
  }
  function read(key){
    if(!key)return {enabled:true,config:[],cfg:options({mask:0})};
    if(key.startsWith('p:')){
      try{
        const cfg=preset(key.slice(2));
        return {cfg,enabled:cfg.live,config:[]};
      }catch{return null}
    }
    const row=find.get();
    if(!row)return null;
    try{
      const b=Buffer.from(row.encrypted);
      const dec=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),b.subarray(0,12));
      dec.setAuthTag(b.subarray(12,28));
      return JSON.parse(Buffer.concat([dec.update(b.subarray(28)),dec.final()]));
    }catch{return null}
  }
  async function mix(key,type,id){
    const profile=read(key);
    if(!profile||!movieTypes.includes(type)||!mediaID.test(id))return null;
    const cfg=profile.cfg||options({mask:0});
    const sources=providers({...profile,cfg},type,id,get,request);
    if(!sources.length)return null;
    const name=digest(key+'|'+(profile.revision||'')+'|'+type+'|'+id);
    return run(name,sources,cfg);
  }
  async function handle(path,key){
    const profile=read(key);
    if(!profile)return null;
    const {config,enabled}=profile;
    const cfg=profile.cfg||options({mask:0});
    const films=config.some(s=>s.kind==='film')||profile.rd||(cfg.mask&&cfg.p2p);
    const sports=config.map((s,i)=>({...s,i})).filter(s=>s.kind==='live'||s.kind==='replay');
    const subtitleSources=[...new Set([...(cfg.subs?[subs]:[]),...config.filter(s=>s.kind==='subs').map(s=>s.base)])];
    if(path==='/manifest.json'){
      const resources=['catalog'];
      if(subtitleSources.length)resources.push({name:'subtitles',types:movieTypes,idPrefixes:['tt']});
      if(films)resources.push({name:'stream',types:movieTypes,idPrefixes:['tt']});
      const catalogs=movieTypes.flatMap(type=>['top','asia'].map(id=>({type,id,name:id==='asia'?'Châu Á':'Thịnh hành'})));
      if(enabled||sports.length){
        for(const name of ['meta','stream'])resources.push({name,types:['tv'],idPrefixes:['kai:']});
        if(enabled)for(const [id,name] of Object.entries({live:'Trực tiếp',replay:'Xem lại',f1:'F1 & đua xe'}))catalogs.push({type:'tv',id,name});
        for(const s of sports)catalogs.push({type:'tv',id:'source'+s.i,name:(s.kind==='live'?'Live':'Replay')+' • '+(s.i+1)});
      }
      return {...baseManifest,description:films?'KaiPlay • Phim & thể thao • '+cfg.timeout+' ms • Tối đa '+cfg.limit+' nguồn':baseManifest.description,resources,catalogs};
    }
    const match=path.match(/^\/(catalog|stream|subtitles|meta)\/(movie|series|tv)\/([^/]+?)(?:\/[^/]+)?\.json$/);
    if(!match)return null;
    const [,what,type,part]=match,id=decodeURIComponent(part);
    if(what==='catalog'&&type!=='tv'&&['asia','top'].includes(id)){
      let rows=picks.filter(p=>p.type===type&&(id!=='asia'||p.asia));
      if(id==='top'){
        const data=await get({action:'top',url:'https://v3-cinemeta.strem.io/catalog/'+type+'/top.json',ttl:1800});
        if(data)rows=JSON.parse(data.value);
      }
      return {metas:rows.map(({id,name})=>({id,name,type,poster:'https://images.metahub.space/poster/medium/'+id+'/img'}))};
    }
    if(type==='tv'){
      if(what==='catalog'){
        if(enabled&&Object.hasOwn(sportRows,id)){
          const data=await get({action:'sports',url:sv+'/catalog/tv/stremverse_'+sportRows[id]+'.json',ttl:id==='live'?60:600});
          return {metas:data?JSON.parse(data.value).map(m=>({...m,id:'kai:sv:tv:'+m.id})):[]};
        }
        const s=sports.find(s=>'source'+s.i===id);
        if(!s)return null;
        const manifest=await request(s.base+'/manifest.json');
        const regex=s.kind==='live'?/event|live/i:/race|f1|formula|replay|archive/i;
        const rows=manifest.catalogs||[],choices=rows.filter(c=>regex.test(c.id+' '+c.name));
        const catalogs=await Promise.allSettled((choices.length?choices:rows).slice(0,3).map(async c=>{
          if(!/^[\w-]+$/.test(c.type))return [];
          const genre=c.extra?.find(x=>x.name==='genre'&&x.isRequired);
          const v=genre?.options?.find(x=>/^(all|motorsport)$/i.test(x))||genre?.options?.[0];
          const data=await request(s.base+'/catalog/'+c.type+'/'+encodeURIComponent(c.id)+(v?'/genre='+encodeURIComponent(v):'')+'.json');
          return (data.metas||[]).slice(0,60).map(m=>({...m,type:'tv',id:'kai:'+s.i+':'+c.type+':'+m.id}));
        }));
        return {metas:catalogs.flatMap(c=>c.value||[])};
      }
      const parsed=id.match(/^kai:(sv|\d):([\w-]+):(.{1,500})$/);
      if(!parsed||!['meta','stream'].includes(what))return null;
      const [,index,original,raw]=parsed;
      const base=index==='sv'&&enabled?sv:sports.find(s=>String(s.i)===index)?.base;
      if(!base)return null;
      const data=await request(base+'/'+what+'/'+original+'/'+encodeURIComponent(raw)+'.json');
      if(what==='stream')return {streams:merge([data.streams])};
      const m=data.meta;
      if(!m)return null;
      return {meta:{...m,id,type,videos:m.videos?.map(v=>({...v,id:'kai:'+index+':'+original+':'+v.id}))}};
    }
    if(!mediaID.test(id))return null;
    const suffix='/'+what+'/'+type+'/'+encodeURIComponent(id)+'.json';
    if(what==='subtitles'&&subtitleSources.length){
      const signal=AbortSignal.timeout(Math.min(cfg.timeout,4500));
      const groups=await Promise.allSettled(subtitleSources.slice(0,6).map(async host=>(await request(host+suffix,signal)).subtitles));
      const seen=new Set(),out=[];
      for(const group of groups)for(const entry of Array.isArray(group.value)?group.value:[]){
        if(!entry||!subLang.test(entry.lang))continue;
        const identity=entry.lang+':'+(entry.url||entry.id||out.length);
        if(seen.has(identity))continue;
        seen.add(identity);
        out.push(entry);
      }
      return {subtitles:out.sort((a,b)=>Number(/^v/i.test(b.lang))-Number(/^v/i.test(a.lang))).slice(0,50)};
    }
    if(what!=='stream'||!films)return null;
    const result=await mix(key,type,id);
    return {streams:result?.streams||[]};
  }
  return {setup,handle,mix};
}
async function download(url,signal,rd){
  const timer=AbortSignal.timeout(9000);
  if(rd&&new URL(url).origin!=='https://api.real-debrid.com')throw Error();
  const headers=rd?{Authorization:'Bearer '+rd}:{};
  const res=await fetch(url,{headers,redirect:'error',signal:signal?AbortSignal.any([signal,timer]):timer});
  if(!res.ok)throw Error();
  const chunks=[];let n=0;
  for await(const part of res.body){
    if((n+=part.length)>1500000)throw Error();
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
