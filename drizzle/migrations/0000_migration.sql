CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_key text NOT NULL UNIQUE,
  channel text NOT NULL CHECK (channel IN ('mercadolivre','shopee','manual')),
  external_id text NOT NULL,
  sale_date timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT '',
  is_cancelled boolean NOT NULL DEFAULT false,
  sku text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  quantity numeric NOT NULL DEFAULT 1,
  gross numeric NOT NULL DEFAULT 0,
  platform_fees numeric NOT NULL DEFAULT 0,
  shipping_fees numeric NOT NULL DEFAULT 0,
  reverse_shipping numeric NOT NULL DEFAULT 0,
  other_fees numeric NOT NULL DEFAULT 0,
  bonuses numeric NOT NULL DEFAULT 0,
  refunds numeric NOT NULL DEFAULT 0,
  is_ad_sale boolean NOT NULL DEFAULT false,
  buyer_name text NOT NULL DEFAULT '',
  document text NOT NULL DEFAULT '',
  doc_type text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT '',
  cep text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_sale_date_idx ON public.orders(sale_date);
CREATE INDEX orders_external_idx ON public.orders(channel, external_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO authenticated;
GRANT ALL ON public.orders TO service_role;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth all orders" ON public.orders FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE TABLE public.sku_costs (
  sku text PRIMARY KEY,
  description text NOT NULL DEFAULT '',
  unit_cost numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sku_costs TO authenticated;
GRANT ALL ON public.sku_costs TO service_role;
ALTER TABLE public.sku_costs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth all costs" ON public.sku_costs FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE TABLE public.ad_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month date NOT NULL,
  channel text NOT NULL DEFAULT 'mercadolivre',
  amount numeric NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ad_expenses TO authenticated;
GRANT ALL ON public.ad_expenses TO service_role;
ALTER TABLE public.ad_expenses ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth all ads" ON public.ad_expenses FOR ALL TO authenticated USING (true) WITH CHECK (true);