-- Waiter app support: table/order waiter assignment, service requests, push tokens, duty & idempotency

ALTER TABLE tables
    ADD COLUMN IF NOT EXISTS assigned_waiter_id UUID REFERENCES staff_members(id) ON DELETE SET NULL;

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS assigned_waiter_id UUID REFERENCES staff_members(id) ON DELETE SET NULL;

ALTER TABLE staff_members
    ADD COLUMN IF NOT EXISTS is_on_duty BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_restaurant_idempotency
    ON orders(restaurant_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS service_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    table_id UUID NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    seating_session_id VARCHAR(100),
    assigned_waiter_id UUID REFERENCES staff_members(id) ON DELETE SET NULL,
    request_type VARCHAR(30) NOT NULL CHECK (request_type IN ('CALL_WAITER','WATER','CUTLERY','BILL','CUSTOM','ORDER_READY')),
    note TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACKNOWLEDGED','DONE')),
    acknowledged_by UUID REFERENCES staff_members(id) ON DELETE SET NULL,
    idempotency_key VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_requests_restaurant_status
    ON service_requests(restaurant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_service_requests_table_created
    ON service_requests(table_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_service_requests_restaurant_idempotency
    ON service_requests(restaurant_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS staff_push_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES staff_members(id) ON DELETE CASCADE,
    push_token TEXT NOT NULL,
    platform VARCHAR(30) NOT NULL DEFAULT 'expo',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_staff_push_token UNIQUE (restaurant_id, staff_id, push_token)
);

CREATE INDEX IF NOT EXISTS idx_staff_push_tokens_staff
    ON staff_push_tokens(restaurant_id, staff_id);
