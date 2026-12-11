import { hubPanels } from './hub.js';
export const configureHtml = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Personalized Feed · Stremio</title><link rel="stylesheet" href="/assets/style.css"><script src="/assets/configure.js" defer></script></head>
<body><div class="shell"><nav class="sidebar" aria-label="Điều hướng cấu hình"><div class="brand">PERSONAL <b>HUB</b><small>Stremio</small></div><div class="nav-label">KHÁM PHÁ</div><button type="button" data-nav="preferences" aria-current="page">◉ &nbsp; Sở thích</button><button type="button" data-nav="genres">▦ &nbsp; Thể loại</button><button type="button" data-nav="library">♡ &nbsp; Thư viện</button><button type="button" data-nav="preview">▷ &nbsp; Xem thử catalog</button><div class="nav-label">STREAMING</div><button type="button" data-nav="engine">Nguồn phát</button><button type="button" data-nav="rules">Bộ lọc &amp; kết quả</button><button type="button" data-nav="aio">AIOStreams</button><div class="nav-label">THỂ THAO</div><button type="button" data-nav="live">Trực tiếp &amp; xem lại</button><div class="nav-label">HỆ THỐNG</div><button type="button" data-nav="sync">↻ &nbsp; Đồng bộ</button><button type="button" data-nav="install">↓ &nbsp; Cài đặt</button><button type="button" data-nav="performance">◷ &nbsp; Performance</button></nav><main>
<header><h1>Sở thích</h1></header>
<aside id="demo">Đang kiểm tra nguồn dữ liệu…</aside>
<p id="storage"></p><p id="status" role="status" aria-live="polite">Đang tải…</p>
<form id="preferences">
<section data-panel="preferences"><h2>Nội dung bạn muốn xem</h2>
<label for="region">Thị trường của nền tảng xem phim</label><select id="region"></select>
<p>Chọn thị trường để lọc Xu hướng tuần và các mục Mới phát hành theo thư viện Netflix, Disney+, HBO Max và các nền tảng đã chọn. Chọn Việt Nam để xem dữ liệu của thị trường Việt Nam.</p>
<div id="platforms" class="choices"></div>
<h3>Ngôn ngữ gốc ưu tiên</h3><p>Ví dụ, chọn Tiếng Anh để tăng gợi ý phim nói tiếng Anh từ mọi quốc gia.</p><div id="languages" class="choices"></div>
<h3>Quốc gia ưu tiên cho gợi ý</h3><p>Chọn nguồn gốc phim bạn muốn thấy nhiều hơn ở Dành cho bạn. Chọn 1–2 quốc gia để ưu tiên rõ hơn, hoặc bỏ chọn tất cả để khám phá tự do. Bấm Cập nhật sở thích để áp dụng.</p><div id="origins" class="choices"></div>
<label><input id="prefer-anime" type="checkbox" checked> Ưu tiên anime trong feed dành cho bạn</label>
<h3>Ghim thêm lên Home</h3><div id="home-extras" class="choices"></div></section>
<section data-panel="genres"><h2>Thể loại yêu thích</h2><div id="genres" class="choices"></div></section>
<section data-panel="library"><h2>Phim yêu thích và phim đã xem</h2><p>Chọn tối đa 10 phim yêu thích và 50 tác phẩm đã xem lúc tạo profile. Hai tín hiệu được lưu riêng; đã xem không có nghĩa là thích.</p>
<label for="search">Tìm phim, series hoặc anime</label><input id="search" type="search" placeholder="Tên phim, series hoặc anime…"><div id="favorites" class="title-list"></div></section>
<section data-panel="sync"><h2>Đồng bộ từ Stremio</h2>
<label><input id="sync-library" type="checkbox" checked> Nhận thay đổi Thư viện và Đã xem từ Stremio</label>
<label><input id="sync-playback" type="checkbox"> Tự ghi nhận khi dừng phát ở ít nhất 85% thời lượng</label>
<p>Cần client Stremio hỗ trợ library/player events và cài lại Add-on để nhận quyền theo dõi mới. Chỉ nhận thay đổi sau khi cài; lịch sử cũ có thể thêm tại đây. Lưu vào Thư viện là tín hiệu Đã lưu, không tự coi là Like. Một tập đã xem không đánh dấu cả series hoàn thành. Theo dõi phát mặc định tắt; chỉ lưu tập/tác phẩm hoàn thành, không lưu tiến độ hay link phát.</p>
<p id="activity-status"></p></section>
<section id="invitation-section" hidden><label for="invitation">Mã mời</label><input id="invitation" type="password" autocomplete="off"></section>
<button id="save" type="submit" disabled>Tạo profile và link cài đặt</button>
</form>
<section id="installation" data-panel="install" hidden><h2>Cài vào Stremio</h2><p>Link dưới đây chứa token của profile. Lưu riêng để cài lại hoặc chỉnh sửa sở thích.</p>
<a id="install" class="button" href="#">Cài Add-on vào Stremio</a>
<label for="manifest-url">Manifest URL · có thể dán vào ô cài Add-on của Stremio</label><input id="manifest-url" readonly><button id="copy" type="button" class="secondary">Sao chép URL</button>
<p id="edit-link"></p><p>Sau khi cập nhật catalog hoặc bật đồng bộ, gỡ Add-on cũ và cài lại bằng cùng manifest URL. Profile vẫn được giữ. Like / Dislike / Đã xem trên trang này cũng cập nhật feed.</p></section>
<section id="preview" data-panel="preview" hidden><h2>Xem trước feed của bạn</h2><label for="media-type">Loại nội dung</label><select id="media-type"><option value="movie">Phim lẻ</option><option value="series">Series</option></select><label for="catalog-choice">Bộ sưu tập</label><select id="catalog-choice"></select><p id="feed-note">Xu hướng tuần dùng TMDB và khả dụng theo thị trường đã chọn. Phim mới tính từ ngày phát hành phim hoặc ra mắt mùa. Ngày tập anime là lịch phát sóng gốc.</p><label for="discover-search">Tìm phim và anime</label><input id="discover-search" type="search" placeholder="Tên gốc, tên quốc tế hoặc IMDb ID…"><button id="run-search" type="button">Tìm kiếm</button>
<label for="discover-genre">Bộ lọc</label><select id="discover-genre"></select>
<div id="rows"></div><button id="more" type="button" class="secondary" hidden>Xem thêm</button></section>
${hubPanels}
<section data-panel="performance" hidden><h2>Performance</h2><div class="settings-card"><p>Mở series rồi chọn tập trong Stremio. Làm mới trang này để xem thời gian lấy danh sách tập (meta.series), thời gian chờ sau khi chọn tập (lookup.series) và từng nguồn. p50 là trung vị, p95 phản ánh các lượt chậm.</p><p id="timing">Chưa có phép đo.</p><button id="performance-refresh" type="button" class="secondary">Làm mới thống kê</button><p id="performance-summary" role="status">Mở trang để tải số liệu.</p><div id="performance-metrics" class="settings-card"></div><p>p50/p95 tính trên tối đa 128 request gần nhất của mỗi loại; RAM là RSS/heap của tiến trình Node, CPU là thời gian CPU tích lũy.</p><p>Home ưu tiên metadata gọn, tái sử dụng cache và tải thêm khi cuộn. Video không được proxy qua Personal Hub.</p></div></section><footer><a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer"><img src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_square_2-d537fb228cf3ded904ef09b136fe3fec72548ebc1fea3fbbd1ad9e36364db38b.svg" width="80" height="58" alt="TMDB"></a><p>Dữ liệu phim: <a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer">TMDB</a>. Nền tảng phát: <a href="https://www.justwatch.com/" target="_blank" rel="noreferrer">JustWatch</a> qua TMDB. Metadata TV Show bổ sung từ <a href="https://thetvdb.com/">TheTVDB</a> khi được cấu hình. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>Không lưu hoặc cung cấp phim. Hãy giữ Cinemeta và các Add-on phát nội dung bạn đang sử dụng trong Stremio.</footer>
</main></div></body></html>`;
