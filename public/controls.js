'use strict';
const $=id=>document.getElementById(id);
const {builtins,defaults}=JSON.parse($('seed').textContent);
const modes={fast:{...defaults,mask:11,timeout:2500,grace:350,limit:10},
  balanced:defaults,full:{...defaults,mask:127,timeout:8000,grace:1800,parallel:4,limit:40}};
const flags=['live','subs','clean','vi','p2p'];
const nums=['timeout','grace','limit','quality','parallel'];
const names={film:'Phim',live:'Live',replay:'Replay',subs:'Phụ đề'};
const text=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node};
let sources=JSON.parse(localStorage.kaiSources||'[]');
let path=localStorage.kaiInstall||'/p/balanced/manifest.json';
const privateKey=()=>path.match(/^\/a\/([a-f0-9]{64})\/manifest\.json$/)?.[1];
const providerChecks=builtins.map(name=>{
  const label=text('label',name),box=document.createElement('input');
  box.type='checkbox';label.prepend(box);$('providers').append(label);return box;
});
function fill(c){
  for(const id of flags)$(id).checked=c[id];
  for(const id of nums)$(id).value=c[id];
  providerChecks.forEach((box,i)=>box.checked=!!(c.mask&(1<<i)));
}
function read(){
  const c={mask:0};
  for(const id of flags)c[id]=$(id).checked;
  for(const id of nums)c[id]=Number($(id).value);
  providerChecks.forEach((box,i)=>{if(box.checked)c.mask|=1<<i});
  return c;
}
function refresh(dirty=true){
  const c=read();
  const selected=Object.entries(modes).find(([,m])=>nums.concat('mask').every(id=>c[id]===m[id]))?.[0];
  document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('selected',b.dataset.mode===selected));
  $('providers').hidden=!c.p2p;
  const count=(c.p2p?providerChecks.filter(e=>e.checked).length:0)+sources.filter(s=>s.kind==='film').length;
  $('summary').textContent=count+' nguồn phim'+(c.live?' + thể thao':'');
  $('secure').hidden=!(privateKey()||sources.length||$('rd').value.trim());
  $('links').hidden=dirty;
  $('probe').disabled=dirty;
  $('changes').textContent=dirty?'Có thay đổi chưa áp dụng.':privateKey()?'Đang dùng liên kết riêng.':'Đang dùng liên kết công khai, không chứa khóa.';
  if(dirty){$('result').textContent='';$('stats').replaceChildren()}
  $('install').href='stremio://'+location.host+path;
}
function paint(){
  $('custom').replaceChildren();
  sources.forEach((s,i)=>{
    const row=document.createElement('div');
    row.append(text('span',s.name+' · '+names[s.kind]+(s.timeout?' · '+s.timeout+' ms':'')));
    const remove=text('button','Gỡ');
    remove.onclick=()=>{sources.splice(i,1);paint();refresh()};
    if(i>0){
      const up=text('button','↑');up.ariaLabel='Ưu tiên '+s.name;
      up.onclick=()=>{[sources[i-1],sources[i]]=[s,sources[i-1]];paint();refresh()};
      row.append(up);
    }
    row.append(remove);$('custom').append(row);
  });
}
async function post(route,data){
  const res=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error(res.status===403?'Mã máy chủ không đúng.':res.status===404?'Chưa có nguồn phim khả dụng hoặc liên kết đã hết hiệu lực.':res.status===429?'Quá nhiều yêu cầu. Thử lại sau một phút.':'Không áp dụng được. Kiểm tra giới hạn, URL và mã riêng.');
  return res.json();
}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
  const c=modes[b.dataset.mode];
  fill({...read(),...Object.fromEntries([...nums,'mask'].map(k=>[k,c[k]]))});refresh();
});
for(const id of [...flags,...nums,'rd','forget'])$(id).oninput=()=>refresh();
for(const box of providerChecks)box.onchange=()=>refresh();
$('add').onclick=()=>{
  let u;
  try{
    u=new URL($('source').value.trim().replace(/^stremio:/,'https:'));
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||u.search||!u.pathname.endsWith('/manifest.json')||u.href.length>8192||u.hostname===location.hostname)throw Error();
  }catch{$('hint').textContent='Cần URL HTTPS đầy đủ, kết thúc bằng /manifest.json từ nhà cung cấp khác.';return}
  const kind=$('kind').value;
  if(kind==='subs'&&sources.filter(s=>s.kind==='subs').length>=5){$('hint').textContent='Tối đa 5 nguồn phụ đề riêng.';return}
  if(sources.length>=16||sources.some(s=>s.url===u.href&&s.kind===kind)){$('hint').textContent='Nguồn đã có hoặc đã đạt giới hạn 16 nguồn riêng.';return}
  sources.push({kind,url:u.href,name:u.hostname,timeout:kind==='film'?+$('cutoff').value:0});
  $('source').value='';$('hint').textContent='Đã thêm vào bản nháp. Bấm Áp dụng để lưu.';paint();refresh();
};
$('apply').onclick=async()=>{
  const cfg=read(),pin=$('pin').value.trim(),rd=$('rd').value.trim(),existing=privateKey();
  for(const k of nums)if(!$(k).reportValidity()||!$(k).value)return;
  if(cfg.grace>cfg.timeout){$('result').textContent='Thời gian chờ thêm không được vượt thời gian tối đa.';return}
  if($('source').value.trim()){$('hint').textContent='Bấm Thêm nguồn trước khi lưu.';$('source').focus();return}
  
  if(!!rd&&$('forget').checked){$('result').textContent='Bỏ chọn gỡ khóa nếu đang thay khóa.';return}
  if(!$('secure').hidden&&!pin){$('result').textContent='Nhập mã riêng của máy chủ để lưu cấu hình.';$('pin').focus();return}
  $('apply').disabled=true;
  try{
    const personal=!$('secure').hidden;
    const payload=personal?{cfg,pin,enabled:cfg.live,sources,existing,rd:$('forget').checked?'':rd||(existing?null:'')}:{cfg};
    const r=await post(personal?'setup':'preset',payload);
    path=r.path;localStorage.kaiInstall=path;localStorage.kaiSources=JSON.stringify(sources);
    localStorage.kaiSettings=JSON.stringify(cfg);localStorage.kaiLive=cfg.live?'on':'off';
    $('pin').value='';$('rd').value='';$('forget').checked=false;$('hint').textContent='';
    refresh(false);
    $('result').textContent=existing?'Đã cập nhật cùng liên kết. Nếu đổi danh mục, hãy cài lại trong Stremio.':'Đã lưu. Cài liên kết này trong Stremio.';
  }catch(e){$('result').textContent=e.message}
  finally{$('apply').disabled=false}
};
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(location.origin+path);$('result').textContent='Đã sao chép liên kết.'}
  catch{$('result').textContent='Không thể sao chép. Hãy dùng nút Cài vào Stremio.'}
};
const labels={ok:'Có kết quả',empty:'Không khớp',error:'Lỗi nguồn',timeout:'Quá hạn',early:'Dừng sớm',cooldown:'Tạm nghỉ',skipped:'Chưa gọi'};
$('probe').onclick=async()=>{
  const id=$('sample').value.trim(),target=$('stats');
  if(!/^tt\d{5,10}(:\d{1,4}:\d{1,5})?$/.test(id)){target.textContent='Dùng mã tt… hoặc tt…:mùa:tập.';return}
  const profile=privateKey()||'p:'+path.split('/')[2];
  $('probe').disabled=true;target.replaceChildren(text('p','Đang kiểm tra…'));
  const start=performance.now();
  try{
    const {streams,trace,elapsed,hit,removed,busy}=await post('mix',{id,type:id.includes(':')?'series':$('sampleType').value,profile});
    const duration=Math.round(performance.now()-start);
    if(busy)throw Error('Máy chủ đang bận. Hãy thử lại sau.');
    target.replaceChildren(text('h3',streams.length+' kết quả · '+duration+' ms'));
    target.append(text('p',hit?'Dùng bộ nhớ đệm trong 30 giây. Bên dưới là số liệu lần tìm trước.':'Máy chủ '+elapsed+' ms · Đã lược '+removed+' mục trùng hoặc vượt giới hạn.'));
    for(const t of trace){
      const row=document.createElement('div');row.className='trace';
      row.append(text('span',t.name),text('small',labels[t.status]+' · '+t.ms+' ms'),text('b',t.count));target.append(row);
    }
  }catch(e){target.textContent=e.message}
  finally{$('probe').disabled=$('links').hidden}
};
$('clear').onclick=async()=>{
  if(!confirm('Xóa lịch sử và phim đã lưu của trình duyệt này?'))return;
  if(localStorage.kaiKey){
    const r=await fetch('/api/me',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.kaiKey},body:'{"op":"clear"}'});
    if(!r.ok){$('cleared').textContent='Không thể xóa. Thử lại sau.';return}
  }
  localStorage.removeItem('kaiList');$('cleared').textContent='Đã xóa thư viện.';
};
const saved=JSON.parse(localStorage.kaiSettings||'null');
fill(saved||{...defaults,live:localStorage.kaiLive!=='off',mask:privateKey()?0:defaults.mask});
paint();refresh(false);
