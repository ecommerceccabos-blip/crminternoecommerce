import { BR_STATES } from "./br-geo";
import { channelLabel, dayKey, getDayType, groupSales, saleIdentityKey, weekdayIndexFromISO, type DayType, type Order } from "./finance";
import { regionStates } from "./sales-geography";

/**
 * Agregações do dashboard aprovado (mapa/regiões, fluxo mensal, cards e
 * tabelas). Tudo sai dos pedidos reais do período: bruto inclui linhas
 * canceladas e a linha de cancelamento, como no DRE ("conta como a
 * planilha"); contagens de vendas usam saleIdentityKey, nunca linhas de
 * pacote. Tabelas de tipo de dia / Top 10 usam só linhas não canceladas,
 * como nos painéis originais.
 */

export const DASHBOARD_REGIONS = ["Sudeste", "Nordeste", "Sul", "Centro-Oeste", "Norte"] as const;
export type DashboardRegion = (typeof DASHBOARD_REGIONS)[number];

const REGION_BY_KEY: Record<string, DashboardRegion> = {
  norte: "Norte",
  nordeste: "Nordeste",
  "centro-oeste": "Centro-Oeste",
  sudeste: "Sudeste",
  sul: "Sul",
};

/** Região do pedido: UF conhecida vence; destino só com região resolve pelos helpers compartilhados. */
export function regionOfOrder(order: Pick<Order, "state" | "city">): DashboardRegion | null {
  const uf = String(order.state ?? "").trim().toUpperCase();
  const byUf = BR_STATES[uf]?.region;
  if (byUf && (DASHBOARD_REGIONS as readonly string[]).includes(byUf)) return byUf as DashboardRegion;
  for (const value of [order.state, order.city]) {
    const states = regionStates(value ?? "");
    if (!states) continue;
    for (const [key, region] of Object.entries(REGION_BY_KEY)) {
      if (regionStates(key) === states) return region;
    }
    // regionStates devolve a mesma referência do mapa; o laço acima cobre,
    // mas mantemos um fallback pela UF membro.
    const member = BR_STATES[states[0] ?? ""]?.region;
    if (member && (DASHBOARD_REGIONS as readonly string[]).includes(member)) return member as DashboardRegion;
  }
  return null;
}

export function filterOrdersByRegion(orders: Order[], region: DashboardRegion | null): Order[] {
  if (!region) return orders;
  return orders.filter((o) => regionOfOrder(o) === region);
}

export type RegionTotal = { region: string; gross: number; refunds: number };

/**
 * Bruto e cancelamentos por região. Inclui canceladas para somar com o
 * DRE; pedidos sem região identificável entram em "N/I" (só quando
 * existem) para a soma continuar fechando com o painel fixo.
 */
export function regionTotals(orders: Order[]): RegionTotal[] {
  const map = new Map<string, RegionTotal>(DASHBOARD_REGIONS.map((r) => [r, { region: r, gross: 0, refunds: 0 }]));
  for (const o of orders) {
    const region = regionOfOrder(o) ?? "N/I";
    const entry = map.get(region) ?? { region, gross: 0, refunds: 0 };
    entry.gross += Number(o.gross) || 0;
    entry.refunds += Number(o.refunds) || 0;
    map.set(region, entry);
  }
  return [...map.values()].filter((r) => r.region !== "N/I" || r.gross !== 0 || r.refunds !== 0);
}

/** Fluxo de faturamento por mês do ano (bruto, canceladas incluídas). */
export function monthlyGross(orders: Order[], year: string): number[] {
  const months = Array.from({ length: 12 }, () => 0);
  for (const o of orders) {
    const key = dayKey(o.sale_date);
    if (key.slice(0, 4) !== year) continue;
    const month = Number(key.slice(5, 7)) - 1;
    if (month >= 0 && month < 12) months[month]! += Number(o.gross) || 0;
  }
  return months;
}

/** Fluxo de faturamento por dia do mês escolhido (AAAA-MM), canceladas incluídas. */
export function dailyGross(orders: Order[], yearMonth: string): number[] {
  const [year = 2000, month = 1] = yearMonth.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days = Array.from({ length: daysInMonth }, () => 0);
  for (const o of orders) {
    const key = dayKey(o.sale_date);
    if (key.slice(0, 7) !== yearMonth) continue;
    const day = Number(key.slice(8, 10)) - 1;
    if (day >= 0 && day < daysInMonth) days[day]! += Number(o.gross) || 0;
  }
  return days;
}

export type SplitSide = { label: string; value: number; sales: number; clients?: number };

/**
 * Indicador sem dado não aparece: fatia só entra se tiver venda ou valor
 * no período. Se todas forem zeradas, o card inteiro some na tela.
 */
export function visibleSides(sides: SplitSide[]): SplitSide[] {
  return sides.filter((s) => s.sales > 0 || s.value !== 0);
}

function splitBy(orders: Order[], labelA: string, labelB: string, isB: (o: Order) => boolean): SplitSide[] {
  const a: SplitSide = { label: labelA, value: 0, sales: 0 };
  const b: SplitSide = { label: labelB, value: 0, sales: 0 };
  const salesA = new Set<string>();
  const salesB = new Set<string>();
  for (const o of orders) {
    const side = isB(o) ? b : a;
    side.value += Number(o.gross) || 0;
    (isB(o) ? salesB : salesA).add(saleIdentityKey(o));
  }
  a.sales = salesA.size;
  b.sales = salesB.size;
  return visibleSides([a, b]);
}

/** Consumidor final (CPF/sem documento) x CNPJ, com clientes distintos. */
export function customerSplit(orders: Order[]): SplitSide[] {
  const sides = splitBy(orders, "Consumidor final", "CNPJ", (o) => o.doc_type === "CNPJ");
  const clients = new Map<string, Set<string>>(sides.map((s) => [s.label, new Set<string>()]));
  for (const o of orders) {
    const key = String(o.document || o.buyer_name || "").trim();
    if (key) clients.get(o.doc_type === "CNPJ" ? "CNPJ" : "Consumidor final")?.add(key);
  }
  for (const side of sides) side.clients = clients.get(side.label)?.size ?? 0;
  return sides;
}

/**
 * Card consumidor final x CNPJ: some quando o período não tem nenhum
 * documento coletado e, especificamente em 2025 (coleta incompleta),
 * fica sempre oculto mesmo se algum documento existir.
 */
export function showCustomerCard(orders: Order[], periodYear: string): boolean {
  if (periodYear === "2025") return false;
  return orders.some((o) => String(o.document ?? "").trim() !== "");
}

const formatCategoryLabel = (raw: string) =>
  raw
    .trim()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

/**
 * Plataformas derivadas dos canais presentes nos pedidos do período:
 * canal novo entra sozinho (rótulo conhecido ou nome formatado) e
 * plataforma sem venda no período não aparece. Manual é correção e
 * não aparece nem entra no denominador. Conhecidas mantêm a ordem
 * Mercado Livre, Shopee, Amazon; novas vêm depois, por bruto.
 */
export function platformSplit(orders: Order[]): SplitSide[] {
  const knownOrder = ["mercadolivre", "shopee", "amazon"];
  const byChannel = new Map<string, { side: SplitSide; sales: Set<string> }>();
  for (const o of orders) {
    const channel = String(o.channel ?? "").trim().toLowerCase();
    const label = channelLabel(channel);
    if (!label) continue; // manual/balcão/WhatsApp nunca é plataforma
    const entry = byChannel.get(channel) ?? {
      side: { label, value: 0, sales: 0 },
      sales: new Set<string>(),
    };
    entry.side.value += Number(o.gross) || 0;
    entry.sales.add(saleIdentityKey(o));
    byChannel.set(channel, entry);
  }
  const sides = [...byChannel.entries()].map(([channel, entry]) => {
    entry.side.sales = entry.sales.size;
    return { channel, side: entry.side };
  });
  sides.sort((a, b) => {
    const ia = knownOrder.indexOf(a.channel);
    const ib = knownOrder.indexOf(b.channel);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? knownOrder.length : ia) - (ib < 0 ? knownOrder.length : ib);
    return b.side.value - a.side.value || a.side.label.localeCompare(b.side.label);
  });
  return visibleSides(sides.map((s) => s.side));
}

/** Texto realmente preenchido: vazio, traço e "não informado" não são dado. */
const filledText = (value: unknown): string => {
  const text = String(value ?? "").trim();
  return /^(-|—|–|n\/i|nao informado|não informado)$/i.test(text) ? "" : text;
};

/** Cliente identificado na venda: nome ou documento preenchido. */
export function hasIdentifiedClient(order: Pick<Order, "buyer_name" | "document">): boolean {
  return filledText(order.buyer_name) !== "" || filledText(order.document).replace(/\D/g, "") !== "";
}

/**
 * Origem do estoque derivada dos valores preenchidos (Ccabos, Full e
 * qualquer novo). Venda sem stock_source não assume Ccabos: fica fora
 * do card e, sem nenhuma preenchida no período, o card some.
 */
export function stockSplit(orders: Order[]): SplitSide[] {
  const labels: Record<string, string> = { ccabos: "Ccabos", full: "Full" };
  const bySource = new Map<string, { side: SplitSide; sales: Set<string> }>();
  for (const o of orders) {
    const source = filledText(o.stock_source).toLowerCase();
    if (!source) continue;
    const entry = bySource.get(source) ?? {
      side: { label: labels[source] ?? formatCategoryLabel(source), value: 0, sales: 0 },
      sales: new Set<string>(),
    };
    entry.side.value += Number(o.gross) || 0;
    entry.sales.add(saleIdentityKey(o));
    bySource.set(source, entry);
  }
  const order = ["ccabos", "full"];
  return visibleSides(
    [...bySource.entries()]
      .sort(([a], [b]) => {
        const ia = order.indexOf(a);
        const ib = order.indexOf(b);
        return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
      })
      .map(([, entry]) => {
        entry.side.sales = entry.sales.size;
        return entry.side;
      }),
  );
}

export function organicSplit(orders: Order[]): SplitSide[] {
  return splitBy(orders, "Orgânicas", "Publicidade", (o) => !!o.is_ad_sale);
}

/**
 * Cliente novo x recompra só com cliente identificado (nome/documento):
 * sem identificação não dá para saber se é novo, então a venda fica fora
 * e, sem nenhum cliente identificado no período, o card some em vez de
 * mostrar 100% cliente novo por falta de dado.
 */
export function repeatSplit(orders: Order[]): SplitSide[] {
  return splitBy(orders.filter(hasIdentifiedClient), "Cliente novo", "Recompra", (o) => !!o.is_repeat_customer);
}

/** Pedidos por dia da semana (Seg..Dom), 1 por venda distinta. */
export function weekdayFlow(orders: Order[]): number[] {
  const week = Array.from({ length: 7 }, () => 0);
  for (const packages of groupSales(orders)) {
    const first = packages[0];
    if (!first) continue;
    const wi = weekdayIndexFromISO(dayKey(first.sale_date));
    if (wi == null) continue;
    week[(wi + 6) % 7]!++;
  }
  return week;
}

const DAY_TYPE_ROWS: { tipo: DayType; label: string }[] = [
  { tipo: "util", label: "Útil" },
  { tipo: "fim de semana", label: "Fim de semana" },
  { tipo: "feriado", label: "Feriado" },
  { tipo: "ponto facultativo", label: "Ponto facultativo" },
];

/** Vendas por tipo de dia: só linhas não canceladas, como o painel original. */
export function dayTypeRows(orders: Order[]): { label: string; sales: number; gross: number }[] {
  const rows = DAY_TYPE_ROWS.map((r) => ({ label: r.label, sales: 0, gross: 0 }));
  for (const o of orders) {
    if (o.is_cancelled) continue;
    const index = DAY_TYPE_ROWS.findIndex((r) => r.tipo === getDayType(dayKey(o.sale_date)));
    const row = rows[index]!;
    row.sales++;
    row.gross += Number(o.gross) || 0;
  }
  // Tipo de dia sem venda no período não vira indicador zerado.
  return rows.filter((r) => r.sales > 0);
}

export function topSkus(orders: Order[], limit = 10): { sku: string; title: string; qty: number; gross: number }[] {
  const map = new Map<string, { sku: string; title: string; qty: number; gross: number }>();
  for (const o of orders) {
    if (o.is_cancelled) continue;
    // Sem SKU nem título não há produto para rankear: fora do Top 10.
    if (!filledText(o.sku) && !filledText(o.title)) continue;
    const key = o.sku || o.title;
    const entry = map.get(key) ?? { sku: o.sku, title: o.title, qty: 0, gross: 0 };
    entry.qty += Number(o.quantity) || 0;
    entry.gross += Number(o.gross) || 0;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty || b.gross - a.gross).slice(0, limit);
}

/**
 * Top 10 Clientes só com cliente identificado: venda sem nome/documento
 * não vira um cliente "—" com todas as vendas e, sem nenhum cliente
 * identificado no período, o card some.
 */
export function topClients(orders: Order[], limit = 10): { name: string; sales: number; gross: number }[] {
  const map = new Map<string, { name: string; gross: number; keys: Set<string> }>();
  for (const o of orders) {
    if (o.is_cancelled || !hasIdentifiedClient(o)) continue;
    const name = filledText(o.buyer_name) || filledText(o.document);
    const entry = map.get(name) ?? { name, gross: 0, keys: new Set<string>() };
    entry.gross += Number(o.gross) || 0;
    entry.keys.add(saleIdentityKey(o));
    map.set(name, entry);
  }
  return [...map.values()]
    .map((x) => ({ name: x.name, sales: x.keys.size, gross: x.gross }))
    .sort((a, b) => b.gross - a.gross)
    .slice(0, limit);
}
