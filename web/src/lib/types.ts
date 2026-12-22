/** Shapes from ARCHITECTURE.md, "HTTP API". Keep the two in step. */
export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export interface User { id: string; name: string; email: string }

export interface Profile {
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number;
}

export interface Me { user: User; profile: Profile }

export interface Meta {
  cities: { name: string; lat: number; lng: number }[];
  cuisines: string[];
  allergens: string[];
  diets: string[];
}

export interface Warning { code: string; message: string }

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: VegType;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface Cart {
  restaurant: { id: string; name: string; cuisine: string; is_open: boolean } | null;
  items: CartItem[];
  total: number;
  item_count: number;
  eta_minutes: number | null;
  avoid_allergens: string[];
  warnings: Warning[];
}

export interface Preview {
  step: 1 | 2;
  expires_at: string;
  restaurant: { id: string; name: string };
  items: (Pick<CartItem, 'dish_id' | 'name' | 'unit_price' | 'quantity' | 'line_total'> & { veg_type?: VegType })[];
  total: number;
  address: string;
  eta_minutes: number;
  warnings: Warning[];
}

export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export interface Order {
  id: string;
  status: OrderStatus;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number }[];
  total: number;
  address: string;
  eta_minutes: number;
  placed_at: string;
  cancellable: boolean;
  history: { status: OrderStatus; at: string }[];
}

export interface TokenInfo {
  id: string;
  name: string;
  created_at: string;
  expires_at: string | null;
  last_used_at?: string | null;
}
export interface NewToken extends TokenInfo { token: string }

export interface ToolRecord {
  id: string;
  name: string;
  args: unknown;
  ok: boolean;
  summary: string;
  duration_ms: number;
}

export interface Conversation {
  conversation_id: string | null;
  messages: { role: 'user' | 'assistant'; content: string; tools?: ToolRecord[] }[];
  preview: Preview | null;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  tool_calls: number;
  latency_ms: number;
}

export type ChatEvent =
  | { type: 'start'; conversation_id: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; summary: string; duration_ms: number }
  | { type: 'cart'; cart: Cart }
  | { type: 'preview'; preview: Preview }
  | { type: 'order'; order: Order }
  | { type: 'done'; usage: Usage }
  | { type: 'error'; code: string; message: string };

/** What the user usually orders, or null before there is a habit. `blocked` holds one sentence per dish that no longer fits. */
export interface Usual {
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; quantity: number; unit_price: number }[];
  blocked: string[];
  total: number;
  times: number;
}
