import { describe, it, expect } from "vitest";
import { buildManualOrderRows, normalizeSaleNumber, suggestedManualG3 } from "./manual-order";

const base = {
  externalId: "2000012345678901",
  saleDateIso: "2025-12-15T08:36:00-03:00",
  invoiceNumber: "123",
  internalOrderId: "G3-9",
  notes: "obs",
};

describe("Novo Pedido manual — SKU por pacote", () => {
  it("2 pacotes com SKUs diferentes gravam 2 order_keys distintas, cada um com seu LANCE/Custo G3", () => {
    const rows = buildManualOrderRows({
      ...base,
      packages: [
        { sku: "104026", quantity: 1, totalMeters: 10, g3Cost: 55.5 },
        { sku: "101126", quantity: 2, totalMeters: 25, g3Cost: 130 },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      order_key: "manual|2000012345678901|104026|vol1",
      channel: "manual", sku: "104026", quantity: 1, total_meters: 10, g3_cost: 55.5,
      invoice_number: "123", internal_order_id: "G3-9", notes: "obs",
    });
    expect(rows[1]).toMatchObject({
      order_key: "manual|2000012345678901|101126|vol2",
      sku: "101126", quantity: 2, total_meters: 25, g3_cost: 130,
      invoice_number: "123", internal_order_id: "G3-9", notes: "obs",
    });
  });

  it("1 pacote continua igual ao pré-cadastro de antes", () => {
    const rows = buildManualOrderRows({
      ...base,
      packages: [{ sku: "104026", quantity: 1, totalMeters: 0, g3Cost: null }],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      order_key: "manual|2000012345678901|104026|vol1",
      channel: "manual", external_id: "2000012345678901",
      status: "Concluída", is_cancelled: false, gross: 0, g3_cost: null,
    });
  });

  it("SKU vazio sobe igual — só o nº do pedido é obrigatório", () => {
    const rows = buildManualOrderRows({
      ...base,
      packages: [
        { sku: "", quantity: 1, totalMeters: 0, g3Cost: null },
        { sku: "101126", quantity: 1, totalMeters: 5, g3Cost: 20 },
      ],
    });
    // Cliente/documento/título/cidade/UF não estão mais no formulário:
    // gravam vazios para a planilha da plataforma completar depois.
    for (const r of rows) {
      expect(r).toMatchObject({ buyer_name: "", document: "", doc_type: "", title: "", city: "", state: "", gross: 0 });
    }
    expect(rows.map((r) => r.order_key)).toEqual([
      "manual|2000012345678901||vol1",
      "manual|2000012345678901|101126|vol2",
    ]);
  });
});

describe("Novo Pedido manual — dados do cliente do print do G3", () => {
  it("grava cliente/CPF/cidade/UF/CEP e endereço+bairro na observação", () => {
    const rows = buildManualOrderRows({
      ...base,
      notes: "",
      packages: [{ sku: "104095", quantity: 1, totalMeters: 10, g3Cost: null }],
      buyerName: "LEANDRO SILVA",
      document: "008.649.099-00",
      address: "RUA NATHALINO CARNIEL, 185",
      neighborhood: "JARDIM HANOVER",
      city: "MARINGA",
      state: "pr",
      cep: "87065-610",
    });
    expect(rows[0]).toMatchObject({
      buyer_name: "LEANDRO SILVA",
      document: "00864909900",
      doc_type: "CPF",
      city: "MARINGA",
      state: "PR",
      cep: "87065-610",
      notes: "Endereço: RUA NATHALINO CARNIEL, 185 — Bairro: JARDIM HANOVER",
    });
  });
  it("CNPJ de 14 dígitos vira doc_type CNPJ e observação dele é mantida", () => {
    const rows = buildManualOrderRows({
      ...base,
      packages: [{ sku: "104095", quantity: 1, totalMeters: 10, g3Cost: null }],
      document: "12.345.678/0001-90",
      address: "Rua X, 1",
    });
    expect(rows[0]).toMatchObject({ document: "12345678000190", doc_type: "CNPJ", notes: "obs\nEndereço: Rua X, 1" });
  });
});

describe("Novo Pedido manual — sugestão pelo preço do metro", () => {
  it("sugere preço do metro do SKU x LANCE x quantidade; sem preço ou sem LANCE, nada", () => {
    expect(suggestedManualG3("104095", 30, { "104095": 2.5 })).toBe(75);
    expect(suggestedManualG3("105030", 100, { "105030": 2.5 }, 2)).toBe(500);
    expect(suggestedManualG3("104095", 0, { "104095": 2.5 })).toBeNull();
    expect(suggestedManualG3("999999", 30, { "104095": 2.5 })).toBeNull();
  });
  it("grava g3_unit_cost junto quando a sugestão é usada", () => {
    const rows = buildManualOrderRows({
      ...base,
      packages: [{ sku: "104095", quantity: 1, totalMeters: 30, g3Cost: 75, g3UnitCost: 2.5 }],
    });
    expect(rows[0]).toMatchObject({ sku: "104095", total_meters: 30, g3_cost: 75, g3_unit_cost: 2.5 });
  });
});

describe("Novo Pedido manual — número com #", () => {
  it("aceita #número ou só número e normaliza", () => {
    expect(normalizeSaleNumber("#2000016673922173")).toBe("2000016673922173");
    expect(normalizeSaleNumber("  # 2000016673922173 ")).toBe("2000016673922173");
    expect(normalizeSaleNumber("2000016673922173")).toBe("2000016673922173");
    const rows = buildManualOrderRows({ ...base, externalId: "#2000012345678901", packages: [{ sku: "A", quantity: 1, totalMeters: 10, g3Cost: null }] });
    expect(rows[0]).toMatchObject({ external_id: "2000012345678901", order_key: "manual|2000012345678901|A|vol1" });
  });
});

describe("Novo Pedido — dinheiro do print da plataforma", () => {
  it("grava bruto/taxas/frete/cupom/bônus/estorno uma vez só no 1º pacote", () => {
    const rows = buildManualOrderRows({
      ...base,
      packages: [
        { sku: "104095", quantity: 1, totalMeters: 100, g3Cost: null },
        { sku: "104095", quantity: 1, totalMeters: 100, g3Cost: null },
      ],
      gross: 95.06, platformFees: 14.12, shippingFees: 15.05,
      discounts: 9.51, bonuses: 2.8, refunds: 0, otherFees: 1.5, reverseShipping: 3,
      isAdSale: true,
    });
    // Título nunca sobe pelo manual/print: nome é o cadastrado por SKU.
    expect(rows[0]).toMatchObject({
      title: "", gross: 95.06, platform_fees: 14.12,
      shipping_fees: 15.05, discounts: 9.51, bonuses: 2.8,
      other_fees: 1.5, reverse_shipping: 3, is_ad_sale: true,
    });
    expect(rows[1]).toMatchObject({ title: "", gross: 0, platform_fees: 0, shipping_fees: 0, discounts: 0, bonuses: 0 });
  });
});

describe("Novo Pedido — opção Venda cancelada", () => {
  it("cancelada limpa: estorno = bruto e taxas/frete/cupom/bônus/G3 zerados, resultado R$ 0", () => {
    const rows = buildManualOrderRows({
      ...base,
      packages: [
        { sku: "104095", quantity: 1, totalMeters: 10, g3Cost: 28.3, g3UnitCost: 2.83 },
        { sku: "101126", quantity: 1, totalMeters: 20, g3Cost: 37.2, g3UnitCost: 1.86 },
      ],
      gross: 190, platformFees: 25.65, shippingFees: 44.5,
      discounts: 10, bonuses: 5, refunds: 95, otherFees: 3, reverseShipping: 18.9,
      isCancelled: true,
    });
    expect(rows[0]).toMatchObject({
      status: "Cancelado", is_cancelled: true, gross: 190, refunds: 190,
      platform_fees: 0, shipping_fees: 0, reverse_shipping: 0,
      other_fees: 0, discounts: 0, bonuses: 0, g3_cost: 0, g3_unit_cost: null,
    });
    expect(rows[1]).toMatchObject({ status: "Cancelado", is_cancelled: true, gross: 0, refunds: 0, g3_cost: 0, g3_unit_cost: null });
    const resultado = rows.reduce((s, r) => s + r.gross + r.bonuses - r.platform_fees - r.shipping_fees - r.discounts - r.refunds - r.reverse_shipping - (r.g3_cost ?? 0), 0);
    expect(resultado).toBe(0);
  });
});
