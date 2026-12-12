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

## Chạy trên Botkeep

Xem [hướng dẫn triển khai Botkeep](../README.md). Đối với Docker hoặc bản native, dùng [checkout mã nguồn đầy đủ](https://github.com/DKxai/Stremio-personalize-feed/blob/9e470d35ef0ddca917b6576a4203792950ef719d/docs/STUDIO.md).

## Cài vào Stremio

1. Đăng nhập quản trị tại `/stremio/configure`. Chọn sở thích và khu vực trong **Dành cho bạn**. Lưu cấu hình TorBox, add-on và thứ tự chất lượng trong Studio.
2. Mở **Stremio** hoặc **Catalogs** trong Studio. Khi có một cấu hình duy nhất, Studio tự gắn catalog khi quản trị viên tạo, mở hoặc lưu hồ sơ. Nếu hồ sơ đã được lưu vào tài khoản quản trị, Studio có thể khôi phục ngay lúc khởi động. Khi có nhiều hồ sơ, chọn **Dùng hồ sơ này cho catalog cá nhân** trên hồ sơ riêng. Mỗi lần chỉ một hồ sơ có quyền đọc thư viện. Lựa chọn tắt được giữ sau khi khởi động lại.
3. Kiểm tra dòng **Đã xác minh … catalog trong manifest Studio** rồi chọn **Đồng bộ Stremio** trên đúng tài khoản, hoặc cài lại add-on Studio một lần nếu chưa liên kết. Không cần cài thêm Personal Feed. Nếu đã cài riêng trước đây, sau khi kiểm tra các dòng mới hãy gỡ bản riêng để tránh trùng trên Home. Giữ kín URL cài đặt. Trường `build` tại `/health` của bản này là `studio-fast-v4`.
4. Dùng **Tự đồng bộ Studio khi lưu** nếu muốn cập nhật manifest trên tài khoản cho phép tự đồng bộ. Mỗi lần chuyển hồ sơ cá nhân, thêm hoặc đổi tên nguồn thể thao, hãy đồng bộ lại để danh sách bộ lọc của Stremio phản ánh thay đổi. Nội dung catalog và các luồng thay đổi ở lần tải tiếp theo.
5. **Phim chiếu rạp** dùng TMDB và khu vực đã chọn để tìm phim phát hành tại rạp trong 6 tuần qua, kể cả tái chiếu. Đây là thông tin phát hành.

## Tốc độ Home

Studio chuẩn bị trước hàng đầu của chủ hồ sơ sau khi khởi động. Các hàng gợi ý thông thường dùng lịch sử đã có sẵn khi việc tra cứu thêm kéo dài quá 60 ms. Những phim đã xem, đã ẩn và đã lưu vẫn được lọc theo ID. Hàng dựa trên phim cụ thể vẫn đợi dữ liệu liên quan. Website tải áp phích song song với tùy chọn hồ sơ, lưu tám danh sách đầu trong 30 giây và xóa bộ nhớ này khi thay đổi sở thích.

## Xem nguồn sớm

Trong **Stremio → Linked accounts** chọn tài khoản gắn một cấu hình, chọn **Bật tải từng nguồn** rồi mở **All** trong Stremio. Studio cập nhật add-on chính và thêm 5 mục chỉ trả luồng. Nút **Gộp lại nguồn** hoàn tác. Nếu cài thủ công, dùng đủ 6 mục thay cho manifest thường.

Mỗi mục chỉ trả được một danh sách. Studio tách nhóm 4K, FHD, HD và các kết quả bổ sung, chạy lọc và xếp hạng theo cấu hình. Thứ tự hiển thị giữa các mục phụ thuộc ứng dụng Stremio. Nguồn đến muộn không thể thay thế danh sách đã trả. Với cấu hình có nhóm điều kiện, tải trước hoặc giới hạn tổng dưới 3, Studio giữ quy trình chung. Chế độ tách nguồn có thể tăng số yêu cầu đến dịch vụ vì không dừng ngay khi đủ 4K.

## Phụ đề

Bật SubDL và SubSource trong Addons, điền khóa của từng dịch vụ và chọn tiếng Việt, tiếng Anh. Nên thêm OpenSubtitles làm dự phòng. Studio thử lại một lần khi nguồn trả null hoặc gặp một số lỗi tạm thời, bỏ bản trùng URL và giữ kết quả tốt từ các nguồn khác.

### Dịch AI sang tiếng Việt

Chọn **một** trong hai dịch vụ dưới đây. Đặt biến ở máy chủ Botkeep và giữ kín khóa. Dùng đúng gói miễn phí vì Studio không thể đọc trạng thái thanh toán của tài khoản.

| Dịch vụ | Biến cần đặt | Lưu ý |
| --- | --- | --- |
| [Azure Translator F0](https://azure.microsoft.com/pricing/details/translator/) | `STUDIO_AZURE_TRANSLATOR_KEY`, thêm `STUDIO_AZURE_TRANSLATOR_REGION` nếu tài nguyên yêu cầu | Dịch máy chuyên dụng. F0 có 2 triệu ký tự miễn phí mỗi tháng. |
| [Gemini 3.1 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite) | `STUDIO_GEMINI_API_KEY` từ [Google AI Studio](https://aistudio.google.com/apikey) | Chọn dự án Free Tier chưa liên kết thanh toán. Có ngữ cảnh giữa các nhóm câu. Google có thể sử dụng dữ liệu gửi lên dịch vụ miễn phí để cải thiện sản phẩm. |

1. Nếu đặt cả hai khóa, Studio ưu tiên Azure. Dùng `STUDIO_AI_SUBTITLE_PROVIDER=gemini` hoặc `azure` để chọn cụ thể. Studio dừng khi hết hạn mức. OpenAI chỉ hoạt động khi đặt rõ `STUDIO_AI_SUBTITLE_PROVIDER=openai` và `STUDIO_AI_SUBTITLE_KEY`, có thể mất phí.
2. Khởi động lại. Mở đúng hồ sơ quản trị trong **Stremio → Quản lý hồ sơ và phụ đề AI**. Kiểm tra dịch vụ rồi chọn **Bật dịch AI**. Khi nâng cấp từ v3 hoặc đổi dịch vụ cần bật lại.
3. Trong phim hoặc tập, chọn **Tiếng Việt · AI**. Trình phát có thể tự chọn. Bản Việt gốc vẫn được ưu tiên. Khi trình phát yêu cầu bản AI, Studio tải phụ đề văn bản, ưu tiên tiếng Anh và thử tối đa ba bản nếu tệp lỗi. Chỉ lời thoại và số thứ tự cần thiết cho dịch được gửi cho dịch vụ. Mốc giờ do Studio ghép lại từ chính tệp nguồn.
4. Dùng SRT, WebVTT hoặc ASS. Không tạo lời từ âm thanh hay tự sửa bản phụ đề lệch phiên bản phim. Nếu trình phát hết thời gian chờ, chọn lại sau. Studio dùng lại kết quả trong RAM tối đa một giờ và giới hạn hai tác vụ đồng thời, năm bản dịch mới mỗi ngày UTC cho mỗi tiến trình. Khởi động lại sẽ đặt lại bộ đếm. Hạn mức nhà cung cấp vẫn áp dụng.

Danh sách máy chủ tải phụ đề mặc định là `subdl.strem.top,subsource.strem.top,opensubtitles.stremio.homes`. Chỉ thêm tên miền HTTPS tin cậy khi thay thế danh sách bằng `STUDIO_AI_SUBTITLE_HOSTS`. Studio không đi theo chuyển hướng.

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
