# Personal Hub 0.7.1

## Cập nhật và kết nối

1. Với [Studio](STUDIO.md), dùng Node.js 24 và `npm run build:studio`. Với bản tiêu chuẩn, sao lưu SQLite, dùng Node.js 22, chạy `npm ci`, `npm run build` rồi `npm start`. Startup chạy migration thêm HubSettings và HubConnection. Giữ nguyên volume dữ liệu. Kiểm tra `/health` trả về `0.7.1` và `personal-hub-fast-v3`.
2. Mở cấu hình của hồ sơ đang dùng. Vào **Nguồn phát → Thêm nguồn trên máy chủ** để lấy ID. Đặt `HUB_PROFILE_ID` bằng ID này trong môi trường máy chủ rồi khởi động lại. Các hồ sơ khác tiếp tục dùng feed riêng, không được phép tìm nguồn từ Hub.
3. Thêm một hoặc nhiều nguồn bên dưới. Dùng HTTPS và chỉ dùng dịch vụ bạn có quyền truy cập. Giữ riêng URL cài đặt, mã hồ sơ và bản sao lưu. Không để reverse proxy ghi đường dẫn hoặc nội dung yêu cầu chứa bí mật.
4. Cài lại Personalized Feed qua **Cài đặt** của cùng hồ sơ nếu thay đổi tài nguyên hay catalog. Lưu bộ lọc và thay đổi tầng có hiệu lực trên yêu cầu mới. Thử một tập đã biết trước khi gỡ tích hợp cũ. Add-on gốc cài song song vẫn có thể trả các hàng hoặc kết quả riêng ngoài bộ lọc của Hub.

Các manifest dán trong giao diện được mã hóa bằng AES-256-GCM, với khóa dẫn xuất từ token hồ sơ, ID và loại dịch vụ. Mất hoặc đổi token có thể cần kết nối lại. Gỡ liên kết đã lưu sẽ quay lại biến môi trường tương ứng nếu có. Mỗi máy chủ dùng một tiến trình feed và một hồ sơ chủ.

## Tăng tốc Home và mở phim

- Khi chưa có cache, các hàng phổ biến lấy trước 8 ứng viên, một số hàng có lịch phát hoặc cần lọc theo nền tảng lấy trước 12. Cuộn tiếp sẽ đọc từ vị trí đã dừng. Khi bật `HOME_WARM`, Home có thể xếp hạng theo lịch sử đã có sau 150 ms chờ thông tin phim cũ. Quá trình đồng bộ phần còn thiếu tiếp tục ở nền.
- Phim lẻ dùng trực tiếp IMDb ID cho Cinemeta. Nhiều lượt mở cùng lúc dùng chung yêu cầu. Cache chi tiết được dùng ngay trong một giờ, làm mới ở nền trong 23 giờ sau. Nếu Cinemeta mất hơn 350 ms mà máy chủ đã có thông tin phim trên Home, Hub trả thẻ chi tiết tạm thời. Thời gian này chỉ áp dụng cho lúc có dữ liệu cục bộ.
- Trong Studio đã liên kết, vào **Dành cho bạn → Tìm nguồn trước**. Với bản tiêu chuẩn, vào **Bộ lọc & kết quả → Tìm trước nguồn phim hoặc tập tiếp theo**. Chế độ này có hiệu lực khi ứng dụng yêu cầu chi tiết từ Personal Feed.


- Máy chủ lấy trực tiếp danh sách tập từ Cinemeta bằng IMDb ID. Các lần mở đồng thời dùng chung một yêu cầu. RAM lưu tối đa 32 danh sách vừa kích thước, SQLite giữ tối đa 48 bản sau dọn dẹp. Bản đã lưu dưới 15 phút được dùng ngay. Bản từ 15 phút đến dưới 24 giờ được dùng trong lúc cập nhật nền nên có thể thiếu tập vừa ra. Danh sách quá lớn vẫn được trả cho lần mở hiện tại.
- Với phim bộ, tính năng tìm trước chọn tập kế tiếp sau tập cao nhất đã đánh dấu xem, dựa trên số mùa, số tập và ngày phát hành. Chưa có lịch sử thì chọn tập thông thường đầu tiên. Bỏ qua tập đặc biệt, chưa tới ngày chiếu hoặc thiếu ngày. Có thể bật đồng bộ ở **Đồng bộ** nếu ứng dụng hỗ trợ sự kiện thư viện hoặc phát.
- Tìm trước mặc định tắt vì có thể tốn lượt tra cứu. Tối đa một tìm kiếm nền tại một thời điểm và cách nhau ít nhất 10 giây. Không tải video. Chọn cùng phim hoặc tập sẽ dùng yêu cầu đang chạy hoặc kết quả còn trong RAM 15 giây. Chọn tập khác, mở sau khi cache hết hạn hoặc ứng dụng lấy metadata từ add-on khác vẫn phải tìm bình thường.
- **Trả nguồn nhanh** mặc định bật. Các nguồn cùng tầng chạy song song. Có kết quả qua bộ lọc thì chờ thêm tối đa 200 ms cho nguồn khác. Tắt chế độ này nếu muốn đợi đầy đủ, ví dụ khi nguồn có phụ đề Việt thường phản hồi chậm. Thời gian chờ tổng `STREAM_TIMEOUT_MS` mặc định 12000 ms được chia cho các tầng còn lại. Chỉ thử tầng sau nếu tầng trước không có kết quả qua lọc.
- Với Studio, khi dùng Real-Debrid và chiến lược mặc định, có thể trả sớm khi đã có hai kết quả RD trong cache sau 650 ms hoặc một kết quả sau 1,8 giây. Đây là ngưỡng xét kết quả. Không có nguồn phù hợp thì vẫn chờ tiếp. Giữ nguyên cấu hình nhóm, Dynamic và bộ lọc nâng cao của người dùng. Tắt bằng `STUDIO_RD_QUICK=false` hoặc tắt **Trả nguồn nhanh** trên Personal Feed.
- Với AIOStreams chạy riêng, Hub nhận một phản hồi hoàn chỉnh. Trong trang AIOStreams có thể chọn **Addons → Addon Fetching Strategy → Dynamic** và dùng ví dụ trong giao diện Hub. Đặt thêm timeout mỗi add-on. Ưu tiên nguồn nhanh bạn thường dùng. Đừng thêm Hub làm nguồn cho chính cấu hình AIOStreams đó.
- Mở vài series, chọn tập rồi làm mới **Performance**. So sánh `meta.series` (danh sách tập), `lookup.series` (sau khi chọn tập), `aio.series` và các nguồn khác. Số liệu gồm cả các lần trúng cache. Lượt nguồn trống có thể do không có phim hoặc lỗi. Số liệu đặt lại khi khởi động lại.

## Khi một phim không có nguồn

Studio giữ tên gốc, tên phổ biến và các bản dịch hợp lệ. Nhận diện tên Hàn, Trung, Nhật đi cùng tên dịch khi cả hai có trong metadata. Nếu yêu cầu IMDb không có kết quả và còn thời gian, Studio thử mã TMDB đã ánh xạ trên các nguồn có công bố hỗ trợ. Giữ đúng mùa, tập và bỏ qua anime có quy tắc đánh số riêng. Chỉ tên phim trùng nhau không đủ để đổi ID.

Trong **Performance**, xem số lần chỉ nhận thông báo lỗi, số lượt kết quả bị loại hết bởi bộ lọc và số lượt cuối cùng trống. Đây là số liệu tổng hợp, không lưu tên phim. Thông báo cấu hình hoặc thống kê từ Studio sẽ không chặn tầng dự phòng. Với phim hiếm, có thể tắt trả nhanh, kiểm tra giới hạn độ phân giải, dung lượng và ngôn ngữ. Việc có nguồn và trạng thái cache của Real-Debrid phụ thuộc dịch vụ đã liên kết.

## Nguồn phát phim và AIOStreams

Cấu hình trực tiếp tối đa tám manifest HTTPS qua `STREAM_SOURCES_JSON`. Ví dụ dưới đây dùng tên miền minh họa.

```json
[{"id":"primary","name":"Chính","manifest":"https://one.example/manifest.json","tier":1,"timeoutMs":4500},{"id":"backup","name":"Dự phòng","manifest":"https://two.example/manifest.json","tier":2,"timeoutMs":5000}]
```

Chọn tắt hoặc xếp tầng 1–3, lọc từ khóa, ưu tiên ngôn ngữ, giới hạn dung lượng và độ phân giải, sắp xếp, gộp trùng, thêm tên nguồn hoặc dùng mẫu TV và di động. Thiếu thông tin dung lượng hay độ phân giải thì kết quả vẫn có thể xuất hiện. Việc phát phụ thuộc thiết bị, giấy phép và tình trạng nguồn.

Muốn dùng AIOStreams có sẵn, đặt `AIOSTREAMS_CONFIGURE_URL` bằng địa chỉ HTTPS của trang cấu hình (ưu tiên `https://aio.example/stremio/configure`). Vào **AIOStreams** và dán manifest riêng cùng máy chủ, hoặc đặt `AIOSTREAMS_MANIFEST_URL` trên server. Chọn **Mở ngay tại đây** để dùng giao diện gốc hoặc **Mở toàn màn hình** nếu trình duyệt chặn nhúng hay cookie.

Muốn tự host, dùng [mã nguồn AIOStreams](https://github.com/Viren070/AIOStreams) và [hướng dẫn triển khai](https://aiostreams.org/getting-started/deployment/). File Compose bổ sung dùng image chính thức, mặc định nightly. Có thể ghim một bản đã kiểm thử bằng `AIO_IMAGE_TAG`. Đặt `AIO_BASE_URL` bằng origin HTTPS, `AIO_SECRET_KEY` bằng 64 ký tự hex ngẫu nhiên cố định và `AIO_ADMIN_AUTH` bằng cặp tên đăng nhập và mật khẩu phân cách bằng dấu hai chấm. Cấu hình reverse proxy đến cổng loopback 3000 và lưu riêng volume aio-data.

```sh
docker compose -f compose.yaml -f compose.aio.yaml up -d --build
```

Feed giới hạn 768 MiB và 0,5 CPU, AIOStreams giới hạn 896 MiB và 0,9 CPU trong Compose. Kiểm tra RAM, CPU và số lần khởi động lại trên host thật. Nếu host chỉ chạy một dịch vụ, dùng AIOStreams riêng. Hub chuyển tiếp kết quả phát movie/series theo IMDb. Các chức năng nâng cao, catalog riêng, tài khoản dịch vụ và trình định dạng chuyên biệt của AIOStreams vẫn cần dịch vụ gốc. Cài riêng AIOStreams nếu cần tài nguyên ngoài luồng phát của Hub.

## Live & Replay

Sau khi chọn **Stremio → Link to Personal Feed**, Studio đọc các catalog thể thao đang bật. Bạn cũng có thể lưu riêng từng manifest trong **Live & Replay → Nguồn Live & Replay** hoặc **Trực tiếp & xem lại**. Sau khi xuất hiện hàng mới, cài lại Personal Feed cùng hồ sơ.

- **[Sports Streams](https://sports.highfly.to/configure)** cần manifest cá nhân. Bật Live Now, Today và Recaps nếu gói cho phép. Liên kết công khai có thể chỉ trả thông báo cài lại. Có thể dùng `SPORTS_MANIFEST_URL`.
- **[StremVerse](https://stremverse1.alwaysdata.net/)** hỗ trợ bản công khai hoặc manifest riêng. Hub đọc Live Events, Replays và Highlights, truyền thể loại bắt buộc và tra thêm Motorsport khi nguồn công bố. Những mục trùng ID trong cùng nguồn chỉ hiện một lần.
- **[Formulio](https://formulio.hayd.uk/)** dùng manifest cá nhân có cấu hình phát, chẳng hạn Real-Debrid. Hub lấy các phiên từ danh sách tập của từng kênh và chỉ chuyển tiếp nguồn HTTPS khi chọn xem. Nếu chỉ nhận mã torrent, kiểm tra cấu hình phát của add-on. Chọn **F1 → Xem lại** để tìm phiên đua, vòng phân hạng và các chương trình khác do nguồn cung cấp.
- `SPORTS_SOURCES_JSON` nhận tối đa năm manifest HTTPS bổ sung, ví dụ `["https://sports.example/private/manifest.json"]`. Catalog cần công bố loại sự kiện hoặc tên phù hợp và dùng giao thức Stremio. Kênh `LIVE_CHANNELS_JSON` vẫn nằm ở mục riêng.

**Live theo nguồn** là sự kiện được add-on liệt kê đang diễn ra. Home loại lịch chờ, thông báo lỗi và kênh IPTV liên tục khi nhận diện được. Home chỉ đọc danh mục và thông tin sự kiện. Danh sách live được giữ 25 giây, replay 3 phút. Nguồn phản hồi chậm được cập nhật ở nền. Khi cần, mở lại hàng hoặc bấm **Làm mới**.

Khi chọn xem, Hub xác minh HLS trên origin HTTPS của manifest hoặc những CDN đã duyệt trong `SPORTS_HLS_ORIGINS`. Cần playlist tiến lên và phân đoạn mới đọc được. Với CDN ngoài danh sách, thiết bị mở trực tiếp liên kết HTTPS có nhãn **Theo nguồn**, chưa được máy chủ xác minh. Không dùng wildcard khi khai báo CDN. Luồng có thể cần trình phát hỗ trợ header riêng. Replay có thể là cả trận hoặc video tóm tắt. Hub che tỷ số đơn giản trong tên và bỏ poster replay.

## Đo lường có thể lặp lại

Chạy `npm run check` trên Node 22. Dùng cùng script cho cả hai thư mục đã build, thay `dist` bằng đường dẫn đến bản cũ khi so sánh. Bản cũ cần tìm được các dependency trong node_modules.

```sh
python3 scripts/evaluation/movielens.py /path/to/ml-1m.zip --history > /tmp/history.json
node scripts/evaluation/history.mjs /tmp/history.json dist even
node scripts/evaluation/burst.mjs dist
node scripts/evaluation/episodes.mjs dist
node scripts/evaluation/episodes.mjs dist prefetch
node scripts/evaluation/episodes.mjs dist prefetch movie
```

### Đo bản 0.7.1 với nguồn giả lập

Trung vị trên Node 24. Sáu hàng Home dùng 12 lần chạy độc lập, thêm 25 ms cho mỗi yêu cầu TMDB. Mở phim dùng 7 phim khác nhau với SQLite tạm, giả lập TMDB 150 ms, Cinemeta 80 ms và tìm nguồn 600 ms. Bật tìm trước trên hai bản và bấm xem sau khi đọc chi tiết 400 ms. Bản cũ chỉ tìm trước cho phim bộ.

| Phép đo | `5945379` | 0.7.1 |
| --- | ---: | ---: |
| Yêu cầu TMDB cho 6 hàng | 103 | 63 |
| Hàng Dành cho bạn | 132 ms | 132 ms |
| Đủ 6 hàng khi cache trống | 680 ms | 412 ms |
| Mở chi tiết phim lẻ | 256 ms | 107 ms |
| Bấm xem đến khi có danh sách nguồn | 623 ms | 119 ms |

Kết quả chỉ đo thời gian máy chủ trả dữ liệu. Mạng thực tế, tài khoản Real-Debrid, thời gian tải ảnh và khởi động trình phát chưa được đo trong thử nghiệm này.

### Kết quả lịch sử của 0.7.0

So sánh với `73ece08` trên cùng dữ liệu và mô phỏng trong môi trường phát triển.

| Phép đo | Trước | 0.7.0 |
| --- | ---: | ---: |
| Precision@8, MovieLens 1M | 57,57% | 58,78% |
| NDCG@8 | 0,6134 | 0,6255 |
| Trung vị hàng Dành cho bạn | 283 ms | 130 ms |
| Trung vị đủ sáu hàng | 667 ms | 669 ms |
| Danh sách tập, tìm trước tắt / bật | 265 ms | 109 / 118 ms |
| Chọn tập đến khi có nguồn, tìm trước tắt / bật | 605 ms | 606 / 202 ms |

MovieLens dùng 2.514 hồ sơ ID chẵn giữ riêng, lịch sử trước mốc 80%, chỉ xếp hạng ứng viên đã được đánh giá sau mốc đó. Ngưỡng đúng là 4 sao. So sánh có dữ liệu lịch sử cục bộ, giữ cố định chất lượng, ngày và độ phổ biến. Không đo tác động đạo diễn, từ khóa hay khả năng tìm kiếm trên toàn thư viện. Dữ liệu mở rộng lấy tối đa 64 lượt thích, 24 không thích và 40 đã xem trong một truy vấn SQLite. Chỉ tối đa 30 ID gần đây được tra từ xa.

Mô phỏng Home có 12 lượt, sáu hàng song song và độ trễ 25 ms mỗi yêu cầu, cùng 103 yêu cầu mỗi lượt. Mô phỏng tập dùng Fastify và SQLite tạm, bảy lượt, TMDB 150 ms, Cinemeta 80 ms, một nguồn 600 ms, người dùng bấm tập đầu sau 400 ms. Mỗi lượt đúng một lần tra nguồn. Đây là thời gian ở server trong kịch bản chọn đúng tập, chưa đo mạng thật, dựng hình hay phát video trên thiết bị.

## Home performance

- Materialized Home: store the ranked first-page cursor and next source page in SQLite under a per-user/profile-version key. Restore after restart. Home snapshots use the existing persistent ExternalCache table (200 snapshot cap).
- Stale-while-revalidate: 20-minute broad row freshness, 10-minute recent/airing, 30-minute trending; maximum stale grace 24 hours for broad rows and 2 hours/same Vietnam date for time-sensitive rows. One staged refresh at a time; keep the old pagination cursor until a subsequent first-page request outside a two-minute scroll window. Candidate and detail caches have their own upstream TTL; a stale snapshot is not a guarantee of live availability. Never persist stream URLs.
- Priority scheduler: interactive detail/search/scroll > first recommended > Home > background; TMDB stays at four concurrent requests, TVDB three, at most one background request per provider. Queue limits and wait deadlines, promotion for joined work. HTTP timeout starts at 8s, learns by TMDB endpoint class, clamped 2.5–10s. The stream bridge learns by movie/series within 80–100% of STREAM_TIMEOUT_MS; AIOStreams still owns per-addon timeout and sorting.
- HOME_WARM defaults true in live deployments. New or changed active profiles can warm their first shelf early, coalesced across request bursts. Every 10s process at most one catalog for up to four recently active profiles; configured owner stays eligible after restart. Prefetch at most two Cinemeta metadata records per recommended row; no stream searches or video proxy. Disable with HOME_WARM=false.
- Diversity moves previously visible duplicates down within the first page, never deletes them or changes trending/airing order. It is best-effort based on observed/warmed preceding rows, not a globally coordinated client transaction.
- Incremental reuse: cache title feature sets and pairwise similarities, plus profile seed metadata. User mutations still invalidate the personalized ordering via profile.version; never reuse an outdated ranking.
- Performance page: authenticated GET /api/performance (owner only if HUB_PROFILE_ID set) exposes bounded, process-local counters and rolling p50/p95, queue state, timeout budgets, memory and cumulative CPU. No raw request URLs or profile tokens. Reload after deployment and verify GET /health reports version 0.7.1 and build personal-hub-fast-v3. Metrics reset at restart.
- Botkeep deployment is manual unless a separate deployment integration exists. Backup SQLite, GitHub sync main with Merge files, npm run build && npm start, then reinstall the same profile manifest in Stremio. First use without snapshots still needs upstream calls. Benchmark on the actual host; no promised latency before measurement.

### Discover scrolling
Live deployments with HOME_WARM enabled now return a useful partial page when enough eligible items are ready (8+), a scroll can consume a partial buffer while a load is in flight, or some are ready after 1.2 seconds of processing. They do not report an empty page unless exhausted. The actual number returned determines the next skip; repeated offsets retain their original length within the cursor. A single low-priority lookahead waits 150ms, then fills up to one next visible page using at most two source batches; subsequent explicit catalog/filter/search/scroll activity supersedes the queued focus. No lookahead fan-out on initial parallel Home rows. It shares the same cursor/in-flight work and promotes queued work if the user catches up. Still needs upstream on a cold or sparse catalog; measure separately. Existing Stremio clients determine when to send their next request.

Dành cho bạn hydrates eight candidates first and twelve per continuation slice. Other sliced Discover pools hydrate at most twenty IDs per slice. The source page and intra-page offset advance independently; a partial slice does not discard the rest of its TMDB result pool. Trending keeps the rank in the full source list when returning smaller slices.

Unfiltered first-page Home and Discover requests look identical to the addon protocol; only one speculative lookahead is allowed per 20 seconds for such requests, while explicit scroll/filter/search can replace pending focus. This ranking update rebuilds derived Home and candidate snapshots on first use. Profile history stays in the existing SQLite tables.

### Ranking and repeatable evaluation

The recommended shelf reserves one leading title per discovery pool and fills remaining positions by reciprocal rank fusion. It combines quality and the existing content and community scores with signed genre evidence from explicit likes and dislikes. The reranker discounts repeated exposure to an interest so a comparable film from a secondary interest can surface. Source order is fingerprinted for resumable slices. If the source changes, the changed round is replayed and already delivered titles are excluded.

Run these commands from the repository root with Node 22 after installing dependencies.

```sh
npm run build
node scripts/evaluation/home.mjs
python3 scripts/evaluation/movielens.py /path/to/ml-latest-small.zip > /tmp/feed-eval.json
node scripts/evaluation/ranking.mjs /tmp/feed-eval.json
```

The Home benchmark uses 15 fresh service instances, a fixed 100 ms transport delay, in-memory snapshots and immediate scrolling until at least 30 distinct titles have arrived. It reports service latency and counts. Stremio image rendering and Botkeep disk or network latency require a device measurement.

The evaluator supports both MovieLens latest-small (September 2018) and MovieLens 1M. For each profile, the timestamp at the 80% boundary separates prior history from future ratings. Ties at the cutoff stay in the future group. Evaluation requires at least eight prior ratings, eight future ratings and both relevant (four stars or higher) and other future titles. Score each user's future rated candidates, then average binary NDCG@8 across users. Only genres and bounded history are replayed. Item quality, popularity and date are held constant. This isolates the ranking stage. To compare an older build on identical candidates, pass its compiled engine path as the final argument to `ranking.mjs`.

Research and data sources: [Reciprocal Rank Fusion](https://cormack.uwaterloo.ca/cormack/cormacksigir09-rrf.pdf), [intent-aware recommendation](https://cora.ucc.ie/items/b97b8fdd-7d52-44bd-a304-f1c931713c33), and [GroupLens MovieLens datasets](https://grouplens.org/datasets/movielens/).
