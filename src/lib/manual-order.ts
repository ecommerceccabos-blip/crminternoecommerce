import { docType, meterPriceTotal, orderKeyWithVolume, type CostMap } from "./finance";

/** Sugestão de Custo G3 do pacote manual: preço do metro do SKU
 *  (aba Custo G3) × LANCE × quantidade do pacote. Sem preço
 *  cadastrado ou sem LANCE, null (campo fica vazio para preencher
 *  manual ou pela planilha). */
export function suggestedManualG3(sku: string, totalMeters: number, costs: CostMap, quantity?: number | null): number | null {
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
  /** Dados do cliente vindos do print do G3 (opcionais; sem print
   *  gravam vazios e a planilha da plataforma completa depois). */
  buyerName?: string;
  /** CPF/CNPJ (só dígitos ou formatado; tipo sai do tamanho). */
  document?: string;
  city?: string;
  /** UF (2 letras). */
  state?: string;
  cep?: string;
  /** Sem campo próprio no pedido: endereço/bairro vão na observação. */
  address?: string;
  neighborhood?: string;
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
  const document = (input.document ?? "").replace(/\D/g, "");
  // Endereço/bairro do print do G3 não têm campo no pedido: entram
  // na observação (sem duplicar se já estiverem lá).
  const addressNote = [
    input.address?.trim() ? `Endereço: ${input.address.trim()}` : "",
    input.neighborhood?.trim() ? `Bairro: ${input.neighborhood.trim()}` : "",
  ].filter(Boolean).join(" — ");
  const baseNotes = addressNote && !input.notes.includes(addressNote)
    ? [input.notes.trim(), addressNote].filter(Boolean).join("\n")
    : input.notes;
  const notes = baseNotes;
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
    buyer_name: input.buyerName?.trim() ?? "",
    document,
    doc_type: docType(document),
    city: input.city?.trim() ?? "",
    state: (input.state ?? "").trim().toUpperCase(),
    cep: input.cep?.trim() ?? "",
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
