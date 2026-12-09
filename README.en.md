<div align="center">

# 🌿 Wei-Restaurant — AI Sustainable Voice Ordering & Kiosk Mirroring System

**🌐 Language / 語言切換：**
[**🇹🇼 繁體中文**](./README.md) &nbsp;|&nbsp; **🇺🇸 English**

</div>

---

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

### 🎧 Cross-Platform Audio Capture & Playback Strategy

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
├── README.md                         # Project documentation (Traditional Chinese)
├── README.en.md                      # Project documentation (English)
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