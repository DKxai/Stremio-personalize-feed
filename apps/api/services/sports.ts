import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { httpUrl, type Stream } from './stream.js';

type Item = {sourceType?:string; id:string; name:string; poster?:string; category?:string; genres?:string[]; description?:string; releaseInfo?:string; released?:string};
export type Event = { item:Item; id:string; group:string; replay:boolean; streams:Stream[] };
export const sportGroups = ['F1', 'Bóng đá', 'Khác', 'Bóng rổ', 'Quần vợt', 'Đua xe', 'Võ thuật', 'Bóng chày', 'Khúc côn cầu', 'Bóng bầu dục Mỹ'];
const replayPattern = /xem lại|đã kết thúc|sắp diễn ra|phát lại|\b(replay|recap|highlights?|recording|postponed|delayed|abandoned|canceled|cancelled|ended|final score|full time|upcoming|scheduled|preview)\b/i;
const setupPattern = /reinstall|subscribe|upgrade|subscription required|please configure|access denied|unavailable|offline/i;
export type SportsSource = {includeGroups?:string[]; name:string; manifest:string; type:string; live:string; replay?:string; origins:string[]};
export function checkedGroups(input:unknown):string[] {
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.length>sportGroups.length||!input.every(g=>sportGroups.includes(g)))throw Error('Invalid sports filter');
  return [...new Set(input)];
}
export function parseSportsSources(raw='[]'): SportsSource[] {
  let rows;
  try {rows=JSON.parse(raw);}catch{throw Error('Invalid SPORTS_SOURCES_JSON');}
  if (!Array.isArray(rows) || rows.length>8) throw Error('Use up to eight extra sports sources');
  const seen=new Set<string>();
  return rows.map(s=>{
    try {
      const manifest=httpUrl(s.manifest);
      const type=s.type??'sport';
      const live=s.live || (s.replay ? 'off' : undefined);
      if(!manifest.pathname.endsWith('/manifest.json')||manifest.search||seen.has(manifest.href)||
        typeof s.name!=='string'||!s.name.trim()||s.name.length>40||
        ![type,live,...(s.replay===undefined?[]:[s.replay])].every(x=>typeof x==='string'&&/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,99}$/.test(x))||
        (live===s.replay && live!=='auto')||!Array.isArray(s.origins??[])||(s.origins??[]).length>15)throw Error();
      seen.add(manifest.href);
      return {manifest:manifest.href,name:s.name.trim(),type,live,replay:s.replay,...(s.includeGroups===undefined?{}:{includeGroups:checkedGroups(s.includeGroups)}),origins:(s.origins??[]).map((o:string)=>httpUrl(o).origin)};
    } catch {throw Error('Invalid sports source. Check name, HTTPS manifest, catalog IDs and origins.');}
  });
}
function groupOf(item:Item) {
  const text = [item.name,item.category,item.description,...(Array.isArray(item.genres) ? item.genres : [])].join(' ');
  if (/\b(f1|formula[ -]?(one|1)|f1tv|công thức 1)\b/i.test(text)) return sportGroups[0]!;
  if (/\b(football|soccer|premier league|la liga|champions league|bundesliga|serie a)\b|bóng đá/i.test(text) && !/american football/i.test(text)) return sportGroups[1]!;
  if (/basketball|\b(w?nba|euroleague)\b|bóng rổ/i.test(text)) return 'Bóng rổ';
  if (/tennis|\b(atp|wta)\b/i.test(text)) return 'Quần vợt';
  if (/motorsport|motogp|nascar|racing|indycar/i.test(text)) return 'Đua xe';
  if (/boxing|\b(ufc|mma)\b/i.test(text)) return 'Võ thuật';
  if (/baseball|\bmlb\b/i.test(text))return 'Bóng chày';
  if (/hockey|\bnhl\b/i.test(text))return 'Khúc côn cầu';
  if (/american football|\bnfl\b/i.test(text))return 'Bóng bầu dục Mỹ';
  return sportGroups[2]!;
}
function startTime(item:Item) {
  const date = [item.releaseInfo,item.description].join(' ').match(/\d{1,2} [A-Za-z]{3} \d{4} · \d\d:\d\d UTC/);
  return Date.parse(date?.[0].replace(' · ',' ') ?? item.released ?? '');
}
export function isEventLive(item:Item, now:number, schedule?:Item, custom=false) {
  const label = [item.name,item.description,item.releaseInfo].join(' ');
  if (/^(leaf|recap):/i.test(item.id) || replayPattern.test(label) || setupPattern.test(label)) return false;
  if(custom) {
    // An operator-supplied event catalog must include both an explicit live signal and a bounded start.
    if(!Number.isFinite(startTime(item)) || !(/^(live|live now|đang trực tiếp|trực tiếp)$/i.test(item.releaseInfo??'') || /\bLIVE NOW\b/i.test(label))) return false;
  } else if (!(/^(streamed|sf):/.test(item.id) && /\bLIVE NOW\b/i.test(label) && /^live$/i.test(item.releaseInfo ?? ''))) return false;
  if (schedule && /\b(postponed|cancelled|canceled|delayed|ended|full time|final score|abandoned)\b/i.test(
    [schedule.name,schedule.description,schedule.releaseInfo].join(' '))) return false;
  const scheduled = schedule && startTime(schedule);
  const start = scheduled !== undefined && Number.isFinite(scheduled) ? scheduled : startTime(item);
  const hours = groupOf(item) === 'Bóng đá' ? 3.5 : groupOf(item) === 'F1' ? 5 : 12;
  return !Number.isFinite(start) || (now >= start && now - start <= hours * 3600000);
}

async function readText(response:Response, max:number) {
  const reader = response.body?.getReader();
  if (!reader) throw Error('Empty response');
  const chunks:Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw Error('Response too large');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally { await reader.cancel().catch(()=>{}); }
}

export function hlsEdge(text:string, now:number) {
  const lines = text.trim().split(/\r?\n/).map(s=>s.trim());
  if (lines[0] !== '#EXTM3U' || /#EXT-X-(ENDLIST|PLAYLIST-TYPE:VOD)/i.test(text)) return;
  const sequence = Number(text.match(/^#EXT-X-MEDIA-SEQUENCE:(\d+)/m)?.[1]);
  const duration = Number(text.match(/^#EXT-X-TARGETDURATION:(\d+)/m)?.[1]);
  if (!Number.isSafeInteger(sequence) || !duration || duration>30) return;
  let end = NaN, length = 0, count = 0, last = '';
  for (const line of lines) {
    if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) end = Date.parse(line.slice(line.indexOf(':')+1));
    if (line.startsWith('#EXTINF:')) length = parseFloat(line.slice(8));
    if (line && !line.startsWith('#') && length>0 && length <= duration+1) {
      count++;
      last = line;
      end += length*1000;
      length = 0;
    }
  }
  if (!count || (Number.isFinite(end) && (now-end > Math.max(60000, duration*4000) || end>now+15000))) return;
  return { edge:sequence+count, duration, last };
}

export class Sports {
  private readonly base:URL;
  private readonly origins:Set<string>;
  private readonly cache = new Map<boolean,{until:number; events:Event[]}>();
  private readonly pending = new Map<boolean,Promise<Event[]>>();
  private replayCatalog?:string;
  private checkedManifest = 0;
  private readonly blocked = new Set<string>();
  private status = { checked:0, candidates:0, verified:0, setupRequired:false, failed:false, blockedOrigin:false };
  constructor(manifest:string, origins:string[] = [], private fetcher=fetch, private now=Date.now, private wait:(ms:number, signal:AbortSignal)=>Promise<void>=(ms,signal)=>sleep(ms,undefined,{signal}), private custom?:SportsSource, private direct=false) {
    const url = httpUrl(manifest);
    if (!url.pathname.endsWith('/manifest.json') || url.search) throw Error('Invalid sports manifest');
    this.base = new URL('./',url);
    this.origins = new Set([url.origin,...origins.map(s=>httpUrl(s).origin)]);
  }
  private replayCount=0;
  private replayFailed=false;
  stats() { return {...this.status, replayCount:this.replayCount,replayFailed:this.replayFailed, blockedHosts:[...this.blocked], replayCatalog:Boolean(this.replayCatalog)}; }
  private async request(url:URL, signal:AbortSignal, segment=false) {
    if (!this.origins.has(url.origin) || url.username || url.password || url.protocol !== 'https:') {
      this.status.blockedOrigin = true;
      if (url.protocol === 'https:' && this.blocked.size < 5) this.blocked.add(url.origin);
      throw Error('Unapproved sports origin');
    }
    const response = await this.fetcher(url,{signal,redirect:'error',headers:segment ? {Range:'bytes=0-511'} : {'Cache-Control':'no-cache'}});
    if (!response.ok) {
      await response.body?.cancel();
      throw Error('Sports source unavailable');
    }
    return response;
  }
  private async json(path:string, signal:AbortSignal) {
    const response = await this.request(new URL(path,this.base),signal);
    return JSON.parse(await readText(response,1_000_000));
  }
  private async moving(url:URL, signal:AbortSignal) {
    const playlist = async (url:URL) => readText(await this.request(url,signal),256000);
    let text = await playlist(url);
    const variant = text.match(/^#EXT-X-STREAM-INF:[^\r\n]*\r?\n([^#\r\n]+)/m);
    if (variant) {
      url = new URL(variant[1]!.trim(),url);
      text = await playlist(url);
    }
    const first = hlsEdge(text,this.now());
    if (!first) return false;
    await this.wait(Math.min(8500,first.duration*1000+300),signal);
    if (signal.aborted) return false;
    const second = hlsEdge(await playlist(url),this.now());
    if (!second || second.edge<=first.edge) return false;
    const segment = await this.request(new URL(second.last,url),signal,true);
    const reader = segment.body?.getReader();
    if (!reader) return false;
    try {
      const {value} = await reader.read();
      if (!value?.length || /text\/|json|xml/i.test(segment.headers.get('content-type') ?? '')) return false;
      // Some CDNs respond with a login page and HTTP 200 even for byte ranges.
      const prefix = Buffer.from(value.subarray(0,64)).toString('utf8').trimStart();
      return !/^(?:<|\{|\[|#EXTM3U|access denied|unauthorized)/i.test(prefix);
    } finally { await reader.cancel().catch(()=>{}); }
  }
  covers(type:string,id:string,name:string) {
    return [false,true].some(replay=>this.accepts(replay,type,id,name));
  }
  private accepts(replay:boolean,type:string,id:string,name:string) {
      const target=this.custom ? (replay?this.custom.replay:this.custom.live) : 'auto';
      if(!target || target==='off')return false;
      if(target!=='auto')return id===target && type===this.custom?.type;
      const label=id+' '+name;
      if(/highlight|schedule|upcoming|preview|today|iptv|24.7/i.test(label))return false;
      if(/replay|recap|xem lại|full.match|archive|classic/i.test(label))return replay;
      if(/live|now|trực tiếp/i.test(label))return !replay;
      // A single-purpose sports provider can label its catalogs by league only.
      if(replay)return this.custom?.live==='off';
      return !!this.custom && (!this.custom.replay || this.custom.replay==='off');
  }
  private advertised?:Promise<{type:string;id:string;name:string;extra?:{name:string;isRequired?:boolean;options?:string[]}[]}[]>;
  private advertisedUntil=0;
  private async directory(replay:boolean, signal:AbortSignal) {
    const target=this.custom ? (replay?this.custom.replay:this.custom.live) : 'auto';
    if (!target || target==='off') return [];
    if(!this.advertised || this.now()>=this.advertisedUntil) {
      this.advertisedUntil=this.now()+180000;
      this.advertised=this.json('manifest.json',AbortSignal.timeout(3000)).then(data=>{
        if(!Array.isArray(data?.catalogs))throw Error();
        return data.catalogs.filter((c:any)=>c && typeof c.type==='string' && /^[\w.-]{1,60}$/.test(c.type)
          && typeof c.id==='string' && /^[\w.:-]{1,120}$/.test(c.id));
      }).catch(()=>{this.advertisedUntil=0;throw Error("Manifest unavailable");});
    }
    const all=await this.advertised.catch(()=>{
      if(target==='auto' && this.custom)throw Error('Manifest unavailable');
      return [];
    });
    const matches=all.filter(c=>this.accepts(replay,c.type,c.id,c.name));
    if(!matches.length && target!=='auto')matches.push({type:this.custom!.type,id:target,name:''});
    if(!matches.length && !replay && !this.custom)matches.push({type:'sport',id:'sports_live',name:''});
    if(replay)this.replayCatalog=matches[0]?.id;
    const requests=matches.slice(0,8).flatMap(c=>{
      const genre=Array.isArray(c.extra)?c.extra.find(e=>e.name==='genre' && e.isRequired):undefined;
      const options=genre && Array.isArray(genre.options)?genre.options.filter(x=>typeof x==='string'): [];
      const allOption=options.find(v=>/^all$/i.test(v));
      const motor=options.find(v=>/motorsport|f1|formula/i.test(v));
      const genres=allOption?[allOption,...(replay && motor?[motor]:[])]:options.length?options:[undefined];
      return genres.map(g=>()=>this.catalog(c.id,signal,c.type,g).then(items=>items.map(m=>({...m,category:[m.category,c.name,g,/^(F1 Live|Motorsport Hub)$/i.test(this.custom?.name??'') ? this.custom?.name : ''].join(' '),sourceType:c.type}))));
    }).slice(0,8);
    const results=await Promise.allSettled(requests.map(f=>f()));
    if(requests.length && results.every(r=>r.status==='rejected'))throw Error('Catalog unavailable');
    return results.flatMap(r=>r.status==='fulfilled'?r.value:[]);
  }
  private async streams(item:Item, signal:AbortSignal) {
    const type=item.sourceType??this.custom?.type??'sport';
    const request=(id:string)=>this.json('stream/'+type+'/'+encodeURIComponent(id)+'.json',signal);
    let payload=await request(item.id).catch(()=>null);
    if(this.direct && !payload?.streams?.length && !signal.aborted) {
      const meta=(await this.json('meta/'+type+'/'+encodeURIComponent(item.id)+'.json',signal))?.meta;
      const video=meta?.videos?.find((v:any)=>v?.id===item.id) ?? (meta?.videos?.length===1 ? meta.videos[0] : null);
      if(video?.streams?.length)payload=video;
      else if(meta?.streams?.length)payload=meta;
      else if(typeof video?.id==='string' && video.id!==item.id && video.id.length<400)payload=await request(video.id);
    }
    if (!Array.isArray(payload?.streams)) return [];
    return (payload.streams as Stream[]).filter(s=>{
      if (!s) return false;
      const link=s.url ?? (this.direct?s.externalUrl:undefined);
      if (typeof link!=='string') return this.direct && typeof s.ytId==='string' && /^[A-Za-z0-9_-]{11}$/.test(s.ytId) && !setupPattern.test([s.name,s.title].join(' '));
      if (setupPattern.test([s.title,s.name,s.description].join(' ')) || /\/configure\/?(\?|$)/i.test(link)) {
        this.status.setupRequired = true;
        return false;
      }
      try {
        const host=httpUrl(link).hostname;
        return !this.direct || !/^(localhost|127\.|0\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.|\[)|\.local(host)?$/i.test(host); } catch { return false; }
    }).slice(0,8);
  }
  private async catalog(id:string,signal:AbortSignal,type=this.custom?.type??'sport',genre?:string):Promise<Item[]> {
    const data = await this.json('catalog/'+type+'/'+encodeURIComponent(id)+(genre?'/genre='+encodeURIComponent(genre):'')+'.json',signal);
    if (!Array.isArray(data.metas)) throw Error('Invalid sports catalog');
    return data.metas.filter((m:Item)=>m && typeof m.id==='string' && /^[\w:.-]{1,300}$/.test(m.id) && typeof m.name==='string').slice(0,100);
  }
  private async recaps(signal:AbortSignal) {
    if(this.custom) {
      this.replayCatalog=this.custom.replay;
      return this.replayCatalog ? this.catalog(this.replayCatalog,signal) : [];
    }
    if (this.now()>=this.checkedManifest) {
      const data = await this.json('manifest.json',signal);
      this.replayCatalog = data.catalogs?.find((c:{id:string;type:string;name:string})=>c.type==='sport' &&
        /^[\w-]+$/.test(c.id) && /recap|replay/i.test(c.id+' '+c.name))?.id;
      this.checkedManifest=this.now()+300000;
    }
    return this.replayCatalog ? this.catalog(this.replayCatalog,signal) : [];
  }
  private async load(replay:boolean) {
    const signal = AbortSignal.timeout(15000);
    if (!replay) this.blocked.clear();
    if (!replay) this.status = {checked:this.now(),candidates:0,verified:0,setupRequired:false,failed:false,blockedOrigin:false};
    if(this.direct) {
      // Trust the configured live catalog as an event directory. Only the
      // viewer requests media. Never send player credentials to a CDN probe.
      const items=await this.directory(replay,AbortSignal.timeout(5500));
      const entries=new Map<string,Event>();
      for(const item of items) {
        const text=[item.name,item.description,item.releaseInfo].join(' ');
        if(setupPattern.test(text)){this.status.setupRequired=true;continue;}
        if(!replay && (replayPattern.test(text) || /^recap:/i.test(item.id) || startTime(item)>this.now()))continue;
        const id='pf-tv-'+(replay?'replay-':'event-')+createHash('sha256').update(JSON.stringify([this.base.href,item.sourceType,item.id])).digest('hex').slice(0,24);
        entries.set(id,{id,item,replay,group:groupOf(item),streams:[]});
      }
      if(!replay)this.status.candidates=entries.size;
      return [...entries.values()];
    }
    const [items,today] = await Promise.all([
      replay ? this.recaps(signal) : this.catalog(this.custom?.live??'sports_live',signal),
      replay || this.custom ? [] : this.catalog('sports_today',signal).catch(()=>[]),
    ]);
    const schedule = new Map(today.map(m=>[m.id,m]));
    const unique = [...new Map(items.map(m=>[m.id,m])).values()];
    const events:Event[] = unique.filter(m=>replay ? !/^leaf:/.test(m.id) && !setupPattern.test(m.name) :
      isEventLive(m,this.now(),schedule.get(m.id),Boolean(this.custom))).map(item=>({
        id:'pf-tv-'+(replay?'replay-':'event-')+createHash('sha256').update(this.custom?this.base.href+'|'+item.id:item.id).digest('hex').slice(0,24),
        group:groupOf(item), item, replay, streams:[],
      }));
    events.sort((a,b)=>sportGroups.indexOf(a.group)-sportGroups.indexOf(b.group));
    if (replay) return events;
    this.status.candidates = events.length;
    // Keep space for other sports even during a busy football weekend.
    const selected = events.slice(0,6);
    const rest = events.slice(6);
    const others = rest.filter(e=>e.group===sportGroups[2]).slice(0,2);
    selected.push(...others,...rest.filter(e=>!others.includes(e)).slice(0,2-others.length));
    const choices=await Promise.all(selected.map(async event=>{
      const streams=await this.streams(event.item,AbortSignal.any([signal,AbortSignal.timeout(4000)])).catch(()=>[]);
      return [...new Map(streams.filter(s=>!replayPattern.test([s.name,s.title,s.description].join(' '))).map(s=>[s.url,s])).values()].slice(0,3);
    }));
    // Probe one stream per match first. Spend remaining slots on alternate feeds, F1 first.
    const probes=new Map<string,Promise<boolean>>();
    const jobs=[0,1,2].flatMap(rank=>choices.flatMap((streams,i)=>streams[rank]?[{stream:streams[rank]!,index:i,rank}]:[]));
    let offset=0;
    const worker=async()=>{
      while(offset<jobs.length && !signal.aborted){
        const {stream,index,rank}=jobs[offset++]!;
        const url=String(stream.url);
        if(!probes.has(url))probes.set(url,this.moving(new URL(url),signal).catch(()=>false));
        if(await probes.get(url))selected[index]!.streams[rank]=stream;
      }
    };
    await Promise.all(Array.from({length:6},worker));
    for(const event of selected)event.streams=event.streams.filter(Boolean);
    const live = selected.filter(e=>e.streams.length);
    this.status.verified = live.length;
    return live;
  }
  async events(replay:boolean) {
    const cached = this.cache.get(replay);
    if (cached && cached.until > this.now()) return cached.events;
    const current = this.pending.get(replay);
    if (current) return current;
    const task = this.load(replay).then(events=>{
      if(replay){this.replayCount=events.length;this.replayFailed=false;}
      this.cache.set(replay,{events,until:this.now()+(replay?180000:25000)});
      return events;
    }).catch(()=>{
      if (!replay) this.status.failed=true;
      else {this.replayFailed=true;this.replayCount=0;}
      this.cache.set(replay,{events:[],until:this.now()+10000});
      return [];
    }).finally(()=>this.pending.delete(replay));
    this.pending.set(replay,task);
    return task;
  }
  async find(id:string) {
    if (!/^pf-tv-(event|replay)-[a-f0-9]{24}$/.test(id)) return;
    return (await this.events(id.startsWith('pf-tv-replay-'))).find(e=>e.id===id);
  }
  async play(id:string) {
    const event = await this.find(id);
    if (!event) return [];
    if (this.direct || event.replay) return this.streams(event.item,AbortSignal.timeout(7000)).catch(()=>[]);
    return event.streams;
  }
  preview(event:Event) {
    const {item,id,group,replay} = event;
    const name = replay ? item.name.replace(/\b\d{1,3}\s*[-:]\s*\d{1,3}\b/g,'•') : item.name;
    return {id,type:'tv',name,poster:replay ? undefined : item.poster,posterShape:'landscape',
      description:(replay?'Xem lại':this.direct?'Live · theo nhà cung cấp':'Đang trực tiếp')+' · '+group};
  }
}

type Match = Event & { feeds:{index:number;event:Event}[] };
export class SportsPool {
  private feeds:{name:string;source:Sports;manifest:string;includeGroups?:string[]}[];
  constructor(primary?:string, origins:string[]=[], other:SportsSource[]=[], fetcher=fetch,now=Date.now,wait?: (ms:number,signal:AbortSignal)=>Promise<void>,private direct=false,primaryGroups?:string[]){
    this.feeds=primary?[{name:'Sports Streams',manifest:primary,includeGroups:primaryGroups,source:new Sports(primary,origins,fetcher,now,wait,undefined,direct)}]:[];
    for(const cfg of other)if(cfg.manifest!==primary)this.feeds.push({name:cfg.name,manifest:cfg.manifest,includeGroups:cfg.includeGroups,source:new Sports(cfg.manifest,cfg.origins,fetcher,now,wait,cfg,direct)});
  }
  covers(url:string,type:string,id:string,name:string){
    return this.feeds.some(f=>f.manifest===url && f.source.covers(type,id,name));
  }
  filters(){
    return [...new Set(this.feeds.map(f=>'Nguồn · '+f.name))];
  }
  stats(){
    const sources=this.feeds.map(({name,source})=>({name,...source.stats()}));
    return {sources,checked:Math.max(...sources.map(s=>s.checked)),failed:sources.every(s=>s.failed),
      verified:sources.reduce((n,s)=>n+s.verified,0),candidates:sources.reduce((n,s)=>n+s.candidates,0),
      blockedOrigin:sources.some(s=>s.blockedOrigin),blockedHosts:[...new Set(sources.flatMap(s=>s.blockedHosts))],
      setupRequired:sources.some(s=>s.setupRequired),replayCatalog:sources.some(s=>s.replayCatalog)};
  }
  async events(replay:boolean){
    const lists=await Promise.all(this.feeds.map(f=>f.source.events(replay)));
    const merged=new Map<string,Match>();
    lists.forEach((events,index)=>{
      const selected=this.feeds[index]!.includeGroups;
      for(const event of events){
        if(selected?.length && !selected.includes(event.group))continue;
        const name=event.item.name.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
        const time=startTime(event.item);
        const key=JSON.stringify([event.group,name,Number.isFinite(time)?time:(this.direct&&!replay?name:event.id)]);
        const existing=merged.get(key);
        if(existing)existing.feeds.push({index,event});
        else merged.set(key,{...event,feeds:[{index,event}]});
      }
    });
    return [...merged.values()].sort((a,b)=>sportGroups.indexOf(a.group)-sportGroups.indexOf(b.group));
  }
  async find(id:string){
    if(!/^pf-tv-(event|replay)-[a-f0-9]{24}$/.test(id))return;
    return (await this.events(id.startsWith('pf-tv-replay-'))).find(e=>e.id===id);
  }
  private combine(feeds:Match['feeds'],lists:Stream[][]){
    const seen=new Set<string>();const results:Stream[]=[];
    for(let rank=0;rank<8;rank++)lists.forEach((list,i)=>{
      const stream=list[rank];
      if(!stream)return;
      const key=JSON.stringify([stream.url,stream.externalUrl,stream.ytId,stream.behaviorHints]);
      if(seen.has(key))return;
      seen.add(key);
      const name=this.feeds[feeds[i]!.index]!.name;
      results.push({...stream,name:[name,stream.name].filter(Boolean).join(' · ')});
    });
    return results;
  }
  async play(id:string){
    const match=await this.find(id);
    if(!match)return [];
    const lists=await Promise.all(match.feeds.map(({index,event})=>(this.direct||event.replay)?this.feeds[index]!.source.play(event.id):event.streams));
    return this.combine(match.feeds,lists);
  }
  preview(match:Match){
    return {...this.feeds[match.feeds[0]!.index]!.source.preview(match),
      providers:match.feeds.map(f=>this.feeds[f.index]!.name),streamCount:this.direct?undefined:this.combine(match.feeds,match.feeds.map(f=>f.event.streams)).length};
  }
}
