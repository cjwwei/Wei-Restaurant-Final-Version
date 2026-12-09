"""Layer 2: FastAPI + WebSocket Bidirectional Event Broadcast Hub powered by Gemini 3.8 Live."""

from __future__ import annotations

import asyncio
import base64
from contextlib import asynccontextmanager
import time
import uuid
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from carbon_engine import compute_cart_esg
from db import create_order, get_all_menu, get_all_shop_info, get_menu_map, get_orders
from voice_engine import (
    GeminiLiveRoomSession,
    extract_live_tags,
    get_live_model,
    pcm24k_to_wav_bytes,
)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    # Cleanly close all active Gemini Live sessions and WebSockets on reload/shutdown
    for room in list(manager.rooms.values()):
        if room.live_session is not None:
            try:
                await asyncio.wait_for(room.live_session.close(), timeout=2.0)
            except Exception:
                pass
            room.live_session = None
    for sid, conns in list(manager.connections.items()):
        for ws, _ in list(conns):
            try:
                await ws.close()
            except Exception:
                pass
        manager.connections.pop(sid, None)


app = FastAPI(
    title="Wei-Restaurant ESG Voice Ordering Hub (Gemini 3.8 Live)",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RoomState:
    def __init__(self, session_id: str) -> None:
        self.session_id = session_id
        self.cart: dict[int, int] = {}
        self.highlighted_item_ids: list[int] = []
        self.highlighted_tags: list[str] = []
        self.partial_transcript: str = ""
        self.partial_ai_reply: str = ""
        self.last_transcript: str = ""
        self.last_ai_reply: str = ""
        self.nudge_tip: str = ""
        self.tool_trace: list[dict[str, Any]] = []
        self.chat_messages: list[dict[str, Any]] = []
        self.audio_clips: dict[str, bytes] = {}
        self.native_seg_buf = bytearray()
        self.native_seg_idx: int = 0
        self.live_session: GeminiLiveRoomSession | None = None
        self.is_listening: bool = False
        self.active_page: str = "menu"
        self.last_order_receipt: dict[str, Any] | None = None
        self.last_turn_payload: dict[str, Any] | None = None

    def store_audio_clip(self, msg_id: str, wav_bytes: bytes) -> str | None:
        if not wav_bytes:
            return None
        self.audio_clips[msg_id] = wav_bytes
        # Keep the latest 60 WAV clips/segments in memory
        while len(self.audio_clips) > 60:
            oldest = next(iter(self.audio_clips))
            self.audio_clips.pop(oldest, None)
        return f"/api/room/{self.session_id}/audio/{msg_id}.wav"

    def snapshot(self, client_counts: dict[str, int]) -> dict[str, Any]:
        return {
            "session_id": self.session_id,
            "cart": {str(k): v for k, v in self.cart.items()},
            "carbon_summary": compute_cart_esg(self.cart),
            "highlighted_item_ids": self.highlighted_item_ids,
            "highlighted_tags": self.highlighted_tags,
            "partial_transcript": self.partial_transcript,
            "partial_ai_reply": self.partial_ai_reply,
            "last_transcript": self.last_transcript,
            "last_ai_reply": self.last_ai_reply,
            "nudge_tip": self.nudge_tip,
            "tool_trace": self.tool_trace,
            "chat_messages": self.chat_messages[-40:],
            "is_listening": self.is_listening,
            "live_ready": bool(self.live_session and self.live_session.is_connected),
            "active_page": self.active_page,
            "last_order_receipt": self.last_order_receipt,
            "clients": client_counts,
            "model": get_live_model(),
        }


class ConnectionManager:
    """Pub/Sub Room Manager pairing mobile phones and kiosk web screens by session_id / table."""

    def __init__(self) -> None:
        self.rooms: dict[str, RoomState] = {}
        self.connections: dict[str, list[tuple[WebSocket, str]]] = {}

    def get_room(self, session_id: str) -> RoomState:
        sid = session_id.strip().upper() or "A1"
        if sid not in self.rooms:
            self.rooms[sid] = RoomState(sid)
        return self.rooms[sid]

    def client_counts(self, session_id: str) -> dict[str, int]:
        conns = self.connections.get(session_id.strip().upper() or "A1", [])
        mobile = sum(1 for _, role in conns if role == "mobile")
        kiosk = sum(1 for _, role in conns if role == "kiosk")
        return {"mobile": mobile, "kiosk": kiosk, "total": len(conns)}

    async def connect(self, websocket: WebSocket, session_id: str, role: str) -> RoomState:
        await websocket.accept()
        sid = session_id.strip().upper() or "A1"
        self.connections.setdefault(sid, []).append((websocket, role))
        room = self.get_room(sid)
        await self.broadcast(sid, "state_sync", room.snapshot(self.client_counts(sid)))
        return room

    def disconnect(self, websocket: WebSocket, session_id: str) -> None:
        sid = session_id.strip().upper() or "A1"
        if sid in self.connections:
            self.connections[sid] = [(ws, r) for ws, r in self.connections[sid] if ws != websocket]

    async def broadcast(self, session_id: str, event_type: str, payload: dict[str, Any]) -> None:
        sid = session_id.strip().upper() or "A1"
        message = {
            "type": event_type,
            "session_id": sid,
            "timestamp": time.time(),
            **payload,
        }
        dead: list[WebSocket] = []
        for ws, _ in list(self.connections.get(sid, [])):
            try:
                await asyncio.wait_for(ws.send_json(message), timeout=2.0)
            except Exception:
                dead.append(ws)
        if dead and sid in self.connections:
            self.connections[sid] = [(ws, r) for ws, r in self.connections[sid] if ws not in dead]


manager = ConnectionManager()


class CartActionBody(BaseModel):
    action: str = "set"  # "add" | "set" | "remove" | "clear" | "checkout"
    item_id: int | None = None
    quantity: int = 1


class VoiceJsonBody(BaseModel):
    transcript: str | None = None
    audio_base64: str | None = None


def _apply_cart_action(room: RoomState, action: str, item_id: int | None, quantity: int) -> dict[str, Any]:
    menu_map = get_menu_map()
    if action == "clear":
        room.cart.clear()
    elif action == "checkout":
        summary = compute_cart_esg(room.cart)
        if summary["total_items"] <= 0:
            return {"checked_out": False, "error": "購物車目前是空的，無法送出訂單"}
        db_order = create_order(
            table_id=room.session_id,
            items=summary["lines"],
            total_price=summary["final_total"],
            total_carbon_g=summary["total_carbon_g"],
            carbon_saved_g=summary["carbon_saved_g"],
            status="confirmed",
        )
        order_no = f"WEI-{room.session_id}-{db_order['order_id']:04d}"
        room.last_order_receipt = {
            "order_id": db_order["order_id"],
            "order_no": order_no,
            "created_at": time.time(),
            "db_created_at": db_order["created_at"],
            **summary,
        }
        room.cart.clear()
        return {
            "checked_out": True,
            "receipt": room.last_order_receipt,
            "order": db_order,
        }
    elif item_id is not None and item_id in menu_map:
        item = menu_map[item_id]
        if not item["available"] and action in ("add", "set") and quantity > 0:
            return {"error": f"{item['name_zh']} 目前暫停供應"}
        if action in ("add", "set") and quantity > 0:
            room.last_order_receipt = None
        cur = room.cart.get(item_id, 0)
        if action == "add":
            new_qty = cur + quantity
        elif action == "remove":
            new_qty = cur - quantity
        else:
            new_qty = quantity
        if new_qty <= 0:
            room.cart.pop(item_id, None)
        else:
            room.cart[item_id] = min(99, new_qty)
    return {"checked_out": False}


def _get_or_create_live_session(session_id: str) -> GeminiLiveRoomSession:
    room = manager.get_room(session_id)
    if room.live_session is not None:
        return room.live_session

    sid = room.session_id

    async def on_user_partial(text: str, tags: list[str], item_ids: list[int]) -> None:
        room.partial_transcript = text
        if tags:
            room.highlighted_tags = tags[:6]
        if item_ids:
            room.highlighted_item_ids = item_ids[:6]
        await manager.broadcast(
            sid,
            "stt_partial",
            {
                "text": text,
                "highlighted_tags": room.highlighted_tags,
                "highlighted_item_ids": room.highlighted_item_ids,
            },
        )

    async def on_ai_partial(text: str) -> None:
        room.partial_ai_reply = text
        await manager.broadcast(sid, "ai_partial", {"text": text})

    async def on_tool_update(
        h_ids: list[int],
        h_tags: list[str],
        mutations: list[dict[str, Any]],
        trace_entry: dict[str, Any],
    ) -> dict[str, Any] | None:
        override_result: dict[str, Any] | None = None
        for iid in h_ids:
            if iid not in room.highlighted_item_ids:
                room.highlighted_item_ids.append(iid)
        for tg in h_tags:
            if tg not in room.highlighted_tags:
                room.highlighted_tags.append(tg)
        for mut in mutations:
            action_res = _apply_cart_action(room, mut["action"], mut["item_id"], mut["quantity"])
            if mut["action"] == "checkout":
                if action_res.get("checked_out"):
                    receipt = action_res["receipt"]
                    db_order = action_res["order"]
                    override_result = {
                        "ok": True,
                        "order_id": db_order["order_id"],
                        "order_no": receipt["order_no"],
                        "table_id": db_order["table_id"],
                        "total_price": db_order["total_price"],
                        "total_carbon_g": db_order["total_carbon_g"],
                        "carbon_saved_g": db_order["carbon_saved_g"],
                        "created_at": db_order["created_at"],
                    }
                else:
                    override_result = {
                        "ok": False,
                        "note": action_res.get("error", "目前購物車是空的，請先點選餐點再送出訂單。"),
                    }

        if h_ids or h_tags:
            await manager.broadcast(
                sid,
                "highlight",
                {
                    "highlighted_item_ids": room.highlighted_item_ids[:6],
                    "highlighted_tags": room.highlighted_tags[:6],
                },
            )
        if mutations:
            await manager.broadcast(
                sid,
                "cart_update",
                {
                    "cart": {str(k): v for k, v in room.cart.items()},
                    "carbon_summary": compute_cart_esg(room.cart),
                    "last_order_receipt": room.last_order_receipt,
                },
            )
        return override_result

    async def on_ai_audio_chunk(pcm_bytes: bytes) -> None:
        if not pcm_bytes:
            return
        b64 = base64.b64encode(pcm_bytes).decode("ascii")
        await manager.broadcast(
            sid,
            "ai_audio_chunk",
            {"pcm_b64": b64, "sample_rate": 24000},
        )
        # Also slice sub-second WAV segments for native iOS/Android queue streaming
        room.native_seg_buf.extend(pcm_bytes)
        threshold = 21600 if room.native_seg_idx == 0 else 52800
        if len(room.native_seg_buf) >= threshold:
            seg_wav = pcm24k_to_wav_bytes(bytes(room.native_seg_buf), sample_rate=24000)
            room.native_seg_buf.clear()
            room.native_seg_idx += 1
            seg_id = f"seg-{uuid.uuid4().hex[:8]}"
            seg_url = room.store_audio_clip(seg_id, seg_wav)
            if seg_url:
                await manager.broadcast(
                    sid,
                    "ai_audio_segment",
                    {
                        "audio_url": seg_url,
                        "wav_b64": base64.b64encode(seg_wav).decode("ascii"),
                    },
                )

    async def on_interrupted() -> None:
        room.native_seg_buf.clear()
        room.native_seg_idx = 0
        room.partial_ai_reply = ""
        await manager.broadcast(sid, "ai_interrupted", {})

    async def on_turn_complete(turn_result: dict[str, Any]) -> None:
        if room.native_seg_idx > 0 and len(room.native_seg_buf) >= 2:
            tail_wav = pcm24k_to_wav_bytes(bytes(room.native_seg_buf), sample_rate=24000)
            seg_id = f"seg-{uuid.uuid4().hex[:8]}"
            seg_url = room.store_audio_clip(seg_id, tail_wav)
            if seg_url:
                await manager.broadcast(
                    sid,
                    "ai_audio_segment",
                    {
                        "audio_url": seg_url,
                        "wav_b64": base64.b64encode(tail_wav).decode("ascii"),
                    },
                )
        room.native_seg_buf.clear()
        room.native_seg_idx = 0

        user_text = turn_result.get("transcript", "").strip()
        ai_text = turn_result.get("reply_text", "").strip()
        wav_bytes: bytes = turn_result.get("wav_bytes", b"")

        room.partial_transcript = ""
        room.partial_ai_reply = ""
        if user_text:
            room.last_transcript = user_text
        room.last_ai_reply = ai_text
        room.nudge_tip = turn_result.get("nudge_tip", "")
        room.tool_trace = turn_result.get("tool_trace", [])
        if turn_result.get("highlighted_item_ids"):
            room.highlighted_item_ids = turn_result["highlighted_item_ids"]
        if turn_result.get("highlighted_tags"):
            room.highlighted_tags = turn_result["highlighted_tags"]

        now = time.time()
        if user_text:
            room.chat_messages.append(
                {
                    "id": f"u-{uuid.uuid4().hex[:8]}",
                    "role": "user",
                    "text": user_text,
                    "timestamp": now,
                    "tags": room.highlighted_tags[:4],
                    "stt_provider": turn_result.get("model_used", "google:gemini-3.8-live"),
                }
            )

        ai_msg_id = f"a-{uuid.uuid4().hex[:8]}"
        audio_url = room.store_audio_clip(ai_msg_id, wav_bytes)
        room.chat_messages.append(
            {
                "id": ai_msg_id,
                "role": "assistant",
                "text": ai_text,
                "timestamp": time.time(),
                "nudge_tip": room.nudge_tip,
                "highlighted_item_ids": room.highlighted_item_ids,
                "tool_trace": room.tool_trace,
                "audio_url": audio_url,
                "model_used": turn_result.get("model_used", "google:gemini-3.8-live"),
            }
        )
        room.chat_messages = room.chat_messages[-40:]

        carbon_summary = compute_cart_esg(room.cart)
        payload = {
            "transcript": user_text,
            "reply_text": ai_text,
            "audio_url": audio_url,
            "nudge_tip": room.nudge_tip,
            "highlighted_item_ids": room.highlighted_item_ids,
            "highlighted_tags": room.highlighted_tags,
            "cart": {str(k): v for k, v in room.cart.items()},
            "carbon_summary": carbon_summary,
            "last_order_receipt": room.last_order_receipt,
            "tool_trace": room.tool_trace,
            "chat_messages": room.chat_messages,
            "is_listening": room.is_listening,
            "model_used": turn_result.get("model_used", "google:gemini-3.8-live"),
            "active_page": "voice",
        }
        room.last_turn_payload = payload
        await manager.broadcast(sid, "ai_reply", payload)

    async def on_error(err_text: str) -> None:
        room.is_listening = False
        room.partial_ai_reply = ""
        room.last_ai_reply = err_text
        room.chat_messages.append(
            {
                "id": f"a-{uuid.uuid4().hex[:8]}",
                "role": "assistant",
                "text": err_text,
                "timestamp": time.time(),
                "model_used": "error",
            }
        )
        room.chat_messages = room.chat_messages[-40:]
        await manager.broadcast(
            sid,
            "ai_reply",
            {
                "transcript": room.last_transcript,
                "reply_text": err_text,
                "audio_url": None,
                "nudge_tip": "請確認 backend/.env 中的 Google Gemini API Key 與網路連線",
                "highlighted_item_ids": room.highlighted_item_ids,
                "highlighted_tags": room.highlighted_tags,
                "cart": {str(k): v for k, v in room.cart.items()},
                "carbon_summary": compute_cart_esg(room.cart),
                "tool_trace": [],
                "chat_messages": room.chat_messages,
                "active_page": "voice",
            },
        )

    async def on_disconnected() -> None:
        await manager.broadcast(sid, "live_ready", {"live_ready": False})

    room.live_session = GeminiLiveRoomSession(
        session_id=sid,
        on_user_partial=on_user_partial,
        on_ai_partial=on_ai_partial,
        on_tool_update=on_tool_update,
        on_turn_complete=on_turn_complete,
        on_error=on_error,
        on_ai_audio_chunk=on_ai_audio_chunk,
        on_interrupted=on_interrupted,
        on_disconnected=on_disconnected,
    )
    return room.live_session


async def _prewarm_room_live(session_id: str) -> None:
    """Connect Gemini Live in the background so first utterance has 0ms handshake latency."""
    try:
        live = _get_or_create_live_session(session_id)
        await live.ensure_connected()
        await manager.broadcast(session_id, "live_ready", {"live_ready": True})
    except Exception as exc:
        print(f"[Gemini Live] Pre-warm failed for {session_id}: {exc}")
        await manager.broadcast(session_id, "live_ready", {"live_ready": False})


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "model": get_live_model(), "menu_count": len(get_all_menu())}


@app.get("/api/menu")
def get_menu() -> dict[str, Any]:
    return {"menu": get_all_menu(), "shop_info": get_all_shop_info()}


@app.get("/api/orders")
def list_all_orders(table_id: str | None = None) -> dict[str, Any]:
    clean_table = table_id.strip().upper() if table_id else None
    orders = get_orders(clean_table)
    return {"count": len(orders), "orders": orders}


@app.get("/api/room/{session_id}/orders")
def list_room_orders(session_id: str) -> dict[str, Any]:
    sid = session_id.strip().upper() or "A1"
    orders = get_orders(sid)
    return {"table_id": sid, "count": len(orders), "orders": orders}


@app.get("/api/room/{session_id}")
def get_room_state(session_id: str) -> dict[str, Any]:
    room = manager.get_room(session_id)
    return room.snapshot(manager.client_counts(session_id))


@app.get("/api/room/{session_id}/audio/{msg_id}.wav")
def get_audio_clip(session_id: str, msg_id: str, request: Request) -> Response:
    room = manager.get_room(session_id)
    wav_bytes = room.audio_clips.get(msg_id)
    if not wav_bytes:
        raise HTTPException(status_code=404, detail="Audio clip not found")

    total_len = len(wav_bytes)
    range_header = request.headers.get("range")
    if range_header and range_header.startswith("bytes="):
        try:
            range_spec = range_header.replace("bytes=", "").split(",")[0].strip()
            start_str, end_str = range_spec.split("-")
            start = int(start_str) if start_str else 0
            end = int(end_str) if end_str else total_len - 1
            start = max(0, min(start, total_len - 1))
            end = max(start, min(end, total_len - 1))
            chunk = wav_bytes[start : end + 1]
            return Response(
                content=chunk,
                status_code=206,
                media_type="audio/wav",
                headers={
                    "Content-Range": f"bytes {start}-{end}/{total_len}",
                    "Accept-Ranges": "bytes",
                    "Content-Length": str(len(chunk)),
                },
            )
        except Exception:
            pass

    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={
            "Accept-Ranges": "bytes",
            "Content-Length": str(total_len),
        },
    )


@app.post("/api/room/{session_id}/chat/clear")
async def clear_room_chat(session_id: str) -> dict[str, Any]:
    room = manager.get_room(session_id)
    if room.live_session is not None:
        await room.live_session.close()
        room.live_session = None
    room.chat_messages.clear()
    room.audio_clips.clear()
    room.partial_transcript = ""
    room.partial_ai_reply = ""
    room.last_transcript = ""
    room.last_ai_reply = ""
    room.nudge_tip = ""
    room.highlighted_item_ids = []
    room.highlighted_tags = []
    room.tool_trace = []
    await manager.broadcast(session_id, "state_sync", room.snapshot(manager.client_counts(session_id)))
    return {"ok": True}


@app.post("/api/room/{session_id}/cart")
async def update_room_cart(session_id: str, body: CartActionBody) -> dict[str, Any]:
    room = manager.get_room(session_id)
    res = _apply_cart_action(room, body.action, body.item_id, body.quantity)
    carbon_summary = compute_cart_esg(room.cart)
    await manager.broadcast(
        session_id,
        "cart_update",
        {
            "cart": {str(k): v for k, v in room.cart.items()},
            "carbon_summary": carbon_summary,
            "last_order_receipt": room.last_order_receipt,
        },
    )
    return {
        **res,
        "cart": {str(k): v for k, v in room.cart.items()},
        "carbon_summary": carbon_summary,
    }


@app.post("/api/room/{session_id}/voice")
async def handle_voice_json(session_id: str, body: VoiceJsonBody) -> dict[str, Any]:
    room = manager.get_room(session_id)
    live = _get_or_create_live_session(session_id)
    try:
        if body.audio_base64:
            raw = base64.b64decode(body.audio_base64)
            await live.send_audio_file_and_wait(raw, fallback_text=(body.transcript or "").strip())
        elif (body.transcript or "").strip():
            await live.send_text_and_wait((body.transcript or "").strip())
        else:
            raise HTTPException(status_code=400, detail="Empty transcript and audio")
        return room.last_turn_payload or room.snapshot(manager.client_counts(session_id))
    except Exception as exc:
        err_text = f"Gemini 3.8 Live 處理失敗：{exc}"
        room.last_ai_reply = err_text
        room.chat_messages.append(
            {
                "id": f"a-{uuid.uuid4().hex[:8]}",
                "role": "assistant",
                "text": err_text,
                "timestamp": time.time(),
                "model_used": "error",
            }
        )
        payload = {
            "transcript": body.transcript or "",
            "reply_text": err_text,
            "audio_url": None,
            "nudge_tip": "請確認 backend/.env 已填入有效的 Google Gemini API Key",
            "highlighted_item_ids": room.highlighted_item_ids,
            "highlighted_tags": room.highlighted_tags,
            "cart": {str(k): v for k, v in room.cart.items()},
            "carbon_summary": compute_cart_esg(room.cart),
            "tool_trace": [],
            "chat_messages": room.chat_messages,
            "active_page": "voice",
        }
        await manager.broadcast(session_id, "ai_reply", payload)
        return payload


@app.post("/api/room/{session_id}/voice-audio")
async def handle_voice_multipart(
    session_id: str,
    file: UploadFile = File(...),
    transcript: str = Form(default=""),
) -> dict[str, Any]:
    room = manager.get_room(session_id)
    live = _get_or_create_live_session(session_id)
    raw = await file.read()
    try:
        await live.send_audio_file_and_wait(raw, fallback_text=transcript.strip())
        return room.last_turn_payload or room.snapshot(manager.client_counts(session_id))
    except Exception as exc:
        err_text = f"Gemini 3.8 Live 語音處理失敗：{exc}"
        room.last_ai_reply = err_text
        room.chat_messages.append(
            {
                "id": f"a-{uuid.uuid4().hex[:8]}",
                "role": "assistant",
                "text": err_text,
                "timestamp": time.time(),
                "model_used": "error",
            }
        )
        payload = {
            "transcript": transcript.strip(),
            "reply_text": err_text,
            "audio_url": None,
            "nudge_tip": "請確認 backend/.env 中的 Google Gemini API Key 與網路連線",
            "highlighted_item_ids": room.highlighted_item_ids,
            "highlighted_tags": room.highlighted_tags,
            "cart": {str(k): v for k, v in room.cart.items()},
            "carbon_summary": compute_cart_esg(room.cart),
            "tool_trace": [],
            "chat_messages": room.chat_messages,
            "active_page": "voice",
        }
        await manager.broadcast(session_id, "ai_reply", payload)
        return payload


@app.websocket("/ws/{session_id}")
async def websocket_endpoint(websocket: WebSocket, session_id: str, role: str = "mobile") -> None:
    room = await manager.connect(websocket, session_id, role)
    await manager.broadcast(
        session_id,
        "clients_update",
        {"clients": manager.client_counts(session_id)},
    )
    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "ping":
                await websocket.send_json({"type": "pong", "timestamp": time.time()})

            elif msg_type == "prewarm_live":
                asyncio.create_task(_prewarm_room_live(session_id))

            elif msg_type == "interrupt_ai":
                room.native_seg_buf.clear()
                room.native_seg_idx = 0
                await manager.broadcast(session_id, "ai_interrupted", {})

            elif msg_type == "listening_start":
                room.is_listening = True
                room.partial_transcript = ""
                room.partial_ai_reply = ""
                await manager.broadcast(session_id, "listening_state", {"is_listening": True})
                asyncio.create_task(_prewarm_room_live(session_id))

            elif msg_type == "listening_stop":
                room.is_listening = False
                await manager.broadcast(session_id, "listening_state", {"is_listening": False})

            elif msg_type == "audio_pcm":
                # Real-time 16kHz 16-bit mono PCM chunk from Web/Android
                b64 = data.get("data", "")
                if b64:
                    try:
                        live = _get_or_create_live_session(session_id)
                        await live.send_live_pcm_chunk(base64.b64decode(b64))
                    except Exception as exc:
                        print(f"[WS audio_pcm] {session_id} error: {exc}")

            elif msg_type == "audio_stream_end":
                room.is_listening = False
                await manager.broadcast(session_id, "listening_state", {"is_listening": False})
                try:
                    live = _get_or_create_live_session(session_id)
                    await live.end_live_audio_stream()
                except Exception as exc:
                    print(f"[WS audio_stream_end] {session_id} error: {exc}")

            elif msg_type == "stt_partial":
                partial = data.get("text", "")
                live_tags = extract_live_tags(partial)
                room.partial_transcript = partial
                room.highlighted_tags = live_tags["tags"]
                await manager.broadcast(
                    session_id,
                    "stt_partial",
                    {
                        "text": partial,
                        "highlighted_tags": live_tags["tags"],
                        "highlighted_item_ids": live_tags["item_ids"],
                    },
                )

            elif msg_type == "voice_text":
                text = (data.get("text") or "").strip()
                if text:
                    try:
                        live = _get_or_create_live_session(session_id)
                        await live.send_text_and_wait(text)
                    except Exception as exc:
                        print(f"[WS voice_text] {session_id} error: {exc}")

            elif msg_type == "cart_action":
                _apply_cart_action(
                    room,
                    data.get("action", "set"),
                    data.get("item_id"),
                    int(data.get("quantity", 1)),
                )
                await manager.broadcast(
                    session_id,
                    "cart_update",
                    {
                        "cart": {str(k): v for k, v in room.cart.items()},
                        "carbon_summary": compute_cart_esg(room.cart),
                        "last_order_receipt": room.last_order_receipt,
                    },
                )

            elif msg_type == "navigate_page":
                room.active_page = data.get("page", "menu")
                await manager.broadcast(session_id, "navigate_page", {"active_page": room.active_page})

    except WebSocketDisconnect:
        manager.disconnect(websocket, session_id)
        await manager.broadcast(
            session_id,
            "clients_update",
            {"clients": manager.client_counts(session_id)},
        )
