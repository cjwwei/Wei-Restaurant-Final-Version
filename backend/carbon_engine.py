"""Layer 4: Carbon Engine — baseline comparison, surplus rescue savings, and ESG badges."""

from __future__ import annotations

from typing import Any

from db import get_all_menu, get_menu_map


def compute_cart_esg(cart: dict[int, int]) -> dict[str, Any]:
    """Compute exact billing, carbon baseline comparison, surplus rescue, and ESG badge.

    Args:
        cart: Mapping of {item_id: quantity}.
    """
    menu_map = get_menu_map()
    lines: list[dict[str, Any]] = []
    original_total = 0
    final_total = 0
    total_carbon_g = 0
    total_baseline_carbon_g = 0
    surplus_rescued_count = 0
    surplus_food_saved_g = 0
    total_items = 0

    for item_id, qty in sorted(cart.items()):
        if qty <= 0:
            continue
        item = menu_map.get(int(item_id))
        if not item:
            continue
        line_orig = item["price"] * qty
        line_final = item["final_price"] * qty
        line_carbon = item["carbon_g"] * qty
        line_baseline = item["baseline_carbon_g"] * qty
        line_saved = line_baseline - line_carbon

        original_total += line_orig
        final_total += line_final
        total_carbon_g += line_carbon
        total_baseline_carbon_g += line_baseline
        total_items += qty

        if item["is_surplus"]:
            surplus_rescued_count += qty
            surplus_food_saved_g += item["surplus_grams"] * qty

        lines.append(
            {
                "item_id": item["item_id"],
                "name": item["name"],
                "name_zh": item["name_zh"],
                "emoji": item["emoji"],
                "category": item["category"],
                "quantity": qty,
                "unit_price": item["price"],
                "unit_final_price": item["final_price"],
                "line_original_total": line_orig,
                "line_final_total": line_final,
                "carbon_g": line_carbon,
                "baseline_carbon_g": line_baseline,
                "carbon_delta_g": line_saved,
                "is_surplus": item["is_surplus"],
                "surplus_discount": item["surplus_discount"],
            }
        )

    surplus_savings_ntd = original_total - final_total
    net_carbon_saved_g = total_baseline_carbon_g - total_carbon_g
    carbon_saved_g = max(0, net_carbon_saved_g)
    carbon_reduction_pct = (
        round((net_carbon_saved_g / total_baseline_carbon_g) * 100, 1)
        if total_baseline_carbon_g > 0
        else 0.0
    )

    # Determine ESG badge level
    if total_items == 0:
        badge = {"code": "none", "label": "等待點餐", "icon": "🌱", "tier": 0}
    elif carbon_saved_g >= 1800 or surplus_rescued_count >= 2:
        badge = {"code": "gold", "label": "永續惜食大使", "icon": "🌍", "tier": 3}
    elif carbon_saved_g >= 700 or surplus_rescued_count >= 1:
        badge = {"code": "silver", "label": "低碳美食家", "icon": "🌿", "tier": 2}
    elif net_carbon_saved_g > 0:
        badge = {"code": "bronze", "label": "減碳新鮮人", "icon": "🌱", "tier": 1}
    else:
        badge = {"code": "nudge", "label": "可搭配低碳副餐平衡碳排", "icon": "💡", "tier": 0}

    # Build Green Nudge alternative suggestions when high-carbon items exist
    nudges: list[dict[str, Any]] = []
    all_items = get_all_menu()
    for line in lines:
        if line["carbon_delta_g"] < 0:  # Higher carbon than category baseline
            better = [
                m
                for m in all_items
                if m["available"]
                and m["category"] == line["category"]
                and m["carbon_g"] < (line["carbon_g"] // max(1, line["quantity"]))
            ]
            better.sort(key=lambda x: (not x["is_surplus"], x["carbon_g"]))
            if better:
                alt = better[0]
                diff_g = (line["carbon_g"] // max(1, line["quantity"])) - alt["carbon_g"]
                nudges.append(
                    {
                        "from_item_id": line["item_id"],
                        "from_name_zh": line["name_zh"],
                        "to_item_id": alt["item_id"],
                        "to_name_zh": alt["name_zh"],
                        "carbon_diff_g": diff_g,
                        "is_surplus": alt["is_surplus"],
                        "final_price": alt["final_price"],
                    }
                )

    return {
        "lines": lines,
        "total_items": total_items,
        "original_total": original_total,
        "final_total": final_total,
        "surplus_savings_ntd": surplus_savings_ntd,
        "total_carbon_g": total_carbon_g,
        "total_baseline_carbon_g": total_baseline_carbon_g,
        "net_carbon_saved_g": net_carbon_saved_g,
        "carbon_saved_g": carbon_saved_g,
        "carbon_reduction_pct": carbon_reduction_pct,
        "surplus_rescued_count": surplus_rescued_count,
        "surplus_food_saved_g": surplus_food_saved_g,
        "esg_badge": badge,
        "green_nudges": nudges,
    }
