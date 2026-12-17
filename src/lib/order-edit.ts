/**
 * Lógica pura da edição manual da venda no Drawer (OrderDrawer):
 * leitura de valores digitados, data/hora em America/Sao_Paulo e
 * troca do segmento de SKU da order_key. Separada do componente
 * para poder ser testada sem montar a tela.
 */

/**
 * Valor monetário no formato brasileiro: "123,45", "1.234,56",
 * "123.45" ou "R$ 123,45". Vazio retorna null (quem salva decide:
 * numérico vira 0, Custo G3 vira null), inválido retorna NaN.
 */
export function parseMoneyInput(v: string): number | null {
  const s = v.trim().replace(/[R$\s]/g, "");
  if (!s) return null;
  const norm = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}

/** Decimal simples (LANCE, quantidade): aceita vírgula. Vazio = null, inválido = NaN. */
export function parseDecimalInput(v: string): number | null {
  const s = v.trim().replace(/\s/g, "");
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

/** Número gravado para o input: 1234.5 -> "1234,50"; null/undefined -> "". */
export function moneyInputValue(n: number | null | undefined): string {
  return n == null ? "" : Number(n).toFixed(2).replace(".", ",");
}

/** Preço do metro para o input: até 4 casas (R$/m pode ser 0,0813),
 *  sem zeros à direita: 2.5 -> "2,50", 0.0813 -> "0,0813". */
export function meterInputValue(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return "";
  const s = Number(n).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  const [int, frac = ""] = s.split(".");
  return `${int},${frac.padEnd(2, "0")}`;
}

/** Conta do Drawer/Novo Pedido, por pacote: Custo G3 do pacote =
 *  METRO G3 × LANCE × quantidade do pacote (qtd 2 × 100 m = 200 m).
 *  Quantidade ausente/zero conta 1. Sem metro ou sem LANCE não há
 *  conta (null). */
export function g3TotalFromMeter(meter: number | null, meters: number | null, quantity?: number | null): number | null {
  if (meter == null || meters == null || Number.isNaN(meter) || Number.isNaN(meters) || meters <= 0) return null;
  const qty = Number(quantity) || 0;
  return Math.round(meter * meters * (qty > 0 ? qty : 1) * 100) / 100;
}

/** Inverso: METRO G3 = Custo G3 do pacote / (LANCE × quantidade) (4 casas). */
export function meterFromG3Total(total: number | null, meters: number | null, quantity?: number | null): number | null {
  if (total == null || meters == null || Number.isNaN(total) || Number.isNaN(meters) || meters <= 0) return null;
  const qty = Number(quantity) || 0;
  return Math.round((total / (meters * (qty > 0 ? qty : 1))) * 10000) / 10000;
}

export const EDIT_TZ = "America/Sao_Paulo";

/**
 * Quebra um sale_date ISO em data (AAAA-MM-DD) e hora (HH:MM) no fuso
 * America/Sao_Paulo, para preencher os inputs date/time do Drawer.
 * Data inválida/ausente devolve strings vazias.
 */
export function saleDateParts(iso: string | null | undefined): { date: string; time: string } {
  const s = String(iso ?? "").trim();
  if (!s) return { date: "", time: "" };
  // Data sem hora: é a própria data, meia-noite.
  const dateOnly = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dateOnly) return { date: dateOnly[1]!, time: "00:00" };
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return { date: "", time: "" };
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: EDIT_TZ,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

/**
 * Monta o sale_date a gravar a partir dos inputs date/time, sempre
 * America/Sao_Paulo (-03:00, sem horário de verão desde 2019).
 * Hora vazia vira 00:00. Data vazia ou inválida retorna null.
 */
export function buildSaleDate(date: string, time: string): string | null {
  const dm = date.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dm) return null;
  const [, y, mo, da] = dm;
  const year = Number(y), month = Number(mo), day = Number(da);
  // Rejeita data inexistente (31/02 etc.) comparando a volta do Date UTC.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  const tm = time.trim().match(/^(\d{2}):(\d{2})(?::\d{2})?$/);
  const hh = tm ? tm[1]! : "00";
  const mm = tm ? tm[2]! : "00";
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  return `${y}-${mo}-${da}T${hh}:${mm}:00-03:00`;
}

/**
 * Troca o segmento de SKU da order_key (canal|id|sku|volN) pelo SKU
 * novo, mantendo canal, identidade da venda (inclusive o sufixo #2 de
 * ID repetido) e o volume. Assim o casamento futuro com a planilha
 * continua achando o pacote. Chave fora do formato devolve null
 * (não mexe na chave).
 */
export function orderKeyWithSku(orderKey: string, newSku: string): string | null {
  const parts = String(orderKey ?? "").split("|");
  if (parts.length < 4) return null;
  // SKU é o terceiro segmento; se o SKU antigo tinha "|" (raro), tudo
  // entre a identidade e o volN final é substituído de uma vez.
  const volume = parts[parts.length - 1]!;
  return [parts[0], parts[1], newSku.trim(), volume].join("|");
}

/**
 * Próxima order_key livre para um pacote NOVO incluído no Drawer:
 * mesmo canal e mesma identidade da venda (segmento com #2 quando o
 * ID é repetido), SKU do pacote novo e o menor volN ainda não usado
 * pelas chaves existentes (e pelas já planejadas nesta edição).
 * Assim o pacote novo entra na mesma venda sem colidir com nenhum
 * pacote gravado, inclusive outro pacote do mesmo SKU.
 */
export function nextPackageOrderKey(
  existingKeys: string[],
  channel: string,
  identitySegment: string,
  sku: string,
): string {
  const prefix = `${channel}|${identitySegment}|${sku.trim()}`;
  const used = new Set<string>();
  const usedVols = new Set<number>();
  for (const raw of existingKeys) {
    const key = String(raw ?? "").trim();
    if (!key) continue;
    used.add(key);
    // Formatos antigos/fora do padrão do MESMO canal|identidade|SKU
    // também ocupam volume: sem sufixo ("canal|id|sku") equivale a
    // vol1, "vol01"/"VOL1" idem, e qualquer sufixo após o SKU conta
    // como pacote já existente daquela combinação.
    if (key === prefix) usedVols.add(1);
    else if (key.startsWith(`${prefix}|`)) {
      const suffix = key.slice(prefix.length + 1).trim();
      const m = suffix.match(/^vol0*(\d+)$/i);
      usedVols.add(m ? Math.max(1, Number(m[1])) : 1);
    }
  }
  for (let vol = 1; ; vol++) {
    const key = `${prefix}|vol${vol}`;
    if (!used.has(key) && !usedVols.has(vol)) return key;
  }
}

/** Valores já convertidos de um pacote novo incluído no Drawer. */
export type NewPackageValues = {
  sku: string;
  title: string;
  quantity: number;
  totalMeters: number;
  g3Cost: number | null;
  g3UnitCost: number | null;
  gross: number;
  platformFees: number;
  shippingFees: number;
  reverseShipping: number;
  otherFees: number;
  discounts: number;
  bonuses: number;
  refunds: number;
};

/** Dados da venda que o pacote novo herda (já com as edições da tela). */
export type NewPackageSale = {
  channel: string;
  externalId: string;
  identitySegment: string;
  saleDate: string;
  status: string;
  isCancelled: boolean;
  buyerName: string;
  document: string;
  docType: string;
  city: string;
  state: string;
  cep: string;
  invoiceNumber: string;
  cancelInvoiceNumber: string;
  internalOrderId: string;
  notes: string;
  stockSource: string;
  isAdSale: boolean;
  isRepeatCustomer: boolean;
  purpose: string;
};

/**
 * Linha a inserir do pacote novo: mesma venda (canal, ID, data,
 * cliente, documento, cidade/UF, NF-e, Pedido G3 e status herdados),
 * valores próprios do pacote e order_key no próximo volume livre.
 * Sem id/import_position: o banco gera (sequência), então o pacote
 * novo entra no fim da listagem sem reordenar os antigos.
 */
export function buildNewPackageRow(
  sale: NewPackageSale,
  pkg: NewPackageValues,
  existingKeys: string[],
) {
  // Pacote novo de venda cancelada nasce limpo: estorno = bruto dele,
  // taxas/frete/cupons/bônus/Custo G3 zerados (resultado R$ 0).
  const clean = sale.isCancelled
    ? { ...pkg, platformFees: 0, shippingFees: 0, reverseShipping: 0, otherFees: 0, discounts: 0, bonuses: 0, refunds: pkg.gross, g3Cost: 0, g3UnitCost: null }
    : pkg;
  return {
    channel: sale.channel,
    external_id: sale.externalId,
    order_key: nextPackageOrderKey(existingKeys, sale.channel, sale.identitySegment, pkg.sku),
    sale_date: sale.saleDate,
    status: sale.status,
    is_cancelled: sale.isCancelled,
    sku: pkg.sku.trim(),
    title: pkg.title.trim(),
    quantity: pkg.quantity,
    total_meters: clean.totalMeters,
    g3_cost: clean.g3Cost,
    g3_unit_cost: clean.g3UnitCost,
    gross: clean.gross,
    platform_fees: clean.platformFees,
    shipping_fees: clean.shippingFees,
    reverse_shipping: clean.reverseShipping,
    other_fees: clean.otherFees,
    discounts: clean.discounts,
    bonuses: clean.bonuses,
    refunds: clean.refunds,
    buyer_name: sale.buyerName,
    document: sale.document,
    doc_type: sale.docType,
    city: sale.city,
    state: sale.state,
    cep: sale.cep,
    invoice_number: sale.invoiceNumber,
    cancel_invoice_number: sale.cancelInvoiceNumber,
    internal_order_id: sale.internalOrderId,
    notes: sale.notes,
    stock_source: sale.stockSource,
    is_ad_sale: sale.isAdSale,
    is_repeat_customer: sale.isRepeatCustomer,
    purpose: sale.purpose,
  };
}

/** Valores financeiros GERAIS da venda (corpo da venda, uma vez só):
 *  bruto, taxas, frete, cupons, bônus e estorno não são por pacote.
 *  No banco eles moram no primeiro pacote e zeram nos demais. */
export type GeneralMoney = {
  gross: number; platformFees: number; shippingFees: number;
  reverseShipping: number; otherFees: number; discounts: number;
  bonuses: number; refunds: number;
};
export const ZERO_GENERAL_MONEY: GeneralMoney = {
  gross: 0, platformFees: 0, shippingFees: 0, reverseShipping: 0,
  otherFees: 0, discounts: 0, bonuses: 0, refunds: 0,
};
/** Soma os valores gerais gravados nos pacotes (podem estar espalhados). */
export function sumGeneralMoney(rows: Partial<Record<keyof GeneralMoney, number | null | undefined>>[]): GeneralMoney {
  const out = { ...ZERO_GENERAL_MONEY };
  for (const r of rows) for (const k of Object.keys(out) as (keyof GeneralMoney)[]) out[k] = Math.round((out[k] + (Number(r[k]) || 0)) * 100) / 100;
  return out;
}
/**
 * Cancelada limpa (botão Cancelar venda e status Cancelada): bruto
 * mantido, estorno = bruto e taxas/frete/envio reverso/outras
 * taxas/cupons/bônus zerados — resultado sempre R$ 0. O Custo G3 de
 * cada pacote também zera ao salvar (g3_cost 0, metro null).
 */
export function cancelledGeneralMoney(gross: number): GeneralMoney {
  const g = Math.round((Number(gross) || 0) * 100) / 100;
  return { ...ZERO_GENERAL_MONEY, gross: g, refunds: g };
}
/** Distribui o geral para gravar: primeiro pacote recebe tudo, resto zero. */
export function distributeGeneralMoney(general: GeneralMoney, packageCount: number): GeneralMoney[] {
  return Array.from({ length: Math.max(0, packageCount) }, (_, i) => i === 0 ? { ...general } : { ...ZERO_GENERAL_MONEY });
}

/**
 * Quantidade total de pacotes da venda: soma da quantidade de cada
 * pacote (qtd 2 num pacote só = 2; dois rolos do mesmo SKU com
 * LANCE diferente, qtd 1 cada = 2). Quantidade ausente/zero conta 1,
 * igual à metragem do pacote. O LANCE de cada rolo NÃO entra aqui:
 * ele só pesa no Custo G3 de cada pacote.
 */
export function totalPackageQuantity(quantities: (number | null | undefined)[]): number {
  return quantities.reduce<number>((s, q) => s + ((Number(q) || 0) > 0 ? Number(q) : 1), 0);
}

/**
 * Bruto digitado na correção manual é o bruto de 1 pacote: o bruto
 * TOTAL da venda (o que grava e aparece lá em cima/DRE) é o bruto de
 * 1 pacote × quantidade total de pacotes, independente do LANCE de
 * cada rolo (668,85 × 2 = 1.337,70). Taxas/frete/cupom/bônus/
 * estorno continuam uma vez só na venda geral — só o bruto
 * multiplica; o Custo G3 soma metro × LANCE × qtd de cada pacote.
 */
export function grossTotalFromPerPackage(perPackageGross: number, quantities: (number | null | undefined)[]): number {
  return Math.round((Number(perPackageGross) || 0) * totalPackageQuantity(quantities) * 100) / 100;
}

/** Inverso para reabrir venda manual: bruto de 1 pacote a partir do
 *  total gravado, para salvar de novo não multiplicar duas vezes. */
export function perPackageGrossFromTotal(totalGross: number, quantities: (number | null | undefined)[]): number {
  const qty = totalPackageQuantity(quantities);
  return qty > 0 ? Math.round(((Number(totalGross) || 0) / qty) * 100) / 100 : Number(totalGross) || 0;
}
