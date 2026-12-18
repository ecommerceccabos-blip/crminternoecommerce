import { supabase } from "@/integrations/supabase/client";
import type { CostMap, Order } from "./finance";
import { buildCostMap, buildSkuNameMap, type SkuNameMap } from "./sku-costs";

const ORDER_COLUMNS = "bonuses,cancel_invoice_number,channel,city,created_at,discounts,doc_type,external_id,g3_cost,g3_unit_cost,gross,id,import_position,internal_order_id,invoice_number,is_ad_sale,is_cancelled,is_repeat_customer,notes,order_key,other_fees,platform_fees,purpose,quantity,refunds,reverse_shipping,sale_date,shipping_fees,sku,state,status,stock_source,title,total_meters,updated_at";

export async function fetchOrders(from?: string, to?: string): Promise<Order[]> {
  // Páginas em paralelo (antes era uma esperando a outra: ~7 mil
  // linhas em Pedidos = 8 idas em sequência ao banco, travando a
  // troca de página). Conta primeiro, busca os blocos juntos e
  // junta na ordem de importação.
  const base = () => {
    let q = supabase.from("orders").select(ORDER_COLUMNS, { count: "exact" })
      .order("import_position", { ascending: true }).order("id", { ascending: true });
    if (from) q = q.gte("sale_date", from);
    if (to) q = q.lt("sale_date", to);
    return q;
  };
  const first = await base().range(0, 999);
  if (first.error) throw first.error;
  const total = first.count ?? first.data.length;
  const pages = [first.data];
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, Math.ceil(total / 1000) - 1) }, (_, i) =>
      base().range((i + 1) * 1000, (i + 1) * 1000 + 999)),
  );
  for (const page of rest) {
    if (page.error) throw page.error;
    pages.push(page.data);
  }
  return pages.flat().map((o) => ({ ...o, buyer_name: "", document: "", cep: "", notes: (o.notes ?? "").split("\n").filter((l: string) => !/^\s*(endere[çc]o|bairro)\s*:/i.test(l)).join("\n") })) as Order[];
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
