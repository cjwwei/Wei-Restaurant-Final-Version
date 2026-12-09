"""Layer 3: Single-Model Voice Dialogue & Intent Engine powered by Gemini 3.8 Live (`gemini-3.8-live`).

One model handles everything over a persistent bidirectional Live API WebSocket:
- Real-time input audio transcription (`input_audio_transcription`)
- Natural native human audio response (`AUDIO` 24kHz PCM -> WAV) + `output_audio_transcription`
- Live Function Calling against SQLite menu, shop info, cart, and ESG Carbon Engine
"""

from __future__ import annotations
from opencc import OpenCC
import asyncio
import io
import os
import re
import wave
from pathlib import Path
from typing import Any, Awaitable, Callable

import av
from dotenv import load_dotenv
from google import genai
from google.genai import types

from db import (
    get_all_menu,
    get_all_shop_info,
    get_menu_item,
    get_price,
    get_shop_info,
    get_shop_topics,
    search_menu_esg,
)

load_dotenv(Path(__file__).resolve().parent / ".env")

_s2tw = OpenCC("s2twp")
DEFAULT_LIVE_MODEL = "gemini-3.8-live"

# Real-time streaming keyword -> glowing UI tags
KEYWORD_TAG_MAP: list[tuple[list[str], list[str]]] = [
    (["牛排", "肋眼", "牛肉", "排餐", "肉"], ["主廚排餐", "牛肉"]),
    (["雞", "烤半雞", "凱薩"], ["高蛋白", "無牛肉"]),
    (["鮭魚", "海鮮", "干貝", "魷魚", "蛤蜊", "魚", "蝦"], ["海味鮮選", "海鮮"]),
    (["素", "蔬", "菜", "菇", "松露", "植物", "不吃肉"], ["植蔬飲食", "低碳減排", "無牛肉"]),
    (["低碳", "減碳", "環保", "永續", "綠色", "健康", "輕食", "esg"], ["低碳減排", "綠色推薦"]),
    (["惜食", "打折", "優惠", "特價", "搶救", "剩食", "八折", "8折"], ["惜食搶救", "8折優惠"]),
    (["麵", "義大利麵", "燉飯"], ["義式麵飯"]),
    (["湯", "濃湯", "洋蔥湯", "蘑菇湯"], ["暖心湯品"]),
    (["飲料", "喝", "茶", "咖啡", "美式", "檸檬", "柳橙", "紅酒", "啤酒", "酒"], ["特調飲品"]),
    (["甜點", "蛋糕", "提拉米蘇", "布蕾", "焦糖"], ["手作甜點"]),
    (["薯條", "沙拉", "麵包", "開胃", "雞翅"], ["分享開胃", "輕食沙拉"]),
]

SYSTEM_PROMPT_HEADER = """
你是 Wei-Restaurant（大學路店）的 AI 永續語音點餐店員，使用自然親切的台灣繁體中文與顧客即時口語對話，並結合「綠色助推 (Green Nudge)」ESG 減碳引導。

極速對話與工具規則（非常重要）：
1. 全程使用台灣繁體中文自然口語，每次回覆精簡在 1～2 句內（不超過 45 字），語氣親切輕快，讓即時語音對答零拖泥帶水。貨幣為新台幣（NT$）。
2. 下方已完整載入本店最新 SQLite 菜單（含 #item_id、價格、惜食 8 折、碳排克數、供應狀態、過敏原）與店家資訊，請直接依據下方資料秒答，不要先呼叫查詢工具拖慢速度：
   - 顧客問店家資訊（營業時間、付款、地址、停車、套餐、學生折扣）-> 直接秒答，不需呼叫工具！
   - 顧客問推薦、低碳、蔬食、惜食優惠或價格比較 -> 直接從下方菜單挑選並呼叫一次 highlight_items(item_ids=[...]) 點亮畫面，同時口頭簡短推薦（不需先呼叫 search_menu_esg 或 get_price）。
   - 顧客明確點餐（如「我要一份…」「再加一杯…」）-> 直接用下方對應的 #item_id 呼叫 add_to_cart(item_id, quantity)！add_to_cart 會自動點亮該餐點，無須再重複呼叫 highlight_items（除非你要額外點亮另一道低碳替代品）。
3. 綠色助推原則：若顧客點高碳排主餐（如 #101 爐烤肋眼牛排 3850g），先幫他點餐或報價，並用一句話溫柔推薦低碳或惜食 8 折選擇；若點低碳或惜食餐點，簡短讚美減碳或省錢成果。
4. 當顧客表示點完餐、要送出訂單或結帳（如「點好了」「就這樣」「幫我送出訂單」「結帳」）-> 呼叫 submit_order 將購物車寫入訂單資料庫，並告知單號與總金額。
5. 若遇客訴、訂位或找經理 -> 禮貌說明或呼叫 transfer_to_human。
""".strip()


def build_live_system_prompt() -> str:
    """Build low-latency system prompt with preloaded SQLite menu & shop info to avoid extra tool round-trips."""
    menu_lines: list[str] = []
    for m in get_all_menu():
        price_str = (
            f"NT${m['final_price']}(惜食8折,原價{m['price']})"
            if m["is_surplus"]
            else f"NT${m['final_price']}"
        )
        avail_str = "" if m["available"] else " [今日售完]"
        allergen_str = f" 過敏原:{m['allergens']}" if m["allergens"] and m["allergens"] != "無" else ""
        tags_str = ",".join(m["tags"][:3])
        menu_lines.append(
            f"#{m['item_id']} {m['name_zh']}({m['category_zh']}) | {price_str} | 碳排{m['carbon_g']}g(基準{m['baseline_carbon_g']}g){avail_str}{allergen_str} | 標籤:{tags_str}"
        )

    shop_lines = [f"- {s['topic']}: {s['content']}" for s in get_all_shop_info()]
    return (
        f"{SYSTEM_PROMPT_HEADER}\n\n"
        f"【即時菜單快照（直接用 #編號 呼叫 add_to_cart / highlight_items）】\n"
        + "\n".join(menu_lines)
        + "\n\n【店家資訊快照（直接秒答）】\n"
        + "\n".join(shop_lines)
    )


def get_gemini_api_key() -> str:
    """Read Gemini API key from backend/.env (supports GEMINI_API_KEY, GOOGLE_API_KEY, or API_KEY)."""
    load_dotenv(Path(__file__).resolve().parent / ".env", override=True)
    for var in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "API_KEY"):
        val = os.getenv(var, "").strip()
        if val and val.lower() not in ("none", "your_gemini_api_key_here"):
            return val
    return ""


def get_live_model() -> str:
    """Return configured Gemini Live model (defaults to gemini-3.8-live)."""
    env_val = os.getenv("GEMINI_LIVE_MODEL", "").strip()
    if env_val:
        return env_val
    return DEFAULT_LIVE_MODEL


def extract_live_tags(partial_text: str) -> dict[str, Any]:
    """Match incoming transcript words to glowing UI tags and candidate item IDs."""
    text = (partial_text or "").strip().lower()
    if not text:
        return {"tags": [], "item_ids": []}

    matched_tags: list[str] = []
    for keywords, tags in KEYWORD_TAG_MAP:
        if any(kw in text for kw in keywords):
            for t in tags:
                if t not in matched_tags:
                    matched_tags.append(t)

    matched_items: list[int] = []
    for item in get_all_menu():
        zh_short = re.sub(r"（.*?）", "", item["name_zh"]).lower()
        en_words = [w for w in item["name"].lower().split() if len(w) >= 4]
        if (
            item["name_zh"].lower() in text
            or (len(zh_short) >= 2 and zh_short in text)
            or any(w in text for w in en_words)
        ):
            matched_items.append(item["item_id"])
            for t in item["tags"][:2]:
                if t not in matched_tags:
                    matched_tags.append(t)

    return {"tags": matched_tags[:6], "item_ids": matched_items[:6]}


def decode_audio_to_pcm16k(audio_bytes: bytes) -> bytes:
    """Decode any uploaded audio file (.m4a, .webm, .wav, .mp3, .ogg) into 16kHz 16-bit mono PCM."""
    if not audio_bytes:
        return b""
    container = av.open(io.BytesIO(audio_bytes))
    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    pcm_chunks: list[bytes] = []
    try:
        for frame in container.decode(audio=0):
            resampled_frames = resampler.resample(frame)
            if not isinstance(resampled_frames, list):
                resampled_frames = [resampled_frames]
            for rf in resampled_frames:
                if rf is not None:
                    pcm_chunks.append(bytes(rf.planes[0]))
        flushed = resampler.resample(None)
        if flushed:
            if not isinstance(flushed, list):
                flushed = [flushed]
            for rf in flushed:
                if rf is not None:
                    pcm_chunks.append(bytes(rf.planes[0]))
    finally:
        container.close()
    return b"".join(pcm_chunks)


def pcm24k_to_wav_bytes(pcm_bytes: bytes, sample_rate: int = 24000) -> bytes:
    """Wrap Gemini 3.8 Live 24kHz 16-bit mono PCM output into a playable WAV file."""
    if not pcm_bytes:
        return b""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)  # 16-bit PCM
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def _build_live_tools() -> list[types.Tool]:
    """Build SQLite & UI FunctionDeclarations for Gemini 3.8 Live."""
    topics = get_shop_topics()
    declarations = [
        types.FunctionDeclaration(
            name="get_shop_info",
            description="查詢 Wei-Restaurant 店家資訊（營業時間、午晚餐時段、最後點餐、地址、電話、付款方式、套餐優惠、學生折扣、外送、停車）。",
            behavior=types.Behavior.BLOCKING,
            parameters_json_schema={
                "type": "object",
                "properties": {"topic": {"type": "string", "enum": topics}},
                "required": ["topic"],
            },
        ),
        types.FunctionDeclaration(
            name="get_price",
            description="查詢特定餐點價格、今日是否供應、惜食折扣與碳排克數。",
            behavior=types.Behavior.BLOCKING,
            parameters_json_schema={
                "type": "object",
                "properties": {"item_name": {"type": "string"}},
                "required": ["item_name"],
            },
        ),
        types.FunctionDeclaration(
            name="search_menu_esg",
            description="依關鍵字、標籤（低碳減排/惜食搶救/植蔬飲食/海味鮮選/無牛肉）、分類（main/appetizer/side/soup/drink/dessert）、碳排上限或排除過敏原搜尋菜單。",
            behavior=types.Behavior.BLOCKING,
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "tag": {"type": "string"},
                    "category": {"type": "string"},
                    "max_carbon_g": {"type": "integer"},
                    "only_surplus": {"type": "boolean"},
                    "exclude_allergen": {"type": "string"},
                },
            },
        ),
        types.FunctionDeclaration(
            name="highlight_items",
            description="在手機第二頁與大螢幕 Kiosk 同步放大發光顯示推薦或候選餐點卡片與標籤。",
            behavior=types.Behavior.BLOCKING,
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "item_ids": {"type": "array", "items": {"type": "integer"}},
                    "tags": {"type": "array", "items": {"type": "string"}},
                    "reason": {"type": "string"},
                },
                "required": ["item_ids"],
            },
        ),
        types.FunctionDeclaration(
            name="add_to_cart",
            description="將顧客明確要求點購的餐點加入同步購物車，並自動計算減碳與惜食折扣。",
            behavior=types.Behavior.BLOCKING,
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "item_id": {"type": "integer"},
                    "quantity": {"type": "integer"},
                },
                "required": ["item_id", "quantity"],
            },
        ),
        types.FunctionDeclaration(
            name="submit_order",
            description="當顧客表示點完餐、要送出訂單或結帳時（如「點好了」「就這樣」「幫我送出訂單」「幫我結帳」），將目前購物車正式送出並寫入 SQLite orders 訂單資料表。",
            behavior=types.Behavior.BLOCKING,
            parameters_json_schema={"type": "object", "properties": {}},
        ),
        types.FunctionDeclaration(
            name="transfer_to_human",
            description="客訴、訂位、找經理或無法由工具回答的店家問題。",
            behavior=types.Behavior.BLOCKING,
            parameters_json_schema={"type": "object", "properties": {}},
        ),
    ]
    return [types.Tool(function_declarations=declarations)]


def execute_restaurant_tool(
    fn: str,
    args: dict[str, Any],
) -> tuple[Any, list[int], list[str], list[dict[str, Any]]]:
    """Execute one restaurant tool and return (result, highlighted_ids, highlighted_tags, cart_mutations)."""
    h_ids: list[int] = []
    h_tags: list[str] = []
    mutations: list[dict[str, Any]] = []

    if fn == "get_shop_info":
        return get_shop_info(str(args.get("topic", "hours"))), h_ids, h_tags, mutations

    if fn == "get_price":
        res = get_price(str(args.get("item_name", "")))
        if res.get("found"):
            h_ids = [it["item_id"] for it in res["items"][:4]]
        return res, h_ids, h_tags, mutations

    if fn == "search_menu_esg":
        res = search_menu_esg(
            query=args.get("query"),
            tag=args.get("tag"),
            category=args.get("category"),
            max_carbon_g=args.get("max_carbon_g"),
            only_surplus=bool(args.get("only_surplus", False)),
            exclude_allergen=args.get("exclude_allergen"),
        )
        compact = [
            {
                "item_id": it["item_id"],
                "name_zh": it["name_zh"],
                "category_zh": it["category_zh"],
                "price": it["price"],
                "final_price": it["final_price"],
                "carbon_g": it["carbon_g"],
                "baseline_carbon_g": it["baseline_carbon_g"],
                "is_surplus": it["is_surplus"],
                "allergens": it["allergens"],
                "tags": it["tags"],
            }
            for it in res["items"][:8]
        ]
        h_ids = [it["item_id"] for it in compact[:4]]
        return {"count": res["count"], "items": compact}, h_ids, h_tags, mutations

    if fn == "highlight_items":
        for iid in args.get("item_ids", []):
            val = int(iid)
            if val not in h_ids:
                h_ids.append(val)
        for tg in args.get("tags", []):
            if tg and str(tg) not in h_tags:
                h_tags.append(str(tg))
        return {"ok": True, "highlighted_item_ids": h_ids}, h_ids, h_tags, mutations

    if fn == "add_to_cart":
        iid = int(args["item_id"])
        qty = max(1, int(args.get("quantity", 1)))
        item = get_menu_item(iid)
        if item and item["available"]:
            mutations.append({"action": "add", "item_id": iid, "quantity": qty})
            h_ids.append(iid)
            return (
                {
                    "ok": True,
                    "added": item["name_zh"],
                    "quantity": qty,
                    "unit_final_price": item["final_price"],
                    "carbon_g": item["carbon_g"],
                    "is_surplus": item["is_surplus"],
                },
                h_ids,
                h_tags,
                mutations,
            )
        return {"ok": False, "note": "此餐點目前售完或不在菜單上"}, h_ids, h_tags, mutations

    if fn == "submit_order":
        mutations.append({"action": "checkout", "item_id": None, "quantity": 1})
        return {"ok": True, "pending_checkout": True}, h_ids, h_tags, mutations

    if fn == "transfer_to_human":
        return {"message": "請撥打門市專線 07-123-4567（每日 10:30-21:00）"}, h_ids, ["專人協助"], mutations

    return {"error": f"Unknown tool: {fn}"}, h_ids, h_tags, mutations


class GeminiLiveRoomSession:
    """Manages one persistent `gemini-3.8-live` WebSocket session for a restaurant room."""

    def __init__(
        self,
        session_id: str,
        on_user_partial: Callable[[str, list[str], list[int]], Awaitable[None]],
        on_ai_partial: Callable[[str], Awaitable[None]],
        on_tool_update: Callable[[list[int], list[str], list[dict[str, Any]], dict[str, Any]], Awaitable[dict[str, Any] | None]],
        on_turn_complete: Callable[[dict[str, Any]], Awaitable[None]],
        on_error: Callable[[str], Awaitable[None]],
        on_ai_audio_chunk: Callable[[bytes], Awaitable[None]] | None = None,
        on_interrupted: Callable[[], Awaitable[None]] | None = None,
        on_disconnected: Callable[[], Awaitable[None]] | None = None,
    ) -> None:
        self.session_id = session_id
        self.on_user_partial = on_user_partial
        self.on_ai_partial = on_ai_partial
        self.on_tool_update = on_tool_update
        self.on_turn_complete = on_turn_complete
        self.on_error = on_error
        self.on_ai_audio_chunk = on_ai_audio_chunk
        self.on_interrupted = on_interrupted
        self.on_disconnected = on_disconnected

        self._session: Any = None
        self._runner_task: asyncio.Task[None] | None = None
        self._ready_event = asyncio.Event()
        self._connect_lock = asyncio.Lock()
        self._pending_turn_future: asyncio.Future[dict[str, Any]] | None = None

        # Current turn accumulators
        self._cur_user_raw_text: str = ""
        self._cur_user_text: str = ""
        self._cur_ai_raw_text: str = ""
        self._cur_ai_text: str = ""
        self._cur_ai_pcm = bytearray()
        self._cur_stream_pcm_buf = bytearray()
        self._cur_highlighted_ids: list[int] = []
        self._cur_highlighted_tags: list[str] = []
        self._cur_tool_trace: list[dict[str, Any]] = []
        self._explicit_text_input: str | None = None
        self._connect_error: str | None = None

    @property
    def is_connected(self) -> bool:
        return self._session is not None and self._runner_task is not None and not self._runner_task.done()

    def _reset_turn_buffers(self) -> None:
        self._cur_user_raw_text = ""
        self._cur_user_text = ""
        self._cur_ai_raw_text = ""
        self._cur_ai_text = ""
        self._cur_ai_pcm = bytearray()
        self._cur_stream_pcm_buf = bytearray()
        self._cur_highlighted_ids = []
        self._cur_highlighted_tags = []
        self._cur_tool_trace = []
        self._explicit_text_input = None

    async def ensure_connected(self) -> None:
        async with self._connect_lock:
            if self._session is not None and self._runner_task is not None and not self._runner_task.done():
                return

            api_key = get_gemini_api_key()
            if not api_key:
                raise RuntimeError("尚未在 backend/.env 設定 Google Gemini API Key（API_KEY 或 GEMINI_API_KEY）。")

            self._ready_event.clear()
            self._connect_error = None
            self._runner_task = asyncio.create_task(self._run_loop(api_key))
            await asyncio.wait_for(self._ready_event.wait(), timeout=15.0)
            if self._connect_error:
                raise RuntimeError(self._connect_error)

    def _make_live_config(self, model: str, fast_mode: bool = True) -> types.LiveConnectConfig:
        thinking_cfg: types.ThinkingConfig | None = None
        realtime_cfg: types.RealtimeInputConfig | None = None
        if fast_mode:
            if "3." in model:
                thinking_cfg = types.ThinkingConfig(thinking_level=types.ThinkingLevel.MINIMAL)
            elif "2.5" in model:
                thinking_cfg = types.ThinkingConfig(thinking_budget=0)
            realtime_cfg = types.RealtimeInputConfig(
                automatic_activity_detection=types.AutomaticActivityDetection(
                    start_of_speech_sensitivity=types.StartSensitivity.START_SENSITIVITY_HIGH,
                    end_of_speech_sensitivity=types.EndSensitivity.END_SENSITIVITY_HIGH,
                    prefix_padding_ms=40,
                    silence_duration_ms=450,
                )
            )

        return types.LiveConnectConfig(
            response_modalities=[types.Modality.AUDIO],
            system_instruction=types.Content(parts=[types.Part(text=build_live_system_prompt())]),
            tools=_build_live_tools(),
            thinking_config=thinking_cfg,
            realtime_input_config=realtime_cfg,
            input_audio_transcription=types.AudioTranscriptionConfig(),
            output_audio_transcription=types.AudioTranscriptionConfig(),
            context_window_compression=types.ContextWindowCompressionConfig(
                sliding_window=types.SlidingWindow()
            ),
        )

    async def _run_loop(self, api_key: str) -> None:
        model = get_live_model()
        client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})

        for fast_mode in (True, False):
            config = self._make_live_config(model, fast_mode=fast_mode)
            received_any_server_msg = False
            try:
                async with client.aio.live.connect(model=model, config=config) as session:
                    self._session = session
                    self._ready_event.set()
                    print(f"[Gemini Live] Room {self.session_id} connected to {model} (fast_mode={fast_mode})")

                    while True:
                        turn_had_msg = False
                        async for message in session.receive():
                            turn_had_msg = True
                            received_any_server_msg = True
                            await self._handle_server_message(session, message)
                        if not turn_had_msg:
                            break
                return
            except asyncio.CancelledError:
                return
            except Exception as exc:
                if fast_mode and not received_any_server_msg:
                    print(f"[Gemini Live] Retrying {model} with standard config after error: {exc}")
                    self._session = None
                    continue
                exc_lower = str(exc).lower()
                if ("inactivity" in exc_lower or "1000" in exc_lower) and (
                    self._pending_turn_future is None or self._pending_turn_future.done()
                ):
                    print(f"[Gemini Live] Room {self.session_id} idle closed ({exc}); will auto-reconnect on next turn")
                    self._ready_event.set()
                    if self.on_disconnected is not None:
                        await self.on_disconnected()
                    return
                err_msg = f"Gemini Live 連線中斷（{model}）：{exc}"
                print(f"[Gemini Live] Room {self.session_id} error: {exc}")
                self._connect_error = err_msg
                self._ready_event.set()
                if self._pending_turn_future and not self._pending_turn_future.done():
                    self._pending_turn_future.set_exception(RuntimeError(err_msg))
                await self.on_error(err_msg)
                return
            finally:
                self._session = None
                print(f"[Gemini Live] Room {self.session_id} disconnected")

    async def _handle_server_message(self, session: Any, message: Any) -> None:
        # 1. Tool calls from Gemini 3.8 Live
        tool_call = getattr(message, "tool_call", None)
        if tool_call and getattr(tool_call, "function_calls", None):
            responses: list[types.FunctionResponse] = []
            for call in tool_call.function_calls:
                fn_name = call.name
                fn_args = dict(call.args or {})
                result, h_ids, h_tags, mutations = execute_restaurant_tool(fn_name, fn_args)
                for iid in h_ids:
                    if iid not in self._cur_highlighted_ids:
                        self._cur_highlighted_ids.append(iid)
                for tg in h_tags:
                    if tg not in self._cur_highlighted_tags:
                        self._cur_highlighted_tags.append(tg)

                trace_entry = {"tool": fn_name, "arguments": fn_args, "result": result}
                override_result = await self.on_tool_update(h_ids, h_tags, mutations, trace_entry)
                if override_result is not None:
                    result = override_result
                    trace_entry["result"] = result
                self._cur_tool_trace.append(trace_entry)

                responses.append(
                    types.FunctionResponse(
                        id=call.id,
                        name=fn_name,
                        response={"result": result},
                    )
                )

            if responses:
                await session.send_tool_response(function_responses=responses)

        # 2. Server content (audio chunks, input/output transcriptions, interruption, turn_complete)
        content = getattr(message, "server_content", None)
        if not content:
            return

        if getattr(content, "interrupted", False):
            self._cur_ai_pcm = bytearray()
            self._cur_stream_pcm_buf = bytearray()
            if self.on_interrupted is not None:
                await self.on_interrupted()
            return

        # User speech transcript (streaming in real time!)
        in_tr = getattr(content, "input_transcription", None)
        if in_tr and getattr(in_tr, "text", None):
            if not self._cur_user_text:
                self._cur_user_raw_text = ""
            self._cur_user_raw_text += in_tr.text
            self._cur_user_text = _s2tw.convert(self._cur_user_raw_text)

            live = extract_live_tags(self._cur_user_text)
            for tg in live["tags"]:
                if tg not in self._cur_highlighted_tags:
                    self._cur_highlighted_tags.append(tg)
            await self.on_user_partial(
                self._cur_user_text.strip(),
                list(self._cur_highlighted_tags),
                live["item_ids"],
            )

        # AI native audio chunks (24kHz PCM) — stream immediately for low-latency playback!
        model_turn = getattr(content, "model_turn", None)
        if model_turn and getattr(model_turn, "parts", None):
            for part in model_turn.parts:
                inline = getattr(part, "inline_data", None)
                if inline and getattr(inline, "data", None):
                    self._cur_ai_pcm.extend(inline.data)
                    if self.on_ai_audio_chunk is not None:
                        self._cur_stream_pcm_buf.extend(inline.data)
                        # Flush ~120ms (5760 bytes at 24kHz 16-bit mono) chunks immediately
                        if len(self._cur_stream_pcm_buf) >= 5760:
                            even_len = len(self._cur_stream_pcm_buf) & ~1
                            if even_len > 0:
                                chunk = bytes(self._cur_stream_pcm_buf[:even_len])
                                del self._cur_stream_pcm_buf[:even_len]
                                await self.on_ai_audio_chunk(chunk)

        # AI spoken transcript (streaming in real time!)
        out_tr = getattr(content, "output_transcription", None)
        if out_tr and getattr(out_tr, "text", None):
            self._cur_ai_raw_text += out_tr.text
            self._cur_ai_text = _s2tw.convert(self._cur_ai_raw_text)
            await self.on_ai_partial(self._cur_ai_text.strip())

        # Turn finished -> flush remaining streaming audio & emit finalized bubbles + replay WAV
        if getattr(content, "turn_complete", False):
            if self.on_ai_audio_chunk is not None and len(self._cur_stream_pcm_buf) >= 2:
                even_len = len(self._cur_stream_pcm_buf) & ~1
                rem_chunk = bytes(self._cur_stream_pcm_buf[:even_len])
                self._cur_stream_pcm_buf.clear()
                await self.on_ai_audio_chunk(rem_chunk)

            user_text = (self._cur_user_text or self._explicit_text_input or "").strip()
            ai_text = self._cur_ai_text.strip()
            wav_bytes = pcm24k_to_wav_bytes(bytes(self._cur_ai_pcm), sample_rate=24000)

            # Ignore empty turn_complete pings that contain neither text nor audio
            if not user_text and not ai_text and not wav_bytes:
                return

            if not self._cur_highlighted_ids and user_text:
                self._cur_highlighted_ids = extract_live_tags(user_text)["item_ids"]

            nudge_tip = ""
            submitted_trace = next(
                (
                    t
                    for t in self._cur_tool_trace
                    if t["tool"] == "submit_order"
                    and isinstance(t.get("result"), dict)
                    and t["result"].get("ok")
                ),
                None,
            )
            if submitted_trace:
                order_no = submitted_trace["result"].get("order_no", "")
                order_id = submitted_trace["result"].get("order_id", "")
                nudge_tip = f"已透過語音送出訂單 {order_no}（資料庫編號 #{order_id}）！"
            elif any(t["tool"] == "add_to_cart" for t in self._cur_tool_trace):
                nudge_tip = "已透過 Gemini 3.8 Live 自動加入購物車並計算減碳量！"
            elif self._cur_highlighted_ids:
                nudge_tip = "Gemini 3.8 Live 已亮起推薦餐點，點擊即可同步加購"

            turn_result = {
                "transcript": user_text,
                "reply_text": ai_text or "（語音回覆已送出，請點擊播放聆聽）",
                "wav_bytes": wav_bytes,
                "highlighted_item_ids": list(self._cur_highlighted_ids),
                "highlighted_tags": list(self._cur_highlighted_tags)[:6],
                "tool_trace": list(self._cur_tool_trace),
                "nudge_tip": nudge_tip,
                "model_used": f"google:{get_live_model()}",
            }
            self._reset_turn_buffers()

            await self.on_turn_complete(turn_result)
            if self._pending_turn_future and not self._pending_turn_future.done():
                self._pending_turn_future.set_result(turn_result)

    async def send_live_pcm_chunk(self, pcm_16k_bytes: bytes) -> None:
        """Stream real-time 16kHz 16-bit mono PCM chunks directly into Gemini 3.8 Live."""
        if not pcm_16k_bytes:
            return
        await self.ensure_connected()
        await self._session.send_realtime_input(
            audio=types.Blob(data=pcm_16k_bytes, mime_type="audio/pcm;rate=16000")
        )

    async def end_live_audio_stream(self) -> None:
        """Signal end-of-speech (Hybrid VAD) for immediate turn response."""
        if self._session is None:
            return
        await self._session.send_realtime_input(audio_stream_end=True)

    async def send_audio_file_and_wait(self, audio_bytes: bytes, fallback_text: str = "") -> dict[str, Any]:
        """Decode an uploaded .m4a/.webm audio file to 16kHz PCM, feed to Gemini 3.8 Live, and wait for reply."""
        await self.ensure_connected()
        pcm_16k = await asyncio.to_thread(decode_audio_to_pcm16k, audio_bytes)
        if not pcm_16k:
            if fallback_text.strip():
                return await self.send_text_and_wait(fallback_text.strip())
            raise RuntimeError("無法解碼錄音檔或音訊為空，請再說一次。")

        self._reset_turn_buffers()
        if fallback_text.strip():
            self._explicit_text_input = fallback_text.strip()

        loop = asyncio.get_running_loop()
        self._pending_turn_future = loop.create_future()

        # Feed large 1s PCM frames (32000 bytes) without artificial sleep delay
        chunk_size = 32000
        for i in range(0, len(pcm_16k), chunk_size):
            await self._session.send_realtime_input(
                audio=types.Blob(data=pcm_16k[i : i + chunk_size], mime_type="audio/pcm;rate=16000")
            )
        await self._session.send_realtime_input(audio_stream_end=True)

        return await asyncio.wait_for(self._pending_turn_future, timeout=45.0)

    async def send_text_and_wait(self, text: str) -> dict[str, Any]:
        """Send a text message into the persistent Gemini 3.8 Live session and wait for audio+text reply."""
        await self.ensure_connected()
        self._reset_turn_buffers()
        self._explicit_text_input = text.strip()

        live = extract_live_tags(text)
        self._cur_highlighted_tags = list(live["tags"])
        await self.on_user_partial(text.strip(), live["tags"], live["item_ids"])

        loop = asyncio.get_running_loop()
        self._pending_turn_future = loop.create_future()
        await self._session.send_realtime_input(text=text.strip())
        return await asyncio.wait_for(self._pending_turn_future, timeout=45.0)

    async def close(self) -> None:
        if self._runner_task and not self._runner_task.done():
            self._runner_task.cancel()
            try:
                await self._runner_task
            except Exception:
                pass
        self._session = None
        self._runner_task = None
        self._reset_turn_buffers()
