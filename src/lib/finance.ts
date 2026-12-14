import type { Tables } from "@/integrations/supabase/types";

export type Order = Tables<"orders">;
type InternalFields = "invoice_number" | "cancel_invoice_number" | "internal_order_id" | "total_meters" | "g3_cost" | "g3_unit_cost" | "stock_source" | "is_repeat_customer" | "discounts" | "purpose";
export type OrderInput = Omit<Order, "id" | "created_at" | "updated_at" | "import_position" | "notes" | InternalFields> & { notes?: string } & Partial<Pick<Order, InternalFields>>;
export type CostMap = Record<string, number>;

/**
 * Plataformas exibidas nas telas. O canal interno `manual` é só
 * correção/ajuste de planilha — não é plataforma e não deve constar
 * em gráfico, filtro nem rótulo. Os valores dele continuam contando
 * nos totais financeiros; só o nome some da exibição.
 */
export const CHANNEL_LABEL: Record<string, string> = {
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
};

export function channelLabel(channel: string): string {
  return CHANNEL_LABEL[channel] ?? "";
}

export const TZ = "America/Sao_Paulo";

export function lineDeductions(o: Pick<Order, "platform_fees" | "shipping_fees" | "reverse_shipping" | "other_fees"> & { discounts?: number | null }) {
  return Number(o.platform_fees) + Number(o.shipping_fees) + Number(o.reverse_shipping) + Number(o.other_fees) + Number(o.discounts ?? 0);
}

/** Custo G3 (CMV) de uma linha: a planilha interna conta o custo da venda mesmo quando ela foi cancelada (o cabo já foi cortado) — o TOTAL G3 da linha integrada vale, e a linha de cancelamento não zera o custo. TOTAL G3 da planilha vence a tabela de SKU. Sem custo registrado na linha, a cancelada não cai na tabela de SKU (custo 0). */
export function lineCmv(o: Pick<Order, "sku" | "quantity" | "is_cancelled"> & { g3_cost?: number | null }, costs: CostMap) {
  if (o.g3_cost != null) return Number(o.g3_cost);
  if (o.is_cancelled) return 0;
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

/**
 * Índice de volume na order_key: `canal|id|sku|volN`, com N = 1, 2, 3…
 * na ordem de importação. Vendas com 2, 3 ou 4 pacotes do mesmo SKU
 * deixam de colidir na chave e nenhum pacote é descartado. Chaves
 * antigas sem o sufixo equivalem a vol1 (volumeOfOrderKey devolve 1).
 */
export function orderKeyWithVolume(channel: string, externalId: string, sku: string, volume: number): string {
  return `${channel}|${externalId}|${sku}|vol${Math.max(1, Math.trunc(volume) || 1)}`;
}

export function volumeOfOrderKey(orderKey: string): number {
  const m = String(orderKey ?? "").match(/\|vol(\d+)$/);
  return m ? Number(m[1]) : 1;
}

/**
 * Identidade da venda dentro do canal. Normalmente é o próprio
 * external_id, mas a planilha pode repetir o mesmo ID para vendas
 * diferentes (cliente, SKU e valor diferentes). Nesse caso o
 * importador grava o segundo segmento da order_key como
 * `external_id#2`, `external_id#3`… e mantém o external_id original
 * para exibição. Agrupar por essa identidade evita juntar duas
 * vendas distintas só porque o ID veio repetido.
 */
export function saleIdentitySegment(order: { external_id: string; order_key?: string | null }): string {
  const parts = String(order.order_key ?? "").split("|");
  const segment = parts.length >= 3 ? parts[1] : "";
  if (segment && (segment === order.external_id || segment.startsWith(`${order.external_id}#`))) return segment;
  return order.external_id;
}

export function saleIdentityKey(order: { channel: string; external_id: string; order_key?: string | null }): string {
  return `${order.channel}|${saleIdentitySegment(order)}`;
}

/**
 * Junta writes repetidos da mesma order_key antes do upsert. O
 * Postgres recusa um upsert em lote com a mesma chave duas vezes
 * ("ON CONFLICT DO UPDATE command cannot affect row a second time"),
 * e a planilha interna pode tocar o mesmo pacote em mais de uma linha
 * (complemento + cancelamento, por exemplo). Campos posteriores
 * vencem, mas cancelamento nunca é desfeito e o estorno fica o maior.
 */
export function dedupeOrderWrites<T extends { order_key: string }>(rows: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const prev = byKey.get(row.order_key);
    if (!prev) {
      byKey.set(row.order_key, row);
      continue;
    }
    const merged = { ...prev, ...row } as T & Record<string, unknown>;
    const prevRecord = prev as Record<string, unknown>;
    const rowRecord = row as Record<string, unknown>;
    if (prevRecord.is_cancelled || rowRecord.is_cancelled) {
      merged.is_cancelled = true;
      merged.status = rowRecord.is_cancelled ? rowRecord.status : prevRecord.status;
      merged.refunds = Math.max(Number(prevRecord.refunds) || 0, Number(rowRecord.refunds) || 0);
    }
    byKey.set(row.order_key, merged);
  }
  return [...byKey.values()];
}

/** Pacotes de uma mesma venda, na ordem de importação (import_position, depois volume). */
export function sortPackages(packages: Order[]): Order[] {
  return [...packages].sort((a, b) =>
    (Number(a.import_position ?? 0) - Number(b.import_position ?? 0)) ||
    (volumeOfOrderKey(a.order_key) - volumeOfOrderKey(b.order_key)) ||
    String(a.id).localeCompare(String(b.id)));
}

export type ConsolidatedSale = {
  key: string; channel: Order["channel"]; external_id: string;
  packages: Order[]; representative: Order; packageCount: number;
  skuLabel: string; titleLabel: string;
  totalMeters: number; quantity: number;
  gross: number; platformFees: number; discounts: number; shippingFees: number;
  bonuses: number; refunds: number; netSale: number; totalG3: number; profit: number;
  /** METRO G3 consolidado: média ponderada totalG3/totalMeters quando há metragem e custo; senão o do primeiro pacote. */
  meterCost: number | null;
  isCancelled: boolean; status: string; cancelInvoiceNumber: string;
};

/**
 * Uma venda consolidada a partir dos seus pacotes. Valores somados por
 * pacote: Venda Bruta, Tarifa Plataforma, Cupons/Descontos, Custos Envio,
 * Bônus, Estornos, Venda Líquida, Total G3 (soma do Custo G3 efetivo de
 * cada pacote, via lineCmv) e Gordura (soma do lucro por pacote).
 * Taxas de nível de pedido da Shopee já vêm só no primeiro pacote, então
 * a soma não duplica nada. Data, cliente, plataforma e demais campos do
 * cabeçalho vêm do primeiro pacote; se algum pacote estiver cancelado, o
 * status consolidado reflete o cancelamento.
 */
export function consolidateSale(packages: Order[], costs: CostMap): ConsolidatedSale {
  const sorted = sortPackages(packages);
  const first = sorted[0]!;
  const sum = (f: (o: Order) => number) => sorted.reduce((s, o) => s + f(o), 0);
  const totalMeters = sum((o) => Number(o.total_meters) || 0);
  const totalG3 = sum((o) => lineCmv(o, costs));
  const cancelled = sorted.find((o) => o.is_cancelled);
  const distinctSkus = [...new Set(sorted.map((o) => o.sku).filter(Boolean))];
  const distinctTitles = [...new Set(sorted.map((o) => o.title).filter(Boolean))];
  return {
    key: saleIdentityKey(first),
    channel: first.channel, external_id: first.external_id,
    packages: sorted, representative: first, packageCount: sorted.length,
    skuLabel: distinctSkus.length <= 1 ? (first.sku || "") : `${first.sku} +${distinctSkus.length - 1}`,
    titleLabel: distinctTitles.length <= 1 ? (first.title || "") : `${first.title} +${distinctTitles.length - 1}`,
    totalMeters, quantity: sum((o) => Number(o.quantity) || 0),
    gross: sum((o) => Number(o.gross) || 0),
    platformFees: sum((o) => Number(o.platform_fees) || 0),
    discounts: sum((o) => Number(o.discounts ?? 0) || 0),
    shippingFees: sum((o) => Number(o.shipping_fees) || 0),
    bonuses: sum((o) => Number(o.bonuses) || 0),
    refunds: sum((o) => Number(o.refunds) || 0),
    netSale: sum((o) => lineNetSale(o)),
    totalG3, profit: sum((o) => lineProfit(o, costs)),
    meterCost: totalMeters > 0 && totalG3 > 0 ? totalG3 / totalMeters : lineMeterCost(first),
    isCancelled: sorted.some((o) => o.is_cancelled),
    status: cancelled ? cancelled.status : first.status,
    cancelInvoiceNumber: sorted.map((o) => o.cancel_invoice_number).find(Boolean) ?? "",
  };
}

/** Agrupa pedidos por venda (identidade do canal), na ordem em que aparecem. */
export function groupSales(orders: Order[]): Order[][] {
  const groups = new Map<string, Order[]>();
  for (const o of orders) {
    const k = saleIdentityKey(o);
    groups.set(k, [...(groups.get(k) ?? []), o]);
  }
  return [...groups.values()].map(sortPackages);
}

export function consolidateSales(orders: Order[], costs: CostMap): ConsolidatedSale[] {
  return groupSales(orders).map((pkgs) => consolidateSale(pkgs, costs));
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
    sales.add(saleIdentityKey(o));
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

export type SameMonthYear = {
  year: string;
  dre: Dre;
  grossChange: number | null;
  salesChange: number | null;
  profitChange: number | null;
  marginChange: number | null;
};

/**
 * Histórico do mesmo mês em cada ano até o ano selecionado. O ano
 * selecionado entra mesmo sem vendas, para o mês atual ficar visível
 * ao lado dos anos anteriores assim que as planilhas forem subidas.
 */
export function sameMonthHistory(orders: Order[], costs: CostMap, month: string): SameMonthYear[] {
  const selectedYear = month.slice(0, 4);
  const selectedMonth = month.slice(5, 7);
  const byYear = new Map<string, Order[]>();
  byYear.set(selectedYear, []);
  for (const order of orders) {
    const key = dayKey(order.sale_date);
    const year = key.slice(0, 4);
    if (key.slice(5, 7) !== selectedMonth || year > selectedYear) continue;
    const rows = byYear.get(year) ?? [];
    rows.push(order);
    byYear.set(year, rows);
  }
  const change = (current: number, previous: number | undefined) =>
    previous == null || previous === 0 ? null : (current - previous) / Math.abs(previous);
  let previous: Dre | undefined;
  return [...byYear.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([year, rows]) => {
    const dre = computeDre(rows, costs);
    const result = {
      year,
      dre,
      grossChange: change(dre.gross, previous?.gross),
      salesChange: change(dre.salesCount, previous?.salesCount),
      profitChange: change(dre.profit, previous?.profit),
      marginChange: previous ? dre.margin - previous.margin : null,
    };
    previous = dre;
    return result;
  });
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const fmtBRL = (n: number) => brl.format(n || 0);
export const fmtPct = (n: number) => `${(n * 100).toFixed(1).replace(".", ",")}%`;
export const fmtNum = (n: number) => new Intl.NumberFormat("pt-BR").format(n || 0);
export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });

/**
 * Dia da semana, fim de semana e feriado — sempre calculados a partir da
 * data (AAAA-MM-DD no início do ISO), nunca lidos da planilha. O cálculo
 * usa Date.UTC, que é determinístico e não depende do relógio do servidor
 * para o ano nem do fuso horário do navegador.
 */
export const WEEKDAY_SHORT_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;
export const WEEKDAY_FULL_PT = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"] as const;

export function weekdayIndexFromISO(iso: string): number | null {
  const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); // 0 = domingo … 6 = sábado
}

/** "Seg", "Ter", … "Dom". Retorna "" quando a data é inválida. */
export function getWeekdayLabel(iso: string): string {
  const i = weekdayIndexFromISO(iso);
  return i == null ? "" : WEEKDAY_SHORT_PT[i]!;
}

/** "segunda-feira", "terça-feira", … Retorna "" quando a data é inválida. */
export function getWeekdayLabelFull(iso: string): string {
  const i = weekdayIndexFromISO(iso);
  return i == null ? "" : WEEKDAY_FULL_PT[i]!;
}

export function isWeekend(iso: string): boolean {
  const i = weekdayIndexFromISO(iso);
  return i === 0 || i === 6;
}

/** Domingo de Páscoa pelo algoritmo gregoriano anônimo. Retorna { month: 3 | 4, day }. */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = março, 4 = abril
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function addDaysUTC(year: number, month: number, day: number, delta: number): { year: number; month: number; day: number } {
  const t = new Date(Date.UTC(year, month - 1, day) + delta * 86400000);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

export type HolidayKind = "feriado" | "ponto facultativo";
export type HolidayInfo = { name: string; kind: HolidayKind };

const FIXED_HOLIDAYS: Record<string, string> = {
  "01-01": "Confraternização Universal",
  "04-21": "Tiradentes",
  "05-01": "Dia do Trabalhador",
  "09-07": "Independência do Brasil",
  "10-12": "Nossa Senhora Aparecida",
  "11-02": "Finados",
  "11-15": "Proclamação da República",
  "11-20": "Dia Nacional de Zumbi e da Consciência Negra",
  "12-25": "Natal",
};

/**
 * Feriado brasileiro da data, ou null. Carnaval (segunda e terça) e Corpus
 * Christi são ponto facultativo no calendário federal — sinalizados como
 * "ponto facultativo", não como feriado nacional. Sexta-feira Santa é
 * feriado nacional.
 */
export function getBrazilHoliday(iso: string): HolidayInfo | null {
  const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const key = `${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const fixed = FIXED_HOLIDAYS[key];
  if (fixed) return { name: fixed, kind: "feriado" };
  const e = easterSunday(y);
  const movable: { delta: number; name: string; kind: HolidayKind }[] = [
    { delta: -48, name: "Carnaval (segunda-feira)", kind: "ponto facultativo" },
    { delta: -47, name: "Carnaval (terça-feira)", kind: "ponto facultativo" },
    { delta: -2, name: "Sexta-feira Santa", kind: "feriado" },
    { delta: 60, name: "Corpus Christi", kind: "ponto facultativo" },
  ];
  for (const mv of movable) {
    const t = addDaysUTC(y, e.month, e.day, mv.delta);
    if (t.month === mo && t.day === d) return { name: mv.name, kind: mv.kind };
  }
  return null;
}

export function isHoliday(iso: string): boolean {
  return getBrazilHoliday(iso)?.kind === "feriado";
}

export function isOptionalHoliday(iso: string): boolean {
  return getBrazilHoliday(iso)?.kind === "ponto facultativo";
}

export type DayType = "util" | "fim de semana" | "feriado" | "ponto facultativo";

/**
 * Tipo do dia para o Dashboard, em categorias exclusivas. Precedência:
 * feriado nacional primeiro, depois ponto facultativo, depois fim de
 * semana — um feriado que cai no domingo conta como feriado, não como
 * fim de semana.
 */
export function getDayType(iso: string): DayType {
  const h = getBrazilHoliday(iso);
  if (h?.kind === "feriado") return "feriado";
  if (h?.kind === "ponto facultativo") return "ponto facultativo";
  if (isWeekend(iso)) return "fim de semana";
  return "util";
}

export function getDayFlags(iso: string): {
  weekdayLabel: string;
  weekdayIndex: number | null;
  isWeekend: boolean;
  holiday: HolidayInfo | null;
  dayType: DayType;
} {
  return {
    weekdayLabel: getWeekdayLabel(iso),
    weekdayIndex: weekdayIndexFromISO(iso),
    isWeekend: isWeekend(iso),
    holiday: getBrazilHoliday(iso),
    dayType: getDayType(iso),
  };
}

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
