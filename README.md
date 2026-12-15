# KaiPlay

Bản tự vận hành dành cho Botkeep. Dùng Node 24, lệnh `node --max-old-space-size=96 server.js` hoặc `npm start`. Không cần cài gói. Cổng lấy lần lượt từ SERVER_PORT, PORT hoặc 7000. Chạy kiểm thử với `npm test`.

## Khởi tạo

- Giữ thư mục data trên ổ bền vững. SQLite khởi tạo khi chạy lần đầu. Để chuyển máy chủ, dừng ứng dụng trước khi sao lưu cả data, gồm cơ sở dữ liệu, WAL và setup.txt. Không đưa thư mục này lên Git.
- Mở / để xem phim. Thư viện dùng mã ngẫu nhiên của trình duyệt và SQLite. Khi xóa dữ liệu trình duyệt bạn mất quyền truy cập vào hồ sơ. Lưu tối đa 200 mục mỗi hồ sơ. Trang web lưu tiến độ phát trực tiếp sau mỗi 25 giây. Khi mở ứng dụng ngoài chỉ ghi nhận lần mở.
- Mở /configure để chọn nguồn và kiểm tra bằng mã IMDb. Nhấn Áp dụng, sau đó cài liên kết trong Stremio. Chỉ cài một bản KaiPlay để tránh kết quả trùng.
- /p/balanced/manifest.json là cấu hình khuyến nghị. /p/fast/manifest.json và /p/full/manifest.json là hai cấu hình thay thế. /manifest.json giữ nguyên chức năng danh mục, thể thao và phụ đề cho bản cũ.
- Công khai chỉ có các tùy chọn số và cờ trong URL. Bật P2P cho phép tìm kết quả qua nhà cung cấp đã chọn. Stremio phát P2P có thể làm lộ IP với máy ngang hàng. Tắt P2P để chỉ sử dụng nguồn phim riêng qua HTTPS. Chỉ truy cập nội dung bạn có quyền sử dụng.
- Thêm manifest HTTPS tùy chỉnh cho phim, Live, Replay hoặc phụ đề (tối đa 16 nguồn riêng, trong đó tối đa 5 phụ đề). Dùng URL cá nhân của Yukistreams, Formulio hoặc Sports Streams. Đặt giới hạn riêng cho mỗi nguồn phim khi thêm. Nguồn riêng được ưu tiên theo thứ tự trong danh sách.
- Real-Debrid đọc /downloads?limit=100 bằng Bearer token gửi riêng đến api.real-debrid.com. Chỉ tìm liên kết có sẵn khớp tên, năm hoặc tập, không tạo torrent hay chuyển hash thành link. Một số liên kết có thể đã hết hạn. Không dùng chung trình duyệt khi lưu cấu hình cá nhân.
- Mã khởi tạo nằm trong Botkeep → Files → data → setup.txt. Khi áp dụng cấu hình riêng, máy chủ lưu một cấu hình AES-GCM, khóa nằm trong URL riêng. Ai có liên kết có thể truy vấn các nguồn của bạn. Giữ kín URL, tránh ghi log đường dẫn. Trình duyệt lưu URL cài đặt và URL nguồn riêng để chỉnh sửa, không lưu trường nhập khóa RD. Đổi thiết lập trên cùng trình duyệt thì liên kết riêng không đổi. Cài lại nếu đổi loại tài nguyên hoặc danh mục. Tạo cấu hình riêng từ trình duyệt khác với mã khởi tạo sẽ thay thế cấu hình cũ và vô hiệu hóa liên kết trước đó.

## Xử lý nguồn

| Chế độ | Ngân sách máy chủ | Chờ thêm | Song song | Kết quả |
| --- | --- | --- | --- | --- |
| Nhanh | 2500 ms | 350 ms | 3 | 10 |
| Cân bằng | 4500 ms | 600 ms | 3 | 20 |
| Tìm rộng | 8000 ms | 1800 ms | 4 | 40 |

Chờ thêm tính từ lúc có kết quả HTTPS hợp lệ hoặc đủ số nguồn P2P khác nhau khi chỉ truy vấn nguồn tích hợp công khai. Dừng ngay khi tất cả nguồn đã xong. Hết hạn sẽ hủy các yêu cầu đang chạy. Nguồn lỗi hai lần liên tiếp tạm nghỉ 45 giây. Kết quả khả dụng được giữ tối đa 30 giây trong RAM, tối đa 24 mục nhỏ. Các giới hạn này áp dụng khi tìm phim, không tính đường truyền, thời gian mở video, lịch thể thao hay tải phụ đề.

- Tích hợp trực tiếp API Knaben v2, AnimeTosho JSON (chỉ cho metadata hoạt hình), Real-Debrid Downloads và logic lọc, xếp hạng. Thư viện RD và các chỉ mục theo tên có thể bỏ sót tựa phim khác tên hoặc cách đánh số tập khác.
- Truy vấn giao thức Stremio của Torrentio, Comet, MediaFusion, TorrentsDB và StremThru Torz. Kết quả phụ thuộc chính sách, giới hạn và dữ liệu của từng máy chủ. Không cài cơ sở dữ liệu torrent hay tiến trình thu thập riêng. Không cần cài AIOStreams.
- StremVerse Live, Replay, F1 và OpenSubtitles v3 dùng API ngoài. Các manifest thể thao riêng trong trình duyệt cần CORS. Trình phát web dành cho liên kết HTTPS tương thích trình duyệt. P2P và các định dạng khác cần ứng dụng phù hợp. Không chuyển mã hay chuyển tiếp video qua Botkeep.
- Xem THIRD_PARTY.md về phần chuyển đổi mã nguồn StremThru và MediaFusion, giấy phép và bản nguồn. Các kết nối còn lại dùng API hoặc giao thức, không sao chép máy chủ của nhà cung cấp.
- /health cung cấp phiên bản, SQLite và RSS tiến trình. Máy chủ cá nhân, không dùng làm dịch vụ đa người dùng. Cache danh mục giới hạn 240 mục và 128 KB/mục. Dữ liệu phim từ Cinemeta. Ảnh từ TMDB và MetaHub.
