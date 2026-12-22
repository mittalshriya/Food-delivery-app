/** Applied at every start; every statement is idempotent. Times are epoch milliseconds (double precision). */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text UNIQUE,
  name text NOT NULL,
  password_hash text,
  kind text NOT NULL DEFAULT 'web',
  created_at double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  diet text NOT NULL,
  allergens jsonb NOT NULL DEFAULT '[]',
  city text NOT NULL,
  address text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  budget integer NOT NULL,
  updated_at double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  kind text NOT NULL,
  name text NOT NULL DEFAULT '',
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL,
  revoked boolean NOT NULL DEFAULT false,
  last_used_at double precision
);
CREATE INDEX IF NOT EXISTS tokens_user_idx ON tokens(user_id);
CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY,
  name text NOT NULL,
  city text NOT NULL,
  cuisine text NOT NULL,
  description text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  rating double precision NOT NULL,
  open_hours text NOT NULL,
  is_open boolean NOT NULL,
  price_band integer NOT NULL
);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name text NOT NULL,
  veg_type text NOT NULL,
  jain_friendly boolean NOT NULL,
  spice_level integer NOT NULL,
  allergens jsonb NOT NULL DEFAULT '[]',
  price integer NOT NULL,
  prep_minutes integer NOT NULL,
  rating double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant_idx ON dishes(restaurant_id);
CREATE TABLE IF NOT EXISTS carts (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  avoid_allergens jsonb NOT NULL DEFAULT '[]',
  updated_at double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id text NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  added_at double precision NOT NULL,
  PRIMARY KEY (user_id, dish_id)
);
CREATE TABLE IF NOT EXISTS confirmations (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  snapshot jsonb NOT NULL,
  total integer NOT NULL,
  step integer NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS confirmations_user_idx ON confirmations(user_id);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  confirmation_id text NOT NULL UNIQUE REFERENCES confirmations(id),
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  total integer NOT NULL,
  address text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  eta_minutes integer NOT NULL,
  status text NOT NULL,
  placed_at double precision NOT NULL,
  next_transition_at double precision
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_active_idx ON orders(next_transition_at) WHERE next_transition_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes(id),
  name text NOT NULL,
  unit_price integer NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);
CREATE TABLE IF NOT EXISTS order_events (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  status text NOT NULL,
  at double precision NOT NULL,
  PRIMARY KEY (order_id, seq)
);
CREATE TABLE IF NOT EXISTS conversations (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL,
  turn integer NOT NULL DEFAULT 0,
  pending jsonb,
  max_total integer,
  avoid jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS conversations_user_idx ON conversations(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  role text NOT NULL,
  content text NOT NULL,
  tools jsonb,
  created_at double precision NOT NULL,
  PRIMARY KEY (conversation_id, seq)
);
CREATE TABLE IF NOT EXISTS chat_usage (
  day text PRIMARY KEY,
  n integer NOT NULL DEFAULT 0
);
`;
