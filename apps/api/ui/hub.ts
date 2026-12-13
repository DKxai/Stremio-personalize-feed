function connection(kind:string, label:string) {
  return `<div class="connection" id="connect-${kind}" hidden>
    <label for="url-${kind}">Manifest ${label}</label>
    <input type="password" autocomplete="off" id="url-${kind}" maxlength="8192" placeholder="https://…/manifest.json">
    <button type="button" data-connect="${kind}">Lưu kết nối</button>
    <button type="button" class="secondary" id="clear-${kind}" data-clear="${kind}" hidden>Gỡ kết nối đã lưu</button>
    <p role="status" id="message-${kind}"></p>
  </div>`;
}

export const hubPanels = `
<section data-panel="engine" hidden>
  <h2>Nguồn phát</h2>
  <p id="engine-status">Mở cấu hình của chủ server để quản lý nguồn phát.</p>
  <div id="provider-settings" hidden>
    <h3>Thứ tự tìm nguồn</h3>
    <p>Các nguồn cùng tầng chạy song song. Nếu sau khi lọc vẫn chưa có kết quả, hệ thống sẽ thử tầng tiếp theo.</p>
    <div id="provider-list"></div>
    <button type="button" data-save-streams>Lưu thay đổi</button>
    <button type="button" data-open="rules" class="secondary">Bộ lọc &amp; kết quả</button>
  </div>
  <details><summary>Thêm nguồn trên máy chủ</summary>
    <p>Trong Botkeep, đặt STREAM_SOURCES_JSON thành danh sách add-on bạn sử dụng. Mỗi nguồn có id riêng, name, manifest HTTPS, tier từ 1 đến 3 và timeoutMs. Khởi động lại server sau khi cập nhật.</p>
    <p id="owner-id"></p>
  </details>
</section>
<section data-panel="rules" hidden>
  <h2>Bộ lọc &amp; kết quả</h2>
  <p id="no-providers">Cần cấu hình ít nhất một nguồn phát cho profile chủ server.</p>
  <div id="rule-settings" hidden>
    <div class="preset-bar"><button type="button" class="secondary" data-preset="mobile">Tiết kiệm dữ liệu</button>
    <button type="button" class="secondary" data-preset="tv">TV 4K</button>
    <button type="button" class="secondary" data-preset="original">Theo nguồn</button></div>
    <div class="fields">
      <label>Độ phân giải tối đa<select id="rule-resolution"><option value="0">Mọi độ phân giải</option><option>480</option><option>720</option><option>1080</option><option>1440</option><option>2160</option></select></label>
      <label>Dung lượng tối đa (GiB, 0 để bỏ giới hạn)<input id="rule-maxGB" type="number" min="0" max="1000" step="any"></label>
      <label>Ưu tiên từ khóa<input id="rule-prefer" maxlength="160" placeholder="Vietsub, VIE, Tiếng Việt"></label>
      <label>Loại từ khóa<input id="rule-exclude" maxlength="160" placeholder="CAMRip, TS-Rip"></label>
      <label>Sắp xếp<select id="rule-sort"><option value="source">Thứ tự của add-on</option><option value="quality">Độ phân giải cao trước</option><option value="small">Tệp nhỏ trước</option></select></label>
      <label>Số kết quả tối đa<input id="rule-limit" type="number" min="1" max="150"></label>
    </div>
    <p>Phân tách từ khóa bằng dấu phẩy. Nguồn thiếu thông tin dung lượng hoặc độ phân giải vẫn có thể xuất hiện.</p>
    <h3>Tốc độ mở phim và tập</h3>
    <label><input id="rule-quick" type="checkbox">Trả nguồn nhanh</label>
    <p>Khi có nhiều nguồn cùng tầng, đợi thêm tối đa 200 ms sau kết quả qua bộ lọc. Tắt để đợi đủ các nguồn.</p>
    <label><input id="rule-prefetch" type="checkbox">Tìm trước nguồn phim hoặc tập tiếp theo</label>
    <p>Khi mở chi tiết, tìm trước nguồn phim lẻ hoặc một tập chưa xem tiếp theo. Có thể tốn lượt tra cứu dù bạn chưa bấm xem. Không tải video.</p>
    <label><input id="rule-dedupe" type="checkbox">Gộp nguồn trùng</label>
    <label><input id="rule-label" type="checkbox">Hiển thị tên add-on trước tên nguồn</label>
    <button type="button" data-save-streams>Lưu thay đổi</button>
  </div>
</section>
<section data-panel="aio" hidden>
  <h2 id="engine-heading">AIOStreams</h2>
  <div id="studio-menu" hidden>
    <a class="button" href="/stremio/configure">Mở Studio</a>
    <p>Lưu cấu hình rồi chọn Stremio → Link to Personal Feed.</p>
    <p id="studio-state"></p>
  </div>
  <p id="aio-help">Đặt AIOSTREAMS_CONFIGURE_URL thành địa chỉ cấu hình HTTPS của máy chủ riêng. Dùng AIOSTREAMS_MANIFEST_URL để đưa kết quả phát vào Personal Hub.</p>
  ${connection('aio','AIOStreams')}
  <div id="aio-workspace" hidden>
    <a id="engine-link" class="button" target="_blank" rel="noreferrer">Mở toàn màn hình ↗</a>
    <button id="embed-engine" class="secondary" type="button">Mở ngay tại đây</button>
    <p>Chọn một trang để mở trực tiếp trên máy chủ AIOStreams. Một số mục phụ thuộc cấu hình và quyền tài khoản.</p>
    <details><summary>Giảm thời gian chờ bên trong AIOStreams</summary>
      <p>Trong Addons → Addon Fetching Strategy, chọn Dynamic. Có thể dùng điều kiện sau để trả sớm khi đã có hai bản 1080p hoặc khi đã chờ hơn 5 giây và có kết quả.</p>
      <code>count(resolution(totalStreams, "1080p")) &gt;= 2 or (totalTimeTaken &gt; 5000 and count(totalStreams) &gt; 0)</code>
      <p>Điều kiện được đánh giá khi add-on phản hồi. Hãy đặt thêm giới hạn chờ từng add-on. Bật tìm trước trong Bộ lọc &amp; kết quả để giảm thời gian sau khi chọn tập.</p>
    </details>
    <div id="engine-pages"></div>
    <iframe hidden id="engine-frame" title="Cấu hình AIOStreams" referrerpolicy="no-referrer" allowfullscreen></iframe>
  </div>
</section>
<section data-panel="live" hidden>
  <h2>Thể thao</h2>
  <p id="live-status">Mở profile chủ server để xem trạng thái.</p>
  <p>Live theo nguồn hiển thị sự kiện do add-on công bố. HLS được kiểm tra khi chọn xem nếu máy chủ được phép truy cập CDN.</p>
  ${connection('sports','Sports Streams')}
  ${connection('stremverse','StremVerse')}
  ${connection('formulio','Formulio')}
  <div id="sports-controls" hidden>
    <div class="actions"><select id="sport-group" aria-label="Bộ môn"><option value="">Tất cả</option><option>F1</option><option>Bóng đá</option><option>Khác</option></select>
    <button type="button" id="check-sports">Kiểm tra nguồn</button></div>
    <p role="status" id="sports-report"></p>
    <div class="sports-grid">
      <div><h3><span class="on-air"></span>Live theo nguồn</h3><div id="live-events"></div></div>
      <div><h3>Xem lại</h3><div id="replay-events"></div></div>
    </div>
  </div>
  <details><summary>Kết nối nguồn thể thao</summary>
    <p>Đã liên kết Studio hoặc AIOStreams thì các catalog thể thao được bật ở đó sẽ tự xuất hiện. Bạn cũng có thể lưu từng liên kết riêng bên trên, sau đó cài lại Personal Feed trong Stremio.</p>
    <p><a href="https://sports.highfly.to/configure" target="_blank" rel="noreferrer">Sports Streams</a> cần manifest cá nhân đã bật Live Now và Recaps nếu gói hỗ trợ.</p>
    <p><a href="https://stremverse1.alwaysdata.net/" target="_blank" rel="noreferrer">StremVerse</a> hỗ trợ liên kết cá nhân hoặc https://stremverse1.alwaysdata.net/manifest.json. Với <a href="https://formulio.hayd.uk/" target="_blank" rel="noreferrer">Formulio</a> hãy dùng manifest đã cấu hình Real-Debrid để xem lại F1.</p>
  </details>
</section>`;

export const hubScript = String.raw`
let hub, sportsResult;
const ruleNames = ['resolution','maxGB','prefer','exclude','sort','limit','dedupe','label','quick','prefetch'];
function showRules(rules) {
  for (const name of ruleNames) {
    const input = $('rule-'+name);
    if (input.type==='checkbox') input.checked=rules[name];
    else input.value=rules[name];
  }
}
function showEngine(url) {
  $('engine-link').href=url;
  $('aio-workspace').hidden=false;
  $('aio-help').hidden=true;
  const sections = [
    ['Sources','services','addons','catalogs'],
    ['Streams','filters','results','formatter','playback'],
    ['AIOStreams app','app','profiles'],
    ['Install','stremio','other-apps'],
    ['Manage','configuration','advanced','stats']
  ];
  $('engine-pages').replaceChildren();
  for (const [name,...pages] of sections) {
    const row=document.createElement('div');
    const title=document.createElement('strong');
    title.textContent=name;
    row.append(title);
    for (const page of pages) {
      const link=document.createElement('a');
      const target=new URL(url);
      target.searchParams.set('page',page);
      link.href=target.href;
      link.textContent=page.charAt(0).toUpperCase()+page.slice(1).replace('-',' ');
      link.rel='noreferrer';
      link.target='_blank';
      row.append(link);
    }
    $('engine-pages').append(row);
  }
}
$('embed-engine').onclick=()=>{
  const frame=$('engine-frame');
  if (!frame.hasAttribute('src')) frame.src=hub.configureUrl;
  frame.hidden=!frame.hidden;
  $('embed-engine').textContent=frame.hidden?'Mở ngay tại đây':'Thu gọn';
  if (!frame.hidden) frame.scrollIntoView({block:'start'});
};
async function loadHub(sportsOnly=false) {
  if (!token) return;
  $('owner-id').textContent='HUB_PROFILE_ID của bạn · '+currentProfile.id;
  const fresh = await api('/api/hub');
  hub = sportsOnly && hub?.owner ? {...hub,connections:fresh.connections,sports:fresh.sports} : fresh;
  if (!hub.owner) return;
  for (const kind of ['sports','stremverse','formulio','aio']) {
    $('connect-'+kind).hidden=kind==='aio' && !hub.configureUrl;
    $('clear-'+kind).hidden=!hub.connections.includes(kind);
  }
  if (hub.studio) {
    $('studio-menu').hidden=false;
    $('aio-help').hidden=true;
    $('studio-state').textContent=hub.connections.includes('studio')?'Đã liên kết Studio với Feed.':'Chưa liên kết cấu hình.';
    $('clear-aio').hidden=!hub.connections.includes('studio');
    $('connect-aio').querySelector('label').textContent='Manifest Studio trên máy chủ này';
  } else if (hub.configureUrl) showEngine(hub.configureUrl);
  $('engine-status').textContent=hub.providers.length ? hub.providers.length+' nguồn đã khai báo' : 'Thêm manifest trong cấu hình máy chủ để bắt đầu.';
  $('live-status').textContent=hub.channelCount+' kênh truyền hình · '+(hub.sports?hub.sports.sources.map(s=>s.name).join(' · '):'Chưa kết nối nguồn thể thao');
  $('sports-controls').hidden=!hub.sports;
  if (sportsOnly) return;
  $('provider-settings').hidden=$('rule-settings').hidden=!hub.providers.length;
  $('no-providers').hidden=Boolean(hub.providers.length);
  if (!hub.providers.length) return;

  $('provider-list').replaceChildren();
  for (const provider of hub.providers) {
    const row=document.createElement('label'),select=document.createElement('select');
    row.className='source-row';
    row.append(document.createTextNode(provider.name+' · '+provider.timeoutMs/1000+' s'));
    select.dataset.provider=provider.id;
    for (const [value,label] of ['Tắt','Tầng 1 · Chính','Tầng 2 · Dự phòng','Tầng 3 · Cuối'].entries()) option(select,value,label);
    select.value=hub.rules.disabled.includes(provider.id)?0:(hub.rules.tiers[provider.id]??provider.tier);
    row.append(select);
    $('provider-list').append(row);
  }
  showRules(hub.rules);
}
for (const button of document.querySelectorAll('[data-connect],[data-clear]')) button.onclick=async()=>{
  const kind=button.dataset.connect||button.dataset.clear;
  const manifest=button.dataset.clear?null:$('url-'+kind).value.trim();
  if (manifest===null && !confirm('Gỡ liên kết đã lưu và dùng lại cấu hình máy chủ nếu có?')) return;
  button.disabled=true;
  try {
    await api('/api/hub/connection',{method:'PUT',body:JSON.stringify({kind:kind==='aio' && hub.studio?'studio':kind,manifest})});
    $('url-'+kind).value='';
    $('message-'+kind).textContent=manifest?'Đã lưu đường dẫn. Cài lại Personal Hub nếu danh sách chức năng thay đổi.':'Đã gỡ liên kết.';
    sportsResult=null;
    for (const id of ['sports-report','replay-events','live-events']) $(id).replaceChildren();
    await loadHub(kind!=='aio');
  } catch(error) { $('message-'+kind).textContent=error.message; }
  finally {button.disabled=false;}
};
for (const button of document.querySelectorAll('[data-preset]')) button.onclick=()=>{
  const preset=button.dataset.preset;
  const mobile=preset==='mobile',tv=preset==='tv';
  showRules({...hub.rules, resolution:mobile?720:tv?2160:0,sort:mobile?'small':tv?'quality':'source',
    maxGB:mobile?2:0,limit:mobile?8:tv?25:150,prefer:tv?'2160p,4k':'',exclude:'',label:false,dedupe:mobile||tv});
  status('Nhấn Lưu thay đổi để áp dụng.');
};
for (const button of document.querySelectorAll('[data-save-streams]')) button.onclick=async()=>{
  const rules={disabled:[],tiers:{}};
  for (const select of document.querySelectorAll('[data-provider]')) {
    if (select.value==='0') rules.disabled.push(select.dataset.provider);
    else rules.tiers[select.dataset.provider]=Number(select.value);
  }
  for (const name of ruleNames) {
    const el=$('rule-'+name);
    if (!el.reportValidity()) return;
    rules[name]=el.type==='checkbox'?el.checked:['resolution','maxGB','limit'].includes(name)?Number(el.value):el.value;
  }
  button.disabled=true;
  try {
    const data=await api('/api/hub/rules',{method:'PUT',body:JSON.stringify({rules,revision:hub.revision})});
    hub.revision=data.revision;
    hub.rules=rules;
    status('Đã áp dụng các tầng nguồn và bộ lọc.');
  } catch(error) {status(error.message);}
  finally {button.disabled=false;}
};
function renderSports() {
  if (!sportsResult) return;
  const group=$('sport-group').value;
  for (const [id,events] of [['live-events',sportsResult.live],['replay-events',sportsResult.replays]]) {
    const box=$(id);
    box.replaceChildren();
    for (const event of events) {
      if (group && !event.description.endsWith(' · '+group)) continue;
      const link=document.createElement('a');
      link.href='stremio:///detail/tv/'+event.id;
      link.textContent=event.name+' · '+event.description.split(' · ')[1];
      box.append(link);
    }
    if (!box.childElementCount) box.textContent='Chưa có sự kiện phù hợp.';
  }
}
$('sport-group').onchange=renderSports;
$('check-sports').onclick=async()=>{
  $('check-sports').disabled=true;
  $('sports-report').textContent='Đang tải các danh mục thể thao…';
  try {
    sportsResult=await api('/api/hub/sports');
    const data=sportsResult;
    const messages=data.sources.map(s=>s.name+' · '+s.candidates+' live · '+s.replays+' xem lại'+(s.setupRequired?' · Cần kiểm tra cấu hình':'')+(s.failed||s.replayFailed?' · Lỗi tải danh mục':''));
    if (data.refreshing) messages.push('Đang tải thêm, hãy kiểm tra lại sau vài giây.');
    if (data.blockedOrigin) messages.push('Kiểm tra CDN trước khi thêm vào SPORTS_HLS_ORIGINS. '+data.blockedHosts.join(', '));
    if (!data.replayCatalog) messages.push('Chưa thấy catalog xem lại.');
    $('sports-report').textContent=messages.join(' ');
    renderSports();
  } catch(error) {
    sportsResult=null;
    $('live-events').replaceChildren();
    $('replay-events').replaceChildren();
    $('sports-report').textContent=error.message;
  } finally { $('check-sports').disabled=false; }
};
for (const el of document.querySelectorAll('[data-open]')) el.onclick=()=>navigate(el.dataset.open);
`;
