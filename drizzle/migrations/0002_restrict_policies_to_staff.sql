CREATE OR REPLACE FUNCTION public.is_staff() RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(lower(auth.jwt() ->> 'email') LIKE '%@ccabos.app', false)
$$;
DROP POLICY IF EXISTS "auth all orders" ON public.orders;
DROP POLICY IF EXISTS "auth all costs" ON public.sku_costs;
DROP POLICY IF EXISTS "auth all ads" ON public.ad_expenses;
CREATE POLICY "staff all orders" ON public.orders FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());
CREATE POLICY "staff all costs" ON public.sku_costs FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());
CREATE POLICY "staff all ads" ON public.ad_expenses FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());