# Personal Hub Studio

Studio là bản tự vận hành dựa trên mã nguồn AIOStreams 2.39.0. Một tiến trình Node phục vụ trang cấu hình, API Stremio và Personal Feed trên cùng cổng. Bạn không cần tài khoản trên máy chủ Nightly. Phim, ảnh, lịch thể thao và nguồn phát vẫn phụ thuộc vào những dịch vụ bạn chọn.

| Menu | Dành cho bạn | Marketplace |
| --- | --- | --- |
| ![Menu](studio/menu.png) | ![Feed mẫu](studio/feed.png) | ![Marketplace](studio/marketplace.png) |

Ảnh chụp ở kích thước 393 × 895 với dữ liệu mẫu. Khi không tải được poster từ Internet, Studio hiển thị tên phim trên nền màu.

## Dữ liệu mới và cách quay lại

- Chế độ Studio tạo một feed riêng cho quản trị viên, mặc định khu vực VN. Bạn chọn lại gu phim, lịch sử và nguồn phát. Các cấu hình trong Profiles quản lý cách phát và bộ lọc. Quản trị viên chỉ định hồ sơ có quyền sử dụng feed.
- Hai tệp mặc định là `data/standalone/feed.db` và `data/standalone/hub-studio.sqlite`. Studio bỏ qua `DATABASE_URL`, `HUB_PROFILE_ID` và hai biến liên kết máy chủ AIOStreams cũ. Khi dùng `STUDIO_FEED_DATABASE_URL` riêng, chọn thư mục mới. Đường dẫn SQLite tương đối tính từ `prisma/`.
- Sao lưu cả thư mục khi dịch vụ đã dừng cùng với khóa bí mật ở nơi an toàn. Đổi khóa sẽ đổi định danh feed và có thể khiến dữ liệu đã mã hóa không đọc được.
- Để quay lại, dừng Studio rồi khởi động bản cũ với cấu hình và ổ dữ liệu cũ. Hai bản dùng chung cổng mặc định. Chuyển sang Studio không tự gỡ các add-on đang cài trong Stremio.

## Chạy bằng Docker

Tạo tệp cấu hình riêng cho Studio. Ví dụ sau dành cho máy cá nhân với dữ liệu thử. Chỉ chạy lệnh tạo khóa một lần cho lần cài mới. Mật khẩu do lệnh tạo được lưu trong tệp cấu hình.

```sh
umask 077
test -e .env.studio || printf 'PUBLIC_BASE_URL=http://127.0.0.1:7000\nSTUDIO_ENABLED=true\nSTUDIO_ADMIN_AUTH=admin:%s\nSTUDIO_SECRET_KEY=%s\nDEMO_MODE=true\n' "$(openssl rand -hex 20)" "$(openssl rand -hex 32)" > .env.studio
docker compose --env-file .env.studio -f compose.studio.yaml up --build -d
```

Mở [trang Studio cục bộ](http://127.0.0.1:7000/stremio/configure). Đăng nhập bằng tên và mật khẩu trong `STUDIO_ADMIN_AUTH`. Chọn mật khẩu mạnh không chứa dấu phẩy. Bản Docker dùng volume riêng, cổng trên máy chủ chỉ lắng nghe ở 127.0.0.1.

Khi dùng qua điện thoại hoặc Stremio trên thiết bị khác, đặt `PUBLIC_BASE_URL` thành địa chỉ HTTPS gốc thực tế. Chuyển tiếp cả đường dẫn và WebSocket về cổng 7000. Không ghi đường dẫn chứa token vào access log. Đặt `DEMO_MODE=false` và cung cấp `TMDB_READ_ACCESS_TOKEN` để tải gợi ý thật. Kiểm tra `/health` có `studio: true` và `feedReady: true` khi đã cấu hình TMDB. Cờ này phản ánh cấu hình, hãy mở một danh mục để kiểm tra mạng.

Với máy chủ 2 GB RAM, nên build image ở nơi khác rồi chạy image với ổ bền vững gắn vào `/app/data`. Chọn `Dockerfile.studio` khi nền tảng hỗ trợ chọn Dockerfile. Theo dõi bộ nhớ và độ trễ khi tăng số nguồn, bật phân tích media hoặc sử dụng engine. Chưa có số đo tải thực trên Botkeep.

## Build từ mã nguồn

Dùng Node.js 24, pnpm 11, Git, OpenSSL, Python 3, make, g++ và FFmpeg có drawtext, libx264 cùng phông DejaVu. Cấu hình môi trường như trên, đặt `STUDIO_ENABLED=true`. Từ thư mục gốc chạy

```sh
npm ci
npm run build:studio
npm run test:studio
node --env-file=.env.studio scripts/start.mjs
```

Nếu dùng tệp `.env` mặc định, có thể chạy `npm start`. Để biên dịch thêm engine và HTTP helper từ nguồn, cài Rust 1.99 với Cargo và Go 1.26, chạy `npm run build:full` thay cho `npm run build:studio`. Dockerfile biên dịch cả hai. Tùy chọn cần các chương trình này sẽ bị hạn chế khi chỉ build phần Node. Chạy `npm run check` cho bộ kiểm thử Feed. Trong `studio/packages/core` chạy `node --import tsx --import ./test/setup.ts --test --test-force-exit 'src/**/*.test.ts'` cho Studio core.

## Chọn Real-Debrid hoặc TorBox

1. Mở đúng hồ sơ Studio đang cài trong Stremio. Vào **Services → Accounts → Nguồn Debrid**, chọn **Chỉ Real-Debrid**, **Chỉ TorBox**, **Cả hai** hoặc tắt từng công tắc.
2. Dán [API token Real-Debrid](https://real-debrid.com/apitoken) hoặc [API key TorBox](https://torbox.app/settings) vào đúng ô. Không nhập mật khẩu, URL hay tiền tố Bearer. Bấm **Kiểm tra khóa** để hỏi trạng thái tài khoản. Chỉ API của dịch vụ đã chọn nhận khóa từ máy chủ Studio khi kiểm tra. Kiểm tra thành công chưa xác nhận một phim cụ thể có nguồn phát.
3. Bấm **Lưu thay đổi** và xác nhận nếu Studio hiện bảng thay đổi. Với hồ sơ mới, bấm **Tạo cấu hình**. Nếu tên hoặc manifest thay đổi, dùng **Stremio → Đồng bộ bản gộp** để cập nhật trên tài khoản đã liên kết.

Tắt một dịch vụ vẫn giữ khóa trong hồ sơ để bật lại. Muốn xóa khóa, tắt dịch vụ, xóa nội dung ô rồi lưu. Các lựa chọn đã gắn TorBox hoặc Real-Debrid trong Service Wrap, Library và Anime Tosho của mẫu 4K sẽ chuyển theo công tắc. Thứ tự chất lượng và phụ đề được giữ nguyên. Nếu tắt cả hai, các addon có khóa riêng trong URL vẫn có thể hoạt động. Kiểm tra chúng trong **Addons**.

Giữ kín khóa và URL cài đặt. Khi tìm hoặc phát nguồn, Studio có thể dùng dịch vụ StremThru đã cấu hình cho Real-Debrid hoặc chuyển khóa tới addon đã chọn. Chỉ dùng máy chủ và addon bạn tin cậy.

## Tốc độ Real-Debrid

Bản `studio-rd-v10.1` kiểm tra các nguồn trong lúc lấy thông tin phim. Khi nhiều addon cùng trả về một mã torrent, Studio dùng chung yêu cầu kiểm tra đang chạy cho cùng tài khoản RD, máy chủ StremThru, địa chỉ IP và tập phim. Kết quả vẫn qua bộ lọc tập và chất lượng.

Trong **Services → Accounts → Tốc độ Real-Debrid**, bạn có thể chỉnh các tùy chọn rồi bấm **Lưu thay đổi**.

- **Tìm trước khi mở phim lẻ** cho phép bản gộp tìm nguồn sớm khi Stremio gọi Studio để mở chi tiết phim IMDb của hồ sơ đã liên kết. Tắt theo mặc định vì có thể tốn thêm lượt tra cứu. Khi bấm xem, cùng hồ sơ, IP và phim có thể dùng lại lượt tìm đang chạy. Bước này không chuẩn bị liên kết RD. Tùy chọn **Chuẩn bị nguồn đầu tiên** chỉ bắt đầu từ lúc mở danh sách nguồn.
- **Tìm nguồn nhanh** bỏ bước tra thư viện RD để đánh dấu sở hữu trong Service Wrap. Các nguồn trùng thư viện có thể thiếu nhãn sở hữu. Library vẫn tìm riêng và các dịch vụ khác giữ cài đặt cũ.
- **Chuẩn bị nguồn đầu tiên** mặc định tắt. Bật tùy chọn này cho phép Studio tạo một liên kết ngay khi danh sách đầu tiên xuất hiện. Việc này có thể thêm phim vào tài khoản RD dù bạn chưa bấm phát. Studio chỉ thử nguồn đứng đầu đã được báo có sẵn qua Service Wrap, không tải nội dung video. Nếu đang dùng proxy, tự xóa, Cache & Play cho torrent hoặc đổi IP, bạn có thể không hưởng lợi. Không dùng tùy chọn này nếu người khác có quyền mở hồ sơ và bạn không muốn họ tạo yêu cầu RD.

- **Dự phòng sau 1,5 giây** thay cấu hình Failover bằng hai lần thử cho nguồn debrid, kể cả TorBox nếu cùng bật. Khi nguồn được chọn chưa có link sau 1,5 giây và có nguồn khác phù hợp, Studio chạy thêm một lần thử. Nếu nguồn dự phòng sẵn sàng trước, nguồn ban đầu có tối đa 250 ms để hoàn tất. Hai nguồn có thể khác bản phát hoặc âm thanh. Cả hai có thể tạo mục trong tài khoản. Studio có thể dọn mục vừa tạo của lần thử bị hủy. Tắt để thử lần lượt. Kiểm tra cài đặt Failover nâng cao nếu muốn khôi phục giới hạn cũ.

### Mở lại và tua

V10 nhớ đích chuyển hướng RD đã thành công tối đa 5 phút cho cùng đường dẫn và IP, kể cả khi đã chuyển sang nguồn dự phòng. Chỉ dùng RAM, tối đa 128 mục. Với chuỗi dự phòng, Studio còn nhớ số thứ tự nguồn đã chọn tối đa 4 giờ để lấy lại đúng tệp khi tua đến giữa phim. Bỏ qua proxy, torrent riêng, Cache & Play, tự xóa và yêu cầu thiếu IP. Khi trình phát gửi lại GET kèm Range, Studio dùng mã 307 cho cùng tệp. HEAD chỉ dùng kết quả có sẵn. Studio không tải các đoạn video thay cho máy khách.

Khi dùng proxy tích hợp, Studio hủy lượt đọc cũ nếu trình phát bỏ kết nối trong lúc chờ CDN. Lượt tua mới vẫn nhận `Range` và phản hồi `206` từ CDN.

Trong log Botkeep tìm `Studio playback`. Trường `ms` tính tới lúc trả chuyển hướng, `stage` gồm `resolve` (nguồn chọn), `backup` (dự phòng), `reuse` (dùng lại) và `unavailable` (không có link). `range` cho biết máy khách yêu cầu một đoạn, kể cả khi mở lần đầu. Khi trình phát truy cập thẳng CDN, tua có thể không tạo log Studio. Nếu chuyển hướng nhanh nhưng hình lên chậm, so sánh cùng tệp trong trình phát khác và thử bản 4K WEB-DL bitrate thấp hơn. Không gửi URL phát hoặc khóa tài khoản.

Để thử cấu hình phim, có thể chọn **Torrentio**, **Comet**, **MediaFusion** trong Service Wrap. Bật giới hạn nguồn đã có sẵn và giữ 2160p đứng trước 1080p. Chỉ bật catalog ở nơi cần thiết. Dùng tính năng này với nội dung bạn có quyền truy cập. Nguồn qua Service Wrap phụ thuộc máy chủ StremThru đã cấu hình. Tắt riêng addon Torz không tắt dịch vụ StremThru.

Đo thời gian từ khi mở phim đến khi thấy nguồn và từ khi bấm phát đến khi có hình. Thử cùng phim, cùng bản phát và cùng mạng. Liên kết có sẵn chỉ rút ngắn thời gian lấy URL. Nếu vẫn dừng hình trong lúc xem, hãy thử bản 4K có bitrate thấp hơn hoặc bản Full HD.

## Cài vào Stremio

1. Đăng nhập quản trị tại `/stremio/configure`. Chọn sở thích và khu vực trong **Dành cho bạn**. Lưu cấu hình TorBox, add-on và thứ tự chất lượng trong Studio.
2. Mở **Stremio** hoặc **Catalogs** trong Studio. Khi có một cấu hình duy nhất, Studio tự gắn catalog khi quản trị viên tạo, mở hoặc lưu hồ sơ. Nếu hồ sơ đã được lưu vào tài khoản quản trị, Studio có thể khôi phục ngay lúc khởi động. Khi có nhiều hồ sơ, chọn **Dùng hồ sơ này cho catalog cá nhân** trên hồ sơ riêng. Mỗi lần chỉ một hồ sơ có quyền đọc thư viện. Lựa chọn tắt được giữ sau khi khởi động lại.
3. Kiểm tra dòng **Đã xác minh … catalog trong manifest Studio**, chọn **Đồng bộ bản gộp** trên đúng tài khoản rồi đóng và mở lại Stremio. Nếu đang dùng bộ tách, vào **Linked accounts → Gộp lại nguồn** trước. Nếu cài thủ công, dùng **Cài bản gộp V10**. Không cần cài thêm Personal Feed. Giữ kín URL cài đặt. Kiểm tra trường `build` tại `/health` có giá trị `studio-rd-v10.1`.
4. Dùng **Tự đồng bộ Studio khi lưu** nếu muốn cập nhật manifest trên tài khoản cho phép tự đồng bộ. Mỗi lần chuyển hồ sơ cá nhân, thêm hoặc đổi tên nguồn thể thao, hãy đồng bộ lại để danh sách bộ lọc của Stremio phản ánh thay đổi. Nội dung catalog và các luồng thay đổi ở lần tải tiếp theo.
5. **Phim chiếu rạp** dùng TMDB và khu vực đã chọn để tìm phim phát hành tại rạp trong 6 tuần qua, kể cả tái chiếu. Đây là thông tin phát hành.

## Tốc độ Home

V10 lấy một phần danh sách cho lần tải đầu, giữ vị trí để lấy tiếp khi cuộn và dùng lại chi tiết phim đã lưu. Trong 12 lượt mô phỏng với độ trễ cố định 25 ms mỗi yêu cầu, sáu hàng Home cần 63 yêu cầu thay vì 103. Trung vị thời gian có đủ sáu hàng giảm từ 673 ms xuống 415 ms. Hàng đầu gần như giữ nguyên, 131 ms và 134 ms. Kết quả thực tế phụ thuộc vào máy chủ, mạng và các addon đã chọn.

**Phim châu Á** được đối chiếu thêm bằng tên gốc và tên song ngữ. Nếu IMDb trả rỗng và addon hỗ trợ mã TMDB, Studio có thể thử lại theo đúng mã phim, giữ nguyên mùa và tập. Anime có quy tắc đánh số riêng nên không dùng lượt thử này. Khả năng phát còn tùy nội dung có sẵn từ nhà cung cấp và bộ lọc của hồ sơ.

Studio chuẩn bị trước hàng đầu của chủ hồ sơ sau khi khởi động. Các hàng gợi ý thông thường dùng lịch sử đã có sẵn khi việc tra cứu thêm kéo dài quá 60 ms. Những phim đã xem, đã ẩn và đã lưu vẫn được lọc theo ID. Hàng dựa trên phim cụ thể vẫn đợi dữ liệu liên quan. Website tải áp phích song song với tùy chọn hồ sơ, lưu tám danh sách đầu trong 30 giây và xóa bộ nhớ này khi thay đổi sở thích.

Các hàng **Phim lẻ** trên Home có mã riêng và xen kẽ phim bộ. Studio đưa hàng gợi ý phim lẻ lên đầu danh sách cá nhân. Các mục cần nhập từ khóa hoặc chọn bộ lọc vẫn ở Discover. Nếu Home chưa đổi, kiểm tra số hàng phim lẻ trong Studio và đồng bộ lại manifest. Thứ tự trên toàn màn hình còn phụ thuộc thứ tự addon trong Stremio.

**Hoạt hình thế giới** có hai hàng phim lẻ và phim bộ riêng, tách khỏi Anime. **Đáng xem, ít người biết** lấy phim được đánh giá cao với lượng bình chọn vừa phải. Studio đọc tối đa bốn lượt để tìm ít nhất 12 phim trước khi lưu hàng đầu nếu dữ liệu cho phép. Bộ lọc hồ sơ vẫn được áp dụng.

Trong **Catalogs → Posters**, chọn **RPDB**, nhập khóa rồi lưu. Catalog phim cá nhân trong Stremio và bảng phim của hồ sơ đang mở dùng cùng cấu hình. Tùy chọn Library/Continue Watching chỉ áp dụng cho chi tiết phim. Bật Poster Redirect để dùng ảnh gốc khi dịch vụ không có ảnh. Khóa RPDB có trong đường dẫn ảnh của dịch vụ, hãy giữ kín đường dẫn và dữ liệu trả về.

## Xem nguồn sớm

- Mở đúng hồ sơ đã lưu, vào **Dành cho bạn → Nguồn ngay**. Với phim bộ, chọn tập. Màn hình hiển thị thời gian đến nguồn đầu tiên và xếp lại danh sách sau mỗi nhà cung cấp theo bộ lọc, thứ tự chất lượng đã lưu. Muốn ưu tiên 4K, đặt độ phân giải giảm dần trong Sort. Hiển thị tối đa 80 dòng, chờ tối đa 30 giây. Nguồn HTTPS có thể mở trực tiếp khi không cần tiêu đề đặc biệt. Dùng Stremio cho các nguồn khác.
- **Bản gộp V10** trả danh sách phát được đầu tiên. Nếu còn nguồn đang tìm, chọn **Nguồn ngay · Xem thêm** để mở Studio với mã phim hoặc tập. Đăng nhập và mở đúng hồ sơ trong trình duyệt. Đường dẫn này không chứa mật khẩu, khóa hay URL cài đặt. Studio xếp lại danh sách khi nguồn khác về và giữ kết quả tối đa 90 giây cho cùng cấu hình, IP và phim. Yêu cầu mới sẽ nhận danh sách mới nhất. Stremio có thể lưu kết quả trên thiết bị nên việc mở lại màn hình chưa chắc gửi yêu cầu mới.
- Một yêu cầu addon chỉ trả một danh sách cho Stremio. Để nhận nhiều đợt trong ứng dụng, chọn **Bật tải từng nguồn · V10** trên tài khoản liên kết một cấu hình, mở lại Stremio và chọn **All**. Bộ tách gồm sáu mục nguồn cùng tối đa bốn mục phụ đề. Chỉ mục đầu có catalog. Ứng dụng quyết định lúc hiển thị và thứ tự giữa các đợt. Nếu nhiều dịch vụ cùng nằm sau một URL trung gian, Studio chỉ nhận được danh sách khi URL đó phản hồi.
- Với addon song song, bản gộp nhanh hiển thị trước ngưỡng dừng Dynamic Fetch, tiếp tục tìm, bỏ tải trước video và vẫn lọc, sắp xếp theo hồ sơ. Với nhóm điều kiện, bản gộp dùng bộ lập lịch cũ và có thể phải chờ. Nguồn ngay và bộ tách chạy song song, bỏ qua thứ tự nhóm. Đặt `STUDIO_MERGED_MODE=complete` để dùng bộ lập lịch cũ và chờ toàn bộ trong bản gộp.

## Phụ đề

Bật SubDL, SubSource hoặc OpenSubtitles trong Addons. Chọn cả tiếng Việt và tiếng Anh để có bản nguồn khi thiếu tiếng Việt. Khi nhận nguồn phát, Studio có thể tìm trước phụ đề mà chưa gọi dịch vụ dịch. Tắt bằng `STUDIO_PREFETCH_SUBTITLES=false`. Khi trình phát gửi thêm mã băm hoặc tên tệp, Studio tìm riêng cho đúng bản phát.

Bản gộp giữ mã ngôn ngữ gốc để tự chọn và thêm nhóm **Tiếng Việt · SubDL**, **Tiếng Việt · SubSource**, **English · OpenSubtitles** hoặc **Tiếng Việt · AI** khi có. Một số trình phát vẫn hiện tên hồ sơ bên phải hoặc ẩn nhãn tùy chỉnh. Đặt `STUDIO_SUBTITLE_LABELS=iso` để bỏ các nhóm trùng. Trong **Nguồn ngay**, xem các bản đến sau và tải phụ đề theo từng nguồn.

### Dịch sang tiếng Việt

1. Đăng nhập quản trị. Mở **Stremio → Phụ đề AI · Model và khóa API** ở hồ sơ đã bật catalog cá nhân. Chọn một model, nhập khóa rồi nhấn **Lưu và bật dịch**. Chọn **Thử dịch một câu** để kiểm tra quyền truy cập. Lần thử gửi câu mẫu đến đúng dịch vụ và sử dụng hạn mức. Xem **Cập nhật trạng thái** để chẩn đoán lỗi tải tệp, khóa, model, định dạng hoặc hạn mức.
2. Studio lưu khóa riêng theo hồ sơ và model, mã hóa bằng khóa dẫn xuất từ `STUDIO_SECRET_KEY`. Sao lưu khóa bí mật này cùng dữ liệu. Giao diện chỉ hiển thị trạng thái đã lưu. Có thể đổi model, thay hoặc xóa khóa và tắt dịch. Không cần đồng bộ lại Stremio mỗi khi đổi model. Mở lại danh sách phụ đề để lấy liên kết mới.
3. Mở **Nguồn ngay → Chuẩn bị phụ đề AI** để dịch trước và tải SRT. Hoặc chọn **AI · Tiếng Việt** trong trình phát. Yêu cầu tải tệp AI mới bắt đầu dịch, kể cả khi trình phát tự chọn. Studio luôn giữ phụ đề gốc. Dịch vụ nhận lời thoại và ngữ cảnh ngắn. Giờ bắt đầu và kết thúc do Studio ghép lại từ tệp nguồn. Chọn đúng bản phim để tránh lệch thời gian.
4. Khi thử lại trong vòng một giờ, Studio tận dụng các đoạn dịch đã kiểm tra nếu nội dung, thời gian, hồ sơ, khóa và model còn khớp. Bộ nhớ đệm trên RAM có giới hạn dung lượng và bị xóa khi khởi động lại. Giới hạn của tiến trình là 5 lượt dịch mới mỗi ngày và 2 bản đang dịch cùng lúc. Lần thử lại sau lỗi có thể dùng thêm một lượt. Nếu thiếu phụ đề nguồn, Studio không tự tạo lời thoại từ âm thanh.

| Dịch vụ | Lựa chọn | Cách quản lý chi phí |
| --- | --- | --- |
| [Google AI Studio](https://aistudio.google.com/apikey) | Gemini 3.1 Flash-Lite hoặc 3.6 Flash | Chọn dự án đủ điều kiện dùng miễn phí và chưa liên kết thanh toán. Hạn mức thay đổi theo model. Google có thể dùng lời thoại để cải thiện sản phẩm. |
| [Azure Translator](https://azure.microsoft.com/pricing/details/translator/) | Azure Translator, điền vùng nếu tài nguyên yêu cầu | Dùng tài nguyên F0 cho dịch máy. |
| OpenAI API | GPT-4.1 mini hoặc nano | Có thể tính phí riêng. |

Studio không kiểm tra tài khoản có bật thanh toán hay không và không tự chuyển sang dịch vụ khác khi hết hạn mức. Có thể giữ khóa máy chủ đã khai báo qua `STUDIO_GEMINI_API_KEY`, `STUDIO_AZURE_TRANSLATOR_KEY` và `STUDIO_AZURE_TRANSLATOR_REGION`, hoặc `STUDIO_AI_SUBTITLE_KEY` cho OpenAI. Chọn `STUDIO_AI_SUBTITLE_PROVIDER` bằng `gemini`, `azure` hoặc `openai`. Nếu không chỉ định nhà cung cấp mặc định và có cả hai khóa Azure và Gemini, Studio ưu tiên Azure. Khóa lưu trên web ưu tiên hơn khóa máy chủ cho cùng model.

Chỉ hỗ trợ SRT, WebVTT và ASS từ máy chủ HTTPS được cho phép. Mặc định là `subdl.strem.top,subsource.strem.top,opensubtitles.stremio.homes,opensubtitles-v3.strem.io,dl.subdl.com`. Nếu đã đặt `STUDIO_AI_SUBTITLE_HOSTS`, biến này thay thế toàn bộ danh sách mặc định. Kiểm tra từng tên miền tin cậy, kể cả các điểm chuyển hướng. Không dùng ký tự đại diện.

## Live & Replay

Mở **Live & Replay → Nguồn thể thao**. Thêm kênh trực tiếp hoặc chọn **Thêm từ mẫu hoặc add-on Studio**. Có thể kết nối Sports Streams và tối đa 8 nguồn bổ sung. Mỗi kênh riêng có thể có 5 luồng dự phòng. Chọn môn cho từng nguồn rồi bấm **Cập nhật nguồn**. Để trống bộ lọc môn nếu muốn tất cả. URL được mã hóa khi lưu, ô URL trống giữ giá trị đã lưu. Một add-on nhập từ Studio tạo bản sao cấu hình, cần cập nhật nếu manifest riêng đổi.

| Mẫu | Cách dùng |
| --- | --- |
| StremVerse | Có sẵn manifest công khai. Studio đọc Live Events và Replay, kể cả tham số thể loại bắt buộc. |
| F1 Live | Có sẵn địa chỉ công khai. Có thể không có phiên đang phát. |
| Motorsport Hub | Dán manifest của bạn cho sự kiện trực tiếp và kho lưu trữ. |
| Formulio | Dán manifest đã cấu hình cho F1 và MotoGP xem lại. |
| Sports Replay | Dùng manifest đã cấu hình TorBox cho các môn khác. |
| Sports Streams | Kết nối bằng manifest cá nhân. Recaps tùy vào gói dịch vụ. |

Chọn Live, Replay hoặc cả hai. Giá trị `auto` đọc loại và ID từ manifest. Nếu nhà cung cấp đặt tên riêng, nhập đúng type và ID catalog của họ. Với add-on chỉ có một chức năng, chọn **Chỉ Replay** hoặc **Chỉ Live** để nhận các danh mục đặt tên theo giải đấu.

**Live theo nguồn** trên Home cho biết nhà cung cấp đang liệt kê trận đấu. Studio nhận lịch trước, tìm liên kết phát khi bạn mở trận và bỏ các thẻ chỉ dẫn cài đặt. Nếu một nguồn chậm, các trận của nguồn khác vẫn có thể xuất hiện trước. Thử lọc theo nguồn trong Discover để xem riêng. Một sự kiện có lịch vẫn có thể hết liên kết, chặn khu vực hoặc yêu cầu tài khoản.

**Replay → F1** lấy cả Motorsport và All của StremVerse. Formulio có thể trả một danh sách kênh trước, Studio mở từng kênh để tìm các phiên đã diễn ra và dùng đúng mã video khi bạn chọn phiên. Một chặng có thể mới có tập thử hoặc phân hạng. Với Formulio, dùng manifest đã cấu hình cho tài khoản của bạn. Với Sports Streams, nếu gặp “Please reinstall”, cập nhật manifest cá nhân trong **Nguồn thể thao**, lưu rồi tải lại.

**Nguồn thể thao → Nguồn tích hợp · Live và Replay** có hai công tắc riêng cho StremVerse. Khi bật, Studio có thể gọi `stremverse1.alwaysdata.net` để đọc danh sách công khai và liên kết đã chọn. Studio không gửi khóa RD, TorBox, RPDB hay lịch sử phim cho nguồn tích hợp này. Nếu bạn đã thêm StremVerse riêng, Studio tôn trọng thiết lập đó kể cả khi tắt. Với hồ sơ chưa lưu lựa chọn, `STUDIO_PUBLIC_REPLAYS=false` tắt Replay mặc định. Live dùng cùng lựa chọn với Replay trừ khi đã đặt `STUDIO_PUBLIC_LIVE=true` hoặc `false`.

## Phạm vi

Đây là bản tích hợp web tự vận hành. Các ứng dụng native cài trên TV hoặc điện thoại và tài khoản bên thứ ba không được đóng gói. Xem [thông tin mã nguồn và giấy phép](../studio/NOTICE.md). Khi cung cấp bản đã chỉnh sửa, cập nhật liên kết Source trong menu để trỏ tới đúng phiên bản mã nguồn đang chạy.
