CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  cuisine TEXT NOT NULL,
  description_raw TEXT NOT NULL,
  description_safe TEXT NOT NULL,
  injection_flagged INTEGER NOT NULL DEFAULT 0,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  rating REAL NOT NULL,
  open_hours TEXT,
  is_open INTEGER NOT NULL,
  price_band INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL,
  veg_type TEXT NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly INTEGER NOT NULL,
  spice_level INTEGER NOT NULL,
  allergens TEXT NOT NULL DEFAULT '[]',
  price INTEGER NOT NULL,
  prep_minutes INTEGER NOT NULL,
  rating REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  password_hash TEXT,
  name TEXT NOT NULL DEFAULT '',
  address_text TEXT NOT NULL DEFAULT '',
  lat REAL,
  lng REAL,
  city TEXT NOT NULL,
  diet TEXT NOT NULL DEFAULT 'nonveg' CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens TEXT NOT NULL DEFAULT '[]',
  budget INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('session','mcp','eval')),
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS carts (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  restaurant_id TEXT REFERENCES restaurants(id)
);
CREATE TABLE IF NOT EXISTS cart_items (
  cart_id TEXT NOT NULL REFERENCES carts(user_id),
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (cart_id, dish_id)
);

CREATE TABLE IF NOT EXISTS confirmations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  cart_hash TEXT NOT NULL,
  total INTEGER NOT NULL,
  requires_high_value_ack INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_pending_confirmations ON confirmations(user_id) WHERE used_at IS NULL;

-- Restoring earlier quantities or an address must never resurrect a stale approval.
CREATE TRIGGER IF NOT EXISTS invalidate_on_cart_add AFTER INSERT ON cart_items BEGIN
  UPDATE confirmations SET cart_hash = '' WHERE user_id = NEW.cart_id AND used_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_on_cart_edit AFTER UPDATE ON cart_items BEGIN
  UPDATE confirmations SET cart_hash = '' WHERE user_id = NEW.cart_id AND used_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_on_cart_remove AFTER DELETE ON cart_items BEGIN
  UPDATE confirmations SET cart_hash = '' WHERE user_id = OLD.cart_id AND used_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_on_address AFTER UPDATE ON users
WHEN OLD.address_text IS NOT NEW.address_text OR OLD.lat IS NOT NEW.lat OR OLD.lng IS NOT NEW.lng OR OLD.city IS NOT NEW.city BEGIN
  UPDATE confirmations SET cart_hash = '' WHERE user_id = NEW.id AND used_at IS NULL;
END;

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  status TEXT NOT NULL,
  total INTEGER NOT NULL,
  address_text TEXT NOT NULL,
  lat REAL,
  lng REAL,
  eta_minutes INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at);
CREATE TABLE IF NOT EXISTS order_items (
  order_id TEXT NOT NULL REFERENCES orders(id),
  dish_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id);

-- Catalogue indexing (vector index sync). See src/indexing/.
CREATE TABLE IF NOT EXISTS dish_index_state (
  dish_id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'indexed',
  indexed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dish_index_state_restaurant ON dish_index_state(restaurant_id);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger TEXT NOT NULL,
  scope TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  stats TEXT,
  error TEXT
);

-- Last successful sync start time per restaurant; the scheduler compares it with restaurants.updated_at.
CREATE TABLE IF NOT EXISTS restaurant_index_state (
  restaurant_id TEXT PRIMARY KEY,
  synced_at INTEGER NOT NULL
);

-- Content-addressed embedding cache: identical (text, model, enrich_version) is never embedded twice.
CREATE TABLE IF NOT EXISTS embedding_cache (
  text_hash TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  vector BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

-- LLM (or keyword fallback) tags per distinct dish base name.
CREATE TABLE IF NOT EXISTS enrich_cache (
  base_name TEXT NOT NULL,
  enrich_version TEXT NOT NULL,
  tags TEXT NOT NULL,
  description TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (base_name, enrich_version)
);

-- Cross-process lease so a CLI sync and the API never process the same restaurant at once.
CREATE TABLE IF NOT EXISTS sync_locks (
  scope TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Personalization (structured store, no LLM). All rows are per user and wiped by DELETE /api/me/personalization.
CREATE TABLE IF NOT EXISTS user_prefs (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  personalization_enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS price_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  category_key TEXT NOT NULL,
  price REAL NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('stated_limit','ordered','added')),
  weight REAL NOT NULL,
  source_ref TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_price_obs_user ON price_observations(user_id, category_key);
CREATE INDEX IF NOT EXISTS idx_price_obs_created ON price_observations(user_id, created_at);
CREATE TABLE IF NOT EXISTS search_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  tool TEXT NOT NULL,
  query_text TEXT,
  category_key TEXT,
  cuisine TEXT,
  stated_max_price REAL,
  min_rating REAL,
  veg INTEGER,
  result_count INTEGER
);
CREATE INDEX IF NOT EXISTS idx_search_events_user ON search_events(user_id, created_at);
CREATE TABLE IF NOT EXISTS stretch_impressions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  dish_id TEXT NOT NULL,
  category_key TEXT NOT NULL,
  price REAL NOT NULL,
  preferred_max REAL NOT NULL,
  shown_at INTEGER NOT NULL,
  added_at INTEGER,
  ordered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_stretch_user ON stretch_impressions(user_id, shown_at);

CREATE TABLE IF NOT EXISTS feature_flags (
  key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Group orders: friends add items from a shared link; host imports into their cart and uses preview_order -> confirm -> place_order.
CREATE TABLE IF NOT EXISTS group_orders (
  code TEXT PRIMARY KEY,
  host_user_id TEXT NOT NULL REFERENCES users(id),
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IMPORTED','CLOSED')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_code TEXT NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
  participant_name TEXT NOT NULL,
  diet TEXT NOT NULL DEFAULT 'nonveg' CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens TEXT NOT NULL DEFAULT '[]',
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_items_code ON group_order_items(group_code);
