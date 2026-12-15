const cinema='https://v3-cinemeta.strem.io';
const sport='https://stremverse1.alwaysdata.net';
export const imdb=/^tt\d{5,10}$/;
const short=(s,n=140)=>String(s??'').slice(0,n);
export function media(m){
  return { id:m.id, type:m.type==='series'?'series':'movie',
    name:short(m.name), year:short(m.releaseInfo||m.year,4),
    genres:Array.isArray(m.genres)?m.genres.slice(0,3).map(g=>short(g,24)):[],
    rating:short(m.imdbRating||m.rating,4) };
}
export function route(path,params) {
  const [, ,action,type,id]=path.split('/');
  if (action==='sports' && ['live','replay','f1'].includes(type)) {
    const rows={live:'live_events',replay:'replays/genre=All',f1:'replays/genre=Motorsport'};
    return {url:sport+'/catalog/tv/stremverse_'+rows[type]+'.json',ttl:type==='live'?60:600,action};
  }
  if(!['series','movie'].includes(type)) return;
  if(action==='meta' && imdb.test(id)) return {url:cinema+'/meta/'+type+'/'+id+'.json',ttl:21600,action};
  if(action==='top') return {url:cinema+'/catalog/'+type+'/top.json',ttl:1800,action};
  const q=params.get('q')?.trim();
  if(action==='search'&&q?.length>=2&&q.length<=80)
    return {url:cinema+'/catalog/'+type+'/top/search='+encodeURIComponent(q)+'.json',ttl:600,action};
}
export async function upstream({url,action}) {
  const signal=AbortSignal.timeout(5500);
  // Cinemeta may redirect its public top lists. No credentials are sent.
  let res=await fetch(url,{signal,redirect:action==='top'?'follow':'error'});
  if(!res.ok&&action==='top'){
    await res.body?.cancel();
    res=await fetch(url.replace('/top.json','/top/skip=0.json'),{signal});
  }
  if(!res.ok || !res.body) throw Error('upstream');
  const chunks=[];
  let length=0;
  for await(const chunk of res.body){
    length+=chunk.length;
    if(length>3000000) throw Error('limit');
    chunks.push(chunk);
  }
  const data=JSON.parse(Buffer.concat(chunks).toString());
  if(action==='meta'){
    const m=data.meta;
    return {...media(m),description:short(m.description,750),runtime:short(m.runtime,20),
      episodes:(m.videos||[]).filter(v=>v.season>0 && v.episode>0 && (!v.released||Date.parse(v.released)<=Date.now()))
      .slice(-1400).map(v=>[Number(v.season),Number(v.episode),short(v.title,54)])};
  }
  if(!Array.isArray(data.metas)) throw Error('format');
  if(action==='sports')return data.metas.slice(0,100).map(m=>({id:short(m.id,350),name:short(m.name),description:short(m.description,240),type:'tv'}));
  return data.metas.filter(m=>imdb.test(m.id)&&m.name).slice(0,48).map(media);
}
// One pending fetch per URL. Return a warm row even if the provider is down.
export function cache(store,load=upstream) {
  const pending=new Map(), cooldown=new Map();
  return async spec=>{
    const key=spec.url,old=store.read(key), now=Date.now();
    if(old?.expires>now) return {value:old.value,hit:'fresh'};
    if(!pending.has(key)&&pending.size<6&&!(cooldown.get(key)>now)){
      const task=Promise.resolve().then(()=>load(spec)).then(data=>{
        const value=JSON.stringify(data);
        store.put(key,value,spec.ttl*1000);
        return {value,hit:'miss'};
      }).catch(()=>{
        if(cooldown.size>=100)cooldown.delete(cooldown.keys().next().value);
        cooldown.set(key,Date.now()+20000);
        return null;
      }).finally(()=>pending.delete(key));
      pending.set(key,task);
    }
    if(old && (spec.action!=='sports'||now-old.expires<300000))return {value:old.value,hit:'stale'};
    return pending.get(key);
  };
}
