import type { Tables } from "@/integrations/supabase/types";
import { isImmutableSaleDate, isLockedSaleDate, saleYear } from "./locked-years";
import { canonicalSku, DESOVA_SKU } from "./sku-costs";

export { EXISTING_LOCKED_YEARS, LOCKED_YEARS, existingLockedReason, existingLockedYearOf, isExistingLockedSaleDate, isImmutableSaleDate, isLockedSaleDate, lockedYearOf, lockedYearReason } from "./locked-years";

export type Order = Tables<"orders">;
type InternalFields = "invoice_number" | "cancel_invoice_number" | "internal_order_id" | "total_meters" | "g3_cost" | "g3_unit_cost" | "stock_source" | "is_repeat_customer" | "discounts" | "purpose";
export type OrderInput = Omit<Order, "id" | "created_at" | "updated_at" | "import_position" | "notes" | InternalFields> & { notes?: string } & Partial<Pick<Order, InternalFields>>;
export type CostMap = Record<string, number>;

/** Preço por período (regra dele, 2026-12-18): os preços que ele
 *  está cadastrando em sku_costs são de dez/2026 e 2027 pra frente.
 *  Venda ANTES de dez/2026 mantém o preço do custo do mês gravado
 *  na própria venda (TOTAL G3 / METRO REAL da linha); do cadastro
 *  atual só se usa o NOME do cabo por SKU, que atualiza a exibição
 *  de todas as vendas. Preço atual nunca repricifica nem serve de
 *  fallback para venda antiga — sem custo gravado, ela cai em
 *  Sem Custo G3/COM PROBLEMA para completar com o preço do mês. */
export const CURRENT_SKU_PRICE_FROM = "2026-12-01T03:00:00.000Z"; // 01/12/2026 00:00 America/Sao_Paulo
export function usesCurrentSkuPrice(saleDate: string | null | undefined): boolean {
  if (!saleDate) return false;
  // Data só (formulário): compara o dia, sem fuso derrubar 01/12.
  if (/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) return saleDate >= "2026-12-01";
  const t = new Date(saleDate).getTime();
  return isFinite(t) && t >= new Date(CURRENT_SKU_PRICE_FROM).getTime();
}

export const CHANNEL_LABEL: Record<string, string> = {
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  amazon: "Amazon",
};

/** Série da NF-e por plataforma (regra do usuário, 2026-12-16):
 *  Mercado Livre série 02, Shopee série 04. É só exibição derivada do
 *  canal — invoice_number gravado nunca muda e não há campo de série
 *  no banco. Manual sem plataforma (pré-cadastro) e canal sem regra
 *  ficam sem série até a planilha completar o canal. */
export function invoiceSeries(channel: string | null | undefined): string | null {
  const key = String(channel ?? "").trim().toLowerCase();
  if (key === "mercadolivre") return "02";
  if (key === "shopee") return "04";
  return null;
}

/** NF-e para exibição: "123456 · Série 02" (ML) / "· Série 04" (Shopee).
 *  Sem número fica vazio; sem série conhecida mostra só o número. Se o
 *  número gravado já trouxer a série escrita, não duplica. */
export function formatInvoiceNumber(invoice: string | null | undefined, channel: string | null | undefined): string {
  const number = String(invoice ?? "").trim();
  if (!number) return "";
  const series = invoiceSeries(channel);
  if (!series || /s[ée]rie/i.test(number)) return number;
  return `${number} · Série ${series}`;
}

/** Canais internos que nunca aparecem como plataforma/canal: venda
 *  manual é só pré-cadastro/correção (não existe balcão/WhatsApp) e a
 *  planilha da plataforma troca o channel quando completa a venda. */
const HIDDEN_CHANNELS = new Set(["manual", "balcao", "balcão", "whatsapp"]);

export function isHiddenChannel(channel: string | null | undefined): boolean {
  return HIDDEN_CHANNELS.has(String(channel ?? "").trim().toLowerCase());
}

/** Rótulo exibível do canal, ou null para canal interno/sem dado.
 *  Canal novo com dado entra sozinho com nome formatado. */
export function channelLabel(channel: string | null | undefined): string | null {
  const key = String(channel ?? "").trim().toLowerCase();
  if (!key || isHiddenChannel(key)) return null;
  return CHANNEL_LABEL[key] ?? key.replace(/[-_]+/g, " ").replace(/\s+/g, " ").split(" ").filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** Opções de plataforma/canal derivadas dos pedidos presentes:
 *  só aparece canal com dado cadastrado; manual/balcão/WhatsApp fora.
 *  Conhecidas na ordem Mercado Livre, Shopee, Amazon; novas depois. */
export function presentChannelOptions(orders: Pick<Order, "channel">[]): { value: string; label: string }[] {
  const knownOrder = ["mercadolivre", "shopee", "amazon"];
  const present = new Map<string, string>();
  for (const o of orders) {
    const value = String(o.channel ?? "").trim().toLowerCase();
    const label = channelLabel(value);
    if (label && !present.has(value)) present.set(value, label);
  }
  return [...present.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => {
      const ia = knownOrder.indexOf(a.value), ib = knownOrder.indexOf(b.value);
      if (ia >= 0 || ib >= 0) return (ia < 0 ? knownOrder.length : ia) - (ib < 0 ? knownOrder.length : ib);
      return a.label.localeCompare(b.label);
    });
}

/** Origem do estoque interpretada (2026-12-18): no Mercado Livre,
 *  depósito vazio = Full e depósito preenchido (nome do depósito ou
 *  Ccabos) = Ccabos — retroativo na exibição, sem regravar a venda.
 *  Outra plataforma sem depósito não vira Full. Valor novo fora do ML
 *  entra com o próprio nome. */
export function effectiveStockSource(
  channel: string | null | undefined,
  source: string | null | undefined,
): string {
  const key = String(source ?? "").trim().toLowerCase();
  const empty = !key || /^(-|—|–|n\/i|nao informado|não informado)$/.test(key);
  if (String(channel ?? "").trim().toLowerCase() === "mercadolivre") {
    if (empty || key === "full") return "full";
    return "ccabos";
  }
  return empty ? "" : key;
}

/** Rótulo da origem do estoque pela interpretação central. */
export function stockSourceLabel(
  source: string | null | undefined,
  channel?: string | null,
): string {
  const key = effectiveStockSource(channel, source);
  if (!key) return "";
  if (key === "full") return "Full";
  if (key === "ccabos") return "Ccabos";
  return key.replace(/[-_]+/g, " ").replace(/\s+/g, " ").split(" ").filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/**
 * Regra da venda cancelada (2026-12-15, substitui "conta como a
 * planilha"): mantém o bruto, o estorno é igual ao bruto e TODO o
 * resto zera — taxas, frete, envio reverso, outras taxas, cupons,
 * bônus e Custo G3 (g3_cost 0, METRO G3 null). Resultado final da
 * venda cancelada é sempre R$ 0. SKU, LANCE, quantidade, cliente,
 * NF-e, Pedido G3 e data são preservados. Ano blindado (2024) fica
 * intocado: a regra não limpa nem recalcula venda de 2024.
 */
export function isCleanCancelled(o: { is_cancelled?: boolean | null; sale_date?: string | null }): boolean {
  return Boolean(o.is_cancelled) && !isLockedSaleDate(o.sale_date);
}

/** Campos financeiros limpos da cancelada, dado o bruto dela. */
export function cancelledCleanFields(gross: number) {
  return {
    refunds: Number(gross) || 0,
    platform_fees: 0, shipping_fees: 0, reverse_shipping: 0,
    other_fees: 0, discounts: 0, bonuses: 0,
    g3_cost: 0, g3_unit_cost: null,
  };
}

/** Aplica a limpeza numa linha/pacote cancelado (fora de ano blindado). */
export function cleanCancelledRow<T extends { is_cancelled?: boolean | null; sale_date?: string | null; gross?: number | null }>(row: T): T {
  if (!isCleanCancelled(row)) return row;
  return { ...row, ...cancelledCleanFields(Number(row.gross) || 0) };
}

/** Estorno efetivo: cancelada estorna o bruto inteiro. */
export function lineRefunds(o: Pick<Order, "gross" | "refunds" | "is_cancelled"> & { sale_date?: string | null }): number {
  return isCleanCancelled(o) ? Number(o.gross) || 0 : Number(o.refunds) || 0;
}

/** Bônus efetivo: cancelada não tem bônus. */
export function lineBonuses(o: Pick<Order, "bonuses" | "is_cancelled"> & { sale_date?: string | null }): number {
  return isCleanCancelled(o) ? 0 : Number(o.bonuses) || 0;
}

export const TZ = "America/Sao_Paulo";

export function lineDeductions(o: Pick<Order, "platform_fees" | "shipping_fees" | "reverse_shipping" | "other_fees"> & { discounts?: number | null; is_cancelled?: boolean | null; sale_date?: string | null }) {
  if (isCleanCancelled(o)) return 0;
  return Number(o.platform_fees) + Number(o.shipping_fees) + Number(o.reverse_shipping) + Number(o.other_fees) + Number(o.discounts ?? 0);
}

/**
 * Metragem efetiva de UM pacote: LANCE × quantidade do pacote
 * (quantidade 2 de lance 100 m = 200 m). Quantidade ausente/zero
 * conta 1. O total da venda é a soma dos pacotes — cada pacote
 * calcula o seu, sem duplicar nem perder pacote.
 */
export function packageMeters(o: { total_meters?: number | null; quantity?: number | null }): number {
  const lance = Number(o.total_meters) || 0;
  const qty = Number(o.quantity) || 0;
  return lance * (qty > 0 ? qty : 1);
}

/**
 * Preço do metro cadastrado na aba Custo G3 (sku_costs.unit_cost é
 * R$/m, NÃO custo por unidade): custo do pacote = preço do metro ×
 * LANCE × quantidade do pacote. Sem preço cadastrado ou sem LANCE
 * não há conta — retorna null e a venda continua no aviso
 * "sem Custo G3".
 */
export function meterPriceTotal(
  o: Pick<Order, "sku"> & { total_meters?: number | null; quantity?: number | null },
  costs: CostMap,
): number | null {
  const meterPrice = costs[o.sku];
  const meters = packageMeters(o);
  if (meterPrice === undefined || meters <= 0) return null;
  return Math.round(meterPrice * meters * 100) / 100;
}

/** Pacote sem Custo G3 de verdade: sem total gravado E sem como
 *  calcular pelo preço do metro (sem preço cadastrado ou sem LANCE).
 *  Zero gravado NÃO é problema — desova/estoque velho de propósito. */
export function isMissingG3Cost(
  o: Pick<Order, "sku"> & { g3_cost?: number | null; g3_unit_cost?: number | null; total_meters?: number | null; quantity?: number | null; sale_date?: string | null },
  costs: CostMap,
): boolean {
  // Antes de dez/2026 o preço atual não conta como custo: sem
  // total/metro gravado na venda, é Sem Custo G3 mesmo com preço
  // cadastrado hoje.
  if (canonicalSku(String(o.sku ?? "")) === DESOVA_SKU) return false; // desova custo zero
  if (!String(o.sku ?? "").trim() && o.g3_cost != null && Number(o.g3_cost) === 0) return false; // sem SKU zero = desova
  if (costs[o.sku] === 0 && packageMeters(o) > 0) return false; // desova zero cadastrado
  return o.g3_cost == null && packageMeterTotal(o) == null &&
    (!usesCurrentSkuPrice(o.sale_date) || meterPriceTotal(o, costs) == null);
}

/** Custo pelo METRO G3 gravado no próprio pacote (g3_unit_cost):
 *  metro × LANCE × quantidade. Vale mesmo se o cadastro de preços
 *  ainda não carregou/atualizou — o metro exibido no card é o metro
 *  da conta. Sem metro gravado ou sem LANCE, null. */
export function packageMeterTotal(
  o: { g3_unit_cost?: number | null; total_meters?: number | null; quantity?: number | null },
): number | null {
  const meter = Number(o.g3_unit_cost);
  const meters = packageMeters(o);
  if (o.g3_unit_cost == null || !isFinite(meter) || meter <= 0 || meters <= 0) return null;
  return Math.round(meter * meters * 100) / 100;
}

/** Custo G3 (CMV) de uma linha: venda cancelada tem custo 0 (regra
 * 2026-12-15 — bruto e estorno se anulam, resto zerado, resultado
 * R$ 0), mesmo com TOTAL G3 gravado de antes da regra. Ano blindado
 * (2024) intocado: usa só o custo gravado. Sem custo gravado, ano
 * aberto calcula pelo preço do metro do SKU × LANCE × quantidade
 * do pacote; sem preço do
 * metro ou sem LANCE, vale 0 e fica no aviso. Ano de vendas
 * existentes blindadas (2025): só o custo gravado, sem fallback. */
export function lineCmv(o: Pick<Order, "sku" | "quantity" | "is_cancelled"> & { g3_cost?: number | null; g3_unit_cost?: number | null; total_meters?: number | null; sale_date?: string | null }, costs: CostMap) {
  if (isCleanCancelled(o)) return 0;
  if (o.g3_cost != null) return Number(o.g3_cost);
  if (o.is_cancelled || isImmutableSaleDate(o.sale_date)) return 0;
  if (canonicalSku(String(o.sku ?? "")) === DESOVA_SKU) return 0; // desova sem custo gravado = R$ 0
  // Metro gravado no pacote (preço do mês da venda) manda sempre.
  // Preço atual cadastrado só é fallback de dez/2026 em diante;
  // antes disso, sem custo gravado vale 0 e fica Sem Custo G3.
  return packageMeterTotal(o) ?? (usesCurrentSkuPrice(o.sale_date) ? meterPriceTotal(o, costs) : null) ?? 0;
}

/**
 * ADS: até 2025, venda marcada publicidade desconta 10% fixos da venda
 * bruta (exceto canceladas). De 2026 em diante o custo vem do relatório
 * mensal lançado na aba ADS (ad_expenses) — a venda não desconta mais
 * os 10%, para não contar duas vezes.
 */
export const AD_SALE_RATE = 0.1;
export const ADS_EXPENSES_FROM_YEAR = 2026;
export type AdExpenseInput = { month: string; amount: number };
export function lineAdCost(o: Pick<Order, "gross" | "is_cancelled"> & { is_ad_sale?: boolean | null; sale_date?: string | null }) {
  const year = saleYear(o.sale_date);
  if (year != null && year >= ADS_EXPENSES_FROM_YEAR) return 0;
  return o.is_ad_sale && !o.is_cancelled ? Math.round(Number(o.gross) * AD_SALE_RATE * 100) / 100 : 0;
}

export function lineMeterCost(o: Pick<Order, "g3_unit_cost" | "g3_cost" | "total_meters" | "quantity">): number | null {
  if (o.g3_unit_cost != null) return Number(o.g3_unit_cost);
  const meters = packageMeters(o);
  return o.g3_cost != null && meters > 0 ? Number(o.g3_cost) / meters : null;
}

export function lineNetSale(o: Order) {
  return Number(o.gross) - lineDeductions(o) + lineBonuses(o);
}

export function lineProfit(o: Order, costs: CostMap) {
  if (isCleanCancelled(o)) return 0;
  return Number(o.gross) - lineRefunds(o) - lineDeductions(o) + lineBonuses(o) - lineCmv(o, costs) - lineAdCost(o);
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
/** Colunas NOT NULL de orders (só g3_cost, g3_unit_cost e
 * import_position aceitam null). */
const ORDER_NOT_NULL = new Set([
  "bonuses", "buyer_name", "cancel_invoice_number", "cep", "channel", "city",
  "created_at", "discounts", "doc_type", "document", "external_id", "gross",
  "internal_order_id", "invoice_number", "is_ad_sale", "is_cancelled",
  "is_repeat_customer", "notes", "order_key", "other_fees", "platform_fees",
  "purpose", "quantity", "refunds", "reverse_shipping", "sale_date",
  "shipping_fees", "sku", "state", "status", "stock_source", "title",
  "total_meters", "updated_at",
]);

/**
 * Sanitização final de um write em orders: null/undefined em coluna
 * NOT NULL sai do objeto — nunca vai para o banco. Remover (em vez de
 * preencher ""/0) preserva o valor existente num update parcial e deixa
 * o default do banco valer num insert (ex.: state ausente grava "").
 * Null continua permitido em g3_cost/g3_unit_cost/import_position.
 */
/** LGPD: nome, documento (número) e CEP nunca gravam; endereço/bairro
 *  em observação também saem. Só doc_type (CPF/CNPJ = B2C/B2B),
 *  cidade e UF ficam. */
export function stripPersonalNotes(notes: unknown): string {
  return String(notes ?? "").split("\n")
    .map((l) => l.replace(/\s*—\s*Bairro:.*$/i, ""))
    .filter((l) => !/^\s*(endere[çc]o|bairro)\s*:/i.test(l))
    .join("\n").trim();
}
export function sanitizeOrderWrite<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === "buyer_name" || key === "document" || key === "cep") { out[key] = ""; continue; }
    if (key === "doc_type") { out[key] = value === "CNPJ" || value === "CPF" ? value : ""; continue; }
    if (key === "notes" && typeof value === "string") { out[key] = stripPersonalNotes(value); continue; }
    if (value === undefined) continue;
    if (value === null && ORDER_NOT_NULL.has(key)) continue;
    out[key] = value;
  }
  return out as T;
}

/**
 * Agrupa writes pelo conjunto exato de chaves antes do upsert em lote.
 * Causa raiz do erro 23502 em `state`: o PostgREST monta um INSERT com
 * a união das chaves do lote e manda NULL nas chaves ausentes de cada
 * objeto — furando o default do banco. Update parcial sem `state`
 * misturado com insert completo com `state` virava state=NULL e o
 * Postgres recusava, mesmo a linha já existindo. Lotes homogêneos:
 * chave ausente não é enviada, default/existente é preservado.
 */
export function groupOrderWritesByShape<T extends Record<string, unknown>>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const clean = sanitizeOrderWrite(row);
    const shape = Object.keys(clean).sort().join(",");
    const list = groups.get(shape) ?? [];
    list.push(clean);
    groups.set(shape, list);
  }
  return [...groups.values()];
}

export function dedupeOrderWrites<T extends { order_key: string }>(rows: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const prev = byKey.get(row.order_key);
    if (!prev) {
      byKey.set(row.order_key, row);
      continue;
    }
    // Campo posterior null/undefined não apaga o valor anterior
    // (ex.: complemento sem state não zera a UF já conhecida).
    const later = Object.fromEntries(
      Object.entries(row as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined),
    );
    const merged = { ...prev, ...later } as T & Record<string, unknown>;
    const prevRecord = prev as Record<string, unknown>;
    const rowRecord = row as Record<string, unknown>;
    if (prevRecord.is_cancelled || rowRecord.is_cancelled) {
      merged.is_cancelled = true;
      merged.status = rowRecord.is_cancelled ? rowRecord.status : prevRecord.status;
      // Cancelada fecha em zero: estorno = bruto do pacote (não o
      // maior entre writes, que quebraria a conta se o bruto mudou).
      const gross = Number(merged.gross ?? prevRecord.gross ?? rowRecord.gross) || 0;
      if (isCleanCancelled(merged as { is_cancelled?: boolean | null; sale_date?: string | null })) {
        // Sem bruto em nenhum write (updates parciais), mantém o
        // maior estorno em vez de zerar; com bruto, estorno = bruto.
        const refunds = gross > 0 ? gross : Math.max(Number(prevRecord.refunds) || 0, Number(rowRecord.refunds) || 0);
        Object.assign(merged, cancelledCleanFields(gross), { refunds });
      } else {
        merged.refunds = Math.max(Number(prevRecord.refunds) || 0, Number(rowRecord.refunds) || 0);
      }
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
  /** other_fees somado: custo por diferenças de medidas (ML) / desconto do vendedor (Shopee). */
  otherFees: number;
  /** reverse_shipping somado: taxa de envio reversa (Shopee). */
  reverseShipping: number;
  bonuses: number; refunds: number; netSale: number; totalG3: number; profit: number;
  /** METRO G3 consolidado: média ponderada totalG3/totalMeters quando há metragem e custo; senão o do primeiro pacote. */
  meterCost: number | null;
  isCancelled: boolean; status: string; invoiceNumber: string; cancelInvoiceNumber: string;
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
export function consolidateSale(packages: Order[], costs: CostMap, skuNames: Record<string, string> = {}): ConsolidatedSale {
  const sorted = sortPackages(packages);
  const first = sorted[0]!;
  const sum = (f: (o: Order) => number) => sorted.reduce((s, o) => s + f(o), 0);
  // Metragem da venda = soma dos pacotes (LANCE × quantidade de cada um).
  const totalMeters = sum((o) => packageMeters(o));
  const totalG3 = sum((o) => lineCmv(o, costs));
  const cancelled = sorted.find((o) => o.is_cancelled);
  const distinctSkus = [...new Set(sorted.map((o) =>
    /\b(disjuntor(es)?|desova)\b/i.test(o.sku ?? "") || (!String(o.sku ?? "").trim() && !o.is_cancelled && o.g3_cost != null && Number(o.g3_cost) === 0)
      ? "Desova" : canonicalSku(o.sku ?? "")).filter(Boolean))];
  // Nome exibido = cadastrado por SKU (sku_costs.description);
  // título gravado na venda (planilha) só entra sem cadastro.
  // Disjuntor foi excluído como produto: nome exibido é sempre
  // "Produto de Desova", mesmo com título antigo gravado na venda.
  const displayNames = sorted.map((o) =>
    (/\b(disjuntor(es)?|desova)\b/i.test(`${o.sku} ${o.title ?? ""}`) || (!String(o.sku ?? "").trim() && !o.is_cancelled && o.g3_cost != null && Number(o.g3_cost) === 0)) && !skuNames[o.sku]?.trim()
      ? "Produto de Desova"
      : skuNames[o.sku]?.trim() || skuNames[canonicalSku(o.sku ?? "")]?.trim() || o.title || "").filter(Boolean);
  const distinctTitles = [...new Set(displayNames)];
  return {
    key: saleIdentityKey(first),
    channel: first.channel, external_id: first.external_id,
    packages: sorted, representative: first, packageCount: sorted.length,
    skuLabel: distinctSkus.length <= 1 ? (distinctSkus[0] ?? "") : `${distinctSkus[0]} +${distinctSkus.length - 1}`,
    titleLabel: distinctTitles.length <= 1 ? (distinctTitles[0] ?? "") : `${distinctTitles[0]} +${distinctTitles.length - 1}`,
    totalMeters, quantity: sum((o) => Number(o.quantity) || 0),
    gross: sum((o) => Number(o.gross) || 0),
    platformFees: sum((o) => isCleanCancelled(o) ? 0 : Number(o.platform_fees) || 0),
    discounts: sum((o) => isCleanCancelled(o) ? 0 : Number(o.discounts ?? 0) || 0),
    shippingFees: sum((o) => isCleanCancelled(o) ? 0 : Number(o.shipping_fees) || 0),
    otherFees: sum((o) => isCleanCancelled(o) ? 0 : Number(o.other_fees) || 0),
    reverseShipping: sum((o) => isCleanCancelled(o) ? 0 : Number(o.reverse_shipping) || 0),
    bonuses: sum((o) => lineBonuses(o)),
    refunds: sum((o) => lineRefunds(o)),
    netSale: sum((o) => lineNetSale(o)),
    totalG3, profit: sum((o) => lineProfit(o, costs)),
    meterCost: totalMeters > 0 && totalG3 > 0 ? totalG3 / totalMeters : lineMeterCost(first),
    isCancelled: sorted.some((o) => o.is_cancelled),
    status: cancelled ? cancelled.status : first.status,
    invoiceNumber: sorted.map((o) => o.invoice_number).find(Boolean) ?? "",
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

export function consolidateSales(orders: Order[], costs: CostMap, skuNames: Record<string, string> = {}): ConsolidatedSale[] {
  return groupSales(orders).map((pkgs) => consolidateSale(pkgs, costs, skuNames));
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
  /** Metragem total do período: soma LANCE × quantidade de cada pacote (cancelada limpa fora). */
  totalMeters: number;
  ads: number;
  profit: number;
  margin: number;
  missingCostSkus: string[];
};

export function computeDre(orders: Order[], costs: CostMap, adExpenses: AdExpenseInput[] = []): Dre {
  let ads = 0;
  let gross = 0, refunds = 0, deductions = 0, bonuses = 0, cmv = 0, totalMeters = 0;
  const sales = new Set<string>();
  const missing = new Set<string>();
  for (const o of orders) {
    gross += Number(o.gross);
    refunds += lineRefunds(o);
    deductions += lineDeductions(o);
    bonuses += lineBonuses(o);
    cmv += lineCmv(o, costs);
    if (!isCleanCancelled(o)) totalMeters += packageMeters(o);
    ads += lineAdCost(o);
    sales.add(saleIdentityKey(o));
    // Sem custo = sem total gravado e sem conta possível pelo preço
    // do metro (sem preço cadastrado ou sem LANCE na venda).
    if (!o.is_cancelled && !isImmutableSaleDate(o.sale_date) && o.sku && isMissingG3Cost(o, costs)) missing.add(canonicalSku(o.sku));
  }
  // Lançamentos da aba ADS só contam de 2026 em diante (antes, a regra
  // é os 10% por venda publicidade; somar os dois duplicaria o custo).
  for (const e of adExpenses) {
    const year = saleYear(e.month);
    if (year != null && year >= ADS_EXPENSES_FROM_YEAR) ads += Number(e.amount) || 0;
  }
  const net = gross - refunds;
  const profit = net - deductions + bonuses - cmv - ads;
  return {
    gross, refunds, net, salesCount: sales.size,
    ticket: sales.size ? gross / sales.size : 0,
    deductions, bonuses, cmv, totalMeters, ads, profit,
    // Margem negativa quando a gordura é negativa: com líquido > 0 é
    // gordura/líquido; sem líquido (bruto 0, ex. só ADS no mês) e
    // gordura < 0 mostra -100%, nunca 0,0% neutro.
    margin: net > 0 ? profit / net : profit < 0 ? -1 : profit > 0 ? 1 : 0,
    missingCostSkus: [...missing],
  };
}

/** Meta mensal (2026-12-17): conta TODA venda bruta, inclusive
 * cancelada (bruto mantido, estorno = bruto). % atingido e faltam
 * saem do bruto total; gordura negativa só aparece no % quando
 * ainda não há bruto no mês (ex.: só ADS lançado). */
export function monthlyGoalProgress(gross: number, profit: number, goal: number) {
  const g = Number(gross) || 0;
  const pct = goal > 0 ? (g > 0 ? g / goal : profit < 0 ? profit / goal : 0) : 0;
  return { pct, left: Math.max(goal - g, 0) };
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
