CREATE OR REPLACE FUNCTION public.recompute_repeat_customers()
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  WITH firsts AS (
    SELECT regexp_replace(document, '\D', '', 'g') AS doc,
           (array_agg(channel || '|' || external_id ORDER BY sale_date, external_id))[1] AS first_sale
    FROM public.orders
    WHERE regexp_replace(document, '\D', '', 'g') <> ''
    GROUP BY 1
  )
  UPDATE public.orders o
  SET is_repeat_customer = (f.first_sale IS NOT NULL AND f.first_sale <> o.channel || '|' || o.external_id)
  FROM public.orders o2
  LEFT JOIN firsts f ON f.doc = regexp_replace(o2.document, '\D', '', 'g')
  WHERE o2.id = o.id
    AND o.is_repeat_customer IS DISTINCT FROM (f.first_sale IS NOT NULL AND f.first_sale <> o.channel || '|' || o.external_id);
$$;
REVOKE EXECUTE ON FUNCTION public.recompute_repeat_customers() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.recompute_repeat_customers() TO authenticated, service_role;