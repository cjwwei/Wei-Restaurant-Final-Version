export interface MenuItem {
  item_id: number;
  name: string;
  name_zh: string;
  category: string;
  category_zh: string;
  price: number;
  final_price: number;
  available: boolean;
  tags: string[];
  allergens: string;
  carbon_g: number;
  baseline_carbon_g: number;
  carbon_saved_vs_baseline_g: number;
  is_surplus: boolean;
  surplus_discount: number;
  surplus_grams: number;
  description_zh: string;
  emoji: string;
}

export interface ShopInfoItem {
  topic: string;
  content: string;
}

export interface CartLine {
  item_id: number;
  name: string;
  name_zh: string;
  emoji: string;
  category: string;
  quantity: number;
  unit_price: number;
  unit_final_price: number;
  line_original_total: number;
  line_final_total: number;
  carbon_g: number;
  baseline_carbon_g: number;
  carbon_delta_g: number;
  is_surplus: boolean;
  surplus_discount: number;
}

export interface EsgBadge {
  code: string;
  label: string;
  icon: string;
  tier: number;
}

export interface GreenNudgeItem {
  from_item_id: number;
  from_name_zh: string;
  to_item_id: number;
  to_name_zh: string;
  carbon_diff_g: number;
  is_surplus: boolean;
  final_price: number;
}

export interface CarbonSummary {
  lines: CartLine[];
  total_items: number;
  original_total: number;
  final_total: number;
  surplus_savings_ntd: number;
  total_carbon_g: number;
  total_baseline_carbon_g: number;
  net_carbon_saved_g: number;
  carbon_saved_g: number;
  carbon_reduction_pct: number;
  surplus_rescued_count: number;
  surplus_food_saved_g: number;
  esg_badge: EsgBadge;
  green_nudges: GreenNudgeItem[];
}

export interface ToolTraceItem {
  tool: string;
  arguments: Record<string, unknown>;
  result: unknown;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  tags?: string[];
  nudge_tip?: string;
  highlighted_item_ids?: number[];
  tool_trace?: ToolTraceItem[];
  audio_url?: string | null;
  stt_provider?: string;
  model_used?: string;
}

export interface OrderReceipt extends CarbonSummary {
  order_id?: number;
  order_no: string;
  created_at: number;
  db_created_at?: string;
}

export interface ClientCounts {
  mobile: number;
  kiosk: number;
  total: number;
}
