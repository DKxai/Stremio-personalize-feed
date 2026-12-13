# Personal Hub Studio

Studio là bản tự vận hành dựa trên mã nguồn AIOStreams 2.39.0. Một tiến trình Node phục vụ trang cấu hình, API Stremio và Personal Feed trên cùng cổng. Bạn không cần tài khoản trên máy chủ Nightly. Phim, ảnh, lịch thể thao và nguồn phát vẫn phụ thuộc vào những dịch vụ bạn chọn.

| Menu | Dành cho bạn | Marketplace |
| --- | --- | --- |
| ![Menu](studio/menu.png) | ![Feed mẫu](studio/feed.png) | ![Marketplace](studio/marketplace.png) |

Ảnh chụp ở kích thước 393 × 895 với dữ liệu mẫu. Khi không tải được poster từ Internet, Studio hiển thị tên phim trên nền màu.

## Dữ liệu mới và cách quay lại

- Chế độ Studio tạo một feed riêng cho quản trị viên, mặc định khu vực VN. Bạn chọn lại gu phim, lịch sử và nguồn phát. Các cấu hình trong Profiles quản lý cách phát và bộ lọc. Chúng hiện dùng chung feed quản trị viên.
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

1. Trong **Dành cho bạn**, chọn thể loại, khu vực rồi lưu. Thích, ẩn, lưu và đánh dấu đã xem sẽ cập nhật hồ sơ. Chọn **Làm mới** để xem danh sách mới. Chế độ tự tải khi cuộn dừng sau bốn trang, sau đó dùng **Xem thêm**. Mở **Tùy chọn khác** để chỉnh sâu hơn.
2. Trong **Services** và **Addons**, thêm dịch vụ và nguồn mà bạn được phép dùng. **Browse addons** mở Marketplace. Khi đã cài, bạn có thể lọc, đổi thứ tự và bật tắt theo nhóm. Danh sách ban đầu trống. Cấu hình của máy chủ khác không tự chuyển sang.
3. Chỉnh **Catalogs**, **Filters**, **Results**, **Formatter** và **Playback** rồi lưu cấu hình. **Setup**, **Profiles**, **Other apps**, **Configuration**, **Advanced** và **Dashboard** quản lý những phần tương ứng của Studio.
4. Để dùng đầy đủ tài nguyên từ các add-on như phụ đề, metadata và catalog, cài manifest trong **Stremio**. Sau đó cài thêm **Dành cho bạn → Cài Personal Feed** để có Home riêng. Giữ riêng mọi liên kết cài đặt vì chúng cấp quyền truy cập.
5. Nếu muốn lấy nguồn phim và tập phim qua Personal Feed, chọn **Stremio → Link to Personal Feed** trước khi cài Personal Feed. Liên kết này chuyển nguồn phim và đọc các catalog thể thao đang bật. Trong **Dành cho bạn**, bật **Tìm nguồn trước** để bắt đầu tìm khi mở chi tiết. **Trả nguồn nhanh** mặc định bật, có thể tắt để chờ các nguồn chậm. Cài đồng thời cả hai manifest sau khi liên kết có thể lặp nguồn. Để gỡ liên kết, vào **Tùy chọn khác → Personal Hub Studio**. Cài lại manifest khi danh sách tài nguyên thay đổi.
6. Trong **Live & Replay → Nguồn Live & Replay**, xem các nguồn đã liên kết hoặc chọn **Dùng StremVerse công khai**. Có thể lưu thêm manifest cá nhân của Sports Streams và Formulio. Lọc **F1 → Xem lại** để tìm từng phiên đua. Nếu thêm hàng mới, cài lại Personal Feed từ đúng hồ sơ. Xem [cách kiểm tra nguồn](PERSONAL-HUB.md).
7. Trong **Performance**, theo dõi độ trễ trung vị và p95. Tốc độ còn phụ thuộc vào nguồn và mạng. Khi đổi tên miền, kiểm tra lại liên kết Studio đã lưu.

## Phạm vi

Đây là bản tích hợp web tự vận hành. Các ứng dụng native cài trên TV hoặc điện thoại và tài khoản bên thứ ba không được đóng gói. Một số mục nâng cao vẫn dùng giao diện quản lý Feed cũ. Xem [thông tin mã nguồn và giấy phép](../studio/NOTICE.md). Khi cung cấp bản đã chỉnh sửa, cập nhật liên kết Source trong menu để trỏ tới đúng phiên bản mã nguồn đang chạy.
