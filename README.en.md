# Hồi âm — Instagram Chat Analyzer

🌐 **Language:** [Tiếng Việt](README.md) | **English**

> **Note:** This project was *vibecoded* for personal use.

A local-first web application to analyze and browse message history from **Instagram** data export archives (`.zip`), running **100% locally in the browser** with a **Rust / WebAssembly** compute core and **IndexedDB** storage.

> **Privacy:** All messages, photos, videos, and audio files are read directly from your `.zip` archive on your device and are never uploaded to any server. Fonts are bundled with the app, so the page makes no third-party requests.

## Scope

- **Primary target:** **JSON** message exports from **Instagram**.
- **Messenger limitation:** Although Messenger shares Meta's export schema, most Messenger conversations today use **end-to-end encryption (P2P / E2EE)**, so those threads and recent messages **do not appear in standard Meta ZIP exports** (only older non-E2EE threads are included). Therefore, the scope of this project is limited to **Instagram**.

---

## Key Features

- **Direct `.zip` Import — No Manual Extraction**
  - Automatically detects `messages/inbox/*/message_*.json` files (including archives wrapped in an outer folder).
  - Automatically repairs Meta's Latin-1–encoded UTF-8 mojibake for Vietnamese text and emojis.
  - Persists conversations, messages, and media locally in `IndexedDB` (`IgChatAnalyzerDB`), with idempotent deduplication on re-imports. Message keys use a content fingerprint so two messages sent in the same millisecond stay separate, and version 1 databases are migrated automatically.
  - Shows local storage usage in the sidebar, deletes a single conversation or all local data (with confirmation), and asks the browser to keep the data from being evicted.
  - Decompresses and stores media in small batches, one conversation at a time, so photo/video-heavy exports do not blow up memory usage.
- **Overview Dashboard & Conversation Analytics**
  - Total message count (automatically excluding standalone reaction notices from metrics), daily average, longest consecutive messaging streak, and peak activity day.
  - Per-participant breakdown: message share, average response time (within the `0s – 8h` window), daily conversation initiator count (using a `03:00 AM` day boundary), and average words per message.
  - Interactive daily & cumulative timeline charts (`Recharts`), with zero-message day toggling and click-to-jump to a specific date.
  - Messaging time-of-day distribution across 4 buckets: **Late Night** (`00:00–05:59`), **Morning** (`06:00–11:59`), **Afternoon** (`12:00–17:59`), and **Evening** (`18:00–23:59`).
  - Top words & emoji statistics (filtering Vietnamese stopwords and system notices; accurately tokenizing ZWJ sequences, regional flags, and skin-tone modifiers).
- **Memories Calendar**
  - Browse photos, videos, audio clips, and file attachments on a monthly calendar grid with streak highlights and direct jump-to-message links.
- **Transcript Viewer & High-Speed Search**
  - Chronological message browser with windowed pagination (`400` messages/page) and an image lightbox.
  - Fast search (backed by a Web Worker + Rust WASM index for massive transcripts with hundreds of thousands of messages) featuring advanced filters: *Contains* / *Exact Word* (Unicode-aware for Vietnamese diacritics), *Case Sensitive*, *Sender filter*, and *Has media only*.
  - **Reactions Support:** Displays both classic emoji reactions and **sticker reactions** (images extracted from `messages/photos/` inside the ZIP, clickable to zoom).
  - **Share Preview Cards & Clickable URLs:** Classifies and renders metadata cards for `Instagram Reel`, `Instagram Post`, `Instagram Story`, `Threads`, `GIF` (inline Giphy preview when online), `TikTok`, `YouTube`, `Facebook`, plus clickable URLs inside message text.
- **Dark / Light Theme**
  - Switch between dark (*Nocturnal Archivist*) and light (*Linen Journal*) themes, persisted in `localStorage`.

---

## Tech Stack

- **Frontend:** React 18, Vite 6, Tailwind CSS, Recharts, Lucide React, JSZip, `emoji-regex`
- **Compute Core:** Rust (`crates/igchat_core_wasm`) compiled to **WebAssembly** (`wasm-bindgen`, `wasm-pack`) executed via **Web Worker** for conversations exceeding `3,000` messages, paired with pure JavaScript fallbacks maintaining 100% byte-for-byte parity
- **Local Storage:** IndexedDB (`IgChatAnalyzerDB`)
- **Testing:** `node --test`, `fake-indexeddb`, `esbuild`

---

<details>
<summary><strong>Project Structure</strong></summary>

```text
.
├── crates/
│   └── igchat_core_wasm/      # High-performance Rust -> WASM core
│       ├── Cargo.toml
│       └── src/
│           ├── encoding.rs    # Meta mojibake UTF-8 decoder
│           ├── hasher.rs      # Zero-dependency FNV-1a hasher
│           ├── search.rs      # Transcript search engine
│           ├── stats.rs       # Conversation stats & timeline builder
│           └── word_analysis.rs
├── src/
│   ├── components/            # React UI (Dashboard, Memories Calendar, Transcript Viewer...)
│   ├── hooks/                 # Web Worker orchestration hook
│   ├── services/              # IndexedDB persistence layer
│   ├── utils/                 # ZIP parser, share/URL/reaction helpers, JS fallbacks & WASM buffer packing
│   ├── wasm/                  # WASM loader and compiled package (src/wasm/pkg)
│   └── workers/               # Background analysis & search Web Worker
├── test-app-shell.js          # UI rendering & Worker tests
├── test-logic.js              # Parser, stats, search, and IndexedDB unit tests
├── test-scale-benchmark.js    # 50,000+ message scale benchmarks
├── test-wasm-parity.js        # JS vs Rust WASM parity verification
├── index.html
├── package.json
└── vite.config.js
```

</details>

---

## Local Setup & Development

### Prerequisites
- **Node.js** `>= 18` (`>= 20` recommended) and `npm`
- *(Optional)* **Rust** (`rustup`) and `wasm-pack` (only required if modifying Rust sources under `crates/igchat_core_wasm/`)

### Commands

```bash
# 1. Install dependencies
npm install

# 2. Start the development server (Vite)
npm run dev

# 3. Run the full test suite (logic, UI shell, scale benchmark, JS/WASM parity)
npm test

# 4. Build for production (outputs to dist/)
npm run build

# 5. Preview the production build
npm run preview
```

### Rebuilding WebAssembly (when editing Rust code)

```bash
cargo test --manifest-path crates/igchat_core_wasm/Cargo.toml
cargo clippy --manifest-path crates/igchat_core_wasm/Cargo.toml -- -D warnings
wasm-pack build crates/igchat_core_wasm --target web --out-dir ../../src/wasm/pkg --release
npm test
npm run build
```

> On Windows without MSVC `link.exe`, you can use the `stable-x86_64-pc-windows-gnu` toolchain.

---

## How to Export Your Instagram Messages

1. Open **Meta Accounts Center** → **Your information and permissions** → **Download your information**.
2. Choose **Some of your information** → select your **Instagram** account → check **Messages**.
3. Select **JSON** format (important: the app parses `message_*.json` files, not HTML) and your preferred media quality.
4. Once ready, download the `.zip` archive and drop it directly into **Hồi âm**.

---

## Limitations from Meta's Export Format

- **No replied-to message links (Reply):** Instagram's `message_*.json` export does not include message IDs or a `reply_to` reference field, so it is impossible to recover which previous message a reply points to.
- **No offline video/thumbnails for shared Reels & Posts:** Exported JSON only stores metadata (`share.link`, `original_content_owner`, and `share_text`). The app displays an offline metadata card with a direct link to open the original post instead of playing Reels videos offline.
