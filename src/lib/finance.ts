import type { Tables } from "@/integrations/supabase/types";

export type Order = Tables<"orders">;
type InternalFields = "invoice_number" | "cancel_invoice_number" | "internal_order_id" | "total_meters" | "g3_cost" | "g3_unit_cost" | "stock_source" | "is_repeat_customer" | "discounts" | "purpose";
export type OrderInput = Omit<Order, "id" | "created_at" | "updated_at" | "import_position" | "notes" | InternalFields> & { notes?: string } & Partial<Pick<Order, InternalFields>>;
export type CostMap = Record<string, number>;

export const CHANNEL_LABEL: Record<string, string> = {
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  manual: "Manual",
};

export const TZ = "America/Sao_Paulo";

export function lineDeductions(o: Pick<Order, "platform_fees" | "shipping_fees" | "reverse_shipping" | "other_fees"> & { discounts?: number | null }) {
  return Number(o.platform_fees) + Number(o.shipping_fees) + Number(o.reverse_shipping) + Number(o.other_fees) + Number(o.discounts ?? 0);
}

/** Custo G3 (CMV) of a line: cancelled lines have no merchandise cost; TOTAL G3 from the internal sheet wins over the SKU table. */
export function lineCmv(o: Pick<Order, "sku" | "quantity" | "is_cancelled"> & { g3_cost?: number | null }, costs: CostMap) {
  if (o.is_cancelled) return 0;
  if (o.g3_cost != null) return Number(o.g3_cost);
  return Number(o.quantity) * (costs[o.sku] ?? 0);
}

/** Venda de publicidade: 10% fixos da venda bruta contam como custo de ADS (exceto canceladas). */
export const AD_SALE_RATE = 0.1;
export function lineAdCost(o: Pick<Order, "gross" | "is_cancelled"> & { is_ad_sale?: boolean | null }) {
  return o.is_ad_sale && !o.is_cancelled ? Math.round(Number(o.gross) * AD_SALE_RATE * 100) / 100 : 0;
}

export function lineMeterCost(o: Pick<Order, "g3_unit_cost" | "g3_cost" | "total_meters">): number | null {
  if (o.g3_unit_cost != null) return Number(o.g3_unit_cost);
  return o.g3_cost != null && Number(o.total_meters) > 0 ? Number(o.g3_cost) / Number(o.total_meters) : null;
}

export function lineNetSale(o: Order) {
  return Number(o.gross) - lineDeductions(o) + Number(o.bonuses);
}

export function lineProfit(o: Order, costs: CostMap) {
  return Number(o.gross) - Number(o.refunds) - lineDeductions(o) + Number(o.bonuses) - lineCmv(o, costs) - lineAdCost(o);
}

export type Dre = {
  gross: number;
  refunds: number;
  net: number;
  salesCount: number;
  ticket: number;
  deductions: number;
  bonuses: number;
  cmv: number;
  ads: number;
  profit: number;
  margin: number;
  missingCostSkus: string[];
};

export function computeDre(orders: Order[], costs: CostMap): Dre {
  let ads = 0;
  let gross = 0, refunds = 0, deductions = 0, bonuses = 0, cmv = 0;
  const sales = new Set<string>();
  const missing = new Set<string>();
  for (const o of orders) {
    gross += Number(o.gross);
    refunds += Number(o.refunds);
    deductions += lineDeductions(o);
    bonuses += Number(o.bonuses);
    cmv += lineCmv(o, costs);
    ads += lineAdCost(o);
    sales.add(`${o.channel}|${o.external_id}`);
    if (!o.is_cancelled && o.sku && o.g3_cost == null && costs[o.sku] === undefined) missing.add(o.sku);
  }
  const net = gross - refunds;
  const profit = net - deductions + bonuses - cmv - ads;
  return {
    gross, refunds, net, salesCount: sales.size,
    ticket: sales.size ? gross / sales.size : 0,
    deductions, bonuses, cmv, ads, profit,
    margin: net > 0 ? profit / net : 0,
    missingCostSkus: [...missing],
  };
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const fmtBRL = (n: number) => brl.format(n || 0);
export const fmtPct = (n: number) => `${(n * 100).toFixed(1).replace(".", ",")}%`;
export const fmtNum = (n: number) => new Intl.NumberFormat("pt-BR").format(n || 0);
export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });

export function monthRange(ym: string): [string, string] {
  const [y = 2000, m = 1] = ym.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return [`${ym}-01T00:00:00-03:00`, `${next}-01T00:00:00-03:00`];
}
export function currentMonth() {
  return new Date().toLocaleDateString("en-CA", { timeZone: TZ }).slice(0, 7);
}

export function docType(doc: string) {
  const d = doc.replace(/\D/g, "");
  if (d.length === 14) return "CNPJ";
  if (d.length === 11) return "CPF";
  return "";
}

export function normCity(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
