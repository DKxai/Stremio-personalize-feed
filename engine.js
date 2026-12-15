// Quality groups and ranks adapted from MediaFusion and StremThru.
// See THIRD_PARTY.md for MIT copyright notices and pinned upstream versions.
import {digest} from './db.js';
import {route} from './catalog.js';

export const builtins=[
  ['Torrentio','https://torrentio.strem.fun'],
  ['Comet','https://comet.feels.legal'],
  ['MediaFusion','https://mediafusion.elfhosted.com'],
  ['TorrentsDB','https://torrentsdb.com'],
  ['StremThru Torz','https://stremthru.13377001.xyz/stremio/torz'],
  ['Knaben',null],['AnimeTosho',null]
];
export const defaults={mask:111,timeout:4500,grace:600,parallel:3,limit:20,quality:1080,p2p:true,vi:true,clean:true,live:true,subs:true};
const fields=Object.keys(defaults);
export function options(raw={}){
  const out={};
  for(const k of fields) {
    const v=raw[k]??defaults[k];
    if(typeof defaults[k]==='boolean'?typeof v!=='boolean':!Number.isInteger(v))throw Error('Invalid option');
    out[k]=v;
  }
  const {mask,timeout,grace,parallel,limit,quality}=out;
  if(mask<0||mask>127||timeout<1000||timeout>9000||grace<0||grace>timeout||
      parallel<1||parallel>5||limit<1||limit>60||![0,720,1080,2160].includes(quality))throw Error('Range');
  return out;
}
export function preset(code){
  if(code==='balanced')return options();
  if(code==='fast')return options({mask:11,timeout:2500,grace:350,parallel:3,limit:10});
  if(code==='full')return options({mask:127,timeout:8000,grace:1800,parallel:4,limit:40});
  return unpack(code);
}
export function pack(input){
  const cfg=options(input);
  return fields.map(k=>Number(cfg[k])).join('-');
}
export function unpack(code){
  if(!/^[0-9-]{1,65}$/.test(code))throw Error();
  const values=code.split('-').map(Number);
  const cfg=options(Object.fromEntries(fields.map((k,i)=>[k,typeof defaults[k]==='boolean'?!!values[i]:values[i]])));
  if(pack(cfg)!==code)throw Error();
  return cfg;
}
const groups=[
  ['BluRay/UHD',[[/\b(?:blu[ .-]?ray[ .-]?)?remux\b/i,100],[/\bblu[ .-]?ray\b/i,98],[/\bbrrip\b/i,96],[/\bbdrip\b/i,94],[/\buhdrip\b/i,92]]],
  ['WEB/HD',[[/\bweb[ .-]?dl(?:rip)?\b/i,89],[/\bweb[ .-]?rip\b/i,85],[/\bweb(?:mux)?\b/i,80],[/\bhdrip\b/i,79]]],
  ['DVD/TV/SAT',[[/\bhd[ .-]?tv\b/i,75],[/\bdvd(?:rip)?\b/i,60],[/\bsatrip\b/i,59],[/\b(?:pdtv|tvrip)\b/i,57],[/\bppvrip\b/i,55]]],
  ['CAM/Screener',[[/\b(?:hd)?(?:cam|camrip|telesync|telecine|scr|screener|hdts|hdcamrip)\b/i,30]]]
];
const qualityRules=groups.flatMap(g=>g[1]);
export function parseStream(stream,cfg){
  if(!stream||typeof stream!=='object')return null;
  const {url,externalUrl,infoHash,fileIdx,behaviorHints:h}=stream;
  const http=url||externalUrl;
  let key;
  if(http){
    if(typeof http!=='string'||http.length>8192||!/^https:\/\//i.test(http)||!URL.canParse(http))return null;
    key=http;
  }else{
    if(!cfg.p2p||typeof infoHash!=='string'||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(infoHash))return null;
    if(fileIdx!=null&&(!Number.isInteger(fileIdx)||fileIdx<0))return null;
    key=infoHash.toLowerCase()+':'+(fileIdx??'');
  }
  const label=[stream.name,stream.title,stream.description,h?.filename].join(' ').slice(0,1600);
  if(cfg.clean&&groups[3][1][0][0].test(label))return null;
  const resolution=/\b4k\b/i.test(label)?2160:Number(label.match(/\b(2160|1440|1080|720|576|480|360|240)p?\b/i)?.[1]||0);
  const rank=qualityRules.find(([re])=>re.test(label))?.[1]||0;
  const vi=cfg.vi&&/(viet[ ._-]?(?:sub|dub|nam)|\bvie\b|thuyết minh|lồng tiếng|🇻🇳)/iu.test(label);
  const ready=!!url&&!/uncached|not cached|download first|not ready|configure addon/i.test(label);
  const score=(ready?10000:url?5500:infoHash?4000:0)+(vi?2000:0)+
    (resolution===cfg.quality&&resolution?1000:0)+resolution/5+rank;
  return {key,score,ready,stream};
}
export function rank(items,cfg){
  const map=new Map();
  for(const row of items){
    const old=map.get(row.key);
    if(!old||old.score<row.score)map.set(row.key,row);
  }
  return [...map.values()].sort((a,b)=>b.score-a.score).slice(0,cfg.limit).map(r=>r.stream);
}
function normalize(value){
  return String(value).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
export function matches(file,meta,id,anime=false){
  const title=normalize(meta.name),label=normalize(file);
  if(!title||!(' '+label+' ').includes(' '+title+' '))return false;
  const [,season,ep]=id.split(':');
  if(season){
    const part=label.match(/\bs(\d{1,3})\s*e(\d{1,5})\b|\b(\d{1,3})x(\d{1,5})\b/);
    if(part)return +(part[1]||part[3])===+season&&+(part[2]||part[4])===+ep;
    return anime&&+season===1&&!/\b(?:season\s*[2-9]|s0*[2-9])\b/.test(label)&&
      new RegExp('^(?:episode |ep )?0*'+Number(ep)+'(?:v[1-9])?\\b').test(label.split(title).at(-1).trim());
  }
  if(/\bs\d{1,3}\s*e\d+\b/.test(label))return false;
  const year=label.slice(label.indexOf(title)+title.length).match(/\b(?:19|20)\d{2}\b/)?.[0];
  return !!meta.year&&String(meta.year)===year;
}
function indexRows(data,anime,meta,id){
  const hits=anime?data:data.hits;
  if(!Array.isArray(hits))throw Error('Format');
  return hits.filter(x=>x?.title&&matches(x.title,meta,id,anime)&&!/\.(exe|bat|scr|com|msi|zip|rar|lnk)$/i.test(x.title)).slice(0,40).map(x=>{
    const hash=x.hash||x.torrent_hash||x.magnet_uri?.match(/btih:([a-f0-9]{40})/i)?.[1];
    return {infoHash:hash?.toLowerCase(),title:x.title,name:(anime?'AnimeTosho':'Knaben')+' • P2P',
      behaviorHints:{filename:x.title,videoSize:Number(x.bytes||x.total_size)||undefined}};
  });
}
export function providers({cfg,config=[],rd},type,id,get,request){
  let meta;
  const metadata=()=>meta??=get(route('/api/meta/'+type+'/'+id.split(':')[0],new URLSearchParams())).then(x=>{
    if(!x)throw Error('Metadata');
    return JSON.parse(x.value);
  });
  const list=[],suffix='/stream/'+type+'/'+encodeURIComponent(id)+'.json';
  const seen=new Set();
  const add=(name,base,timeout,run)=>{
    if(seen.has(base))return;
    seen.add(base);
    list.push({name,key:digest(base),timeout:timeout||cfg.timeout,run});
  };
  if(rd)add('Real-Debrid','rd:'+digest(rd),cfg.timeout,async signal=>{
    const [m,files]=await Promise.all([metadata(),request('https://api.real-debrid.com/rest/1.0/downloads?limit=100',signal,rd)]);
    if(!Array.isArray(files))throw Error();
    return files.filter(x=>x.download&&x.filename&&matches(x.filename,m,id)).map(x=>({
      url:x.download,title:x.filename,name:'Real-Debrid • Thư viện',behaviorHints:{filename:x.filename,videoSize:x.filesize}
    }));
  });
  const film=(base,name,timeout)=>add(name,base,timeout,async signal=>{
    const data=await request(base+suffix,signal);
    if(!Array.isArray(data.streams))throw Error('Format');
    return data.streams;
  });
  for(const s of config)if(s.kind==='film')film(s.base,s.name||new URL(s.base).hostname,s.timeout);
  const privateCount=list.length;
  if(cfg.p2p)builtins.forEach(([name,base],i)=>{
    if(!(cfg.mask&(1<<i)))return;
    if(base){film(base,name);return}
    add(name,name,cfg.timeout,async signal=>{
      const m=await metadata();
      if(signal.aborted)throw Error();
      const anime=name==='AnimeTosho';
      if(anime&&!m.genres?.some(g=>/animation|anime/i.test(g)))return [];
      const [,season,episode]=id.split(':');
      const term=season?(anime?'':' S'+season.padStart(2,'0')+'E'+episode.padStart(2,'0')):' '+(m.year||'');
      const query=encodeURIComponent(m.name+term);
      const address=anime?'https://feed.animetosho.org/json?q='+query:
        'https://api.knaben.org/v2/search?q='+query+'&s=40&c='+(type==='series'?'2000000':'3000000');
      return indexRows(await request(address,signal),anime,m,id);
    });
  });
  list.slice(privateCount).forEach(p=>p.public=true);
  return list;
}

// Only compact, non-secret timings survive the request. No stream URLs in SQLite.
export function scheduler(){
  const health=new Map(),cache=new Map(),pending=new Map();
  function run(name,sources,cfg){
    const old=cache.get(name);
    if(old?.until>Date.now())return Promise.resolve({...old.result,hit:true,elapsed:0});
    cache.delete(name);
    if(pending.has(name))return pending.get(name);
    if(pending.size>=6)return Promise.resolve({streams:[],trace:[],busy:true});
    const work=mix(sources,cfg).then(result=>{
      if(result.streams.length&&Buffer.byteLength(JSON.stringify(result.streams))<=65000){
        if(cache.size>=24)cache.delete(cache.keys().next().value);
        cache.set(name,{result,until:Date.now()+30000});
      }
      return result;
    }).finally(()=>pending.delete(name));
    pending.set(name,work);
    return work;
  }
  async function mix(sources,cfg){
    const start=Date.now(),abort=new AbortController(),rows=[];
    const trace=sources.map(s=>({name:s.name,status:'queued',count:0,ms:0}));
    let cursor=0,deadline,grace,done,retained=0;
    const stop=new Promise(resolve=>done=resolve);
    deadline=setTimeout(done,cfg.timeout);
    async function worker(){
      while(cursor<sources.length&&!abort.signal.aborted){
        const i=cursor++,s=sources[i],item=trace[i],begin=Date.now();
        const record=health.get(s.key)||{errors:0};
        if(record.until>begin){item.status='cooldown';continue}
        item.status='running';item.started=begin-start;
        const local=AbortSignal.timeout(Math.min(s.timeout||cfg.timeout,cfg.timeout));
        const signal=AbortSignal.any([abort.signal,local]);
        try{
          const raw=await Promise.race([s.run(signal),new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error()),{once:true}))]);
          if(signal.aborted)throw Error();
          const valid=raw.slice(0,100).map(v=>{
            if(!v||typeof v!=='object')return null;
            const size=JSON.stringify(v).length;
            if(size>16000||retained+size>500000)return null;
            const row=parseStream(v,cfg);
            if(row){
              retained+=size;
              if(v.infoHash&&!row.ready)row.stream={...v,name:s.name+' • P2P'+(v.name&&!v.name.includes(s.name)?' · '+String(v.name).slice(0,80):'')};
            }
            return row;
          }).filter(Boolean);
          rows.push(...valid);
          item.count=valid.length;item.status=valid.length?'ok':'empty';
          health.delete(s.key);
          const enoughPeers=rows.length>=cfg.limit&&new Set(rows.filter(r=>r.stream.infoHash).map(r=>r.key)).size>=cfg.limit;
          if(!grace&&(valid.some(v=>v.ready)||(enoughPeers&&sources.every(p=>p.public))))grace=setTimeout(done,cfg.grace);
        }catch{
          if(abort.signal.aborted)return;
          item.status=local.aborted?'timeout':'error';
          if(health.size>=64)health.delete(health.keys().next().value);
          health.set(s.key,{errors:record.errors+1,until:record.errors>=1?Date.now()+45000:0});
        }finally{if(!abort.signal.aborted)item.ms=Date.now()-begin}
      }
    }
    await Promise.race([Promise.all(Array.from({length:Math.min(cfg.parallel,sources.length)},worker)),stop]);
    clearTimeout(deadline);clearTimeout(grace);abort.abort();
    const elapsed=Date.now()-start;
    for(let i=0;i<trace.length;i++){
      const t=trace[i];
      if(t.status==='running'){
        t.status=elapsed>=cfg.timeout-10?'timeout':'early';t.ms=elapsed-(t.started||0);
        if(t.status==='timeout'){
          const k=sources[i].key,errors=(health.get(k)?.errors||0)+1;
          if(health.size>=64)health.delete(health.keys().next().value);
          health.set(k,{errors,until:errors>1?Date.now()+45000:0});
        }
      }
      if(t.status==='queued')t.status='skipped';
    }
    const streams=rank(rows,cfg);
    return {streams,trace,elapsed,hit:false,removed:rows.length-streams.length};
  }
  return run;
}
