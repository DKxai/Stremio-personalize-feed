import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fetchResource, httpUrl, type Stream } from './stream.js';

import { highflyShelves, interleave, sessions, shelves, validItem, type Item, type Shelf } from './sport-catalogs.js';

type Event = {
  item:Item; id:string; group:string; replay:boolean; provider:Sports;
  verified?:boolean; streams?:Stream[]; pending?:Promise<Stream[]>;
};
export const sportGroups = ['F1', 'Bóng đá', 'Khác'];
const replayPattern = /\b(replay|recap|highlights?|recording|postponed|delayed|abandoned|canceled|cancelled|ended|final score|full time|upcoming|scheduled|preview)\b/i;
const setupPattern = /reinstall|subscribe|upgrade|subscription required|please configure|access denied|unavailable|offline/i;
function groupOf(item:Item) {
  const text = [item.id.replace(/[_:-]/g,' '),item.name,item.category,...(Array.isArray(item.genres) ? item.genres : [])].join(' ');
  if (/\b(f1(?:tv)?|formula[ -]?(one|1|racing))\b/i.test(text)) return sportGroups[0]!;
  if (/\b(football|soccer|premier league|la ?liga|liga portugal|serie a|bundesliga|champions league|bóng đá)\b/i.test(text) && !/american football/i.test(text)) return sportGroups[1]!;
  return sportGroups[2]!;
}
function startTime(item:Item) {
  const date = [item.releaseInfo,item.description].join(' ').match(/\d{1,2} [A-Za-z]{3} \d{4} · \d\d:\d\d UTC/);
  return Date.parse(date?.[0].replace(' · ',' ') ?? item.released ?? '');
}
export function isEventLive(item:Item, now:number, schedule?:Item, liveShelf=false) {
  const label = [item.name,item.description,item.releaseInfo].join(' ');
  if (/^(leaf|recap):/i.test(item.id) || replayPattern.test(label) || setupPattern.test(label) ||
    !(/^(streamed|sf):/.test(item.id) && (/\bLIVE NOW\b/i.test(label) || (liveShelf && !item.description)) && /^live$/i.test(item.releaseInfo ?? ''))) return false;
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
  private readonly cache = new Map<boolean,{until:number;stale:number;events:Event[]}>();
  private readonly pending = new Map<boolean,Promise<Event[]>>();
  private manifest?:{until:number;value:Promise<Shelf[]>};
  private readonly blocked = new Set<string>();
  private status = { checked:0, setupRequired:false, failed:false, replayFailed:false, replayCatalog:false };
  constructor(manifest:string, origins:string[] = [], private fetcher=fetch, private now=Date.now,
    private wait:(ms:number, signal:AbortSignal)=>Promise<void>=(ms,signal)=>sleep(ms,undefined,{signal}),
    private aggregate=false, private localStudio=false, readonly label='Sports Streams') {
    const url = httpUrl(manifest,aggregate);
    if (!url.pathname.endsWith('/manifest.json') || url.search) throw Error('Invalid sports manifest');
    this.base = new URL('./',url);
    this.origins = new Set([url.origin,...origins.map(s=>httpUrl(s).origin)]);
  }
  stats() {
    const live=this.cache.get(false)?.events ?? [];
    return {...this.status,name:this.label,candidates:live.length,verified:live.filter(e=>e.verified).length,
      replays:this.cache.get(true)?.events.length ?? 0,blockedOrigin:Boolean(this.blocked.size),
      blockedHosts:[...this.blocked],refreshing:Boolean(this.pending.size)};
  }
  private async request(url:URL, signal:AbortSignal, segment=false) {
    if (!this.origins.has(url.origin) || url.username || url.password || url.protocol !== 'https:') {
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
    const url=new URL(path,this.base);
    if (url.origin!==this.base.origin || !url.pathname.startsWith(this.base.pathname)) throw Error('Invalid resource');
    const response=await fetchResource(this.fetcher,url,signal,this.localStudio);
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status===401 || response.status===403) this.status.setupRequired=true;
      throw Error('Sports source unavailable');
    }
    return JSON.parse(await readText(response,2_000_000));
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
  private resources() {
    if (this.manifest && this.now()<this.manifest.until) return this.manifest.value;
    const value=this.json('manifest.json',AbortSignal.timeout(6000)).then(data=>{
      if (!Array.isArray(data?.catalogs)) throw Error('Invalid sports manifest');
      if (data.behaviorHints?.configurationRequired) this.status.setupRequired=true;
      const rows=shelves(data.catalogs,this.aggregate);
      this.status.replayCatalog=rows.some(r=>r.kind==='series' || r.kind==='replay');
      return rows;
    }).catch(()=>{
      // Old Sports Streams installations can serve Live even when discovery fails.
      this.manifest=undefined;
      if (!this.aggregate && this.label==='Sports Streams') return highflyShelves;
      throw Error('Sports manifest unavailable');
    });
    this.manifest={value,until:this.now()+300000};
    return value;
  }

  private async readShelf(shelf:Shelf,signal:AbortSignal):Promise<Item[]> {
    const data=await this.json(shelf.path,signal);
    if (!Array.isArray(data?.metas)) throw Error('Invalid catalog');
    const items:Item[]=data.metas.filter(validItem).slice(0,150).map((m:Item)=>({
      ...m,type:shelf.type,category:m.category || shelf.genre,
    }));
    if (shelf.kind!=='series') return items;

    // Formulio uses series as feeds. The actual stream IDs live in meta.videos.
    const feeds=items.slice(0,12);
    const rows:Item[][]=feeds.map(()=>[]);
    let next=0,ok=0;
    const worker=async()=>{
      while (next<feeds.length && !signal.aborted) {
        const i=next++,parent=feeds[i]!;
        try {
          const data=await this.json('meta/'+shelf.type+'/'+encodeURIComponent(parent.id)+'.json',signal);
          rows[i]=sessions(parent,data.meta,this.now());
          ok++;
        } catch { /* Other broadcasters may still have this round. */ }
      }
    };
    await Promise.all(Array.from({length:Math.min(3,feeds.length)},worker));
    if (feeds.length && !ok) throw Error('Replay sessions unavailable');
    return interleave(rows,360);
  }

  private async load(replay:boolean) {
    const signal=AbortSignal.timeout(replay?14000:9000);
    const rows=(await this.resources()).filter(s=>
      replay ? s.kind==='series'||s.kind==='replay' : s.kind==='live'||s.kind==='today'
    ).slice(0,8);
    const groups=await Promise.allSettled(rows.map(r=>this.readShelf(r,signal)));
    const schedule=new Map<string,Item>();
    for (const [i,result] of groups.entries()) if (rows[i]!.kind==='today' && result.status==='fulfilled') {
      for (const item of result.value) schedule.set(item.id,item);
    }
    const lists:Event[][]=[];
    let failed=0;
    for (const [i,result] of groups.entries()) {
      const shelf=rows[i]!;
      if (shelf.kind==='today') continue;
      if (result.status==='rejected') { failed++; continue; }
      const events:Event[]=[];
      for (const item of result.value) {
        const label=[item.name,item.releaseInfo,item.description,item.status].join(' ');
        if (/^(leaf:|ttv:direct_)/i.test(item.id) || setupPattern.test(label)) continue;
        if (!replay) {
          const scheduled=schedule.get(item.id);
          if (replayPattern.test(label) || /^(recap:|replay_|highlight_)/i.test(item.id) ||
              item.live===false || /\b(24\/7|IPTV|finished)\b/i.test(label)) continue;
          if (shelf.highfly) {
            // "Hide descriptions" removes LIVE NOW, but Live Now + LIVE and
            // the provider's event id remain available. Respect Today vetoes.
            if (!isEventLive(item,this.now(),scheduled,true)) continue;
          } else {
            const time=startTime(item);
            if (Number.isFinite(time) && (time>this.now() || this.now()-time>12*3600000)) continue;
          }
        }
        const identity=this.label+'|'+this.base.origin+'|'+shelf.type+'|'+item.id;
        const id='pf-tv-'+(replay?'replay-':'event-')+createHash('sha256').update(identity).digest('hex').slice(0,24);
        events.push({item,id,group:groupOf(item),replay,provider:this});
      }
      lists.push(events);
    }
    if (failed && !lists.length) throw Error('Catalog unavailable');
    const combined=interleave(lists,650);
    const unique = [...new Map(combined.map(e=>[e.id,e])).values()];
    return interleave(sportGroups.map(group=>unique.filter(e=>e.group===group)),650);
  }

  // Browsing never opens a playlist, a segment or a debrid playback URL.
  async list(replay:boolean, fresh=false) {
    const now=this.now(),cached=this.cache.get(replay);
    if (cached && now<cached.until) return cached.events;
    let task=this.pending.get(replay);
    if (!task) {
      this.status.checked=now;
      const flag=replay?'replayFailed':'failed';
      task=this.load(replay).then(events=>{
        this.status[flag]=false;
        this.cache.set(replay,{events,until:this.now()+(replay?180000:25000),stale:this.now()+(replay?1800000:25000)});
        return events;
      }).catch(()=>{
        this.status[flag]=true;
        if (cached && this.now()<cached.stale) return cached.events;
        this.cache.set(replay,{events:[],until:this.now()+5000,stale:0});
        return [];
      }).finally(()=>this.pending.delete(replay));
      this.pending.set(replay,task);
    }
    return !fresh && cached && now<cached.stale ? cached.events : task;
  }
  cached(id:string) {
    const row=this.cache.get(id.startsWith('pf-tv-replay-'));
    if (row && this.now()<row.stale) return row.events.find(e=>e.id===id);
  }
  async find(id:string) {
    if (!/^pf-tv-(event|replay)-[a-f0-9]{24}$/.test(id)) return;
    return this.cached(id) ?? (await this.list(id.startsWith('pf-tv-replay-'))).find(e=>e.id===id);
  }

  async resolve(event:Event) {
    if (event.streams) return event.streams;
    if (event.pending) return event.pending;
    const {item,replay}=event;
    const signal=AbortSignal.timeout(replay?8000:15000);
    const run=async()=>{
      const raw=item.streams?.length?item.streams:
        (await this.json('stream/'+item.type+'/'+encodeURIComponent(item.id)+'.json',signal))?.streams;
      if (!Array.isArray(raw)) return [];
      const results:Stream[]=[];
      let probes=0;
      for (const s of raw.slice(0,32)) {
        if (!s || typeof s.url!=='string') {
          if (s?.infoHash || s?.streamData?.type==='error') this.status.setupRequired=true;
          continue;
        }
        const label=[s.name,s.title,s.description].join(' ');
        if (setupPattern.test(label) || /\/configure\/?(\?|$)/i.test(s.url)) {
          this.status.setupRequired=true;
          continue;
        }
        let url:URL;
        try { url=httpUrl(s.url); } catch { continue; }
        if (replay) { results.push(s); continue; }
        if (replayPattern.test(label)) continue;
        // Preserve a provider's HTTPS stream and player hints for the client.
        // Never probe or proxy a third-party CDN outside the server allowlist.
        if (!this.origins.has(url.origin)) {
          if (this.blocked.size<5) this.blocked.add(url.origin);
          results.push({...s,name:[s.name,'Theo nguồn'].filter(Boolean).join(' · ')});
        } else if (!event.verified && probes++<3 && !signal.aborted &&
          await this.moving(url,signal).catch(()=>false)) {
          event.verified=true;
          results.unshift(s);
        }
      }
      return results;
    };
    event.pending=run().then(streams=>{
      if (!replay && streams.length) event.streams=streams;
      return streams;
    }).catch(()=>[]).finally(()=>{event.pending=undefined;});
    return event.pending;
  }
  async play(id:string) {
    const event=await this.find(id);
    return event ? this.resolve(event) : [];
  }
  // Explicit verification mode retains the moving-HLS requirement.
  async events(replay:boolean) {
    const items=await this.list(replay,true);
    if (replay) return items;
    const sample=items.slice(0,8);
    let offset=0;
    const worker=async()=>{while(offset<sample.length) await this.resolve(sample[offset++]!);};
    await Promise.all(Array.from({length:4},worker));
    return sample.filter(e=>e.verified);
  }
  preview(event:Event) {
    const {item,id,group,replay}=event;
    const title=replay ? item.name.replace(/\b\d{1,3}\s*[-:]\s*\d{1,3}\b/g,'•') : item.name;
    const state=replay ? 'Xem lại' : event.verified?'Đã xác minh HLS':'Live theo nguồn';
    return {id,type:'tv',name:title,poster:replay ? undefined : item.poster,posterShape:'landscape',
      description:state+' · '+event.provider.label+' · '+group};
  }
}

export class SportsHub {
  constructor(private readonly sources:Sports[]) {}
  stats() {
    const sources=this.sources.map(s=>s.stats());
    return {sources,failed:sources.some(s=>s.failed||s.replayFailed),setupRequired:sources.some(s=>s.setupRequired),
      replayCatalog:sources.some(s=>s.replayCatalog),blockedOrigin:sources.some(s=>s.blockedOrigin),
      blockedHosts:[...new Set(sources.flatMap(s=>s.blockedHosts))],refreshing:sources.some(s=>s.refreshing),
      verified:sources.reduce((n,s)=>n+s.verified,0),candidates:sources.reduce((n,s)=>n+s.candidates,0)};
  }
  warm() {
    for (const source of this.sources) {
      void source.list(false);
      void source.list(true);
    }
  }
  // Live and replay share the initial UI wait. A fast live provider can render
  // while the slower series metadata continues loading in the provider cache.
  private async read(modes:boolean[], home:boolean, group?:string) {
    const groups = modes.map(() => this.sources.map((): Event[] => []));
    let finish!:()=>void;
    const budget=new Promise<void>(resolve=>{finish=resolve;});
    const timer=setTimeout(finish,home?2000:group?4500:2500);
    let early:ReturnType<typeof setTimeout>|undefined;
    let done=false;
    const reads=modes.flatMap((mode,m)=>this.sources.map(async (source,i)=>{
      const items=await source.list(mode);
      if (done) return;
      groups[m]![i]=items;
      // A non-empty football shelf should not short-circuit a request for F1.
      if (!early && items.some(item=>!group || item.group===group)) {
        early=setTimeout(finish,home?120:250);
      }
    }));
    try {
      await Promise.race([budget,Promise.all(reads)]);
    } finally {
      done=true;
      clearTimeout(timer);
      clearTimeout(early);
    }
    return groups.map(group=>interleave(group,1000));
  }
  async events(replay:boolean,home=false,group?:string) {
    const [items]=await this.read([replay],home,group);
    return group ? items!.filter(e=>e.group===group) : items!;
  }
  async browse() {
    const [live,replays]=await this.read([false,true],false);
    return {live:live!,replays:replays!};
  }
  preview(event:Event) { return event.provider.preview(event); }
  async find(id:string) {
    for (const source of this.sources) {
      const event=source.cached(id);
      if (event) return event;
    }
    if (!/^pf-tv-(event|replay)-[a-f0-9]{24}$/.test(id)) return;
    // After a cache expiry, let the owning provider answer independently.
    return Promise.any(this.sources.map(async source=>{
      const match=await source.find(id);
      if (!match) throw Error('Unknown event');
      return match;
    })).catch(()=>undefined);
  }
  async play(id:string) {
    const event=await this.find(id);
    return event ? event.provider.resolve(event) : [];
  }
}
