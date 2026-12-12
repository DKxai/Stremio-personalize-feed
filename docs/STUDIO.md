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
3. Kiểm tra dòng **Đã xác minh … catalog trong manifest Studio** rồi chọn **Đồng bộ Stremio** trên đúng tài khoản, hoặc cài lại add-on Studio một lần nếu chưa liên kết. Không cần cài thêm Personal Feed. Nếu đã cài riêng trước đây, sau khi kiểm tra các dòng mới hãy gỡ bản riêng để tránh trùng trên Home. Giữ kín URL cài đặt. Trường `build` tại `/health` của bản này là `studio-personal-v3`.
4. Dùng **Tự đồng bộ Studio khi lưu** nếu muốn cập nhật manifest trên tài khoản cho phép tự đồng bộ. Mỗi lần chuyển hồ sơ cá nhân, thêm hoặc đổi tên nguồn thể thao, hãy đồng bộ lại để danh sách bộ lọc của Stremio phản ánh thay đổi. Nội dung catalog và các luồng thay đổi ở lần tải tiếp theo.
5. **Phim chiếu rạp** dùng TMDB và khu vực đã chọn để tìm phim phát hành tại rạp trong 6 tuần qua, kể cả tái chiếu. Đây là thông tin phát hành.

## Xem nguồn sớm

Trong **Stremio → Linked accounts** chọn tài khoản gắn một cấu hình, chọn **Bật tải từng nguồn** rồi mở **All** trong Stremio. Studio cập nhật add-on chính và thêm 5 mục chỉ trả luồng. Nút **Gộp lại nguồn** hoàn tác. Nếu cài thủ công, dùng đủ 6 mục thay cho manifest thường.

Mỗi mục chỉ trả được một danh sách. Studio tách nhóm 4K, FHD, HD và các kết quả bổ sung, chạy lọc và xếp hạng theo cấu hình. Thứ tự hiển thị giữa các mục phụ thuộc ứng dụng Stremio. Nguồn đến muộn không thể thay thế danh sách đã trả. Với cấu hình có nhóm điều kiện, tải trước hoặc giới hạn tổng dưới 3, Studio giữ quy trình chung. Chế độ tách nguồn có thể tăng số yêu cầu đến dịch vụ vì không dừng ngay khi đủ 4K.

## Phụ đề

Bật SubDL và SubSource trong Addons, điền khóa của từng dịch vụ và chọn tiếng Việt, tiếng Anh. Nên thêm OpenSubtitles làm dự phòng. Studio thử lại một lần khi nguồn trả null hoặc gặp một số lỗi tạm thời, bỏ bản trùng URL và giữ kết quả tốt từ các nguồn khác.

Dịch tiếng Việt là tùy chọn có phí, mặc định tắt. Đặt `STUDIO_AI_SUBTITLE_KEY` trên máy chủ, khởi động lại, sau đó chọn **Stremio → Bật dịch AI** ở hồ sơ cá nhân. Có thể đổi `STUDIO_AI_SUBTITLE_MODEL` (mặc định `gpt-4.1-mini`). Chỉ cho phép máy chủ phụ đề HTTPS tin cậy qua `STUDIO_AI_SUBTITLE_HOSTS`, mặc định `subdl.strem.top,subsource.strem.top,opensubtitles.stremio.homes`. Danh sách thay thế gồm tên máy chủ cách nhau bằng dấu phẩy. Không theo chuyển hướng.

Nếu thiếu bản Việt, Studio ưu tiên dịch bản Anh sẵn có. Khi trình phát yêu cầu bản AI, kể cả tự chọn, Studio gửi lời thoại và số thứ tự cho OpenAI. Studio giữ mốc thời gian gốc, hỗ trợ SRT, WebVTT và ASS dạng văn bản. Không nhận dạng âm thanh. Bản dịch có thể sai hoặc mất vài phút. Nếu trình phát hết thời gian chờ, chọn lại sau. Bộ nhớ đệm giữ kết quả tối đa một giờ. Mỗi tiến trình cho phép 2 tác vụ đồng thời, tối đa 5 lượt bắt đầu mỗi ngày UTC, bộ đếm đặt lại khi khởi động lại. Đặt ngân sách riêng tại nhà cung cấp.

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
