import { hubScript } from './hub.js';
export const configureStyle = `
:root{color-scheme:dark;font-family:system-ui,-apple-system,sans-serif;background:#101018;color:#f2f2fb}*{box-sizing:border-box}body{margin:0}main{max-width:1000px;margin:auto;padding:48px 24px}header{max-width:700px;margin-bottom:28px}.badge{font-size:12px;letter-spacing:2px;color:#b9a1ff}h1{font-size:clamp(32px,5vw,52px);line-height:1.1;margin:18px 0}h2{font-size:21px}h3{margin-top:30px}p,footer{color:#b8b8cb;line-height:1.6}aside{background:#242034;border:1px solid #443755;padding:18px;border-radius:12px;font-size:14px;line-height:1.6}section{margin:32px 0}label{display:block;margin:12px 0 8px}input,select{background:#1c1c2a;color:inherit;border:1px solid #45455b;border-radius:8px;padding:12px;font:inherit;max-width:100%}input[type=search],input[readonly]{width:100%}input[type=checkbox]{accent-color:#a388ff;width:17px;height:17px;margin-right:9px}button,.button{border:0;background:#9876f7;color:#100c22;padding:13px 20px;border-radius:9px;font-weight:700;font-size:15px;cursor:pointer;text-decoration:none;display:inline-block;margin:8px 8px 8px 0}button:disabled{opacity:.5;cursor:wait}.secondary{background:#303044;color:#eee}.choices{display:flex;flex-wrap:wrap;gap:9px}.choices label{border:1px solid #414158;background:#1c1c2a;padding:10px;border-radius:20px;margin:0;display:flex;align-items:center}.choices label:has(input:checked){border-color:#b8a0ff;background:#33294b}.title-list{max-height:310px;overflow:auto;border:1px solid #363648;border-radius:10px;margin-top:12px;padding:8px}.title-list>div{padding:10px;border-bottom:1px solid #363648}.title-list>div>span{display:block}.title-list label{display:inline-flex!important;padding:8px;margin:0;display:flex;align-items:center}.title-list small{color:#9999ae;margin-left:auto;padding-left:12px}#status{min-height:26px;color:#bdaaff}#storage{font-size:14px;color:#e7c583}.cards{display:flex;gap:16px;overflow:auto;padding-bottom:10px}.card{flex:0 0 170px;background:#1d1d2b;border-radius:10px;padding:10px}.card img{width:150px;height:220px;object-fit:cover;border-radius:6px}.card strong{display:block;margin:8px 0;min-height:40px}.card .details{font-size:12px;max-height:100px;overflow:auto}.card button{font-size:12px;padding:7px;margin:3px}.card button.active{background:#c8b7ff}.card button.secondary.active{outline:2px solid #c8b7ff}a{color:#c4afff;overflow-wrap:anywhere}footer{margin-top:50px;font-size:13px}[hidden]{display:none!important}:focus-visible{outline:3px solid #d9caff;outline-offset:3px}@media(max-width:600px){main{padding:28px 16px}.title-list small{font-size:10px}}
.shell{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100vh;max-width:1450px;margin:auto}.sidebar{position:sticky;top:0;height:100vh;overflow:auto;border-right:1px solid #303041;background:#14141f;padding:24px 14px}.brand{font-size:18px;letter-spacing:1px;font-weight:800;margin:10px 10px 32px}.brand b{color:#b9a1ff}.brand small{display:block;font-size:10px;color:#9696ab;letter-spacing:1px;margin-top:7px}.nav-label{font-size:10px;font-weight:700;letter-spacing:1.5px;color:#9595ab;margin:24px 10px 8px}.sidebar button{display:block;text-align:left;background:transparent;color:#bbbace;width:100%;font-size:14px;font-weight:500;margin:3px 0;padding:11px 12px;border-radius:7px}.sidebar button[aria-current=page]{background:#33294b;color:#e1d6ff;box-shadow:inset 3px 0 #a388ff}.sidebar button:hover{background:#242438}.shell main{width:100%;max-width:1000px;padding:32px 30px}.shell header h1{font-size:clamp(26px,4vw,38px)}.shell section[data-panel]{border:1px solid #303044;background:#171723;border-radius:14px;padding:22px;margin:18px 0}.settings-card{border:1px solid #37364a;border-radius:10px;padding:16px;background:#1d1d2b}.settings-card h3{margin:0}#preferences>button{position:sticky;bottom:12px;z-index:2;box-shadow:0 4px 20px #101018aa}.shell footer{margin-top:32px}@media(max-width:750px){.shell{display:block}.sidebar{position:sticky;z-index:5;height:auto;display:flex;overflow:auto;gap:5px;padding:7px 10px;top:0;border-right:0;border-bottom:1px solid #303041}.sidebar .brand,.sidebar .nav-label{display:none}.sidebar button{width:auto;flex:none;white-space:nowrap;margin:0;padding:10px}.shell main{padding:18px 12px}.shell section[data-panel]{padding:15px}.shell header{margin-bottom:12px}}

:root{background:#09090b;color:#f3f3f4}
.shell{grid-template-columns:244px minmax(0,1fr)}
.sidebar{background:#0e0e11;border-color:#26262a}
.sidebar button{color:#c1c1ca}
.sidebar button[aria-current=page]{background:#26262c;color:white;box-shadow:inset 3px 0 #aa94ff}
.shell main{max-width:990px;padding:38px 32px}
.shell section[data-panel]{background:#101013;border:1px solid #29292e;border-radius:18px;padding:24px}
.shell h2{margin:0 0 18px;font-size:23px;letter-spacing:-.6px}
.shell section h3{margin:22px 0 8px}
.shell .settings-card,.shell aside,.shell .choices label,.shell input,.shell select,.shell .secondary{background:#1b1b20;border-color:#323238}
.shell .choices label:has(input:checked){background:#302646;border-color:#ab91f9}
.shell p,.shell footer{color:#ababba}
.shell a:not(.button){color:#c2afff}
.shell .source-row,#engine-pages>div,details,.sports-grid>div{background:#18181d;border:1px solid #303036;border-radius:12px;padding:14px 16px;margin:10px 0}
.source-row,.actions{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px}
.fields,.sports-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px 20px}
.connection input,.fields select,.fields input{display:block;width:100%;margin-top:8px}
summary{cursor:pointer}
#engine-pages strong{display:block;margin-bottom:10px}
#engine-pages a{display:inline-block;margin:0 18px 8px 0}
.sports-grid a{display:block;padding:12px 0;border-top:1px solid #2d2d33;text-decoration:none}
.sports-grid>div h3{margin:0 0 16px}
.on-air{display:inline-block;width:9px;height:9px;border-radius:50%;background:#f65d6d;margin-right:9px}
#engine-frame{width:100%;height:85dvh;border:none;border-radius:12px;scroll-margin-top:70px}
#status,#sports-report,.shell code,.source-row,.sports-grid a{overflow-wrap:anywhere}
@media(max-width:750px){.shell main{padding:14px}.shell section[data-panel]{padding:16px}.fields,.sports-grid{grid-template-columns:minmax(0,1fr)}.source-row select{width:100%}.sidebar button{min-height:44px}.shell button{font-size:14px}#owner-id{overflow-wrap:anywhere}}
`;

export const configureScript = String.raw`
'use strict';
const $ = id => document.getElementById(id);
const candidate = location.pathname.split('/').filter(Boolean);
let token = candidate.length === 2 ? candidate[0] : sessionStorage.getItem('pf-token');
let currentProfile = null, library = null, previewVersion = 0, skip = 0, searchVersion = 0, searchTimer, previewController, favoriteController;
let activePage = 'preferences', previewLoaded = false;
const favorites = new Set(), watched = new Set();
const titles = new Map();
const status = message => { $('status').textContent = message; };
async function api(path, options = {}) {
  const timeout = AbortSignal.timeout(20_000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const response = await fetch(path, { ...options, signal, headers: { 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer ' + token } : {}), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Không thể hoàn thành yêu cầu');
  return data;
}
const selected = id => [...$(id).querySelectorAll('input:checked')].map(input => input.value);
function choices(id, items, checked = []) {
  $(id).replaceChildren();
  for (const item of items) {
    const label=document.createElement('label'), input=document.createElement('input');
    input.type='checkbox'; input.value=item.id; input.checked=checked.includes(item.id);
    label.append(input,document.createTextNode(item.name)); $(id).append(label);
  }
}
function renderFavorites(results = [...titles.values()]) {
  const shown = new Map([...new Set([...favorites, ...[...watched].slice(0, 50)])].map(id => [id,titles.get(id) || {id,name:id,type:'',year:''}]));
  for (const title of results) { titles.set(title.id,title); shown.set(title.id,title); }
  $('favorites').replaceChildren();
  for (const title of shown.values()) {
    const row=document.createElement('div'), name=document.createElement('span');
    name.textContent=title.name+' · '+title.type+' · '+title.year; row.append(name);
    for(const [kind,labelText,set] of [['favorite','Thích',favorites],['watched','Đã xem',watched]]) {
      const label=document.createElement('label'), input=document.createElement('input');
      input.type='checkbox';input.value=title.id;input.dataset.kind=kind;input.checked=set.has(title.id);
      label.append(input,document.createTextNode(labelText));row.append(label);
    }
    $('favorites').append(row);
  }
}
function fillProfile(profile) {
  currentProfile=profile; favorites.clear(); profile.favorites.forEach(id=>favorites.add(id));watched.clear();profile.watched.forEach(id=>watched.add(id));
  for(const input of $('genres').querySelectorAll('input')) input.checked=profile.genres.includes(input.value);
  for(const input of $('platforms').querySelectorAll('input')) input.checked=profile.platforms.includes(input.value);
  for(const input of $('languages').querySelectorAll('input')) input.checked=profile.preferredLanguages.includes(input.value);
  for(const input of $('home-extras').querySelectorAll('input')) input.checked=profile.homeExtras.includes(input.value);
  for(const input of $('origins').querySelectorAll('input')) input.checked=profile.preferredOrigins.includes(input.value);
  $('sync-library').checked=profile.syncLibrary;$('sync-playback').checked=profile.syncPlayback;
  $('activity-status').textContent='Đã xem: '+profile.watched.length+' tác phẩm · Đang xem: '+(profile.started || []).length+' series · Đã lưu: '+(profile.saved || []).length+'. Sự kiện thư viện gần nhất: '+(profile.lastLibraryEventAt ? new Date(profile.lastLibraryEventAt).toLocaleString('vi-VN') : 'chưa nhận từ client')+'.';
  $('region').value=profile.region; $('prefer-anime').checked=profile.preferAnime;
  renderFavorites();
}
function showInstallation() {
  const url=location.origin+'/'+token+'/manifest.json';
  $('manifest-url').value=url; $('install').href=url.replace(/^https?:/, 'stremio:');
  const edit=document.createElement('a');edit.href=location.origin+'/'+token+'/configure';edit.textContent='Mở lại trang quản lý profile';
  $('edit-link').replaceChildren(edit); $('installation').hidden=activePage !== 'install'; $('preview').hidden=activePage !== 'preview';
  $('invitation-section').hidden=true; $('save').textContent='Cập nhật sở thích';
}
function option(select, value, label) {
  const item = document.createElement('option');item.value=value;item.textContent=label;select.append(item);
}
function refreshCatalogs() {
  const select=$('catalog-choice'), previous=select.value, type=$('media-type').value;
  select.replaceChildren();
  for(const view of library.catalogViews.filter(view=>view.type===type)) option(select,view.id,view.id==='anime' && type==='movie' ? 'Anime điện ảnh' : view.name);
  if([...select.options].some(item=>item.value===previous)) select.value=previous;
  refreshFilters();
}
function refreshFilters(reset=false) {
  const type=$('media-type').value, id=$('catalog-choice').value;
  const view=library.catalogViews.find(view=>view.type===type && view.id===id);
  const select=$('discover-genre'), previous=reset ? '' : select.value;
  select.replaceChildren();
  if(!view || view.home) option(select,'','Tất cả');
  const platforms=currentProfile ? currentProfile.platforms : library.defaults.platforms;
  const allowed=id==='trending' ? library.platforms.filter(platform=>platforms.includes(platform.id)).map(platform=>platform.name) : view?.options || [];
  for(const value of allowed) option(select,value,value);
  if([...select.options].some(item=>item.value===previous)) select.value=previous;
  select.disabled=!allowed.length;
}
async function preview(more=false) {
  if(!token || activePage !== 'preview') return;
  const version=++previewVersion;
  previewController?.abort(); previewController=new AbortController();
  const started=performance.now();
  if(!more) { skip=0; $('rows').replaceChildren(); }
  $('more').hidden=true; status('Đang tải catalog… Lần đầu cần đồng bộ metadata.');
  try {
    const query=$('discover-search').value.trim(), catalog=query ? 'search' : $('catalog-choice').value;
    const extra=new URLSearchParams();if(skip) extra.set('skip',skip);if(query) extra.set('search',query);
    if(!query && !['saved','watched'].includes(catalog) && $('discover-genre').value) extra.set('genre',$('discover-genre').value);
    const data=await api('/'+token+'/catalog/'+$('media-type').value+'/pf-'+catalog+(extra.size ? '/'+extra.toString() : '')+'.json', {signal:previewController.signal});
    if(version!==previewVersion) return;
    previewLoaded=true; $('timing').textContent='Catalog gần nhất: '+Math.round(performance.now()-started)+' ms · '+data.metas.length+' mục';
    const cards=document.createElement('div');cards.className='cards';
    if(!data.metas.length) { const p=document.createElement('p');p.textContent='Chưa có phim khớp bộ lọc. Thử khu vực/nền tảng khác. Mục mới không bù bằng phim cũ.';cards.append(p); }
    for(const meta of data.metas) {
      const card=document.createElement('article');card.className='card';
      const img=document.createElement('img');img.src=meta.poster;img.alt=meta.name;img.loading='lazy';img.referrerPolicy='no-referrer';
      const name=document.createElement('strong');name.textContent=meta.name;
      const info=document.createElement('p');info.className='details';info.textContent=(meta.description || '').slice(0,210);
      card.append(img,name,info);
      for(const [kind,label] of [['like','Thích'],['dislike','Không thích'],['watched','Đã xem'],['save','Đã lưu']]) {
        const button=document.createElement('button');button.type='button';button.textContent=label;const active=(kind==='like' ? currentProfile.likes.includes(meta.id) || currentProfile.favorites.includes(meta.id) : kind==='dislike' ? currentProfile.dislikes.includes(meta.id) : kind==='watched' ? currentProfile.watched.includes(meta.id) || currentProfile.started?.includes(meta.id) : currentProfile.saved?.includes(meta.id));button.className='secondary'+(active?' active':'');
        const action=active ? ({like:'unlike',dislike:'undislike',watched:'unwatched',save:'unsave'})[kind] : kind;
        button.addEventListener('click',async()=>{
          button.disabled=true;
          try { const result=await api('/api/interactions',{method:'POST',body:JSON.stringify({mediaId:meta.id,kind:action})});fillProfile(result.profile);await preview();status('Đã cập nhật feed.'); }
          catch(error) { status(error.message);button.disabled=false; }
        });card.append(button);
      }
      cards.append(card);
    }
    $('rows').append(cards);$('more').hidden=data.metas.length===0;skip+=data.metas.length;
    status('Đã tải catalog. Trong Stremio, các bộ sưu tập hiển thị thành từng hàng.');
  } catch(error) { if(version===previewVersion && error.name!=='AbortError') {status(error.message);$('more').hidden=!more;} }
}
$('preferences').addEventListener('submit',async event=>{
  event.preventDefault();$('save').disabled=true;
  try {
    const body={genres:selected('genres'),favorites:[...favorites],region:$('region').value,platforms:selected('platforms'),preferredOrigins:selected('origins'),preferredLanguages:selected('languages'),homeExtras:selected('home-extras'),preferAnime:$('prefer-anime').checked,syncLibrary:$('sync-library').checked,syncPlayback:$('sync-playback').checked};
    if(!token) body.watched=[...watched];
    if(!body.platforms.length) throw new Error('Chọn ít nhất một nền tảng.');
    if(!token) body.registrationKey=$('invitation').value;
    const tastesChanged = currentProfile && (body.preferredOrigins.join(',') !== currentProfile.preferredOrigins.join(',')
      || body.preferredLanguages.join(',') !== currentProfile.preferredLanguages.join(','));
    const marketChanged = currentProfile && (body.region !== currentProfile.region || [...body.platforms].sort().join(',') !== [...currentProfile.platforms].sort().join(','));
    const data=await api(token ? '/api/profile' : '/api/profiles',{method:token ? 'PUT':'POST',body:JSON.stringify(body)});
    if(data.token) { token=data.token;sessionStorage.setItem('pf-token',token); }
    fillProfile(data.profile);
    showInstallation();
    if(data.token) void loadHub().catch(error=>status(error.message));
    if(tastesChanged || marketChanged) {
      $('catalog-choice').value = tastesChanged ? 'recommended' : 'trending';
      $('discover-search').value = '';
      $('discover-genre').value = '';
    }
    refreshFilters(); previewLoaded=false;
    if(activePage==='preview') await preview(); else status('Đã lưu cấu hình.');
  } catch(error) { status(error.message); }
  finally { $('save').disabled=false; }
});
$('copy').addEventListener('click',async()=>{
  try { await navigator.clipboard.writeText($('manifest-url').value);status('Đã sao chép manifest URL.'); }
  catch { $('manifest-url').select();status('Sao chép URL trong ô bên trên.'); }
});
$('media-type').addEventListener('change',()=>{refreshCatalogs();preview();});
$('catalog-choice').addEventListener('change',()=>{$('discover-search').value='';refreshFilters(true);preview();});
$('discover-genre').addEventListener('change',()=>preview());
$('run-search').addEventListener('click',()=>preview());
$('discover-search').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();preview();}});
$('more').addEventListener('click',()=>preview(true));
$('search').addEventListener('input',()=>{
  favoriteController?.abort(); favoriteController=new AbortController();
  clearTimeout(searchTimer);const version=++searchVersion;
  searchTimer=setTimeout(async()=>{
    const query=$('search').value.trim();
    if(query.length<2) { renderFavorites(library.titles);return; }
    try { const data=await api('/api/search?q='+encodeURIComponent(query)+'&region='+$('region').value,{signal:favoriteController.signal});if(version===searchVersion) renderFavorites(data.titles); }
    catch(error) { if(error.name!=='AbortError' && version===searchVersion) status(error.message); }
  },350);
});
$('favorites').addEventListener('change',async event=>{
  const input=event.target, set=input.dataset.kind==='watched' ? watched : favorites;
  if(input.checked && set.size>=(set===favorites ? 10 : 50) && (!token || set===favorites)) { input.checked=false;status('Đã đạt giới hạn lựa chọn ban đầu.');return; }
  if(set===watched && token) {
    input.disabled=true;
    try {const data=await api('/api/interactions',{method:'POST',body:JSON.stringify({mediaId:input.value,kind:input.checked ? 'watched' : 'unwatched'})});fillProfile(data.profile);status('Đã cập nhật danh sách Đã xem.');}
    catch(error){input.checked=!input.checked;status(error.message);input.disabled=false;}
  } else if(input.checked) set.add(input.value);else set.delete(input.value);
});
async function loadPerformance(){
  if(!token) { $('performance-summary').textContent='Cần profile để xem số liệu.';return; }
  try {
    const data=await api('/api/performance');
    $('performance-summary').textContent=data.build+' · RAM '+data.memory.rssMb+' MB RSS / '+data.memory.heapMb+' MB heap · CPU tích lũy '+data.cpuSeconds+' giây · Uptime '+data.uptimeSeconds+' giây';
    const box=$('performance-metrics');box.replaceChildren();
    const append=(label,value)=>{const p=document.createElement('p');const strong=document.createElement('strong');strong.textContent=label+': ';p.append(strong,document.createTextNode(String(value)));box.append(p);};
    append('Làm ấm Home',data.warmer.enabled ? (data.warmer.running?'Đang chạy':'Sẵn sàng') : 'Tắt');
    if(data.tmdb){append('TMDB hàng đợi',data.tmdb.queue.active+' đang chạy / '+data.tmdb.queue.queued+' chờ');append('TMDB timeout (ms)',Object.entries(data.tmdb.timeouts).map(([k,v])=>k+' '+v).join(' · '));}
    append('Stream timeout (ms)',data.stream.movieTimeoutMs+' / '+data.stream.seriesTimeoutMs);
    for(const [source,stat] of Object.entries(data.stream.providers||{})) {
      append('Nguồn '+source,'p50 '+stat.p50+' ms · p95 '+stat.p95+' ms · '+stat.count+' lượt · '+stat.errors+' lượt trống hoặc lỗi');
    }
    const c=data.counters;
    append('Danh sách tập', (c['episodes.ram']||0)+' từ RAM · '+(c['episodes.sqlite']||0)+' từ ổ đĩa · '+(c['episodes.miss']||0)+' cần tải');
    append('Tìm nguồn', (c['episode.prefetched']||0)+' tìm trước · '+(c['stream.cache_hit']||0)+' dùng lại · '+(c['stream.early']||0)+' trả sớm');
    append('Home cache trên đĩa', (c['home.disk_hit']||0)+' hit / '+(c['home.miss']||0)+' miss');
    for(const [name,v] of Object.entries(data.latency))append(name,'p50 '+v.p50+' ms · p95 '+v.p95+' ms · '+v.count+' lượt · '+v.errors+' lỗi');
    for(const [name,v] of Object.entries(c))append(name,v);
  } catch(error){$('performance-summary').textContent=error.message;}
}
$('performance-refresh').addEventListener('click',()=>loadPerformance());
function navigate(page, push=true) {
  if(![...document.querySelectorAll('[data-nav]')].some(el=>el.dataset.nav===page)) page='preferences';
  if(!token && ['preview','install'].includes(page)) page='preferences';
  activePage=page;
  document.querySelector('header h1').textContent=document.querySelector('[data-nav="'+page+'"]').textContent.trim();
  document.querySelector('header').hidden=!['preferences','genres','sync','library'].includes(page);
  $('demo').hidden=page!=='preferences';
  for(const panel of document.querySelectorAll('[data-panel]')) panel.hidden=panel.dataset.panel!==page;
  for(const button of document.querySelectorAll('[data-nav]')) {
    if(button.dataset.nav===page) button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
  }
  if(page!=='preview') {previewController?.abort();previewVersion++;}
  $('save').hidden=!['preferences','genres','library','sync'].includes(page);
  if(push) {const url=new URL(location.href);url.searchParams.set('page',page);history.replaceState(null,'',url);}
  if(page==='preview' && !previewLoaded && library) void preview();
  if(page==='performance' && library) void loadPerformance();
}
for(const button of document.querySelectorAll('[data-nav]')) button.addEventListener('click',()=>navigate(button.dataset.nav));
${hubScript}
navigate('preferences',false);
(async()=>{
  try {
    const initialPage=new URLSearchParams(location.search).get('page') || 'preferences';
    library=await api('/api/library');
    if (library.studio) {
      document.querySelector('[data-nav="aio"]').textContent='Personal Hub Studio';
      $('engine-heading').textContent='Personal Hub Studio';
    }
    if (library.studio && candidate.length!==2) {
      const session=await fetch('/personal/session',{method:'POST',headers:{'X-Personal-Hub':'1',Accept:'application/json'}});
      if(!session.ok) {location.replace('/stremio/configure');return;}
      token=(await session.json()).token;
    }
    $('demo').textContent=library.source==='tmdb' ? 'Nguồn trực tiếp: TMDB. Xu hướng tuần được làm mới tự động; nền tảng được lọc theo khu vực. Phim mới dùng ngày phát hành, không phải ngày được thêm vào nền tảng.' : library.demo ? 'DEMO: dữ liệu mẫu. Các catalog xu hướng/mới để trống. Thêm TMDB token vào máy chủ để bật dữ liệu thật.' : 'Máy chủ chưa có TMDB_READ_ACCESS_TOKEN. Feed trực tiếp chưa sẵn sàng. Chủ server cần cấu hình token rồi khởi động lại.';
    $('storage').textContent=library.storage==='ephemeral' ? 'Dữ liệu trên ổ tạm sẽ mất khi redeploy. Cần ổ bền vững để giữ profile.' : '';
    const regionNames={US:'Hoa Kỳ · thư viện quốc tế',VN:'Việt Nam',KR:'Hàn Quốc',JP:'Nhật Bản',TW:'Đài Loan',HK:'Hồng Kông',SG:'Singapore',GB:'Anh',AU:'Úc',CA:'Canada'};
    const origins={KR:'Hàn Quốc',CN:'Trung Quốc',TW:'Đài Loan',HK:'Hồng Kông',JP:'Nhật Bản',US:'Hoa Kỳ'};
    for(const region of library.regions) { const option=document.createElement('option');option.value=region;option.textContent=regionNames[region] || region;$('region').append(option); }
    $('region').value=library.defaults.region;
    choices('platforms',library.platforms,library.defaults.platforms);choices('origins',library.origins.map(id=>({id,name:origins[id]})),library.defaults.preferredOrigins);
    choices('genres',library.genres.map(id=>({id,name:id})));
    choices('languages',library.languages,library.defaults.preferredLanguages);
    choices('home-extras',[{id:'regional-movies',name:'Phim lẻ theo ngôn ngữ'},{id:'because',name:'Vì bạn đã xem'},{id:'compact-home',name:'Home gọn · giảm số hàng tải đồng thời'},{id:'gameshow-home',name:'Ghim Gameshow lên Home'}],library.defaults.homeExtras);
    refreshCatalogs();
    renderFavorites(library.titles);$('invitation-section').hidden=!library.invitationRequired;
    if(token) {
      let data;
      try { data=await api('/api/profile'); }
      catch(error) { if(candidate.length===2) throw error;token=null;sessionStorage.removeItem('pf-token'); }
      if(data) {
        fillProfile(data.profile);showInstallation();refreshFilters();
        void api('/api/favorites').then(saved=>{for(const title of saved.titles) titles.set(title.id,title);renderFavorites();}).catch(()=>{});
      }
    }
    if(!token) status('Chọn thể loại và phim yêu thích để bắt đầu.');else status('Đã tải cấu hình.');$('save').disabled=false;
    navigate(initialPage,false);
    if(token) void loadHub().catch(error=>status(error.message));
  } catch(error) { status(error.message); }
})();
`;
