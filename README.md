# XiaoZhi Web (Next.js + Tailwind CSS)

Giao diện Web Chat AI (Text + Voice qua WebSocket & Opus) port từ firmware `xiaozhi-esp32`, hỗ trợ 2 bot độc lập cho **Tiếng Việt (`vi`)** và **English (`en`)**.

## Kiến trúc & Các trang

- **Trang chính `/` (Public Chat)**:
  - Chỉ hiển thị giao diện chat tối giản, thân thiện phong cách `sim.vuiz.net` bằng Tailwind CSS.
  - Chuyển nhanh giữa 2 bot **🇻🇳 VI** và **🇬🇧 EN**, hỗ trợ cả nhập văn bản (`listen/detect`) và nói chuyện bằng micro (`AudioWorklet` 16kHz → Opus) kèm phát âm thanh TTS & nút ngắt lời.
  - Không để lộ `wsUrl`, `wsToken`, hay định danh thiết bị xuống trình duyệt người dùng.
- **Trang quản trị `/admin` (HTTP Basic Auth)**:
  - Được bảo vệ bằng HTTP Basic Auth trong `src/middleware.ts` cho cả `/admin` và `/api/admin/*`.
  - Hỗ trợ cấu hình độc lập 2 bot (`vi` và `en`): `Device-Id` (MAC), `Client-Id` (UUID), kiểm tra OTA & kích hoạt mã 6 số với `xiaozhi.me`, cấu hình WebSocket URL/Token, lời chào và trạng thái bật/tắt.
  - Lưu trữ phía server tại `web/data/bots.json` (đã thêm vào `.gitignore`).

## Cấu hình Basic Auth & Chạy ứng dụng

Tạo/chỉnh sửa file `web/.env.local` (xem mẫu trong `web/.env.example`):

```env
ADMIN_USERNAME=admin
ADMIN_PASSWORD=mat-khau-manh-cua-ban
```

Chạy ở chế độ phát triển:

```bash
cd web
npm install
npm run dev
```

- Mở `http://localhost:3000/admin` (đăng nhập bằng `ADMIN_USERNAME` / `ADMIN_PASSWORD`) để cấu hình & kích hoạt 2 bot Tiếng Việt và English.
- Mở `http://localhost:3000/` để sử dụng giao diện chat.

### Build & chạy production

```bash
cd web
npm run build
npm start
```
