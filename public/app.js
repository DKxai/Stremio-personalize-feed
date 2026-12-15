'use strict';
const $=s=>document.querySelector(s),seed=JSON.parse($('#seed').textContent);
const all=new Map(seed.map(m=>[m.id,m])),body=$('#content'),modal=$('dialog'),sheet=$('#sheet'),input=$('#finder input');
const icons={
 home:'M3 10l9-7 9 7v11h-6v-7H9v7H3z',
 movie:'M3 9h18v11H3zM3 9L2 5l18-3 1 4zM7 5l3 3m4-4 3 3',
 series:'M3 5h18v13H3zM8 21h8',
 sports:'M7 4h10v6a5 5 0 0 1-10 0zM7 6H3v2q0 5 5 5m9-7h4v2q0 5-5 5m-4 2v5m-4 0h8',
 save:'M6 3h12v18l-6-4-6 4z',search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
 tune:'M3 7h5m4 0h9M3 17h10m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
 plus:'M12 4v16M4 12h16',check:'M4 12l5 5L20 6',close:'M5 5l14 14M5 19 19 5',
 play:'M6 3v18l15-9z',left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7'
};
const icon=k=>'<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="'+(k==='play'?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>';
document.querySelectorAll('[data-icon]').forEach(e=>e.insertAdjacentHTML('afterbegin',icon(e.dataset.icon)));
const el=(tag,txt='',cls='')=>{const e=document.createElement(tag);e.textContent=txt;e.className=cls;return e};
function btn(label,fn,cls=''){const e=el('button',label,cls);e.onclick=fn;return e}
function link(text,url,cls='btn'){const a=el('a',text,cls);a.href=url;a.rel='noopener noreferrer';return a}
function safe(url){try{return new URL(url).protocol==='https:'}catch{return false}}
let toastTimer;
function notify(t){const n=$('#toast');n.hidden=false;n.textContent=t;clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.hidden=true,3000)}
let key=localStorage.kaiKey;
if(!key){key=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');localStorage.kaiKey=key}
const auth={Authorization:'Bearer '+key,'Content-Type':'application/json'};
let library=JSON.parse(localStorage.kaiList||'[]'),sources=JSON.parse(localStorage.kaiSources||'[]');
let page,section,view=new AbortController(),detail,playing,writeQueue=Promise.resolve(),revision=0;
const saved=id=>library.find(m=>m.id===id)?.saved;
const stremio=(m,v)=>'stremio:///detail/'+m.type+'/'+encodeURIComponent(m.id)+(v?'/'+encodeURIComponent(v):'');
async function json(url,signal,ms=6500){
  const timer=AbortSignal.timeout(ms);
  const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:signal?AbortSignal.any([timer,signal]):timer});
  if(!r.ok)throw Error('Nguồn chưa phản hồi');
  return r.json();
}
function update(op,m,video,seconds=0){
  revision++;
  const old=library.find(x=>x.id===m?.id);
  const item={...m,...old};
  if(op==='watch')Object.assign(item,{viewed:Date.now(),video,seconds});
  if(op==='save')item.saved=!old?.saved;
  library=op==='clear'?[]:library.filter(x=>x.id!==m.id);
  if(op!=='remove'&&(item.viewed||item.saved))library.unshift(item);
  library=library.slice(0,200);
  localStorage.kaiList=JSON.stringify(library);
  const data=JSON.stringify({op,media:m,video,seconds,saved:item.saved});
  writeQueue=writeQueue.then(async()=>{
    const r=await fetch('/api/me',{method:'POST',headers:auth,body:data,keepalive:true,signal:AbortSignal.timeout(6000)});
    if(!r.ok)throw Error();
  }).catch(()=>notify('Chỉ lưu trên thiết bị do mất kết nối.'));
  refreshSave();
}
const heroes=[
 ['15239678','xOMo8BRK7PfcJvTg5NSrYoIPOpt','2024  ·  2 giờ 46 phút  ·  Khoa học viễn tưởng',$('.intro p').textContent],
 ['0816692','xJHokMbljvjADYdit5fK5VQsXEG','2014  ·  2 giờ 49 phút  ·  Phiêu lưu','Khi Trái Đất dần trở nên khắc nghiệt, Cooper rời gia đình để tìm kiếm một mái nhà mới cho loài người bên kia hố sâu vũ trụ.'],
 ['1375666','s3TBrRGB1iav7gFOCNx3H31MoES','2010  ·  2 giờ 28 phút  ·  Hành động','Dom Cobb có thể đánh cắp bí mật trong giấc mơ. Để trở về với các con, anh phải thực hiện một nhiệm vụ khó hơn nhiều, gieo một ý tưởng vào tâm trí người khác.']
];
let current=all.get('tt15239678');
function refreshSave(){
  const yes=saved(current.id);
  $('#save').innerHTML=icon(yes?'check':'plus')+(yes?'Đã lưu':'Lưu phim');
}
function feature(i){
  const [id,file,facts,text]=heroes[i];current=all.get('tt'+id);
  $('h1').textContent=current.name;$('.facts').textContent=facts;$('.intro p').textContent=text;
  $('.back').srcset='';$('.back').src=i===0?'https://images.metahub.space/background/large/tt15239678/img':'https://image.tmdb.org/t/p/'+(innerWidth<600?'w780':'w1280')+'/'+file+'.jpg';
  document.querySelectorAll('#dots button').forEach((e,j)=>e.classList.toggle('active',i===j));refreshSave();
}
heroes.forEach((h,i)=>{const b=btn('',()=>feature(i),i?'':'active');b.ariaLabel=all.get('tt'+h[0]).name;$('#dots').append(b)});
$('.back').onerror=function(){if(!this.src.includes('metahub')){this.srcset='';this.src='https://images.metahub.space/background/large/'+current.id+'/img'}};
$('#save').onclick=()=>{update('save',current);notify(saved(current.id)?'Đã lưu vào thư viện':'Đã bỏ lưu')};
$('#play').onclick=()=>openMovie(current);
const posterLoader=new IntersectionObserver(entries=>{
  for(const e of entries)if(e.isIntersecting){
    posterLoader.unobserve(e.target);
    e.target.src=e.target.dataset.src;
  }
},{rootMargin:'180px 80px'});
function card(m){
  const b=btn('',()=>openMovie(m),'card'),p=el('span','','poster'),img=new Image();
  const art=all.get(m.id)?.art,defaultUrl='https://images.metahub.space/poster/medium/'+m.id+'/img';
  img.loading='lazy';img.decoding='async';img.alt='';img.width=250;img.height=375;
  img.onerror=()=>{if(img.src!==defaultUrl)img.src=defaultUrl;else img.remove()};
  img.dataset.src=art?'https://image.tmdb.org/t/p/w342/'+art:defaultUrl;
  posterLoader.observe(img);
  p.setAttribute('aria-hidden','true');p.append(el('b',m.name),img);
  const parts=m.video?.split(':');
  b.append(p,el('strong',m.name),el('small',[m.year,parts?.length===3?'Mùa '+parts[1]+' • Tập '+parts[2]:m.type==='series'?'Phim bộ':'Phim lẻ'].filter(Boolean).join(' • ')));
  return b;
}
function rail(title,items,target=body){
  if(!items.length)return;
  const top=el('div','','rowtop'),row=el('div','','rail');
  top.append(el('h2',title));
  for(const k of ['left','right']){
    const b=btn('',()=>row.scrollBy({left:(k==='left'?-1:1)*row.clientWidth*.92,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}));
    b.ariaLabel=(k==='left'?'Trước • ':'Tiếp • ')+title;b.innerHTML=icon(k);top.append(b);
  }
  row.append(...items.slice(0,18).map(card));target.append(top,row);
}
function filters(options,active,select){
  const bar=el('div','','filters');
  for(const [k,v] of Object.entries(options))bar.append(btn(v,()=>select(k),active===k?'active':''));
  body.append(bar);
}
function grid(items,target=body){
  const g=el('div','','grid');g.append(...items.map(card));target.append(g);
}
const recent=()=>library.filter(m=>m.viewed).sort((a,b)=>b.viewed-a.viewed);
async function trending(type,signal){
  try{
    const rows=await json('/api/top/'+type,signal);
    if(rows?.length)return rows;
  }catch(e){if(signal.aborted)throw e}
  const data=await json('https://v3-cinemeta.strem.io/catalog/'+type+'/top.json',signal);
  return data.metas.filter(m=>/^tt\d+$/.test(m.id)).slice(0,40).map(m=>({type,name:m.name,id:m.id,year:String(m.releaseInfo||'').slice(0,4)}));
}
function home(){
  rail('Xem gần đây',recent());
  const liked=new Set(library.filter(x=>x.saved||x.viewed).map(x=>x.id));
  const ranked=seed.filter(m=>!liked.has(m.id)&&m.id!==current.id);
  const score=m=>library.slice(0,12).reduce((n,t)=>n+(t.type===m.type?1:0)+(m.asia&&all.get(t.id)?.asia?3:0),0);
  if(liked.size)ranked.sort((a,b)=>score(b)-score(a));
  rail(liked.size?'Dành cho bạn':'Phim tuyển chọn',ranked);
  rail('Điện ảnh châu Á',seed.filter(m=>m.asia));
  const slot=el('section');body.append(slot);
  const signal=view.signal;
  const io=new IntersectionObserver(entries=>{
    if(!entries[0].isIntersecting)return;
    io.disconnect();
    for(const type of ['movie','series']){
      const dest=el('div');slot.append(dest);
      trending(type,signal).then(rows=>{if(!signal.aborted&&rows.length)rail(type==='movie'?'Phim lẻ thịnh hành':'Phim bộ thịnh hành',rows,dest)}).catch(()=>{});
    }
  },{rootMargin:'240px'});
  io.observe(slot);signal.addEventListener('abort',()=>io.disconnect(),{once:true});
}
async function browse(type,mode,signal){
  body.append(el('h2',type==='series'?'Phim bộ':'Phim lẻ'));
  filters({top:'Thịnh hành',asia:'Châu Á',picks:'Tuyển chọn'},mode,k=>render(k));
  const local=seed.filter(x=>x.type===type&&(mode!=='asia'||x.asia));
  if(mode!=='top')return grid(local);
  const status=el('p','Đang tải danh sách…','note'),target=el('section');body.append(status,target);
  try{
    const rows=await trending(type,signal);
    if(signal.aborted)return;
    if(!rows.length)throw Error();
    status.remove();grid(rows,target);
  }catch{if(signal.aborted)return;status.textContent='Nguồn thịnh hành tạm gián đoạn. Đang hiển thị phim tuyển chọn.';grid(local,target)}
}
const norm=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d');
let debounce;
function search(signal){
  const q=input.value.trim(),n=norm(q);
  if(!q){body.append(el('p','Nhập tên phim để tìm trong cả phim lẻ và phim bộ.','note'));return}
  const matches=seed.filter(m=>norm([m.name,m.alias,m.id].join(' ')).includes(n));
  const ids=new Set(matches.map(x=>x.id));
  const state=el('p',q.length<2?'Nhập ít nhất 2 ký tự để tìm thêm phim.':'Đang tìm thêm…','note');
  const g=el('div','','grid');g.append(...matches.map(card));body.append(state,g);
  if(q.length<2)return;
  debounce=setTimeout(async()=>{
    let failures=0;
    await Promise.all(['movie','series'].map(async type=>{
      try{
        const exact=/^tt\d{5,10}$/.test(q);
        const data=await json(exact?'/api/meta/'+type+'/'+q:'/api/search/'+type+'?q='+encodeURIComponent(q),signal);
        for(const m of exact?[data]:data)if(!ids.has(m.id)){ids.add(m.id);g.append(card(m))}
      }catch{failures++}
    }));
    state.textContent=failures===2?'Không kết nối được Cinemeta. Đang tìm trong danh sách có sẵn.':ids.size?ids.size+' kết quả':'Không tìm thấy. Thử tên gốc hoặc mã IMDb.';
  },300);
}
function render(mode){
  posterLoader.disconnect();clearTimeout(debounce);view.abort();view=new AbortController();
  page=location.hash.slice(1)||'home';section=mode;
  if(!['home','series','movie','sports','saved','search'].includes(page))page='home';
  document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+page));
  $('#hero').hidden=page!=='home';$('#finder').hidden=page!=='search';body.replaceChildren();
  if(page==='search'){input.focus();search(view.signal)}
  else if(page==='home')home();
  else if(page==='sports')sports(mode||'live',view.signal);
  else if(page==='saved'){
    body.append(el('h2','Thư viện'));
    filters({saved:'Đã lưu',history:'Xem gần đây'},mode||'saved',k=>render(k));
    const list=mode==='history'?recent():library.filter(m=>m.saved);
    if(!list.length)body.append(el('p',mode==='history'?'Các phim bạn mở xem sẽ hiện ở đây.':'Nhấn “Lưu phim” để thêm vào thư viện.','note'));
    grid(list);
  }else browse(page,mode||'top',view.signal);
}
onhashchange=()=>{modal.close();scrollTo(0,0);render()};
$('#search').onclick=()=>{location.hash='search';if(page==='search')input.focus()};
input.oninput=()=>render();$('#finder').onsubmit=e=>e.preventDefault();
$('#finder button').onclick=()=>location.hash='home';
document.onkeydown=e=>{if(!modal.open&&e.key==='/'&&e.target!==input){e.preventDefault();$('#search').click()}};
function reset(){
  playing?.abort();detail?.abort();detail=new AbortController();
  const v=sheet.querySelector('video');if(v){v.pause();v.removeAttribute('src');v.load()}
  sheet.replaceChildren();
}
function dialog(title){
  reset();sheet.append(el('h2',title));if(!modal.open)modal.showModal();modal.scrollTop=0;
  return detail.signal;
}
$('#close').onclick=()=>modal.close();
modal.onclose=()=>{reset();if(page==='saved'||page==='home')render(section)};
modal.onclick=e=>{if(e.target===modal&&e.clientY<modal.getBoundingClientRect().top)modal.close()};
const encode=encodeURIComponent;
const endpoint=(s,resource,type,id)=>s.url.replace(/\/manifest\.json$/,'')+'/'+resource+'/'+encode(type)+'/'+encode(id)+'.json';
const movieSources=()=>{
  const list=sources.filter(s=>s.kind==='film');
  return list;
};
function play(url,m,id){
  sheet.querySelector('video')?.remove();
  const v=el('video');v.controls=true;v.autoplay=true;v.playsInline=true;v.preload='metadata';
  const state=el('p','Đang mở video…');
  sheet.querySelector('.player')?.remove();
  const wrap=el('div','','player');wrap.append(v,state,link('Mở liên kết trực tiếp',url));sheet.prepend(wrap);modal.scrollTop=0;
  const tracked=/^tt\d+$/.test(m.id);
  let last=library.find(t=>t.id===m.id&&t.video===id)?.seconds||0;
  v.onloadedmetadata=()=>{if(last>0&&last<v.duration-15)v.currentTime=last};
  v.onplaying=()=>{state.hidden=true;if(tracked)update('watch',m,id,last)};
  v.ontimeupdate=()=>{if(tracked&&Math.abs(v.currentTime-last)>24){last=Math.floor(v.currentTime);update('watch',m,id,last)}};
  v.onerror=()=>{state.hidden=false;state.textContent='Trình duyệt không mở được luồng này. Hãy thử nguồn khác hoặc mở liên kết bằng trình phát ngoài.'};
  v.src=url;
}
function streams(m,id,providers,target){
  playing?.abort();playing=new AbortController();
  const signal=playing.signal;
  target.replaceChildren();
  const movie=/^tt\d+$/.test(m.id);
  if(movie){
    const a=link('Mở Stremio',stremio(m,id),'btn primary');
    a.onclick=()=>update('watch',m,id,library.find(t=>t.video===id)?.seconds||0);
    target.append(a);
  }
  target.append(el('h3','Nguồn phát'));
  const results=el('div'),state=el('p',providers.length?'Đang tìm nguồn…':'Thêm manifest AIOStreams đã cấu hình Real-Debrid hoặc mở bằng ứng dụng Stremio.');
  target.append(results,state,btn('Cài đặt nguồn',settings));
  const seen=new Set();let left=providers.length,failed=0;
  for(const s of providers){
    json(endpoint(s,'stream',m.type,id),signal,9000).then(({streams})=>{
      if(signal.aborted)return;
      for(const t of (streams||[]).slice(0,35)){
        const url=t.url||t.externalUrl;
        if(!safe(url)||seen.has(url))continue;
        seen.add(url);
        const label=[s.name,t.name,t.title||t.description].filter(Boolean).join(' · ').slice(0,170);
        const choice=t.url&&!t.behaviorHints?.proxyHeaders?btn(label,()=>play(url,m,id),'source'):link(label+' ↗',url,'btn source');
        results.append(choice);
      }
    }).catch(()=>failed++).finally(()=>{
      if(signal.aborted)return;
      left--;
      state.textContent=(seen.size?seen.size+' liên kết. ':'')+(left?'Đang chờ '+left+' nguồn…':seen.size?'':failed?'Nguồn chậm hoặc chặn trình duyệt. Thử mở trong Stremio.':'Chưa có luồng HTTPS cho lựa chọn này.');
    });
  }
}
function select(label,items,value,onChange){
  const e=el('select');e.ariaLabel=label;
  for(const [val,name] of items)e.add(new Option(name,val));
  if(items.some(([val])=>String(val)===String(value)))e.value=value;
  e.onchange=()=>onChange(e.value);
  return e;
}
function episodeList(m,eps,target,providers,previous){
  const seasons=[...new Set(eps.map(v=>v[0]))].sort((a,b)=>a-b);
  const shelf=el('div'),out=el('div');
  const chooseSeason=s=>{
    const rows=eps.filter(v=>v[0]===+s).sort((a,b)=>a[1]-b[1]);
    const b=select('Tập',rows.map(([_,n,t])=>[n,'Tập '+n+(t?' • '+t:'')]),+s===+previous[1]?previous[2]:null,n=>streams(m,m.id+':'+s+':'+n,providers,out));
    shelf.replaceChildren(b);b.onchange();
  };
  const a=select('Mùa',seasons.map(s=>[s,'Mùa '+s]),previous[1],chooseSeason);
  target.replaceChildren(a,shelf,out);a.onchange();
}
async function openMovie(m){
  const signal=dialog(m.name);
  const info=el('div',[m.year,m.type==='series'?'Phim bộ':'Phim lẻ'].join(' • '),'muted');
  const description=el('p',m.alias||''),buttons=el('div','','line'),target=el('section');
  const save=btn('',()=>{update('save',m);paint()});
  function paint(){save.textContent=saved(m.id)?'✓ Đã lưu':'+ Lưu phim'}
  paint();buttons.append(save);
  if(library.some(t=>t.id===m.id))buttons.append(btn('Xóa khỏi thư viện',()=>{update('remove',m);modal.close()}));
  sheet.append(info,description,buttons,target);
  const previous=(library.find(t=>t.id===m.id)?.video||'').split(':');
  if(m.type==='movie')streams(m,m.id,movieSources(),target);
  else target.append(link('Mở bộ phim trong Stremio',stremio(m),'btn primary'),el('p','Đang lấy danh sách tập…'));
  try{
    const data=await json('/api/meta/'+m.type+'/'+m.id,signal);
    if(signal.aborted)return;
    info.textContent=[data.year,data.runtime,...data.genres,data.rating?'IMDb '+data.rating:''].filter(Boolean).join(' • ');
    description.textContent=data.description||m.alias||'';
    if(m.type==='series'){
      if(!data.episodes?.length)throw Error();
      episodeList(m,data.episodes,target,movieSources(),previous);
    }
  }catch{
    if(signal.aborted||m.type!=='series')return;
    const s=el('input'),e=el('input');
    [s,e].forEach((x,i)=>{x.type='number';x.min=1;x.max=9999;x.value=previous[i+1]||1;x.ariaLabel=i?'Tập':'Mùa'});
    const out=el('div');
    target.replaceChildren(el('p','Chưa tải được danh sách tập. Nhập mùa và tập để mở trực tiếp.'),el('label','Mùa'),s,el('label','Tập'),e,btn('Tìm nguồn',()=>{
      if(s.reportValidity()&&e.reportValidity()&&+s.value&&+e.value)streams(m,m.id+':'+s.value+':'+e.value,movieSources(),out);
    }),out);
  }
}
const sv={name:'StremVerse',url:'https://stremverse1.alwaysdata.net/manifest.json'};
async function eventDetail(m,s){
  if(s===sv){s={name:sv.name,url:location.origin+'/manifest.json'};m={...m,id:'kai:sv:tv:'+m.id}}
  const signal=dialog(m.name);
  const episodes=el('div'),out=el('div');
  sheet.append(el('p',m.description||''),episodes,out);
  streams(m,m.id,[s],out);
  try{
    const {meta}=await json(endpoint(s,'meta',m.type,m.id),signal);
    if(signal.aborted||!meta?.videos?.length)return;
    const choices=meta.videos.filter(v=>v.id).map(v=>[v.id,v.title||v.name||v.id]);
    if(!choices.length)return;
    const b=select('Chọn phiên',choices,null,id=>streams(m,id,[s],out));episodes.append(el('h3','Chọn phiên'),b);b.onchange();
  }catch{}
}
async function sports(mode,signal){
  body.append(el('h2','Thể thao'));
  filters({live:'Trực tiếp',replay:'Xem lại',f1:'F1 & đua xe'},mode,k=>render(k));
  const top=el('div','','line');top.append(btn('Quản lý nguồn',settings));body.append(top);
  const list=sources.filter(s=>s.kind===mode||s.kind==='replay'&&mode==='f1');
  if(localStorage.kaiLive!=='off')list.unshift(sv);
  if(!list.length)body.append(el('p','Bật StremVerse hoặc thêm manifest thể thao.','note'));
  for(const s of list){
    const dest=el('section'),state=el('p','Đang tải lịch…','note');body.append(el('h3',s.name),state,dest);
    const seen=new Set();
    async function load(){
      const add=rows=>{
        for(const m of rows||[]){
          if(!m.id||seen.has(m.id))continue;
          seen.add(m.id);
          const b=btn(m.name,()=>eventDetail(m,s),'event');b.insertAdjacentHTML('beforeend',icon('right'));dest.append(b);
        }
      };
      if(s===sv){
        try{add(await json('/api/sports/'+mode,signal))}
        catch{
          const path={live:'live_events',replay:'replays/genre=All',f1:'replays/genre=Motorsport'}[mode];
          add((await json(sv.url.replace('manifest.json','catalog/tv/stremverse_'+path+'.json'),signal)).metas);
        }
      }else{
        const man=await json(s.url,signal);
        const rows=(man.catalogs||[]).filter(c=>!c.extra?.some(e=>e.isRequired&&e.name!=='genre'));
        const match=rows.filter(c=>(mode==='live'?/live|event/i:/replay|race|archive|formula|f1/i).test(c.name+' '+c.id));
        await Promise.all((match.length?match:rows).slice(0,4).map(async c=>{
          const genre=c.extra?.find(e=>e.name==='genre');
          const value=genre?.options?.find(x=>mode==='f1'?/motorsport|formula|f1/i.test(x):/^all$/i.test(x))||(genre?.isRequired?genre.options?.[0]:null);
          const url=endpoint(s,'catalog',c.type,c.id).replace(/\.json$/,value?'/genre='+encode(value)+'.json':'.json');
          const {metas}=await json(url,signal);
          add(metas?.slice(0,80).map(m=>({...m,type:m.type||c.type})));
        }));
      }
    }
    load().then(()=>state.textContent=seen.size?'':'Chưa có sự kiện.').catch(()=>state.textContent='Không tải được lịch từ nguồn này.');
  }
}
function settings(){
  const signal=dialog('Cài đặt nguồn');
  sheet.append(el('p','Dán manifest HTTPS đã cấu hình. Với Real-Debrid, dùng liên kết AIOStreams của bạn. Liên kết lưu trên trình duyệt đến khi bạn chọn đồng bộ. Chỉ thêm nguồn bạn tin cậy.'));
  const kind=select('Loại nguồn',[['film','Phim • AIOStreams / Real-Debrid'],['live','Live • Sports Streams'],['replay','Replay • Formulio / thể thao']],null,()=>{});
  const field=el('input');field.type='password';field.placeholder='https://…/manifest.json';field.ariaLabel='Địa chỉ manifest';field.autocomplete='off';
  const state=el('p'),add=btn('Thêm nguồn',async()=>{
    const url=field.value.trim().replace(/^stremio:/,'https:');
    if(!safe(url)||!url.endsWith('/manifest.json')||new URL(url).username||new URL(url).password||url.length>8192){state.textContent='Kiểm tra lại liên kết HTTPS đến manifest.json.';return}
    if(sources.some(s=>s.url===url&&s.kind===kind.value)||sources.length>=8){state.textContent='Nguồn đã có hoặc đã đủ 8 nguồn.';return}
    add.disabled=true;state.textContent='Đang kiểm tra…';
    try{
      const man=await json(url,signal,8000);
      if(signal.aborted)return;
      if(!man.id||!man.name)throw Error();
      sources.push({kind:kind.value,name:String(man.name).slice(0,70),url});
      localStorage.kaiSources=JSON.stringify(sources);settings();
    }catch{state.textContent='Không đọc được manifest. Kiểm tra liên kết và quyền truy cập từ trình duyệt.'}
    finally{add.disabled=false}
  },'primary');
  sheet.append(kind,field,add,state);
  for(const s of sources){
    const row=el('div','','line');row.append(el('span',s.name+' · '+s.kind),btn('Gỡ',()=>{sources=sources.filter(t=>t!==s);localStorage.kaiSources=JSON.stringify(sources);settings()}));sheet.append(row);
  }
  const live=localStorage.kaiLive!=='off';
  sheet.append(el('h3','Thể thao'),btn('StremVerse • '+(live?'Đang bật':'Đang tắt'),()=>{localStorage.kaiLive=live?'off':'on';settings()}));
  sheet.append(el('h3','KaiPlay • Add-on tổng hợp'),el('p','Gộp phim, Live, Replay và phụ đề Việt / Anh. Chỉ cần nhập mã từ Files → data → setup.txt trong Botkeep khi đồng bộ nguồn riêng. Danh sách sẽ được gửi đến máy chủ của bạn và lưu mã hóa. Giữ kín URL cài đặt. Tạo lại sẽ vô hiệu URL cũ.'));
  const pin=el('input');pin.type='password';pin.placeholder='Mã riêng của máy chủ';pin.ariaLabel=pin.placeholder;pin.autocomplete='off';
  const result=el('p');
  const sync=btn('Tạo liên kết riêng',async()=>{
    if(!pin.value.trim()){result.textContent='Nhập mã trong data/setup.txt.';return}
    if(localStorage.kaiInstall&&!confirm('Thay liên kết riêng đã tạo? Bạn cần cài lại add-on trên các thiết bị cũ.'))return;
    sync.disabled=true;
    try{
      const r=await fetch('/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin:pin.value.trim(),sources,enabled:live})});
      if(!r.ok){result.textContent=r.status===403?'Mã không đúng.':'Không thể lưu. Kiểm tra lại URL HTTPS của nguồn.';return}
      localStorage.kaiInstall=(await r.json()).path;settings();
    }catch{result.textContent='Không kết nối được máy chủ.'}
    finally{sync.disabled=false}
  });
  sheet.append(pin,sync,result);
  const url=location.origin+(localStorage.kaiInstall||'/manifest.json');
  sheet.append(el('h3',localStorage.kaiInstall?'Liên kết riêng':'Cài bản công khai'),el('p',localStorage.kaiInstall?'Cài lại khi bạn thay đổi cấu hình đã đồng bộ.':'Có danh mục phim, StremVerse và phụ đề Việt / Anh. Không kèm nguồn cá nhân.'),link('Cài vào Stremio',url.replace(/^https?:/,'stremio:')));
  const copy=btn('Sao chép URL',async()=>{try{await navigator.clipboard.writeText(url);copy.textContent='Đã sao chép'}catch{result.textContent='Trình duyệt không hỗ trợ sao chép. Dùng nút cài đặt.'}});
  sheet.append(copy,el('h3','Thư viện cá nhân'),el('p','Hồ sơ gắn với trình duyệt này. Xóa dữ liệu trình duyệt sẽ làm mất quyền truy cập hồ sơ.'),btn('Xóa lịch sử và phim đã lưu',()=>{if(confirm('Xóa toàn bộ thư viện và lịch sử của hồ sơ hiện tại?')){update('clear');modal.close()}}));
}
$('#config').onclick=settings;
modal.addEventListener('close',()=>{if(page==='sports')render(section)});
render();refreshSave();
if(localStorage.kaiList)fetch('/api/me',{headers:auth}).then(r=>r.ok?r.json():null).then(rows=>{
  if(rows&&revision===0&&rows.length&&rows[0].id!==library[0]?.id){library=rows;localStorage.kaiList=JSON.stringify(rows);render(section);refreshSave()}
}).catch(()=>{});
