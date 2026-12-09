"""End-to-end verification for Wei-Restaurant FastAPI + WebSocket + SQLite + Carbon Engine."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import time
import urllib.request

import websockets


async def wait_for_health(base_url: str, timeout: float = 10.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/api/health", timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception:
            await asyncio.sleep(0.25)
    raise TimeoutError("Backend did not become healthy in time")


def post_json(url: str, payload: dict) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5.0) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=5.0) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def run_test() -> None:
    port = 8011
    base_http = f"http://127.0.0.1:{port}"
    ws_url = f"ws://127.0.0.1:{port}/ws/A1?role=kiosk"

    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", str(port)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    try:
        await wait_for_health(base_http, timeout=10.0)

        health = get_json(f"{base_http}/api/health")
        assert health["menu_count"] == 24, health

        menu_data = get_json(f"{base_http}/api/menu")
        assert len(menu_data["menu"]) == 24
        assert len(menu_data["shop_info"]) == 10

        async with websockets.connect(ws_url) as ws:
            sync = json.loads(await asyncio.wait_for(ws.recv(), timeout=3.0))
            assert sync["type"] == "state_sync", sync
            clients_msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=3.0))
            assert clients_msg["type"] == "clients_update"
            assert clients_msg["clients"]["kiosk"] == 1

            # Trigger voice ordering in background thread while reading WS stream with timeout
            voice_task = asyncio.to_thread(
                post_json,
                f"{base_http}/api/room/A1/voice",
                {"transcript": "我要一份爐烤肋眼牛排"},
            )

            events: list[str] = []
            deadline = time.time() + 6.0
            while time.time() < deadline:
                remaining = max(0.1, deadline - time.time())
                raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
                msg = json.loads(raw)
                events.append(msg["type"])
                if msg["type"] == "ai_reply":
                    assert msg["cart"]["101"] == 1
                    assert "綠色助推" in msg["nudge_tip"]
                    assert 304 in msg["highlighted_item_ids"]
                    break

            res = await asyncio.wait_for(voice_task, timeout=3.0)
            assert res["cart"]["101"] == 1
            assert "stt_partial" in events, events
            assert "stt_final" in events, events
            assert "highlight" in events, events
            assert "cart_update" in events, events
            assert "ai_reply" in events, events

            # Add low-carbon & surplus items and verify Carbon Engine + checkout
            post_json(f"{base_http}/api/room/A1/cart", {"action": "add", "item_id": 103, "quantity": 1})
            c2 = post_json(f"{base_http}/api/room/A1/cart", {"action": "add", "item_id": 304, "quantity": 1})
            summary = c2["carbon_summary"]
            assert summary["total_items"] == 3
            assert summary["surplus_savings_ntd"] == 28
            assert summary["carbon_saved_g"] > 0

            chk = post_json(f"{base_http}/api/room/A1/cart", {"action": "checkout"})
            assert chk["checked_out"] is True
            assert chk["receipt"]["order_no"].startswith("WEI-A1-")

        print("ALL E2E Uvicorn + WebSocket + Carbon Engine TESTS PASSED!")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    asyncio.run(run_test())
