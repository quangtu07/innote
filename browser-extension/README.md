# Innote — Phụ đề YouTube & Video 0ms (Browser Extension v1.2.0)

Tiện ích trình duyệt Chrome / Microsoft Edge giúp đồng bộ và tự dịch phụ đề video trực tiếp sang cửa sổ phụ đề nổi của **Innote** với độ trễ **0 ms**, **không dùng máy chủ bên ngoài**, **0% CPU nhận dạng giọng nói**.

## Tính năng chính
- **Đồng bộ 0 ms hoàn toàn nội bộ** qua `ws://127.0.0.1:47831` (chỉ nhận kết nối từ máy bạn).
- **3 chế độ dịch ngay trên popup Extension** (đổi ngôn ngữ ngay giữa video không cần tải lại):
  1. **Tự dịch miễn phí (YouTube · 0đ):** dùng bản dịch tự động sẵn có của YouTube (`&tlang=`), không cần API key.
  2. **Dịch mượt bằng AI (trong Innote):** dịch cuốn chiếu theo ngữ cảnh bằng cấu hình AI đã lưu trong Innote, tự lưu cache khi tua lại.
  3. **Chỉ hiện lời gốc:** hiển thị nguyên văn phụ đề gốc.
- **Bật/tắt song ngữ ngay trên Extension** (`Hiện song ngữ (kèm lời gốc)`).
- **Hỗ trợ nhiều trang video & phim:** YouTube, Netflix (TTML/DFXP), Bilibili (JSON), Coursera, Udemy, Vimeo, iQIYI, WeTV, FPT Play, VieON và mọi trình phát HTML5 `<track>` / `.vtt` / `.srt`.
- **Tự động dự phòng:** nếu video không có phụ đề gốc, Innote tự chuyển sang nghe âm thanh hệ thống (Tầng A) và tự trả lại chế độ 0ms khi chuyển sang video có phụ đề.

## Cài đặt nhanh (30 giây)
1. Mở **Innote → Chỉ phụ đề → Mở thư mục Extension** (hoặc chọn thư mục `browser-extension/`).
2. Trên Chrome mở `chrome://extensions` (hoặc Edge: `edge://extensions`), bật **Chế độ dành cho nhà phát triển** (*Developer mode*).
3. Bấm **Tải tiện ích đã giải nén** (*Load unpacked*) và chọn thư mục `browser-extension`.
4. Ghim biểu tượng **Innote 0ms** lên thanh công cụ để chọn ngôn ngữ dịch và bật/tắt song ngữ bất kỳ lúc nào.

## Đóng gói để đăng lên Edge Add-ons / Chrome Web Store
Chạy lệnh sau tại thư mục gốc dự án để tạo file `.zip` chuẩn Store (có sẵn icon 16/48/128px):
```powershell
powershell -ExecutionPolicy Bypass -File scripts\package-extension.ps1
```
File zip xuất ra tại `release/innote-browser-extension-v1.2.0.zip`, có thể tải thẳng lên **Microsoft Edge Add-ons (miễn phí)** hoặc **Chrome Web Store** để người dùng cài bằng 1 click mà không cần bật Developer mode.
