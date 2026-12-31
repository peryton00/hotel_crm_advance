-- Phase 1: Waiter duty status & idempotency keys

ALTER TABLE users ADD COLUMN is_on_duty INTEGER NOT NULL DEFAULT 1;

ALTER TABLE orders ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_restaurant_idempotency
    ON orders(restaurant_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

ALTER TABLE service_requests ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_requests_restaurant_idempotency
    ON service_requests(restaurant_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
