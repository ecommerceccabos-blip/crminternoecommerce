CREATE SEQUENCE public.orders_import_position_seq;
ALTER TABLE public.orders ADD COLUMN import_position bigint DEFAULT nextval('public.orders_import_position_seq');
ALTER SEQUENCE public.orders_import_position_seq OWNED BY public.orders.import_position;
GRANT USAGE, SELECT ON SEQUENCE public.orders_import_position_seq TO authenticated, service_role;
WITH ranked AS (
 SELECT id, row_number() OVER (ORDER BY created_at, CASE id::text WHEN '5b9e6976-5461-475d-a50e-5f7da4eb23e3' THEN 1 WHEN '2d6e34a4-8198-4608-9f99-2ccfcdca4508' THEN 2 WHEN 'f7a20bc7-8b8e-4064-9da6-a13b7c47ea3d' THEN 3 WHEN '098e389f-e29e-4614-bfc0-4c78d436660c' THEN 4 ELSE 5 END, id) AS position FROM public.orders
) UPDATE public.orders o SET import_position = ranked.position FROM ranked WHERE o.id = ranked.id;
SELECT setval('public.orders_import_position_seq', COALESCE((SELECT max(import_position) FROM public.orders), 0) + 1, false);
ALTER TABLE public.orders ADD COLUMN g3_unit_cost numeric;
COMMENT ON COLUMN public.orders.import_position IS 'Permanent sheet insertion order; existing rows keep their position on reimport.';
COMMENT ON COLUMN public.orders.g3_unit_cost IS 'METRO G3: historical merchandise cost per meter from the sheet, distinct from LANCE (total_meters).';
CREATE FUNCTION public.preserve_order_import_position() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$ BEGIN NEW.import_position := OLD.import_position; RETURN NEW; END; $$;
CREATE TRIGGER preserve_order_import_position BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.preserve_order_import_position();