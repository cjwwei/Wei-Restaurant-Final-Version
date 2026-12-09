<div align="center">

# 🌿 Wei-Restaurant — AI 永續智慧語音點餐系統
### Wei-Restaurant — AI Sustainable Voice Ordering & Kiosk Mirroring System

**🌐 語言切換 / Language：**
**🇹🇼 繁體中文** &nbsp;|&nbsp; [**🇺🇸 English**](./README.en.md)

</div>

---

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

### 🎧 跨平台語音收音與播放策略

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
├── README.md                         # 專案說明文件（繁體中文）
├── README.en.md                      # 專案說明文件（English）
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
| `POST` | `/api/room/{session_id}/cart` | 購物車操作（