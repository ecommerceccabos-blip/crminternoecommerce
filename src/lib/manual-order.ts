import { meterPriceTotal, orderKeyWithVolume, usesCurrentSkuPrice, type CostMap } from "./finance";

/** Sugestão de Custo G3 do pacote manual: preço do metro do SKU
 *  (aba Custo G3) × LANCE × quantidade do pacote. Sem preço
 *  cadastrado ou sem LANCE, null (campo fica vazio para preencher
 *  manual ou pela planilha). */
export function suggestedManualG3(sku: string, totalMeters: number, costs: CostMap, quantity?: number | null, saleDate?: string | null): number | null {
  // Preço cadastrado é dez/2026 em diante: venda anterior mantém o
  // preço do mês gravado/digitado, sem sugestão pelo preço atual.
  if (!usesCurrentSkuPrice(saleDate)) return null;
  return meterPriceTotal({ sku: sku.trim(), total_meters: totalMeters, quantity }, costs);
}

/** Número da venda como ele informa: "#200001..." ou só o número.
 *  Normaliza removendo o # inicial e espaços, para o cadastro manual
 *  casar com a planilha da plataforma pelo mesmo número. */
export function normalizeSaleNumber(v: string): string {
  return v.trim().replace(/^#+\s*/, "").replace(/\s+/g, "");
}

/** Um pacote do Novo Pedido manual. Cada pacote tem o SEU SKU,
 *  quantidade, LANCE e Custo G3 — é o que diferencia mais de 1 SKU
 *  no mesmo pedido. SKU vazio sobe igual (só o nº do pedido é
 *  obrigatório); preenchido, ele entra na order_key do pacote. */
export type ManualPackage = {
  sku: string;
  quantity: number;
  totalMeters: number;
  g3Cost: number | null;
  /** METRO G3 (R$/m) usado na sugestão, quando houver. */
  g3UnitCost?: number | null;
};

/** Channel interno do pré-cadastro manual. Não é exibido ao usuário
 *  (sem seletor de plataforma no Novo Pedido); quando a planilha da
 *  plataforma completa a venda, o channel passa a ser o dela. */
export const MANUAL_CHANNEL = "manual";

export type ManualOrderInput = {
  externalId: string;
  saleDateIso: string;
  packages: ManualPackage[];
  invoiceNumber: string;
  internalOrderId: string;
  /** invoiceNumber é o cupom fiscal (NF-e): um número só. */
  notes: string;
  /** LGPD: só o tipo (CPF=B2C/CNPJ=B2B), sem nome/número/endereço. */
  docType?: string;
  city?: string;
  state?: string;
  /** Dinheiro total da venda vindo do print do Mercado Livre
   *  (opcional; grava uma vez só, no 1º pacote, como no card).
   *  Sem print, zero e a planilha completa depois. */
  gross?: number;
  platformFees?: number;
  shippingFees?: number;
  reverseShipping?: number;
  otherFees?: number;
  bonuses?: number;
  refunds?: number;
  /** Cupom/desconto (positivo). */
  discounts?: number;
  /** Venda por publicidade lida no arquivo da plataforma. */
  isAdSale?: boolean;
  /** Opção "Venda cancelada" do Novo Pedido: cancelada limpa —
   *  bruto mantido, estorno = bruto e taxas/frete/frete reverso/
   *  outras taxas/cupom/bônus/Custo G3 zerados, resultado R$ 0. */
  isCancelled?: boolean;
};

/** Monta as linhas do pré-cadastro manual: 1 linha por pacote, com
 *  order_key `manual|id|skuDoPacote|volN`. NF-e, Nº Pedido G3,
 *  observação e os demais dados da venda se repetem nos pacotes;
 *  SKU/quantidade/LANCE/Custo G3 são de cada pacote. As demais
 *  informações (bruto, taxas, cliente…) a planilha da plataforma
 *  completa depois, casando cada pacote pelo SKU. */
export function buildManualOrderRows(input: ManualOrderInput) {
  const externalId = normalizeSaleNumber(input.externalId);
  const notes = input.notes;
  const cancelled = input.isCancelled ?? false;
  const gross = input.gross ?? 0;
  return input.packages.map((pkg, i) => ({
    channel: MANUAL_CHANNEL,
    external_id: externalId,
    order_key: orderKeyWithVolume(MANUAL_CHANNEL, externalId, pkg.sku, i + 1),
    sale_date: input.saleDateIso,
    status: cancelled ? "Cancelado" : "Concluída",
    is_cancelled: cancelled,
    sku: pkg.sku,
    // Título nunca sobe pelo manual/print: nome é o cadastrado
    // por SKU (sku_costs.description), só exibição.
    title: "",
    quantity: pkg.quantity,
    total_meters: pkg.totalMeters,
    // Dinheiro da venda uma vez só (1º pacote); demais zerados.
    // Cancelada limpa: bruto mantido e Custo G3 zerado em todos
    // os pacotes (resultado sempre R$ 0).
    gross: i === 0 ? gross : 0,
    g3_cost: cancelled ? 0 : pkg.g3Cost,
    g3_unit_cost: cancelled ? null : (pkg.g3UnitCost ?? null),
    invoice_number: input.invoiceNumber,
    internal_order_id: input.internalOrderId,
    buyer_name: "",
    document: "",
    doc_type: input.docType === "CNPJ" || input.docType === "CPF" ? input.docType : "",
    city: input.city?.trim() ?? "",
    state: (input.state ?? "").trim().toUpperCase(),
    cep: "",
    notes,
    // Cancelada limpa zera tudo e estorno = bruto, mesmo se a
    // tela/arquivo trouxer valores — a regra vale na gravação.
    platform_fees: !cancelled && i === 0 ? (input.platformFees ?? 0) : 0,
    shipping_fees: !cancelled && i === 0 ? (input.shippingFees ?? 0) : 0,
    reverse_shipping: !cancelled && i === 0 ? (input.reverseShipping ?? 0) : 0,
    other_fees: !cancelled && i === 0 ? (input.otherFees ?? 0) : 0,
    discounts: !cancelled && i === 0 ? (input.discounts ?? 0) : 0,
    bonuses: !cancelled && i === 0 ? (input.bonuses ?? 0) : 0,
    refunds: i === 0 ? (cancelled ? gross : (input.refunds ?? 0)) : 0,
    is_ad_sale: input.isAdSale ?? false,
    is_repeat_customer: false,
    stock_source: "ccabos",
  }));
}

/** Linha já registrada da venda (campos que o completar pode tocar). */
export type ExistingSaleRow = {
  order_key: string; channel: string; external_id: string;
  sale_date: string | null; status: string | null; is_cancelled: boolean | null;
  sku: string | null; quantity: number | null; total_meters: number | null;
  g3_cost: number | null; g3_unit_cost: number | null;
  gross: number | null; platform_fees: number | null; shipping_fees: number | null;
  reverse_shipping: number | null; other_fees: number | null;
  discounts: number | null; bonuses: number | null; refunds: number | null;
  invoice_number: string | null; internal_order_id: string | null;
  doc_type: string | null; city: string | null; state: string | null;
  notes: string | null; is_ad_sale: boolean | null;
};

const emptyText = (v: string | null | undefined) => !String(v ?? "").trim();
const emptyMoney = (v: number | null | undefined) => !(Number(v) > 0);

/**
 * Novo Pedido com número que JÁ existe: não duplica nem sobrescreve —
 * completa só os campos vazios/zerados da venda registrada com os
 * dados do arquivo/formulário (mesma regra da planilha de 2026 em
 * diante). Campo preenchido prevalece, inclusive Custo G3 zero de
 * desova. Venda de 2024/2025 blindada não muda nada. Cancelamento
 * marcado no formulário cancela a venda existente como cancelada
 * limpa; venda já cancelada nunca descancela. Pacote a mais no
 * formulário entra como pacote novo da mesma venda.
 */
export function planCompleteExistingSale(existing: ExistingSaleRow[], input: ManualOrderInput) {
  const year = existing[0]?.sale_date
    ? Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date(existing[0].sale_date)))
    : null;
  if (year === 2024 || year === 2025) {
    return { locked: true, updates: [] as { order_key: string; patch: Record<string, unknown> }[], inserts: [] as ReturnType<typeof buildManualOrderRows>, filled: [] as string[] };
  }
  const filled: string[] = [];
  const updates: { order_key: string; patch: Record<string, unknown> }[] = [];
  const cancelled = input.isCancelled ?? false;
  const alreadyCancelled = existing.every((r) => r.is_cancelled);
  if (alreadyCancelled) return { locked: false, updates, inserts: [] as ReturnType<typeof buildManualOrderRows>, filled };
  if (cancelled) {
    const gross = emptyMoney(existing[0]?.gross) ? (input.gross ?? 0) : Number(existing[0]!.gross);
    existing.forEach((r, i) => updates.push({
      order_key: r.order_key,
      patch: {
        status: "Cancelado", is_cancelled: true,
        gross: i === 0 ? gross : 0, refunds: i === 0 ? gross : 0,
        platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0,
        discounts: 0, bonuses: 0, g3_cost: 0, g3_unit_cost: null,
      },
    }));
    return { locked: false, updates, inserts: [] as ReturnType<typeof buildManualOrderRows>, filled: ["cancelamento"] };
  }
  const moneyMap: [keyof ExistingSaleRow, number | undefined, string][] = [
    ["gross", input.gross, "bruto"], ["platform_fees", input.platformFees, "taxas"],
    ["shipping_fees", input.shippingFees, "frete"], ["reverse_shipping", input.reverseShipping, "frete reverso"],
    ["other_fees", input.otherFees, "outras taxas"], ["discounts", input.discounts, "cupom"],
    ["bonuses", input.bonuses, "bônus"], ["refunds", input.refunds, "estorno"],
  ];
  existing.forEach((r, i) => {
    const patch: Record<string, unknown> = {};
    const pkg = input.packages[i];
    if (pkg) {
      if (emptyText(r.sku) && pkg.sku) { patch.sku = pkg.sku; filled.push("SKU"); }
      if (!(Number(r.quantity) > 0) && pkg.quantity > 0) patch.quantity = pkg.quantity;
      if (!(Number(r.total_meters) > 0) && pkg.totalMeters > 0) { patch.total_meters = pkg.totalMeters; filled.push("LANCE"); }
      if (r.g3_cost == null && pkg.g3Cost != null) { patch.g3_cost = pkg.g3Cost; filled.push("Custo G3"); }
      if (r.g3_unit_cost == null && pkg.g3UnitCost != null) patch.g3_unit_cost = pkg.g3UnitCost;
    }
    if (emptyText(r.invoice_number) && input.invoiceNumber) { patch.invoice_number = input.invoiceNumber; filled.push("NF-e"); }
    if (emptyText(r.internal_order_id) && input.internalOrderId) { patch.internal_order_id = input.internalOrderId; filled.push("Pedido G3"); }
    if (emptyText(r.doc_type) && (input.docType === "CPF" || input.docType === "CNPJ")) patch.doc_type = input.docType;
    if (emptyText(r.city) && input.city?.trim()) { patch.city = input.city.trim(); filled.push("cidade"); }
    if (emptyText(r.state) && input.state?.trim()) { patch.state = input.state.trim().toUpperCase(); filled.push("UF"); }
    if (emptyText(r.notes) && input.notes.trim()) patch.notes = input.notes;
    if (!r.is_ad_sale && input.isAdSale) patch.is_ad_sale = true;
    if (i === 0) {
      for (const [field, value, label] of moneyMap) {
        if (emptyMoney(r[field] as number | null) && (value ?? 0) > 0) { patch[field] = value; filled.push(label); }
      }
    }
    if (Object.keys(patch).length) updates.push({ order_key: r.order_key, patch });
  });
  const inserts = input.packages.slice(existing.length).map((pkg, j) => {
    const i = existing.length + j;
    filled.push(`pacote ${i + 1}`);
    return {
      ...buildManualOrderRows({ ...input, packages: [pkg], gross: 0, platformFees: 0, shippingFees: 0, reverseShipping: 0, otherFees: 0, discounts: 0, bonuses: 0, refunds: 0 })[0]!,
      channel: existing[0]!.channel,
      order_key: orderKeyWithVolume(existing[0]!.channel, existing[0]!.external_id, pkg.sku, i + 1),
      sale_date: existing[0]!.sale_date ?? input.saleDateIso,
    };
  });
  return { locked: false, updates, inserts, filled: [...new Set(filled)] };
}
