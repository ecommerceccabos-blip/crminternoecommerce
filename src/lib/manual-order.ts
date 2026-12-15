import { docType, orderKeyWithVolume } from "./finance";

/** Um pacote do Novo Pedido manual. Cada pacote tem o SEU SKU,
 *  quantidade, LANCE e Custo G3 — é o que diferencia mais de 1 SKU
 *  no mesmo pedido. SKU vazio sobe igual (só o nº do pedido é
 *  obrigatório); preenchido, ele entra na order_key do pacote. */
export type ManualPackage = {
  sku: string;
  quantity: number;
  totalMeters: number;
  g3Cost: number | null;
};

export type ManualOrderInput = {
  channel: string;
  externalId: string;
  saleDateIso: string;
  packages: ManualPackage[];
  title: string;
  gross: number;
  invoiceNumber: string;
  internalOrderId: string;
  buyerName: string;
  document: string;
  city: string;
  state: string;
  notes: string;
};

/** Monta as linhas do pré-cadastro manual: 1 linha por pacote, com
 *  order_key `canal|id|skuDoPacote|volN`. NF-e, Nº Pedido G3,
 *  observação e os demais dados da venda se repetem nos pacotes;
 *  SKU/quantidade/LANCE/Custo G3 são de cada pacote. As demais
 *  informações (bruto, taxas, cliente…) a planilha da plataforma
 *  completa depois, casando cada pacote pelo SKU. */
export function buildManualOrderRows(input: ManualOrderInput) {
  return input.packages.map((pkg, i) => ({
    channel: input.channel,
    external_id: input.externalId,
    order_key: orderKeyWithVolume(input.channel, input.externalId, pkg.sku, i + 1),
    sale_date: input.saleDateIso,
    status: "Concluída",
    is_cancelled: false,
    sku: pkg.sku,
    title: input.title,
    quantity: pkg.quantity,
    total_meters: pkg.totalMeters,
    gross: input.gross,
    g3_cost: pkg.g3Cost,
    invoice_number: input.invoiceNumber,
    internal_order_id: input.internalOrderId,
    buyer_name: input.buyerName,
    document: input.document,
    doc_type: docType(input.document),
    city: input.city,
    state: input.state,
    cep: "",
    notes: input.notes,
    platform_fees: 0,
    shipping_fees: 0,
    reverse_shipping: 0,
    other_fees: 0,
    discounts: 0,
    bonuses: 0,
    refunds: 0,
    is_ad_sale: false,
    is_repeat_customer: false,
    stock_source: "ccabos",
  }));
}
