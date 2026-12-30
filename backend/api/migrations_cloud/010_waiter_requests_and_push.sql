-- Phase 1: Dedicated Waiter App, Service Requests & Push Tokens

ALTER TABLE public.tables
    ADD COLUMN IF NOT EXISTS assigned_waiter_id UUID REFERENCES public.staff_members(id) ON DELETE SET NULL;

ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS assigned_waiter_id UUID REFERENCES public.staff_members(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.service_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
    table_id UUID NOT NULL REFERENCES public.tables(id) ON DELETE CASCADE,
    seating_session_id VARCHAR(100),
    assigned_waiter_id UUID REFERENCES public.staff_members(id) ON DELETE SET NULL,
    request_type VARCHAR(30) NOT NULL CHECK (request_type IN ('CALL_WAITER','WATER','CUTLERY','BILL','CUSTOM','ORDER_READY')),
    note TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACKNOWLEDGED','DONE')),
    acknowledged_by UUID REFERENCES public.staff_members(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.service_requests ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_service_requests_restaurant_status
    ON public.service_requests(restaurant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_service_requests_table_created
    ON public.service_requests(table_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.staff_push_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
    push_token TEXT NOT NULL,
    platform VARCHAR(30) NOT NULL DEFAULT 'expo',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_staff_push_token UNIQUE (restaurant_id, staff_id, push_token)
);

ALTER TABLE public.staff_push_tokens ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_staff_push_tokens_staff
    ON public.staff_push_tokens(restaurant_id, staff_id);
