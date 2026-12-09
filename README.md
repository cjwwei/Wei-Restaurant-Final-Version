<div align="center">

# 🌿 Wei-Restaurant — AI 永續智慧語音點餐系統
### Wei-Restaurant — AI Sustainable Voice Ordering & Kiosk Mirroring System

**🌐 語言切換 / Language Switch：**
[**🇹🇼 繁體中文版**](#-繁體中文版) &nbsp;|&nbsp; [**🇺🇸 English Version**](#-english-version)

</div>

---

<a id="-繁體中文版"></a>
## 🇹🇼 繁體中文版

> 🌐 **切換語言：** [English Version 🇺🇸](#-english-version)

**Wei-Restaurant** 是一個結合 **Expo (React Native / iOS / Android / Web)**、**FastAPI + WebSocket**、**SQLite** 與 **Google Gemini 3.8 Live** 單一模型即時語音對話的「ESG 永續智慧點餐系統」。
系統支援手機與大螢幕（Kiosk）依「桌號（Session ID）」毫秒級即時同步購物車、碳足跡計算、惜食 8 折優惠推薦與綠色助推（Green Nudge），並可透過語音或手動結帳寫入 SQLite `orders` 訂單資料表。

### ✨ 核心特色

- **🎙️ 單一模型即時雙向語音對答（Gemini 3.8 Live）**
  - 透過 `google-genai` Live API 建立持久雙向 WebSocket 連線，單一模型直接完成語音聽寫（STT）、意圖判斷、Function Calling 與 24kHz 原生真人語音回覆（Audio + 文字字幕）。
  - 使用 `OpenCC (s2twp)` 即時將使用者與 AI 轉錄文字轉換為**台灣繁體中文**。
- **⚡ 低延遲串流架構**
  - **預熱連線（Pre-warm）**：進入語音對話框即在背景建立 Gemini Live 連線，消除首次開口握手延遲。
  - **預載快照（Preloaded Snapshot）**：連線時直接將 24 道餐點與 10 項店家資訊載入 System Prompt，減少多輪工具來回等待。
  - **極速參數與邊生成邊播放**：`ThinkingLevel.MINIMAL` + `silence_duration_ms=450`；Web 端透過 Web Audio API 每 120ms 即時排程播放 24kHz PCM，iOS/Android 原生端透過 Base64 WAV 佇列與 HTTP `206 Partial Content` Range 支援快速播放。
- **🌱 ESG 減碳計算與綠色助推（Green Nudge）**
  - 即時對比餐點與同分類基準碳排（`baseline_carbon_g`），計算減碳克數、惜食 8 折省下金額與動態 ESG 徽章（減碳新鮮人 / 低碳美食家 / 永續惜食大使）。
  - 顧客點選高碳排主餐（如肋眼牛排）時，AI 會溫柔推薦低碳或惜食替代餐點並同步點亮手機與大螢幕卡片。
- **🖥️ 手機 + Kiosk 大螢幕即時鏡射**
  - 依桌號（如 `A1`、`A2`、`B1`、`VIP1`）進行 FastAPI WebSocket Pub/Sub 房間廣播，手機點餐或語音互動時，大螢幕同步顯示即時字幕、發光語意標籤牆、放大候選餐點與減碳儀表板。
- **🗄️ 雙模式結帳寫入 SQLite `orders` 資料表**
  - 支援手動點擊購物車「送出點餐」或語音說出「點好了／幫我送出訂單／結帳」觸發 `submit_order` 工具，正式寫入 `orders` 資料表並回傳真實訂單編號（`order_id` 與 `WEI-{table}-{id}`）。

---

### 🏗️ 系統架構圖（4-Layer Architecture）

```mermaid
flowchart LR
    subgraph Client["前端客戶端 (Expo SDK 58 · iOS / Android / Web)"]
        Menu["📱 首頁菜單 (index.tsx)\n分類篩選 · 購物車 · 右上角語音入口"]
        Voice["💬 AI 語音對話框 (voice.tsx)\n按一下說話 · 文字範例 · 即時氣泡"]
        Kiosk["🖥️ Kiosk 大螢幕 (kiosk.tsx)\n發光標籤牆 · 候選舞台 · ESG 儀表板"]
        Ctx["🔄 OrderSessionContext\nWS Pub/Sub · 串流播放器 · 錄音上傳"]
        Menu <--> Ctx
        Voice <--> Ctx
        Kiosk <--> Ctx
    end

    subgraph Backend["後端樞紐 (FastAPI · Python)"]
        Hub["Layer 2: main.py\nREST API + WebSocket Room Hub\nHTTP Range 206 · Lifespan 清理"]
        Engine["Layer 3: voice_engine.py\nGemini 3.8 Live · OpenCC s2twp\nPyAV 解碼 · Function Calling"]
        Carbon["Layer 4: carbon_engine.py\n碳排基準比較 · 惜食折扣 · Green Nudge"]
        DB["Layer 1: db.py + SQLite\nmenu (24) · shop_info (10) · orders"]
        Hub <--> Engine
        Hub --> Carbon
        Engine --> DB
        Carbon --> DB
        Hub --> DB
    end

    Gemini[("☁️ Google Gemini 3.8 Live API\nBidirectional Audio + Tools")]

    Ctx <-->|"HTTP REST + WebSocket (/ws/{session_id})"| Hub
    Engine <-->|"Live API WebSocket (16kHz PCM In / 24kHz PCM Out)"| Gemini
```

#### 跨平台語音收音與播放策略

| 平台 | 麥克風收音方式 | AI 語音播放方式 |
| :--- | :--- | :--- |
| **Web 瀏覽器** | `AudioContext` 降採樣 16kHz PCM 即時串流（含回音消除與 AI 講話防回音閘門） | Web Audio API (`AudioBufferSourceNode`) 120ms PCM 無縫排程播放 |
| **Android** | `expo-audio` `useAudioStream` 16kHz 單聲道 PCM 即時串流 | `expo-audio` `useAudioPlaylist` 分段 WAV 佇列播放 |
| **iOS (Expo Go)** | `useAudioRecorder` 單聲道 AAC（維持 `.playAndRecord` + `.defaultToSpeaker`）轉 Base64 JSON 上傳 | `data:audio/wav;base64` 本地暫存佇列播放 + `downloadFirst` / HTTP Range `206` |

---

### 📂 專案目錄結構

```text
my-app/
├── app.json                          # Expo 設定（含 iOS 麥克風與區網權限）
├── package.json                      # Expo SDK 58 / React Native 0.88 依賴
├── README.md                         # 雙語專案架構文件
├── src/
│   ├── app/
│   │   ├── _layout.tsx               # Root Stack 與 OrderSessionProvider
│   │   ├── index.tsx                 # 預設首頁：簡潔菜單瀏覽與底部購物車列
│   │   ├── voice.tsx                 # AI 語音點餐對話框（語音 + 文字 + 範例 + 推薦列）
│   │   └── kiosk.tsx                 # Kiosk 大螢幕即時鏡射畫布
│   ├── components/
│   │   ├── SessionHeader.tsx         # 頂部導覽列（桌號設定 / 🎤 語音點餐 / 🖥️ 大螢幕）
│   │   ├── VoiceRecorderButton.tsx   # 跨平台語音按鈕與打斷控制
│   │   └── CartModal.tsx             # 同步購物車明細與送出訂單收據彈窗
│   ├── context/
│   │   └── OrderSessionContext.tsx   # 全局 WebSocket 狀態同步、音訊串流與 API 呼叫
│   ├── data/fallbackMenu.ts          # 離線備援菜單與空碳排摘要
│   ├── types/order.ts                # TypeScript 資料型別定義
│   └── utils/serverConfig.ts         # 自動偵測 Web / Metro LAN IP / Tunnel 後端位址
└── backend/
    ├── main.py                       # Layer 2: FastAPI REST & WebSocket Room Hub
    ├── voice_engine.py               # Layer 3: Gemini 3.8 Live 雙向語音與意圖工具引擎
    ├── carbon_engine.py              # Layer 4: ESG 碳排、惜食優惠與綠色助推計算引擎
    ├── db.py                         # Layer 1: SQLite 初始化與 menu / shop_info / orders 操作
    ├── esg_metadata.py               # 24 道餐點的碳排基準、惜食折扣與標籤中繼資料
    ├── requirements.txt              # 後端 Python 套件清單
    ├── .env.example                  # Gemini API Key 與模型設定範本
    ├── test_e2e.py                   # 端對端測試腳本
    └── data/
        ├── menu.csv                  # 原始菜單資料（24 道菜）
        └── shop_info.csv             # 店家資訊（10 項主題）
```

---

### 🔌 API 與 WebSocket 介面一覽

<details>
<summary><b>點擊展開 REST API 端點與 WebSocket 事件清單</b></summary>

#### REST API (`backend/main.py`)
| 方法 | 路徑 | 說明 |
| :--- | :--- | :--- |
| `GET` | `/api/health` | 健康檢查，回傳狀態、設定模型與菜單數量 |
| `GET` | `/api/menu` | 取得完整 ESG 菜單與店家資訊 |
| `GET` | `/api/room/{session_id}` | 取得指定桌號房間狀態快照 |
| `GET` | `/api/orders` | 查詢所有訂單（可用 `?table_id=` 篩選） |
| `GET` | `/api/room/{session_id}/orders` | 查詢指定桌號寫入 SQLite `orders` 的歷史訂單 |
| `GET` | `/api/room/{session_id}/audio/{msg_id}.wav` | 取得 AI 語音 WAV 檔（支援 HTTP `Range` / `206 Partial Content`） |
| `POST` | `/api/room/{session_id}/cart` | 購物車操作（`add` / `set` / `remove` / `clear` / `checkout` 寫入 DB） |
| `POST` | `/api/room/{session_id}/voice` | 傳送文字 `transcript` 或音訊 `audio_base64` 給 Gemini 3.8 Live |
| `POST` | `/api/room/{session_id}/voice-audio` | Multipart 上傳錄音檔（`.webm` / `.m4a`）給 Gemini 3.8 Live |
| `POST` | `/api/room/{session_id}/chat/clear` | 清空房間對話紀錄與重置 Live Session |

#### WebSocket 事件 (`WS /ws/{session_id}?role=mobile|kiosk`)
- **Client → Server**：`ping`、`prewarm_live`、`interrupt_ai`、`listening_start`、`listening_stop`、`audio_pcm`、`audio_stream_end`、`stt_partial`、`voice_text`、`cart_action`、`navigate_page`
- **Server → Client**：`state_sync`、`clients_update`、`live_ready`、`listening_state`、`stt_partial`、`ai_partial`、`ai_audio_chunk`、`ai_audio_segment`、`ai_interrupted`、`highlight`、`cart_update`、`ai_reply`

#### Gemini Live Function Calling 工具 (`backend/voice_engine.py`)
`get_shop_info` · `get_price` · `search_menu_esg` · `highlight_items` · `add_to_cart` · `submit_order` · `transfer_to_human`

</details>

---

### 🚀 快速啟動指南

#### 1. 啟動後端（FastAPI + Gemini 3.8 Live）
1. 複製環境變數範本並填入你的 Google Gemini API Key：
   ```powershell
   cd backend
   copy .env.example .env
   # 編輯 .env 設定 API_KEY=你的_GEMINI_API_KEY
   ```
2. 安裝 Python 相依套件並啟動伺服器（綁定 `0.0.0.0` 讓同區網手機可連線）：
   ```powershell
   pip install -r requirements.txt
   python -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload
   ```

#### 2. 啟動前端（Expo）
```powershell
npm install
npx expo start -c
```
- **Web / Kiosk 大螢幕**：按 `w` 開啟瀏覽器，可切至 `/kiosk` 觀看即時鏡射畫面。
- **iOS / Android 實機**：使用 **Expo Go** 掃描終端機 QR Code（請確保手機與電腦在同一區網 Wi-Fi，且 Windows 網路設為私人網路或放行 `8000` / `8081` 連接埠）。

---
---

<a id="-english-version"></a>
## 🇺🇸 English Version

> 🌐 **Switch Language:** [繁體中文版 🇹🇼](#-繁體中文版)

**Wei-Restaurant** is an **ESG Sustainable Smart Voice Ordering System** powered by **Expo (React Native / iOS / Android / Web)**, **FastAPI + WebSocket**, **SQLite**, and **Google Gemini 3.8 Live** single-model bidirectional voice AI.
Mobile devices and Kiosk screens stay synchronized in milliseconds by Table / Session ID—updating carts, carbon footprint metrics, 20%-off surplus food deals, Green Nudge recommendations, and confirmed orders stored in SQLite (`orders` table).

### ✨ Key Features

- **🎙️ Single-Model Real-Time Voice Dialogue (Gemini 3.8 Live)**
  - Uses `google-genai` Live API over a persistent bidirectional WebSocket so one model handles live speech transcription (`input_audio_transcription`), tool calling, and native 24kHz audio + text replies (`output_audio_transcription`).
  - Integrates `OpenCC (s2twp)` to normalize both user and AI transcripts into **Taiwan Traditional Chinese**.
- **⚡ Low-Latency Streaming Pipeline**
  - **Background Pre-warm**: Entering the voice screen sends `prewarm_live` to establish the Gemini Live session before the user taps the mic.
  - **Preloaded Context Snapshot**: All 24 menu items and 10 shop info topics are preloaded into `system_instruction` to eliminate redundant lookup round-trips.
  - **Fast VAD & Chunked Playback**: Configured with `ThinkingLevel.MINIMAL` and `silence_duration_ms=450`. Web plays 120ms 24kHz PCM chunks via Web Audio API scheduling; iOS/Android stream WAV segments with `data:audio/wav;base64` and HTTP `206 Partial Content` Range support.
- **🌱 ESG Carbon Engine & Green Nudges**
  - Compares every cart item against its category carbon baseline (`baseline_carbon_g`), tracking CO₂e saved, surplus discount savings, and tiered ESG badges.
  - When a customer orders high-carbon dishes (e.g., Ribeye Steak), the AI gently suggests lower-carbon or 20%-off surplus alternatives while highlighting candidate cards on both phone and Kiosk.
- **🖥️ Mobile + Kiosk Real-Time Mirroring**
  - FastAPI WebSocket Pub/Sub rooms pair phones and Kiosks by table ID (`A1`, `A2`, `B1`, `VIP1`), syncing live transcripts, glowing semantic tag walls, enlarged dish spotlights, and the ESG dashboard.
- **🗄️ Dual Checkout Persistence to SQLite (`orders`)**
  - Both manual checkout in `CartModal` and voice checkout (`submit_order` tool when the user says *"點好了 / 結帳"*) persist the order into SQLite `orders` and return the real `order_id` and receipt number.

---

### 🏗️ 4-Layer System Architecture

```mermaid
flowchart LR
    subgraph Client["Frontend Client (Expo SDK 58 · iOS / Android / Web)"]
        Menu["📱 Menu Screen (index.tsx)\nFilters · Cart Bar · Top-Right Voice Button"]
        Voice["💬 AI Voice Chat (voice.tsx)\nTap-to-Speak · Quick Prompts · Chat Bubbles"]
        Kiosk["🖥️ Kiosk Mirror (kiosk.tsx)\nGlowing Tag Wall · Spotlight · ESG Meter"]
        Ctx["🔄 OrderSessionContext\nWS Pub/Sub · Streaming Player · Audio Upload"]
        Menu <--> Ctx
        Voice <--> Ctx
        Kiosk <--> Ctx
    end

    subgraph Backend["Backend Hub (FastAPI · Python)"]
        Hub["Layer 2: main.py\nREST API + WebSocket Room Hub\nHTTP Range 206 · Lifespan Cleanup"]
        Engine["Layer 3: voice_engine.py\nGemini 3.8 Live · OpenCC s2twp\nPyAV Decode · Function Calling"]
        Carbon["Layer 4: carbon_engine.py\nCarbon Baseline · Surplus Savings · Green Nudge"]
        DB["Layer 1: db.py + SQLite\nmenu (24) · shop_info (10) · orders"]
        Hub <--> Engine
        Hub --> Carbon
        Engine --> DB
        Carbon --> DB
        Hub --> DB
    end

    Gemini[("☁️ Google Gemini 3.8 Live API\nBidirectional Audio + Tools")]

    Ctx <-->|"HTTP REST + WebSocket (/ws/{session_id})"| Hub
    Engine <-->|"Live API WebSocket (16kHz PCM In / 24kHz PCM Out)"| Gemini
```

#### Cross-Platform Audio Capture & Playback Strategy

| Platform | Microphone Input | AI Audio Playback |
| :--- | :--- | :--- |
| **Web** | `AudioContext` 16kHz mono PCM live stream (with echo cancellation & AI-speaking echo gate) | Web Audio API (`AudioBufferSourceNode`) 120ms PCM seamless scheduler |
| **Android** | `expo-audio` `useAudioStream` 16kHz mono PCM live stream | `expo-audio` `useAudioPlaylist` segmented WAV queue |
| **iOS (Expo Go)** | `useAudioRecorder` mono AAC (preserving `.playAndRecord` + `.defaultToSpeaker`) uploaded as Base64 JSON | `data:audio/wav;base64` local-temp queue + `downloadFirst` / HTTP `206` Range |

---

### 📂 Project Structure

```text
my-app/
├── app.json                          # Expo config (iOS mic & local network permissions)
├── package.json                      # Expo SDK 58 / React Native 0.88 dependencies
├── README.md                         # Bilingual architecture documentation
├── src/
│   ├── app/
│   │   ├── _layout.tsx               # Root Stack & OrderSessionProvider
│   │   ├── index.tsx                 # Default Menu screen with clean bottom cart bar
│   │   ├── voice.tsx                 # AI Voice Chat screen (voice + text + sample prompts)
│   │   └── kiosk.tsx                 # Kiosk Mirroring Canvas
│   ├── components/
│   │   ├── SessionHeader.tsx         # Top header (Table pairing / 🎤 Voice / 🖥️ Kiosk)
│   │   ├── VoiceRecorderButton.tsx   # Cross-platform voice button & interrupt control
│   │   └── CartModal.tsx             # Synced cart modal & SQLite order receipt
│   ├── context/
│   │   └── OrderSessionContext.tsx   # WebSocket sync, audio streaming & API client
│   ├── data/fallbackMenu.ts          # Offline fallback menu & empty ESG summary
│   ├── types/order.ts                # TypeScript interfaces
│   └── utils/serverConfig.ts         # Auto-detects Web / Metro LAN IP / Tunnel backend URL
└── backend/
    ├── main.py                       # Layer 2: FastAPI REST & WebSocket Room Hub
    ├── voice_engine.py               # Layer 3: Gemini 3.8 Live dialogue & intent tools
    ├── carbon_engine.py              # Layer 4: ESG carbon, surplus & Green Nudge engine
    ├── db.py                         # Layer 1: SQLite schema & queries (menu/shop_info/orders)
    ├── esg_metadata.py               # ESG carbon baselines, surplus discounts & tags
    ├── requirements.txt              # Python dependencies
    ├── .env.example                  # Gemini API Key & model env template
    ├── test_e2e.py                   # End-to-end verification script
    └── data/
        ├── menu.csv                  # Base menu items (24 dishes)
        └── shop_info.csv             # Store information (10 topics)
```

---

### 🔌 API & WebSocket Reference

<details>
<summary><b>Expand REST API Endpoints & WebSocket Events</b></summary>

#### REST API (`backend/main.py`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check returning status, active Live model, and menu count |
| `GET` | `/api/menu` | Fetch full ESG-enriched menu and shop information |
| `GET` | `/api/room/{session_id}` | Fetch current room state snapshot for a table |
| `GET` | `/api/orders` | List all confirmed orders (optional `?table_id=` filter) |
| `GET` | `/api/room/{session_id}/orders` | List SQLite `orders` for a specific table |
| `GET` | `/api/room/{session_id}/audio/{msg_id}.wav` | Stream/download AI WAV clip (supports HTTP `Range` / `206 Partial Content`) |
| `POST` | `/api/room/{session_id}/cart` | Cart actions (`add` / `set` / `remove` / `clear` / `checkout` to SQLite) |
| `POST` | `/api/room/{session_id}/voice` | Send text `transcript` or `audio_base64` to Gemini 3.8 Live |
| `POST` | `/api/room/{session_id}/voice-audio` | Multipart audio file upload (`.webm` / `.m4a`) to Gemini 3.8 Live |
| `POST` | `/api/room/{session_id}/chat/clear` | Clear chat history and reset the room's Live session |

#### WebSocket Events (`WS /ws/{session_id}?role=mobile|kiosk`)
- **Client → Server**: `ping`, `prewarm_live`, `interrupt_ai`, `listening_start`, `listening_stop`, `audio_pcm`, `audio_stream_end`, `stt_partial`, `voice_text`, `cart_action`, `navigate_page`
- **Server → Client**: `state_sync`, `clients_update`, `live_ready`, `listening_state`, `stt_partial`, `ai_partial`, `ai_audio_chunk`, `ai_audio_segment`, `ai_interrupted`, `highlight`, `cart_update`, `ai_reply`

#### Gemini Live Function Calling Tools (`backend/voice_engine.py`)
`get_shop_info` · `get_price` · `search_menu_esg` · `highlight_items` · `add_to_cart` · `submit_order` · `transfer_to_human`

</details>

---

### 🚀 Getting Started

#### 1. Start the Backend (FastAPI + Gemini 3.8 Live)
1. Copy the environment template and set your Google Gemini API key:
   ```powershell
   cd backend
   copy .env.example .env
   # Edit .env and set API_KEY=your_gemini_api_key_here
   ```
2. Install Python dependencies and run Uvicorn bound to `0.0.0.0` so LAN phones can connect:
   ```powershell
   pip install -r requirements.txt
   python -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload
   ```

#### 2. Start the Frontend (Expo)
```powershell
npm install
npx expo start -c
```
- **Web / Kiosk**: Press `w` to open in your browser and navigate to `/kiosk` for the live mirroring canvas.
- **iOS / Android**: Scan the QR code with **Expo Go** (ensure your phone and PC are on the same Wi-Fi subnet and ports `8000` / `8081` are allowed through the Windows firewall).
