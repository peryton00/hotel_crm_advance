-- Phase 1: Dedicated Waiter App, Service Requests & Push Tokens

ALTER TABLE tables ADD COLUMN assigned_waiter_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN assigned_waiter_id TEXT REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS service_requests (
    id TEXT PRIMARY KEY,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    seating_session_id TEXT,
    assigned_waiter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    request_type TEXT NOT NULL CHECK (request_type IN ('CALL_WAITER','WATER','CUTLERY','BILL','CUSTOM','ORDER_READY')),
    note TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACKNOWLEDGED','DONE')),
    acknowledged_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_service_requests_restaurant_status
    ON service_requests(restaurant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_service_requests_table_created
    ON service_requests(table_id, created_at DESC);

CREATE TABLE IF NOT EXISTS staff_push_tokens (
    id TEXT PRIMARY KEY,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    staff_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    push_token TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'expo',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (restaurant_id, staff_id, push_token)
);

CREATE INDEX IF NOT EXISTS idx_staff_push_tokens_staff
    ON staff_push_tokens(restaurant_id, staff_id);
