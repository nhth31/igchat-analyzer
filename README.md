# Hồi âm — Phân tích hội thoại Instagram

🌐 **Ngôn ngữ:** **Tiếng Việt** | [English](README.en.md)

> **Lưu ý:** Project này được *vibecode* nhằm phục vụ mục đích cá nhân.

Ứng dụng web phân tích và xem lại lịch sử tin nhắn từ tệp xuất dữ liệu (`.zip`) của **Instagram**, chạy **100% cục bộ trên trình duyệt** với lõi tính toán **Rust / WebAssembly** và lưu trữ **IndexedDB**.

> **Quyền riêng tư:** Toàn bộ dữ liệu tin nhắn, hình ảnh, video và âm thanh được đọc trực tiếp từ tệp `.zip` trên thiết bị của bạn và không bao giờ được tải lên bất kỳ máy chủ nào. Phông chữ được đóng gói sẵn trong ứng dụng nên trang không gọi ra dịch vụ bên thứ ba.

## Phạm vi hoạt động

- **Hỗ trợ chính:** Dữ liệu tin nhắn xuất dạng **JSON** từ **Instagram**.
- **Giới hạn với Messenger:** Dù cùng hệ sinh thái Meta, hầu hết các cuộc trò chuyện Messenger hiện nay sử dụng **mã hóa đầu cuối (P2P / E2EE)** nên các đoạn tin nhắn này **không hiển thị trong bản xuất dữ liệu** tải về từ Meta (chỉ còn một phần tin nhắn cũ chưa bật E2EE). Do đó, dự án giới hạn phạm vi hoạt động dành cho **Instagram**.

---

## Tính năng nổi bật

- **Nhập tệp `.zip` trực tiếp, không cần giải nén**
  - Tự động nhận diện các tệp `messages/inbox/*/message_*.json` (kể cả khi tệp ZIP có thư mục bọc ngoài).
  - Tự động sửa lỗi mã hóa tiếng Việt & emoji kiểu Meta (`UTF-8` bị xuất dưới dạng `Latin-1` mojibake).
  - Lưu trữ hội thoại, tin nhắn và media cục bộ trong `IndexedDB` (`IgChatAnalyzerDB`), hỗ trợ nhập lại mà không tạo bản ghi trùng lặp. Khóa tin nhắn dựa trên dấu vân tay nội dung nên hai tin nhắn cùng mili giây vẫn được giữ riêng; cơ sở dữ liệu phiên bản 1 được tự động nâng cấp.
  - Xem dung lượng đang dùng trong thanh bên, xóa từng hội thoại hoặc xóa toàn bộ dữ liệu cục bộ (có bước xác nhận), và yêu cầu trình duyệt giữ dữ liệu không bị dọn tự động.
  - Giải nén và lưu media theo từng lô nhỏ, lần lượt từng hội thoại, nên bản xuất nhiều ảnh/video không làm RAM tăng vọt.
- **Bảng tổng quan & Thống kê chuyên sâu**
  - Tổng số tin nhắn (tự động loại trừ các dòng thông báo reaction khỏi số liệu), trung bình mỗi ngày, chuỗi ngày nhắn tin liên tiếp dài nhất (`Streak`), ngày hoạt động kỷ lục.
  - Thống kê theo từng người tham gia: tỷ lệ tin nhắn, thời gian phản hồi trung bình (trong khoảng `0s – 8 giờ`), số lần mở lời đầu ngày (tính theo mốc `03:00` sáng), độ dài trung bình mỗi tin.
  - Biểu đồ dòng thời gian theo ngày hoặc tích lũy (`Recharts`), hỗ trợ ẩn/hiện ngày không có tin nhắn và bấm vào từng ngày để xem lại hội thoại.
  - Phân bố thói quen nhắn tin theo 4 khung giờ: **Khuya** (`00:00–05:59`), **Buổi sáng** (`06:00–11:59`), **Buổi chiều** (`12:00–17:59`), **Buổi tối** (`18:00–23:59`).
  - Thống kê từ vựng & biểu tượng cảm xúc thường dùng (loại bỏ stopwords tiếng Việt và thông báo hệ thống; đếm chính xác emoji ghép ZWJ, cờ quốc gia, skin-tone).
- **Lịch kỷ niệm (Memories Calendar)**
  - Duyệt ảnh, video, ghi âm và tệp đính kèm theo lịch từng tháng, đánh dấu chuỗi streak và nhảy thẳng tới tin nhắn gốc.
- **Trình xem lại hội thoại & Tìm kiếm tốc độ cao**
  - Xem lại lịch sử tin nhắn theo thứ tự thời gian với phân trang cửa sổ lớn (`400` tin/trang) và Lightbox phóng to ảnh.
  - Tìm kiếm tức thì (hỗ trợ Web Worker + WASM cho hội thoại hàng trăm nghìn tin nhắn) với bộ lọc nâng cao: *Chứa ký tự* / *Chính xác từ* (hỗ trợ đầy đủ dấu tiếng Việt Unicode), *Phân biệt hoa thường*, *Lọc theo người gửi*, *Chỉ tin có tệp đính kèm*.
  - **Hiển thị Reactions:** Hỗ trợ cả emoji reaction truyền thống lẫn **sticker reaction** (ảnh từ `messages/photos/` trong ZIP, bấm để phóng to).
  - **Thẻ xem trước Share & URLs:** Phân loại và hiển thị metadata cho liên kết `Instagram Reel`, `Instagram Post`, `Instagram Story`, `Threads`, `GIF` (xem trước Giphy inline khi có kết nối mạng), `TikTok`, `YouTube`, `Facebook` cùng các URL bấm được trong nội dung tin nhắn.
- **Giao diện Sáng / Tối**
  - Chuyển đổi giao diện tối (*Nocturnal Archivist*) và sáng (*Linen Journal*), ghi nhớ tùy chọn trên `localStorage`.

---

## Công nghệ sử dụng

- **Frontend:** React 18, Vite 6, Tailwind CSS, Recharts, Lucide React, JSZip, `emoji-regex`
- **Lõi hiệu năng cao:** Rust (`crates/igchat_core_wasm`) biên dịch sang **WebAssembly** (`wasm-bindgen`, `wasm-pack`) chạy cùng **Web Worker** cho hội thoại trên `3.000` tin nhắn, kèm bản fallback JavaScript thuần đảm bảo tương thích và đối chiếu 100% parity
- **Lưu trữ cục bộ:** IndexedDB (`IgChatAnalyzerDB`)
- **Kiểm thử:** `node --test`, `fake-indexeddb`, `esbuild`

---

<details>
<summary><strong>Cấu trúc thư mục</strong></summary>

```text
.
├── crates/
│   └── igchat_core_wasm/      # Lõi xử lý hiệu năng cao bằng Rust -> WASM
│       ├── Cargo.toml
│       └── src/
│           ├── encoding.rs    # Sửa lỗi bảng mã Meta mojibake
│           ├── hasher.rs      # FNV-1a hasher không phụ thuộc ngoài
│           ├── search.rs      # Engine tìm kiếm transcript
│           ├── stats.rs       # Tính toán thống kê & timeline
│           └── word_analysis.rs
├── src/
│   ├── components/            # Giao diện React (Dashboard, Lịch kỷ niệm, Trình xem tin nhắn...)
│   ├── hooks/                 # Hook điều phối Web Worker phân tích
│   ├── services/              # Lớp lưu trữ IndexedDB
│   ├── utils/                 # Giải nén ZIP, phân tích share/URL/reaction, fallback JS & đóng gói buffer WASM
│   ├── wasm/                  # Loader và gói WASM đã biên dịch (src/wasm/pkg)
│   └── workers/               # Web Worker chạy phân tích & tìm kiếm nền
├── test-app-shell.js          # Kiểm thử render UI & Worker
├── test-logic.js              # Kiểm thử logic phân tích, ZIP parser, IndexedDB
├── test-scale-benchmark.js    # Đo hiệu năng với dữ liệu quy mô 50.000+ tin nhắn
├── test-wasm-parity.js        # Đối chiếu đầu ra JS vs Rust WASM khớp từng byte
├── index.html
├── package.json
└── vite.config.js
```

</details>

---

## Cài đặt và chạy cục bộ

### Yêu cầu
- **Node.js** `>= 18` (khuyên dùng `>= 20`) và `npm`
- *(Tùy chọn)* **Rust** (`rustup`) và `wasm-pack` chỉ cần nếu bạn chỉnh sửa mã nguồn Rust trong `crates/igchat_core_wasm/`

### Các bước chạy

```bash
# 1. Cài đặt dependencies
npm install

# 2. Chạy môi trường phát triển (Vite dev server)
npm run dev

# 3. Chạy toàn bộ test (logic, UI shell, scale benchmark, JS/WASM parity)
npm test

# 4. Build bản production (thư mục dist/)
npm run build

# 5. Xem thử bản build production
npm run preview
```

### Build lại WebAssembly (nếu sửa code Rust)

```bash
cargo test --manifest-path crates/igchat_core_wasm/Cargo.toml
cargo clippy --manifest-path crates/igchat_core_wasm/Cargo.toml -- -D warnings
wasm-pack build crates/igchat_core_wasm --target web --out-dir ../../src/wasm/pkg --release
npm test
npm run build
```

> Trên Windows không có MSVC `link.exe`, có thể dùng toolchain `stable-x86_64-pc-windows-gnu`.

---

## Cách xuất dữ liệu tin nhắn từ Instagram

1. Truy cập **Trung tâm tài khoản Meta (Accounts Center)** → **Thông tin và quyền của bạn** → **Tải thông tin của bạn xuống**.
2. Chọn **Một số thông tin của bạn** → chọn tài khoản **Instagram** → tích chọn **Tin nhắn (Messages)**.
3. Chọn định dạng **JSON** (quan trọng: ứng dụng đọc tệp `message_*.json`, không dùng HTML) và chất lượng phương tiện mong muốn.
4. Khi Meta chuẩn bị xong, tải tệp `.zip` về máy và kéo thả trực tiếp vào giao diện **Hồi âm**.

---

## Giới hạn từ dữ liệu xuất gốc của Instagram

- **Không hiển thị tin nhắn được trả lời (Reply):** Tệp `message_*.json` do Instagram xuất ra hiện không kèm ID tin nhắn hay trường tham chiếu `reply_to`, nên không có dữ liệu gốc để liên kết tin nhắn đang phản hồi tin nhắn nào.
- **Không tải kèm video/thumbnail của Reels & Post được chia sẻ:** Dữ liệu xuất chỉ lưu đường dẫn gốc (`share.link`), tác giả (`original_content_owner`) và chú thích (`share_text`). Do đó ứng dụng hiển thị thẻ thông tin kèm liên kết mở trực tiếp thay vì phát video Reels offline.
