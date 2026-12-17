import { supabase } from "@/integrations/supabase/client";
import type { CostMap, Order } from "./finance";
import { buildCostMap, buildSkuNameMap, type SkuNameMap } from "./sku-costs";

export async function fetchOrders(from?: string, to?: string): Promise<Order[]> {
  const all: Order[] = [];
  for (let page = 0; ; page++) {
    let q = supabase.from("orders").select("*").order("import_position", { ascending: true }).order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
    if (from) q = q.gte("sale_date", from);
    if (to) q = q.lt("sale_date", to);
    const { data, error } = await q;
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  return all;
}

export async function fetchCosts(): Promise<{ rows: { sku: string; description: string; unit_cost: number }[]; map: CostMap; names: SkuNameMap }> {
  const { data, error } = await supabase.from("sku_costs").select("*").order("sku");
  if (error) throw error;
  // Preço zerado = linha só com título: fora do mapa, senão a venda
  // sem Custo G3 gravado calcularia custo R$ 0 e sairia do aviso.
  return { rows: data, map: buildCostMap(data), names: buildSkuNameMap(data) };
}

export async function fetchAds(from?: string, to?: string) {
  let q = supabase.from("ad_expenses").select("*").order("month", { ascending: false });
  if (from) q = q.gte("month", from.slice(0, 10));
  if (to) q = q.lt("month", to.slice(0, 10));
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
