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

## Chạy trên Botkeep

Xem [hướng dẫn triển khai Botkeep](../README.md). Đối với Docker hoặc bản native, dùng [checkout mã nguồn đầy đủ](https://github.com/DKxai/Stremio-personalize-feed/blob/594537926e811ed811feaf91fbb2ee0d0c30e541/docs/STUDIO.md).

## Cài vào Stremio

1. Trong **Dành cho bạn**, chọn thể loại, khu vực rồi lưu. Thích, ẩn, lưu và đánh dấu đã xem sẽ cập nhật hồ sơ. Chọn **Làm mới** để xem danh sách mới. Chế độ tự tải khi cuộn dừng sau bốn trang, sau đó dùng **Xem thêm**. Mở **Tùy chọn khác** để chỉnh sâu hơn.
2. Trong **Services** và **Addons**, thêm dịch vụ và nguồn mà bạn được phép dùng. **Browse addons** mở Marketplace. Khi đã cài, bạn có thể lọc, đổi thứ tự và bật tắt theo nhóm. Danh sách ban đầu trống. Cấu hình của máy chủ khác không tự chuyển sang.
3. Chỉnh **Catalogs**, **Filters**, **Results**, **Formatter** và **Playback** rồi lưu cấu hình. **Setup**, **Profiles**, **Other apps**, **Configuration**, **Advanced** và **Dashboard** quản lý những phần tương ứng của Studio.
4. Để dùng đầy đủ tài nguyên từ các add-on như phụ đề, metadata và catalog, cài manifest trong **Stremio**. Sau đó cài thêm **Dành cho bạn → Cài Personal Feed** để có Home riêng. Giữ riêng mọi liên kết cài đặt vì chúng cấp quyền truy cập.
5. Nếu muốn lấy nguồn phim và tập phim qua Personal Feed, chọn **Stremio → Link to Personal Feed** trước khi cài Personal Feed. Liên kết này chỉ chuyển nguồn movie và series. Cài đồng thời cả hai manifest sau khi liên kết có thể lặp nguồn. Để gỡ liên kết, vào **Tùy chọn khác → Personal Hub Studio**. Cài lại manifest khi danh sách tài nguyên thay đổi.
6. Trong **Live & Replay**, nhập manifest cá nhân của Sports Streams. Lọc F1, bóng đá hoặc môn khác. Chỉ thêm các origin CDN đã kiểm tra vào `SPORTS_HLS_ORIGINS`. Nếu không xác nhận được luồng HLS đang tiến, sự kiện có thể không xuất hiện. Xem [cách kiểm tra nguồn](PERSONAL-HUB.md).
7. Trong **Performance**, theo dõi độ trễ trung vị và p95. Tốc độ còn phụ thuộc vào nguồn và mạng. Khi đổi tên miền, kiểm tra lại liên kết Studio đã lưu.

## Phạm vi

Đây là bản tích hợp web tự vận hành. Các ứng dụng native cài trên TV hoặc điện thoại và tài khoản bên thứ ba không được đóng gói. Một số mục nâng cao vẫn dùng giao diện quản lý Feed cũ. Xem [thông tin mã nguồn và giấy phép](../studio/NOTICE.md). Khi cung cấp bản đã chỉnh sửa, cập nhật liên kết Source trong menu để trỏ tới đúng phiên bản mã nguồn đang chạy.
