# Personal Hub · Botkeep

Bản triển khai dành cho GitHub Import. Mã nguồn đầy đủ và bộ build Docker nằm ở [bản nguồn Studio V10.1](https://github.com/DKxai/Stremio-personalize-feed/tree/ea951367fda7ea7ca8b1341a508e30dae0127b68). Nhánh này đóng gói sẵn Feed, Studio, giao diện và trình phát web. Không merge nhánh triển khai ngược vào main.

## Cập nhật Studio đang chạy

Dùng nhánh **botkeep** và **Merge files**. Giữ nguyên thư mục dữ liệu, .env và khóa. Khởi động lại một lần, kiểm tra `/health` có `build` bằng `studio-rd-v10.1`. Mở hồ sơ cũ trong **Services → Accounts → Nguồn Debrid**, [chọn dịch vụ và lưu](docs/STUDIO.md#chọn-real-debrid-hoặc-torbox). Nếu manifest thay đổi, chọn **Stremio → Đồng bộ bản gộp**. Nếu đang dùng bộ tách, chọn **Linked accounts → Gộp lại nguồn** trước. Mở lại Stremio. Dùng **Dành cho bạn → Nguồn ngay** để xem danh sách tiếp tục cập nhật trên web. Xem [hướng dẫn cài đặt](docs/STUDIO.md#cài-vào-stremio).

Với Real-Debrid, mở **Services → Accounts → Tốc độ Real-Debrid**. Bật **Tìm nguồn nhanh** và, nếu muốn bắt đầu tìm ngay khi xem chi tiết, bật **Tìm trước khi mở phim lẻ**. Tùy chọn thứ hai có thể tăng lượt tra cứu. Để thử nguồn thứ hai khi nguồn được chọn chậm, bật **Dự phòng sau 1,5 giây** và lưu hồ sơ. Xem [hướng dẫn tìm và chuẩn bị nguồn](docs/STUDIO.md#tốc-độ-real-debrid) trước khi bật tạo liên kết sớm.

Trong [Live & Replay](docs/STUDIO.md#live--replay), kiểm tra hai công tắc StremVerse và các manifest cá nhân của Sports Streams, Formulio. V10 đọc lịch trước và mở đúng phiên F1 khi xem lại.

Trình phát web giữ nguyên bản đã phát hành từ [5a3ade5](https://github.com/DKxai/Stremio-personalize-feed/tree/5a3ade528d8daa3110b1751257a1059e9ea9f188/studio/packages/web) vì mã trình phát không đổi. Mục thông tin trình phát có thể hiện mã cũ. Kiểm tra phiên bản máy chủ tại `/health`.

Sau khi cập nhật, thử cùng một nguồn Real-Debrid: đo lúc bấm phát đến khi có hình và lúc tua giữa phim đến khi hình chạy lại. Ghi riêng thời gian `Studio playback` trong log nếu có; không sao chép URL phát hoặc khóa. Xem [cách đọc log](docs/STUDIO.md#mở-lại-và-tua).

## Cập nhật đang tạm dừng

1. Trong mục GitHub của Botkeep, chọn **Restore previous files** để kết thúc lần nhập quá giới hạn. Chờ phục hồi xong. Sao lưu thư mục dữ liệu và giữ nguyên các biến môi trường của máy chủ.
2. Chọn repository `DKxai/Stremio-personalize-feed`, nhánh **botkeep**, thư mục gốc `.`. Đọc bản xem trước, chọn **Merge files** nếu có. Tránh xóa thư mục dữ liệu hoặc thay toàn bộ ổ đĩa.
3. Để Botkeep cài thư viện npm ở thư mục gốc. Lệnh khởi động là `npm start`. Lệnh cũ `npm run build && npm start` cũng dùng được. Chỉ bật tự cập nhật khi kiểm tra đúng nhánh.
4. Sau khi khởi động, mở `/health`. Kiểm tra `status` là `ok` và `studio` đúng với chế độ đã chọn. Kiểm tra cả Home và một tập phim. Xem [tài liệu GitHub của Botkeep](https://botkeep.cloud/docs/github).

## Chế độ chạy

| Mục | Feed hiện tại | Personal Hub Studio |
| --- | --- | --- |
| Node.js | 22 hoặc 24 | 24 |
| STUDIO_ENABLED | false hoặc bỏ trống | true |
| Dữ liệu | Giữ nguyên DATABASE_URL | Thư mục riêng data/standalone |
| Mở giao diện | /configure | /stremio/configure |

Giữ nguyên `PUBLIC_BASE_URL` là origin HTTPS, `HOST=0.0.0.0`, `STORAGE_MODE=persistent` và `TMDB_READ_ACCESS_TOKEN` của bạn. Máy chủ ưu tiên cổng trong `SERVER_PORT`. Để chuyển sang Studio, đặt thêm hai secret trong bảng điều khiển.

- `STUDIO_SECRET_KEY` là khóa ngẫu nhiên dạng 64 ký tự hex. Dùng `openssl rand -hex 32` để tạo một lần và lưu riêng.
- `STUDIO_ADMIN_AUTH` có dạng `admin:mật_khẩu_mạnh`, tránh dấu phẩy.

Studio tạo feed mới. Chuyển về `STUDIO_ENABLED=false` để mở lại Feed cũ. Bản triển khai này không kèm chương trình native Rust, Go hoặc FFmpeg. Những chức năng cần các chương trình đó phụ thuộc máy chủ. Xem [hướng dẫn sử dụng Studio](docs/STUDIO.md#cài-vào-stremio) và [giấy phép](studio/NOTICE.md).

## Cách đóng gói

Các gói Brotli trong runtime được xác minh SHA-256 trước khi ghi vào các thư mục build. Lần đầu bật Studio, trình khởi động cài thư viện production theo lockfile bằng pnpm 11.25.0, dùng npm exec nếu chưa có đúng phiên bản. Máy chủ cần quyền tải thư viện và bộ nhớ đĩa cho node_modules. Những lần khởi động tiếp theo dùng lại các thư viện nếu môi trường và lockfile không đổi.

Để cập nhật nhánh triển khai, tạo checkout nguồn riêng, chạy `npm ci` và `npm run build:studio` bằng Node 24 ở đó. Từ checkout botkeep, đồng bộ mã Feed, migrations và các thay đổi cấu hình tương ứng, giữ lại bước prepare trong scripts/start.mjs. Chạy `node scripts/pack-botkeep.mjs /đường/dẫn/tới/checkout-nguồn`. Cập nhật liên kết phiên bản, kiểm tra các tệp được stage và chạy `npm run verify:botkeep`, `npm run check`, `npm run test:studio`. Nhánh botkeep là bản đóng gói theo phiên bản, không tự đồng bộ từ main.
