-- Phase 1: Waiter duty status & idempotency keys

ALTER TABLE public.staff_members
    ADD COLUMN IF NOT EXISTS is_on_duty BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_restaurant_idempotency
    ON public.orders(restaurant_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.service_requests
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_requests_restaurant_idempotency
    ON public.service_requests(restaurant_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
