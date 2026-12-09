"""SQLite database initialization and query helpers for Wei-Restaurant ESG."""

from __future__ import annotations

import csv
import json
import sqlite3
from pathlib import Path
from typing import Any

from esg_metadata import (
    CATEGORY_BASELINE_CARBON_G,
    CATEGORY_LABELS_ZH,
    ESG_MENU_METADATA,
)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = BASE_DIR / "shop_app.db"


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> sqlite3.Connection:
    """Create and seed SQLite tables from menu.csv, shop_info.csv, and ESG metadata."""
    conn = get_connection()
    cur = conn.cursor()

    cur.execute("DROP TABLE IF EXISTS shop_info")
    cur.execute("CREATE TABLE shop_info (topic TEXT PRIMARY KEY, content TEXT NOT NULL)")

    cur.execute("DROP TABLE IF EXISTS menu")
    cur.execute(
        """
        CREATE TABLE menu (
            item_id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            name_zh TEXT NOT NULL,
            category TEXT NOT NULL,
            category_zh TEXT NOT NULL,
            price INTEGER NOT NULL,
            final_price INTEGER NOT NULL,
            available INTEGER NOT NULL,
            tags TEXT NOT NULL,
            allergens TEXT NOT NULL,
            carbon_g INTEGER NOT NULL,
            baseline_carbon_g INTEGER NOT NULL,
            is_surplus INTEGER NOT NULL,
            surplus_discount REAL NOT NULL,
            surplus_grams INTEGER NOT NULL,
            description_zh TEXT NOT NULL,
            emoji TEXT NOT NULL
        )
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS orders (
            order_id INTEGER PRIMARY KEY AUTOINCREMENT,
            table_id TEXT NOT NULL,
            items_json TEXT NOT NULL,
            total_price INTEGER NOT NULL,
            total_carbon_g INTEGER NOT NULL DEFAULT 0,
            carbon_saved_g INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'confirmed',
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        )
        """
    )

    shop_csv = DATA_DIR / "shop_info.csv"
    with open(shop_csv, newline="", encoding="utf-8") as f:
        rows = [(r["topic"], r["content"]) for r in csv.DictReader(f)]
        cur.executemany("INSERT INTO shop_info VALUES (?, ?)", rows)

    menu_csv = DATA_DIR / "menu.csv"
    with open(menu_csv, newline="", encoding="utf-8") as f:
        menu_rows = []
        for r in csv.DictReader(f):
            item_id = int(r["item_id"])
            price = int(r["price"])
            category = r["category"].strip()
            meta = ESG_MENU_METADATA.get(item_id, {})
            is_surplus = 1 if meta.get("is_surplus", False) else 0
            discount = float(meta.get("surplus_discount", 1.0))
            final_price = int(round(price * discount)) if is_surplus else price
            baseline = int(
                meta.get(
                    "baseline_carbon_g",
                    CATEGORY_BASELINE_CARBON_G.get(category, 500),
                )
            )
            menu_rows.append(
                (
                    item_id,
                    r["name"].strip(),
                    r["name_zh"].strip(),
                    category,
                    CATEGORY_LABELS_ZH.get(category, category),
                    price,
                    final_price,
                    int(r["available"]),
                    json.dumps(meta.get("tags", []), ensure_ascii=False),
                    meta.get("allergens", "無"),
                    int(meta.get("carbon_g", baseline)),
                    baseline,
                    is_surplus,
                    discount,
                    int(meta.get("surplus_grams", 0)),
                    meta.get("description_zh", ""),
                    meta.get("emoji", "🍽️"),
                )
            )
        cur.executemany(
            "INSERT INTO menu VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            menu_rows,
        )

    conn.commit()
    return conn


CONN = init_db()


def _row_to_item(row: sqlite3.Row) -> dict[str, Any]:
    tags = json.loads(row["tags"]) if row["tags"] else []
    carbon_delta = row["baseline_carbon_g"] - row["carbon_g"]
    return {
        "item_id": row["item_id"],
        "name": row["name"],
        "name_zh": row["name_zh"],
        "category": row["category"],
        "category_zh": row["category_zh"],
        "price": row["price"],
        "final_price": row["final_price"],
        "available": bool(row["available"]),
        "tags": tags,
        "allergens": row["allergens"],
        "carbon_g": row["carbon_g"],
        "baseline_carbon_g": row["baseline_carbon_g"],
        "carbon_saved_vs_baseline_g": max(0, carbon_delta),
        "is_surplus": bool(row["is_surplus"]),
        "surplus_discount": row["surplus_discount"],
        "surplus_grams": row["surplus_grams"],
        "description_zh": row["description_zh"],
        "emoji": row["emoji"],
    }


def get_all_menu() -> list[dict[str, Any]]:
    rows = CONN.execute("SELECT * FROM menu ORDER BY item_id").fetchall()
    return [_row_to_item(r) for r in rows]


def get_menu_map() -> dict[int, dict[str, Any]]:
    return {item["item_id"]: item for item in get_all_menu()}


def get_menu_item(item_id: int) -> dict[str, Any] | None:
    row = CONN.execute("SELECT * FROM menu WHERE item_id = ?", (item_id,)).fetchone()
    return _row_to_item(row) if row else None


def get_all_shop_info() -> list[dict[str, str]]:
    rows = CONN.execute("SELECT topic, content FROM shop_info").fetchall()
    return [{"topic": r["topic"], "content": r["content"]} for r in rows]


def get_shop_topics() -> list[str]:
    return [r["topic"] for r in CONN.execute("SELECT topic FROM shop_info").fetchall()]


def get_shop_info(topic: str) -> dict[str, Any]:
    row = CONN.execute("SELECT content FROM shop_info WHERE topic = ?", (topic,)).fetchone()
    if row is None:
        return {"found": False, "topics_available": get_shop_topics()}
    return {"found": True, "topic": topic, "content": row["content"]}


def get_price(item_name: str) -> dict[str, Any]:
    like = f"%{item_name.strip()}%"
    rows = CONN.execute(
        "SELECT * FROM menu WHERE name LIKE ? OR name_zh LIKE ? ORDER BY item_id",
        (like, like),
    ).fetchall()
    if not rows:
        return {"found": False, "note": f"'{item_name}' is not on the menu."}
    return {"found": True, "items": [_row_to_item(r) for r in rows]}


def search_menu_esg(
    query: str | None = None,
    tag: str | None = None,
    category: str | None = None,
    max_carbon_g: int | None = None,
    only_surplus: bool = False,
    exclude_allergen: str | None = None,
    available_only: bool = True,
) -> dict[str, Any]:
    """Search menu by ESG attributes, tags, allergens, carbon footprint, and surplus status."""
    items = get_all_menu()
    results: list[dict[str, Any]] = []
    q = (query or "").strip().lower()
    t = (tag or "").strip().lower()
    c = (category or "").strip().lower()
    ex = (exclude_allergen or "").strip().lower()

    for item in items:
        if available_only and not item["available"]:
            continue
        if only_surplus and not item["is_surplus"]:
            continue
        if max_carbon_g is not None and item["carbon_g"] > max_carbon_g:
            continue
        if c and item["category"].lower() != c and item["category_zh"].lower() != c:
            continue
        if ex and ex in item["allergens"].lower():
            continue
        if t and not any(t in tg.lower() for tg in item["tags"]):
            continue
        if q:
            haystack = " ".join(
                [
                    item["name"].lower(),
                    item["name_zh"].lower(),
                    item["description_zh"].lower(),
                    " ".join(item["tags"]).lower(),
                    item["category_zh"].lower(),
                ]
            )
            if q not in haystack:
                continue
        results.append(item)

    results.sort(key=lambda x: (not x["is_surplus"], x["carbon_g"]))
    return {"count": len(results), "items": results}

#order_db
def _row_to_order(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "order_id": row["order_id"],
        "table_id": row["table_id"],
        "items": json.loads(row["items_json"]),
        "total_price": row["total_price"],
        "total_carbon_g": row["total_carbon_g"],
        "carbon_saved_g": row["carbon_saved_g"],
        "status": row["status"],
        "created_at": row["created_at"],
    }


def create_order(
    table_id: str,
    items: list[dict[str, Any]],
    total_price: int,
    total_carbon_g: int = 0,
    carbon_saved_g: int = 0,
    status: str = "confirmed",
) -> dict[str, Any]:
    """儲存一筆完成點餐的訂單，並回傳包含 order_id 與時間的完整訂單資料。"""
    cur = CONN.cursor()
    cur.execute(
        """
        INSERT INTO orders (table_id, items_json, total_price, total_carbon_g, carbon_saved_g, status)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            table_id,
            json.dumps(items, ensure_ascii=False),
            total_price,
            total_carbon_g,
            carbon_saved_g,
            status,
        ),
    )
    CONN.commit()
    row = CONN.execute("SELECT * FROM orders WHERE order_id = ?", (cur.lastrowid,)).fetchone()
    return _row_to_order(row)


def get_orders(table_id: str | None = None) -> list[dict[str, Any]]:
    """查詢所有訂單，或指定桌號的訂單（最新在前）。"""
    if table_id:
        rows = CONN.execute(
            "SELECT * FROM orders WHERE table_id = ? ORDER BY order_id DESC",
            (table_id,),
        ).fetchall()
    else:
        rows = CONN.execute("SELECT * FROM orders ORDER BY order_id DESC").fetchall()
    return [_row_to_order(r) for r in rows]