ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS invoice_number text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cancel_invoice_number text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS internal_order_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS total_meters numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS g3_cost numeric,
  ADD COLUMN IF NOT EXISTS stock_source text NOT NULL DEFAULT 'ccabos',
  ADD COLUMN IF NOT EXISTS is_repeat_customer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS discounts numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT '';