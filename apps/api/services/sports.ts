import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { httpUrl, type Stream } from './stream.js';

type Item = {sourceType?:string; type?:string; streams?:Stream[]; videos?:unknown[]; id:string; name:string; poster?:string; category?:string; genres?:string[]; description?:string; releaseInfo?:string; released?:string};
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
  if (/(?:^|[:_.-])(?:f1|formula[ -]?(?:1|one)|f1tv)(?:$|[:_.-])/i.test(item.id)) return 'F1';
  const text = [item.name,item.category,item.description,/^replay_([a-z]+)_/i.exec(item.id)?.[1],...(Array.isArray(item.genres) ? item.genres : [])].join(' ');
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
  stats() { return {...this.status, refreshing:this.pending.size>0, replayCount:this.replayCount,replayFailed:this.replayFailed, blockedHosts:[...this.blocked], replayCatalog:Boolean(this.replayCatalog)}; }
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
      if(/schedule|upcoming|preview|today|iptv|24.7/i.test(label))return false;
      if(/replay|recap|highlight|formulio|xem lại|full.match|full.race|on.demand|past.events|archive|classic/i.test(label))return replay;
      if(/live|now|trực tiếp/i.test(label))return !replay && this.custom?.live!=='off';
      // A single-purpose sports provider can label its catalogs by league only.
      if(replay)return this.custom?.live==='off';
      return !!this.custom && (!this.custom.replay || this.custom.replay==='off');
  }
  // Formulio catalogs describe broadcasters. A stream belongs to a released
  // session in meta.videos, never to an arbitrary first episode of the parent.
  private async sessions(parents:Item[],signal:AbortSignal):Promise<Item[]> {
    const feeds=parents.slice(0,12);
    const results:Item[]=[];
    let index=0;
    const worker=async()=>{
      while(index<feeds.length && !signal.aborted) {
        const parent=feeds[index++]!;
        const data=await this.json('meta/series/'+encodeURIComponent(parent.id)+'.json',signal).catch(()=>null);
        if(data?.meta?.id!==parent.id || !Array.isArray(data.meta.videos)) continue;
        for(const v of data.meta.videos.slice(-500)) {
          const title=v?.title || v?.name;
          if(typeof v?.id!=='string' || !v.id.startsWith(parent.id+':') ||
             !/^[\w:.=+-]{1,512}$/.test(v.id) || typeof title!=='string' || !title.trim() ||
             (v.released && Date.parse(v.released)>this.now()))continue;
          results.push({...parent,id:v.id,name:title.trim().slice(0,320)+' · '+parent.name,
            released:v.released,releaseInfo:undefined,streams:v.streams,videos:undefined});
        }
      }
    };
    await Promise.all(Array.from({length:Math.min(3,feeds.length)},worker));
    const date=(item:Item)=>Date.parse(item.released??'')||0;
    return results.sort((a,b)=>date(b)-date(a)||a.id.localeCompare(b.id)).slice(0,300);
  }
  private advertised?:Promise<{type:string;id:string;name:string;extra?:{name:string;isRequired?:boolean;options?:string[]}[]}[]>;
  private advertisedUntil=0;
  // A single provider may expose several genres. Publish completed shelves
  // to active browsers without treating a partial result as the final cache.
  private readonly partial=new Map<boolean,Event[]>();
  private readonly listeners=new Set<(replay:boolean,rows:Event[])=>void>();
  watch(replay:boolean, receive:(rows:Event[])=>void) {
    const notify=(mode:boolean,rows:Event[])=>{if(mode===replay)receive(rows);};
    this.listeners.add(notify);
    const rows=this.partial.get(replay);
    if(rows)receive(rows);
    return ()=>this.listeners.delete(notify);
  }
  private directoryEvents(items:Item[], replay:boolean):Event[] {
    const entries=new Map<string,Event>();
    for(const item of items) {
      const text=[item.name,item.description,item.releaseInfo].join(' ');
      if(setupPattern.test(text)){this.status.setupRequired=true;continue;}
      if(!replay && (replayPattern.test(text) || /^(leaf:|recap:|replay_|highlight_)/i.test(item.id) ||
        /\b(IPTV|24\/7|finished)\b/i.test(text) || startTime(item)>this.now()))continue;
      const id='pf-tv-'+(replay?'replay-':'event-')+createHash('sha256').update(JSON.stringify([this.base.href,item.sourceType,item.id])).digest('hex').slice(0,24);
      entries.set(id,{id,item,replay,group:groupOf(item),streams:[]});
    }
    return [...entries.values()];
  }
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
      const genre=Array.isArray(c.extra)?c.extra.find(e=>e.name==='genre' && (e.isRequired || replay)):undefined;
      const options=genre && Array.isArray(genre.options)?genre.options.filter(x=>typeof x==='string'): [];
      const allOption=options.find(v=>/^all$/i.test(v));
      // All is often a basketball-only first page. Query Motorsport even for optional genres.
      const motor=options.filter(v=>/motor.?sport|f1|formula|auto racing/i.test(v));
      const standard=allOption?[allOption]:genre?.isRequired && options.length?options:[undefined];
      const otherSports=options.filter(v=>/football|soccer|hockey|baseball|basketball|tennis/i.test(v));
      const genres=replay?[...new Set([...motor,...standard,...otherSports])]:standard;
      return genres.map(g=>({catalog:c,run:async()=>{
        const items=(await this.catalog(c.id,signal,c.type,g)).map(m=>({...m,
          category:[m.category,c.name,g,/^(F1 Live|Motorsport Hub)$/i.test(this.custom?.name??'') ? this.custom?.name : ''].join(' '),
          sourceType:c.type}));
        return replay && c.type==='series' && /formulio/i.test([c.id,c.name,this.custom?.name,this.base.hostname].join(' '))
          ? this.sessions(items,signal) : items;
      }}));
    });
    // Reserve room for every shelf before fetching additional sports genres.
    const ordered=matches.slice(0,8).flatMap(c=>{
      const first=requests.find(r=>r.catalog===c);
      return first?[first]:[];
    });
    const selected=[...new Set([...ordered,...requests])].slice(0,8);
    const shelves:Event[][]=selected.map(()=>[]);
    // Preserve the manifest's order even when requests finish out of order.
    const snapshot=()=>[...new Map(shelves.flat().map(event=>[event.id,event])).values()];
    const results=await Promise.allSettled(selected.map(async(f,i)=>{
      const rows=this.directoryEvents(await f.run(),replay);
      shelves[i]=rows;
      if(selected.length>1 && rows.length) {
        const events=snapshot();
        this.partial.set(replay,events);
        for(const notify of this.listeners)notify(replay,events);
      }
    }));
    if(requests.length && results.every(r=>r.status==='rejected'))throw Error('Catalog unavailable');
    return snapshot();
  }
  private async streams(item:Item, signal:AbortSignal):Promise<Stream[]> {
    const type=item.sourceType??this.custom?.type??'sport';
    const request=async (kind:string,id:string) => {
      if (signal.aborted) return [];
      const data=await this.json('stream/'+kind+'/'+encodeURIComponent(id)+'.json',signal).catch(()=>null);
      return this.playable(data);
    };
    if (!this.direct) return request(type,item.id);
    const inline=this.playable(item);
    if (inline.length) return inline;
    const first=await request(type,item.id);
    if (first.length || signal.aborted || (type==='series' && /^hpytt/i.test(item.id) && item.id.includes(':'))) return first;

    // The event can be a parent record. Resolve only same-addon JSON paths,
    // never request arbitrary media URLs or forward any playback headers.
    const data=await this.json('meta/'+type+'/'+encodeURIComponent(item.id)+'.json',signal).catch(()=>null);
    const meta=data?.meta;
    const videos=[...(Array.isArray(meta?.videos)?meta.videos:[]),...(Array.isArray(item.videos)?item.videos:[])].slice(0,24);
    const embedded=[...this.playable(meta),...videos.flatMap(v=>this.playable(v))];
    if(embedded.length) return embedded.slice(0,48);
    const tasks=new Map<string,()=>Promise<Stream[]>>();
    const add=(kind:unknown,id:unknown)=>{
      if (tasks.size>=6 || typeof kind!=='string' || !/^[\w.-]{1,60}$/.test(kind) ||
          typeof id!=='string' || !id || id.length>400 || (kind===type && id===item.id)) return;
      tasks.set(kind+'/'+id,()=>request(kind,id));
    };
    add(item.type,item.id);
    add(meta?.type,meta?.id??item.id);
    for(const v of videos) {
      add(type,v?.id);
      add(v?.type??meta?.type,v?.id);
    }
    return (await Promise.all([...tasks.values()].map(run=>run()))).flat().slice(0,48);
  }
  private playable(payload:any):Stream[] {
    if (!Array.isArray(payload?.streams)) return [];
    return (payload.streams as Stream[]).filter(s=>{
      if (!s) return false;
      const link=s.url ?? (this.direct?s.externalUrl:undefined);
      if (typeof link!=='string' && this.direct && s.infoHash) this.status.setupRequired=true;
      if (typeof link!=='string') return this.direct && typeof s.ytId==='string' && /^[A-Za-z0-9_-]{11}$/.test(s.ytId) && !setupPattern.test([s.name,s.title].join(' '));
      if (setupPattern.test([s.title,s.name,s.description].join(' ')) || /\/configure\/?(\?|$)/i.test(link)) {
        this.status.setupRequired = true;
        return false;
      }
      try {
        const host=httpUrl(link).hostname;
        return !this.direct || !/^(localhost|127\.|0\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.|\[)|\.local(host)?$/i.test(host); } catch { return false; }
    }).slice(0,this.direct?48:8);
  }
  private async catalog(id:string,signal:AbortSignal,type=this.custom?.type??'sport',genre?:string):Promise<Item[]> {
    const data = await this.json('catalog/'+type+'/'+encodeURIComponent(id)+(genre?'/genre='+encodeURIComponent(genre):'')+'.json',signal);
    if (!Array.isArray(data.metas)) throw Error('Invalid sports catalog');
    return data.metas.filter((m:Item)=>m && typeof m.id==='string' && /^[\w:.=+-]{1,390}$/.test(m.id) && typeof m.name==='string' && m.name.trim()).slice(0,this.direct?150:100);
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
      const events=await this.directory(replay,AbortSignal.timeout(5500));
      if(!replay)this.status.candidates=events.length;
      return events;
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
    }).finally(()=>{
      this.partial.delete(replay);
      this.pending.delete(replay);
    });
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
    return this.resolveEvent(event);
  }
  async resolveEvent(event:Event) {
    if (!this.direct && !event.replay) return event.streams;
    const rows = await this.streams(event.item,AbortSignal.timeout(6000)).catch(()=>[]);
    return event.replay ? rows : rows.filter(s=>!replayPattern.test([s.name,s.title,s.description].join(' ')));
  }
  preview(event:Event) {
    const {item,id,group,replay} = event;
    let name = replay ? item.name.replace(/\b\d{1,3}\s*[-:]\s*\d{1,3}\b/g,'•') : item.name;
    if (replay && group==='F1') {
      const year = String(item.releaseInfo || item.released || '').match(/\b20\d\d\b/)?.[0];
      name = [/\bF1\b/i.test(name) ? '' : 'F1', year && !name.includes(year) ? year : '', name].filter(Boolean).join(' · ');
    }
    return {id,type:'tv',name,poster:replay && group!=='F1' ? undefined : item.poster,posterShape:'landscape',
      description:(replay?'Xem lại':this.direct?(event.streams.length?'Live · '+event.streams.length+' nguồn':'Live theo nguồn'):'Đang trực tiếp')+' · '+group};
  }
}

type Match = Event & { feeds:{index:number;event:Event}[] };
export class SportsPool {
  private feeds:{name:string;source:Sports;manifest:string;includeGroups?:string[]}[];
  constructor(primary?:string, origins:string[]=[], other:SportsSource[]=[], fetcher=fetch,private now=Date.now,wait?: (ms:number,signal:AbortSignal)=>Promise<void>,private direct=false,primaryGroups?:string[]){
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
    const sources=this.feeds.map(({name,source},index)=>{
      const stats=source.stats();
      if(this.direct) stats.verified=[...this.resolved.values()].filter(r=>r.until>this.now() &&
        r.match.feeds.some(f=>f.index===index)).length;
      return {name,...stats};
    });
    return {sources,refreshing:sources.some(s=>s.refreshing),checked:Math.max(...sources.map(s=>s.checked)),failed:sources.every(s=>s.failed),
      verified:sources.reduce((n,s)=>n+s.verified,0),candidates:sources.reduce((n,s)=>n+s.candidates,0),
      blockedOrigin:sources.some(s=>s.blockedOrigin),blockedHosts:[...new Set(sources.flatMap(s=>s.blockedHosts))],
      setupRequired:sources.some(s=>s.setupRequired),replayCatalog:sources.some(s=>s.replayCatalog)};
  }
  // Directory browsing never opens playback links. A stalled add-on must
  // not block an unrelated source. Keep active event IDs through selection.
  private readonly listed=new Map<string,{until:number;match:Match}>();
  warm() {
    if (!this.direct) return;
    for (const f of this.feeds) {
      void f.source.events(false);
      void f.source.events(true);
    }
  }
  async directory(replay:boolean, group?:string, provider?:string) {
    if (!this.direct) return this.events(replay);
    const lists:Event[][]=this.feeds.map(()=>[]);
    let finish!:()=>void,early:ReturnType<typeof setTimeout>|undefined,done=false;
    const ready=new Promise<void>(resolve=>{finish=resolve;});
    const timer=setTimeout(finish,group || provider ? 4500 : 2000);
    const detach:(()=>void)[]=[];
    const reads=this.feeds.map(async(f,i)=>{
      if (provider && f.name!==provider) return;
      const receive=(rows:Event[])=>{
        if (done) return;
        lists[i]=rows;
        if (!early && rows.some(e=>(!group || e.group===group) &&
            (!f.includeGroups?.length || f.includeGroups.includes(e.group)))) early=setTimeout(finish,150);
      };
      detach.push(f.source.watch(replay,receive));
      receive(await f.source.events(replay));
    });
    try { await Promise.race([Promise.all(reads),ready]); }
    finally {
      done=true;
      clearTimeout(timer);
      clearTimeout(early);
      for(const stop of detach)stop();
    }
    const result:Match[]=[];
    const now=this.now();
    for(const [id,row] of this.listed)if(row.until<=now)this.listed.delete(id);
    const groups=new Map<string,Match[]>();
    for(const row of this.merge(lists)){
      if(group && row.group!==group)continue;
      const hit=this.resolved.get(row.id);
      if(hit && hit.until>now && !hit.match.streams.length)continue;
      this.listed.set(row.id,{match:row,until:now+(replay?180000:25000)});
      if(this.listed.size>2000)this.listed.delete(this.listed.keys().next().value!);
      const items=groups.get(row.group)??[];
      items.push(hit && hit.until>now ? hit.match:row);
      groups.set(row.group,items);
    }
    // Do not let an entire season of F1 replays crowd other sports off Home.
    for(let i=0;result.length<1000;i++) {
      const start=result.length;
      for(const rows of groups.values())if(rows[i])result.push(rows[i]!);
      if(start===result.length)break;
    }
    return result;
  }
  async events(replay:boolean) {
    return this.merge(await Promise.all(this.feeds.map(f=>f.source.events(replay))));
  }
  private merge(lists:Event[][]) {
    const merged=new Map<string,Match>();
    lists.forEach((events,index)=>{
      const selected=this.feeds[index]!.includeGroups;
      for(const event of events){
        if(selected?.length && !selected.includes(event.group))continue;
        const name=event.item.name.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
        const time=startTime(event.item);
        const key=JSON.stringify([event.group,name,Number.isFinite(time)?time:(this.direct&&!event.replay?name:event.id)]);
        const existing=merged.get(key);
        // Some directories use the league name for every concurrent match.
        // Never collapse two different IDs from the same broadcaster.
        if (existing && !existing.feeds.some(f=>f.index===index)) {
          existing.feeds.push({index,event});
        } else {
          merged.set(existing ? key+event.id : key,{...event,feeds:[{index,event}]});
        }
      }
    });
    return [...merged.values()].sort((a,b)=>sportGroups.indexOf(a.group)-sportGroups.indexOf(b.group));
  }
  // Keep a short-lived playable snapshot across catalog, meta and stream requests.
  // A busy live directory may rotate an event off page one before the user taps it.
  private readonly resolved=new Map<string,{until:number;match:Match}>();
  private readonly inFlight=new Map<string,Promise<Match>>();
  private async resolve(match:Match):Promise<Match>{
    const cached=this.resolved.get(match.id);
    if(cached && cached.until>this.now())return cached.match;
    const pending=this.inFlight.get(match.id);
    if(pending)return pending;
    const lists:Stream[][]=match.feeds.map(()=>[]);
    const snapshot=()=>{
      const streams=this.combine(match.feeds,lists);
      const ready={...match,streams,feeds:match.feeds.filter((_,i)=>lists[i]?.length)};
      if(!match.replay){
        this.resolved.delete(match.id);
        if(this.resolved.size>=120)this.resolved.delete(this.resolved.keys().next().value!);
        this.resolved.set(match.id,{match:ready,until:this.now()+(streams.length?45000:8000)});
      }
      return ready;
    };
    let finish!:(value:Match)=>void, grace:ReturnType<typeof setTimeout>|undefined;
    const playable=new Promise<Match>(resolve=>{finish=resolve;});
    const job=Promise.all(match.feeds.map(async({index,event},i)=>{
      lists[i]=await this.feeds[index]!.source.resolveEvent(event);
      // Allow nearby live alternatives to join the first playable result.
      // Late providers still populate the cache for a subsequent selection.
      if(!match.replay && lists[i]!.length && lists.length>1) {
        snapshot();
        grace??=setTimeout(()=>finish(snapshot()),150);
      }
    })).then(snapshot).finally(()=>{
      clearTimeout(grace);
      this.inFlight.delete(match.id);
    });
    const result=Promise.race([job,playable]);
    this.inFlight.set(match.id,result);
    return result;
  }
  async available(matches:Match[],provider?:string) {
    if(!this.direct)return matches;
    const candidates=matches.filter(row=>(this.resolved.get(row.id)?.until??0)<=this.now()).slice(0,30);
    const visible=()=>matches.flatMap(row=>{
      const cached=this.resolved.get(row.id);
      if(!cached || cached.until<=this.now() || !cached.match.streams.length) return [];
      if(provider && !cached.match.feeds.some(f=>this.feeds[f.index]!.name===provider))return [];
      return [cached.match];
    });
    if(!candidates.length)return visible();
    let index=0;
    const worker=async()=>{
      while(index<candidates.length){
        const row=candidates[index++]!;
        if(this.inFlight.size>=12 && !this.inFlight.has(row.id))break;
        await this.resolve(row);
      }
    };
    // A cache hit can render immediately. Other candidates continue warming.
    const batch=Promise.all(Array.from({length:4},worker));
    if(visible().length)return visible();
    let grace:NodeJS.Timeout|undefined;
    let deadline:NodeJS.Timeout, poll:NodeJS.Timeout;
    const enough=new Promise<void>(finish=>{
      deadline=setTimeout(finish,3500);
      poll=setInterval(()=>{
        if(!grace && visible().length)grace=setTimeout(finish,450);
      },100);
    });
    await Promise.race([batch,enough]);
    clearTimeout(deadline!);
    clearInterval(poll!);
    clearTimeout(grace);
    return visible();
  }
  async find(id:string){
    if(!/^pf-tv-(event|replay)-[a-f0-9]{24}$/.test(id))return;
    const cached=this.resolved.get(id);
    if(cached && cached.match.streams.length && cached.until>this.now())return cached.match;
    const listed=this.listed.get(id);
    if(listed && listed.until>this.now())return listed.match;
    const match=(await this.events(id.startsWith('pf-tv-replay-'))).find(e=>e.id===id);
    if(match)return match;
    if(cached && cached.match.streams.length && cached.until+180000>this.now())return {...cached.match,streams:[]};
  }
  private combine(feeds:Match['feeds'],lists:Stream[][]){
    const seen=new Set<string>();const results:Stream[]=[];
    for(let rank=0;rank<(feeds[0]?.event.replay?48:8);rank++)lists.forEach((list,i)=>{
      const stream=list[rank];
      if(!stream)return;
      const key=JSON.stringify([stream.url,stream.externalUrl,stream.ytId,stream.behaviorHints]);
      if(seen.has(key))return;
      seen.add(key);
      const name=this.feeds[feeds[i]!.index]!.name;
      results.push({...stream,name:[name,stream.name].filter(Boolean).join(' · ')});
    });
    if(feeds[0]?.event.replay && feeds[0].event.group==='F1'){
      const priority=(s:Stream)=>{
        const title=String(s.title||s.description||s.name);
        return /^(?:full )?race$|^grand prix$|main race/i.test(title)?0:
          /^sprint$/i.test(title)?1:/^qualifying$/i.test(title)?2:/^practice/i.test(title)?3:4;
      };
      results.sort((a,b)=>priority(a)-priority(b));
    }
    return results;
  }
  async play(id:string){
    const match=await this.find(id);
    if(!match)return [];
    if(!this.direct && !match.replay) return this.combine(match.feeds,match.feeds.map(f=>f.event.streams));
    if(this.direct && match.streams.length) return match.streams;
    return (await this.resolve(match)).streams;
  }
  preview(match:Match){
    return {...this.feeds[match.feeds[0]!.index]!.source.preview(match),
      providers:match.feeds.map(f=>this.feeds[f.index]!.name),streamCount:this.direct?match.streams.length||undefined:this.combine(match.feeds,match.feeds.map(f=>f.event.streams)).length};
  }
}
