export type Item = {
  id:string; name:string; type?:string; poster?:string; category?:string;
  genres?:string[]; description?:string; releaseInfo?:string; released?:string;
  live?:boolean; status?:string; streams?:Record<string,unknown>[];
};
type Extra = {name:string;options?:unknown[];isRequired?:boolean};
type Catalog = {id:string;type:string;name?:string;extra?:Extra[]};
export type Shelf = {path:string;type:string;kind:'live'|'today'|'replay'|'series';highfly:boolean;genre?:string};
const validSegment = (s:unknown):s is string => typeof s==='string' && /^[\w:=.+@-]{1,2048}$/.test(s) && !/^\.+$/.test(s);
export const validItem = (m:Item) => m && validSegment(m.id) && !/^aiostreamserror\./i.test(m.id) &&
  typeof m.name==='string' && m.name.trim().length>0 && m.name.length<=500;
export const highflyShelves: Shelf[] = [
  {path:'catalog/sport/sports_live.json',type:'sport',kind:'live',highfly:true},
  {path:'catalog/sport/sports_today.json',type:'sport',kind:'today',highfly:true},
];

// Studio qualifies the original catalog ID with its own instance ID.
export function shelves(catalogs:Catalog[], aggregate:boolean):Shelf[] {
  const result:Shelf[]=[];
  for (const c of catalogs.slice(0,300)) {
    if (!c || !validSegment(c.id) || !/^[\w-]{1,32}$/.test(c.type)) continue;
    const id=c.id.toLowerCase().split('.').at(-1)!;
    const label=(id+' '+(c.name ?? '')).replace(/[_-]/g,' ');
    if (/iptv|24\s*\/\s*7|always on/i.test(label)) continue;
    if (aggregate && !/^(sport|sports|tv|channel)$/i.test(c.type) &&
        !/formulio|formula|sports?|motorsport|stremverse|\bf1\b/i.test(label)) continue;
    let kind:Shelf['kind'];
    if (/formulio/i.test(label)) kind='series';
    else if (/replays?|recaps?|highlights?|full (?:match|race)|xem lại/i.test(label))
      kind=c.type==='series' ? 'series':'replay';
    else if (/^sports_today$/.test(id)) kind='today';
    else if (/\blive\b|liveevents|stremverse xtra|trực tiếp/i.test(label)) kind='live';
    else continue;
    const extras=Array.isArray(c.extra)?c.extra:[];
    if (extras.some(e=>e?.isRequired && e.name!=='genre')) continue;
    const genre=extras.find(e=>e?.name==='genre');
    const options=Array.isArray(genre?.options)?genre.options.filter((v):v is string=>typeof v==='string' && v.length<=80):[];
    const all=options.find(v=>/^all$/i.test(v));
    const motorsport=options.find(v=>/^motorsport$/i.test(v));
    // StremVerse's "All" page often contains no racing replays.
    const genres:(string|undefined)[]=genre?.isRequired ? (all?[all]:options.slice(0,3)) : [undefined];
    if (kind==='replay' && motorsport && !genres.includes(motorsport)) genres.unshift(motorsport);
    for (const g of genres) {
      const path='catalog/'+c.type+'/'+encodeURIComponent(c.id)+(g?'/genre='+encodeURIComponent(g):'')+'.json';
      result.push({path,type:c.type,kind,highfly:/^sports_(live|today)$/.test(id),genre:g});
    }
  }
  return result;
}

export function sessions(parent:Item,meta:{id?:string;videos?:unknown[]},now:number):Item[] {
  if (meta?.id!==parent.id || !Array.isArray(meta.videos)) return [];
  return meta.videos.slice(-500).flatMap(value=>{
    const v=value as {id?:string;title?:string;name?:string;released?:string;streams?:Item['streams']};
    const title=v?.title || v?.name;
    if (!validSegment(v?.id) || !v.id.startsWith(parent.id+':') || typeof title!=='string' || !title.trim() ||
        (v.released && Date.parse(v.released)>now)) return [];
    return [{...parent,id:v.id,name:title.trim().slice(0,350)+' · '+parent.name,released:v.released,streams:v.streams}];
  }).reverse().sort((a,b)=>(Date.parse(b.released ?? '')||0)-(Date.parse(a.released ?? '')||0)).slice(0,100);
}

// Preserve provider order within a group and give every source a first-page slot.
export function interleave<T>(groups:T[][],limit:number) {
  const result:T[]=[];
  for (let i=0; result.length<limit; i++) {
    const prev=result.length;
    for (const rows of groups) if (rows[i]!==undefined && result.length<limit) result.push(rows[i]!);
    if (prev===result.length) break;
  }
  return result;
}
