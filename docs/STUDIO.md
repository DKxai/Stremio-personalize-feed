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

## Cài vào Stremio

1. Đăng nhập quản trị tại `/stremio/configure`. Chọn sở thích và khu vực trong **Dành cho bạn**. Lưu cấu hình TorBox, add-on và thứ tự chất lượng trong Studio.
2. Mở **Stremio** hoặc **Catalogs** trong Studio. Khi có một cấu hình duy nhất, Studio tự gắn catalog khi quản trị viên tạo, mở hoặc lưu hồ sơ. Nếu hồ sơ đã được lưu vào tài khoản quản trị, Studio có thể khôi phục ngay lúc khởi động. Khi có nhiều hồ sơ, chọn **Dùng hồ sơ này cho catalog cá nhân** trên hồ sơ riêng. Mỗi lần chỉ một hồ sơ có quyền đọc thư viện. Lựa chọn tắt được giữ sau khi khởi động lại.
3. Kiểm tra dòng **Đã xác minh … catalog trong manifest Studio** rồi chọn **Bật tải từng nguồn · V5** hoặc **Cập nhật bộ nhanh V5** trên đúng tài khoản. Nếu chưa liên kết, xem bộ cài thủ công bên dưới. Không cần cài thêm Personal Feed. Nếu đã cài riêng trước đây, sau khi kiểm tra các dòng mới hãy gỡ bản riêng để tránh trùng trên Home. Giữ kín URL cài đặt. Trường `build` tại `/health` của bản này là `studio-live-v5`.
4. Dùng **Tự đồng bộ Studio khi lưu** nếu muốn cập nhật manifest trên tài khoản cho phép tự đồng bộ. Mỗi lần chuyển hồ sơ cá nhân, thêm hoặc đổi tên nguồn thể thao, hãy đồng bộ lại để danh sách bộ lọc của Stremio phản ánh thay đổi. Nội dung catalog và các luồng thay đổi ở lần tải tiếp theo.
5. **Phim chiếu rạp** dùng TMDB và khu vực đã chọn để tìm phim phát hành tại rạp trong 6 tuần qua, kể cả tái chiếu. Đây là thông tin phát hành.

## Tốc độ Home

Studio chuẩn bị trước hàng đầu của chủ hồ sơ sau khi khởi động. Các hàng gợi ý thông thường dùng lịch sử đã có sẵn khi việc tra cứu thêm kéo dài quá 60 ms. Những phim đã xem, đã ẩn và đã lưu vẫn được lọc theo ID. Hàng dựa trên phim cụ thể vẫn đợi dữ liệu liên quan. Website tải áp phích song song với tùy chọn hồ sơ, lưu tám danh sách đầu trong 30 giây và xóa bộ nhớ này khi thay đổi sở thích.

Các hàng **Phim lẻ** trên Home có mã riêng và xen kẽ phim bộ. Studio đưa hàng gợi ý phim lẻ lên đầu danh sách cá nhân. Các mục cần nhập từ khóa hoặc chọn bộ lọc vẫn ở Discover. Nếu Home chưa đổi, kiểm tra số hàng phim lẻ trong Studio và đồng bộ lại manifest. Thứ tự trên toàn màn hình còn phụ thuộc thứ tự addon trong Stremio.

## Xem nguồn sớm

- Mở đúng hồ sơ đã lưu, vào **Dành cho bạn → Nguồn ngay**. Với phim bộ, chọn tập. Màn hình hiển thị thời gian đến nguồn đầu tiên và xếp lại danh sách sau mỗi nhà cung cấp theo bộ lọc, thứ tự chất lượng đã lưu. Muốn ưu tiên 4K, đặt độ phân giải giảm dần trong Sort. Hiển thị tối đa 80 dòng, chờ tối đa 30 giây. Nguồn HTTPS có thể mở trực tiếp khi không cần tiêu đề đặc biệt. Dùng Stremio cho các nguồn khác.
- Trong **Stremio**, chọn **Bật tải từng nguồn · V5** hoặc **Cập nhật bộ nhanh V5** trên tài khoản liên kết với đúng một cấu hình. Xác nhận, đóng hẳn rồi mở lại Stremio và chọn **All**. Nếu tự cài, mở **Cài nhanh V5**, thay bộ cũ bằng sáu mục nguồn và thêm bốn mục phụ đề nếu hồ sơ có addon phụ đề. Chỉ mục đầu có catalog. Có thể trở về bản gộp trong Linked accounts.
- Mỗi địa chỉ Stremio nhận một danh sách. Studio trả đợt đầu ngay khi một nhà cung cấp có kết quả phát được, dành một mục cho 4K đến sau, rồi gửi thêm theo từng đợt. Sau các mục sớm, kết quả còn lại chung một đợt cuối. Mỗi đợt vẫn áp dụng bộ lọc. Ứng dụng quyết định thời điểm vẽ danh sách và thứ tự giữa các đợt. Nếu ứng dụng đợi tất cả, dùng **Nguồn ngay** trên web để thấy cập nhật liên tục. Một nhà cung cấp tự gộp nhiều nguồn bên trong chỉ trả được kết quả khi chính nó phản hồi.
- Chế độ nhanh chạy song song các addon đã bật, bỏ qua nhóm điều kiện và tắt tải trước. Giữ bản gộp nếu cần điều kiện giữa các addon. Bản gộp chờ đủ nguồn trước khi sắp xếp. Không chia sẻ liên kết cài đặt, liên kết video hoặc ảnh chứa khóa.

## Phụ đề

Bật SubDL, SubSource hoặc OpenSubtitles trong Addons. Chọn cả tiếng Việt và tiếng Anh để có bản nguồn khi thiếu tiếng Việt. Lưu cấu hình và cập nhật bộ nhanh V5 sau khi thêm nhà cung cấp phụ đề. Trong Stremio, các mục **SubDL**, **SubSource**, **OpenSubtitles** và **AI · Tiếng Việt** có tên riêng. Nguồn chưa xác định vẫn ở mục chính. Khi chỉ cài bản gộp, một số trình phát sẽ dùng tên hồ sơ cho mọi bản. Trên web có thể xem số bản theo nguồn và ngôn ngữ ở **Nguồn ngay**.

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

Studio gộp các sự kiện cùng môn, tên và thời điểm nếu xác định được. Mở sự kiện để lấy các luồng, giữ thông tin phát và dự phòng do add-on cung cấp. Nhãn Live dựa trên dữ liệu nhà cung cấp và không đảm bảo luồng xem được. Trang web lọc theo môn, nguồn và từ khóa. Trong Stremio chọn môn hoặc nguồn trong bộ lọc thể loại. Nguồn phải có catalog Stremio đọc được qua HTTPS công khai. Add-on chỉ cung cấp stream không tự tạo lịch thi đấu.

## Phạm vi

Đây là bản tích hợp web tự vận hành. Các ứng dụng native cài trên TV hoặc điện thoại và tài khoản bên thứ ba không được đóng gói. Xem [thông tin mã nguồn và giấy phép](../studio/NOTICE.md). Khi cung cấp bản đã chỉnh sửa, cập nhật liên kết Source trong menu để trỏ tới đúng phiên bản mã nguồn đang chạy.
