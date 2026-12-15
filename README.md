# KaiPlay

Bản tự vận hành dành cho Botkeep. Dùng Node 24, lệnh `node --max-old-space-size=96 server.js` hoặc `npm start`. Không cần cài gói. Cổng lấy lần lượt từ SERVER_PORT, PORT hoặc 7000. Chạy kiểm thử với `npm test`.

## Khởi tạo

- Giữ thư mục data trên ổ bền vững. SQLite khởi tạo khi chạy lần đầu. Để chuyển máy chủ, dừng ứng dụng trước khi sao lưu cả data, gồm cơ sở dữ liệu, WAL và setup.txt. Không đưa thư mục này lên Git.
- Mở / để xem phim. Thư viện dùng mã ngẫu nhiên của trình duyệt và SQLite. Khi xóa dữ liệu trình duyệt bạn mất quyền truy cập vào hồ sơ. Lưu tối đa 200 mục mỗi hồ sơ. Trang web lưu tiến độ phát trực tiếp sau mỗi 25 giây. Khi mở ứng dụng ngoài chỉ ghi nhận lần mở.
- /manifest.json cài danh mục phim, thể thao StremVerse và phụ đề OpenSubtitles v3 (Việt, Anh). Cài bản riêng thay cho bản công khai khi cần nguồn riêng.
- Trong Cài đặt nguồn, thêm các URL manifest HTTPS của tài khoản bạn có quyền sử dụng. Mỗi URL cần hỗ trợ trình duyệt (CORS). Nên dùng một nguồn phim đã cấu hình Real-Debrid, thêm nguồn châu Á khi cần, một Sports Streams và một Formulio. Tránh thêm lại các nguồn đã có trong add-on gộp. Có thể tắt StremVerse cho bản riêng.
- Để gộp vào Stremio, lấy mã trong Botkeep → Files → data → setup.txt, dán vào ô mã riêng trong Cài đặt nguồn, tạo liên kết riêng và cài. Chỉ quản trị viên máy chủ được dùng mã này. Tạo lại liên kết sau mỗi lần sửa danh sách. URL riêng cũ hết hiệu lực ngay. Máy chủ chỉ giữ một cấu hình riêng, mã hóa AES-GCM bằng khóa trong URL. Bảo vệ URL như mật khẩu, tránh ghi log đường dẫn trên proxy. URL nguồn được lưu cục bộ trong trình duyệt, không dùng máy công cộng. Xóa nguồn trên trình duyệt không tự thu hồi liên kết đã cài.
- Bản web gọi trực tiếp nguồn phim từ trình duyệt. Chất lượng phát tùy thuộc định dạng, CORS và thiết bị. Luồng torrent, luồng cần tiêu đề riêng hoặc codec trình duyệt không hỗ trợ nên dùng ứng dụng Stremio. Không chuyển mã hay chuyển tiếp video qua Botkeep. Không bao gồm tài khoản, khóa hay dữ liệu cấu hình cũ.

## Vận hành

- /health kiểm tra phiên bản, SQLite, RSS tiến trình và thời gian chạy. Không đo chất lượng nhà cung cấp.
- Một tiến trình, không cron, không quét liên tục. Tối đa 6 lượt tải dữ liệu danh mục cùng lúc, 10 yêu cầu nguồn phát/dịch vụ phụ trợ. Không lưu nội dung luồng phát vào SQLite. Cache tối đa 240 mục, 128 KB/mục. Danh mục phim làm mới sau 30 phút, Live 60 giây, Replay 10 phút theo nhu cầu. Nguồn phát riêng chờ tối đa 6,5 giây và dừng sau 650 ms kể từ kết quả HTTPS đầu tiên.
- Dùng cho cá nhân. Chỉ phần cấu hình riêng và hồ sơ yêu cầu mã truy cập. Trang web và danh mục mặc định là công khai. Ảnh do trình duyệt tải từ TMDB và MetaHub. Dữ liệu phim từ Cinemeta. Dịch vụ bên ngoài có thể thay đổi hoặc giới hạn truy cập.
