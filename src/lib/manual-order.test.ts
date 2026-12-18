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

describe("Novo Pedido manual — LGPD", () => {
  it("grava só tipo B2C/B2B + cidade/UF, sem nome/número/endereço/bairro/CEP", () => {
    const rows = buildManualOrderRows({ ...base, notes: "", packages: [{ sku: "104095", quantity: 1, totalMeters: 10, g3Cost: null }], docType: "CPF", city: "MARINGA", state: "pr" });
    expect(rows[0]).toMatchObject({ buyer_name: "", document: "", doc_type: "CPF", city: "MARINGA", state: "PR", cep: "", notes: "" });
    const b2b = buildManualOrderRows({ ...base, packages: [{ sku: "104095", quantity: 1, totalMeters: 10, g3Cost: null }], docType: "CNPJ" });
    expect(b2b[0]).toMatchObject({ document: "", doc_type: "CNPJ", notes: "obs" });
  });
});

describe("Novo Pedido manual — sugestão pelo preço do metro", () => {
  it("sugere preço do metro do SKU x LANCE x quantidade; sem preço ou sem LANCE, nada", () => {
    expect(suggestedManualG3("104095", 30, { "104095": 2.5 }, 1, "2026-12-10")).toBe(75);
    expect(suggestedManualG3("104095", 30, { "104095": 2.5 }, 1, "2026-11-10")).toBeNull();
    expect(suggestedManualG3("105030", 100, { "105030": 2.5 }, 2, "2027-01-10")).toBe(500);
    expect(suggestedManualG3("104095", 0, { "104095": 2.5 }, 1, "2026-12-10")).toBeNull();
    expect(suggestedManualG3("999999", 30, { "104095": 2.5 }, 1, "2026-12-10")).toBeNull();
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

describe("Novo Pedido com número já cadastrado completa só o vazio", () => {
  const existing = [{
    order_key: "mercadolivre|200001|104004|vol1", channel: "mercadolivre", external_id: "200001",
    sale_date: "2026-03-10T12:00:00-03:00", status: "Concluída", is_cancelled: false,
    sku: "104004", quantity: 1, total_meters: 0, g3_cost: null, g3_unit_cost: null,
    gross: 0, platform_fees: 10, shipping_fees: 0, reverse_shipping: 0, other_fees: 0,
    discounts: 0, bonuses: 0, refunds: 0, invoice_number: "", internal_order_id: "",
    doc_type: "", city: "", state: "", notes: "[[ml-filha:999]]", is_ad_sale: false,
  }];
  const input = {
    externalId: "200001", saleDateIso: "2026-12-18T11:00:00-03:00",
    packages: [{ sku: "999999", quantity: 1, totalMeters: 100, g3Cost: 177, g3UnitCost: 1.77 }],
    invoiceNumber: "123", internalOrderId: "62500", notes: "obs",
    docType: "CNPJ", city: "Blumenau", state: "sc",
    gross: 500, platformFees: 99, shippingFees: 40,
  };
  it("preenchido prevalece, vazio completa, alias de filha preservado", async () => {
    const { planCompleteExistingSale } = await import("./manual-order");
    const plan = planCompleteExistingSale(existing as never, input);
    expect(plan.locked).toBe(false);
    expect(plan.inserts).toHaveLength(0);
    const patch = plan.updates[0]!.patch;
    expect(patch.sku).toBeUndefined();
    expect(patch.platform_fees).toBeUndefined();
    expect(patch.notes).toBeUndefined();
    expect(patch).toMatchObject({
      total_meters: 100, g3_cost: 177, gross: 500, shipping_fees: 40,
      invoice_number: "123", internal_order_id: "62500", city: "Blumenau", state: "SC",
    });
  });
  it("2025 blindado não muda e cancelamento limpa a existente", async () => {
    const { planCompleteExistingSale } = await import("./manual-order");
    const locked = planCompleteExistingSale(
      [{ ...existing[0]!, sale_date: "2025-12-02T10:25:00-03:00" }] as never, input);
    expect(locked.locked).toBe(true);
    expect(locked.updates).toHaveLength(0);
    const cancel = planCompleteExistingSale(existing as never, { ...input, isCancelled: true });
    expect(cancel.updates[0]!.patch).toMatchObject({
      is_cancelled: true, gross: 500, refunds: 500, platform_fees: 0, g3_cost: 0,
    });
  });
});
