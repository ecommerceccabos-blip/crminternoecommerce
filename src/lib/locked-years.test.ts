import { describe, it, expect } from "vitest";
import { EXISTING_LOCKED_YEARS, LOCKED_YEARS, existingLockedBanner, existingLockedReason, isExistingLockedSaleDate, isImmutableSaleDate, isLockedSaleDate, lockedYearReason } from "./locked-years";
import { computeDre, type Order } from "./finance";
import { parseInternalRows, planInternal } from "./internal-sheet";
import { parseShopeeRows, planSync } from "./parsers";
import { planRepeatCustomerUpdates } from "./repeat-customers";

const H = ["NF-e Saída", "NF-e Devolução", "PEDIDO G3", "Status Venda", "Valor Estornado", "VENDA", "Data", "DIA DA SEMANA", "PLATAFORMA", "FINALIDADE", "DESTINO", "SKU", "LANCE", "VENDA BRUTA", "DESCONTOS", "TARIFA", "ENVIO", "BONIFICAÇÃO", "LIQUÍDO", "METRO REAL", "TOTAL G3", "GORDURA", "Full", "Recompra"];
const row = (id: string, date: string, gross = 50) =>
  ["1", "", "G1", "Integrado", 0, id, date, "", "Mercado Livre", "", "SP", "A", 1, gross, 0, 5, 3, 0, 42, 10, 20, 0, "", ""];

const o = (p: Partial<Order>): Order => ({
  id: "x", order_key: "k", channel: "mercadolivre", external_id: "1", sale_date: "2024-11-02T18:13:00-03:00", status: "", is_cancelled: false,
  sku: "A", title: "", quantity: 2, gross: 100, platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0,
  bonuses: 0, refunds: 0, is_ad_sale: false, buyer_name: "", document: "", doc_type: "", city: "", state: "", cep: "",
  notes: "", created_at: "", updated_at: "", invoice_number: "", cancel_invoice_number: "", internal_order_id: "",
  import_position: 1, total_meters: 0, g3_unit_cost: null, g3_cost: null, stock_source: "ccabos", is_repeat_customer: false, discounts: 0, purpose: "", ...p,
});

describe("blindagem de 2024", () => {
  it("2024 está na lista de anos blindados e o motivo é claro", () => {
    expect(LOCKED_YEARS).toContain(2024);
    expect(isLockedSaleDate("2024-12-31T23:59:00-03:00")).toBe(true);
    expect(isLockedSaleDate("2025-01-01T00:00:00-03:00")).toBe(false);
    expect(lockedYearReason(2024)).toContain("Ano 2024 fechado/blindado");
  });

  it("planilha interna: linha de 2024 não cria nem atualiza; 2025 entra normal", () => {
    const existing = [{ order_key: "mercadolivre|100|A|vol1", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2024-11-02T00:00:00-03:00" }];
    const plan2024 = planInternal(parseInternalRows([H, row("100", "02/11/2024", 999), row("200", "02/11/2024")]), existing);
    expect(plan2024.inserts).toHaveLength(0);
    expect(plan2024.updates).toHaveLength(0);
    expect(plan2024.details.every((d) => d.category === "ignorada" && d.reason.includes("blindado"))).toBe(true);
    expect(plan2024.details.every((d) => !d.row)).toBe(true); // sem "Salvar como venda"

    const plan2025 = planInternal(parseInternalRows([H, row("300", "02/11/2025")]), []);
    expect(plan2025.inserts).toHaveLength(1);
    expect(plan2025.details[0]!.category).toBe("inserida");
  });

  it("complemento compacto mirando venda de 2024 não altera metragem nem Pedido G3", () => {
    const rows = parseInternalRows([["N.º de venda", "METRAGEM", "N° Pedido G3"], ["100", 99, "G3-NOVO"]]);
    const plan = planInternal(rows, [{ order_key: "mercadolivre|100|A|vol1", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2024-11-02T00:00:00-03:00" }]);
    expect(plan.updates).toHaveLength(0);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.details[0]).toMatchObject({ category: "ignorada" });
    expect(plan.details[0]!.reason).toContain("blindado");
  });

  it("plataforma: planSync ignora 2024 (nova e existente) e aceita 2025", () => {
    const shopee = (id: string, date: string) =>
      parseShopeeRows([["ID do pedido", "Data de criação do pedido", "Status do pedido", "Número de referência SKU", "Valor Total"], [id, date, "Cancelado", "A", 10]]);
    const plan2024 = planSync(shopee("S1", "2024-11-02 18:13"), new Map([
      ["shopee|S1|A|vol1", { is_cancelled: false, status: "Concluído", gross: 10, refunds: 0, sale_date: "2024-11-02T18:13:00-03:00" }],
    ]));
    expect(plan2024.toWrite).toHaveLength(0);
    expect(plan2024.cancelled).toBe(0);
    expect(plan2024.details[0]).toMatchObject({ category: "ignorada" });
    expect(plan2024.details[0]!.reason).toContain("blindado");

    const plan2025 = planSync(shopee("S2", "2025-11-02 18:13"), new Map());
    expect(plan2025.created).toBe(1);
    expect(plan2025.toWrite).toHaveLength(1);
  });

  it("custo por SKU (preço novo) não muda o DRE de 2024 nem de 2025; 2026 usa a tabela", () => {
    const orders2024 = [o({ external_id: "1" }), o({ external_id: "2", g3_cost: 30 })];
    const before = computeDre(orders2024, { A: 20 });
    const after = computeDre(orders2024, { A: 999 });
    expect(before.cmv).toBe(30); // só o custo gravado; sem fallback de SKU em 2024
    expect(after.cmv).toBe(30);
    expect(after.profit).toBe(before.profit);
    expect(after.missingCostSkus).toEqual([]);

    // 2025 blindado: só o custo gravado na linha, sem fallback de SKU.
    const dre2025 = computeDre([o({ sale_date: "2025-11-02T18:13:00-03:00" })], { A: 20 });
    expect(dre2025.cmv).toBe(0);
    expect(dre2025.missingCostSkus).toEqual([]);
    const dre2025Gravado = computeDre([o({ sale_date: "2025-11-02T18:13:00-03:00", g3_cost: 33 })], { A: 999 });
    expect(dre2025Gravado.cmv).toBe(33);

    // Antes de dez/2026 preço atual não é fallback; dez/2026 usa a tabela.
    const dreNov2026 = computeDre([o({ sale_date: "2026-11-02T18:13:00-03:00", total_meters: 2 })], { A: 20 });
    expect(dreNov2026.cmv).toBe(0);
    const dre2026 = computeDre([o({ sale_date: "2026-12-02T18:13:00-03:00", total_meters: 2 })], { A: 20 });
    expect(dre2026.cmv).toBe(80); // R$ 20/m x LANCE 2 m x qtd 2, dez/2026
  });

  it("recálculo de recompra nunca escreve em 2024/2025, mas usa os dois como referência", () => {
    const updates = planRepeatCustomerUpdates([
      { id: "a", channel: "mercadolivre", external_id: "1", document: "123", sale_date: "2024-05-01T10:00:00-03:00", is_repeat_customer: true },
      { id: "b", channel: "mercadolivre", external_id: "2", document: "123", sale_date: "2025-05-01T10:00:00-03:00", is_repeat_customer: false },
      { id: "c", channel: "mercadolivre", external_id: "3", document: "123", sale_date: "2026-05-01T10:00:00-03:00", is_repeat_customer: false },
    ]);
    expect(updates).toEqual([]);
  });
});

describe("blindagem de 2025 — existentes imutáveis, novas entram", () => {
  const existing2025 = [{ order_key: "mercadolivre|100|A|vol1", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2025-11-02T00:00:00-03:00" }];
  const cancelledRow = (id: string, date: string) => {
    const r = row(id, date);
    r[3] = "Cancelado";
    r[4] = 50;
    return r;
  };

  it("2025 está na lista de existentes blindadas, não na de blindagem total", () => {
    expect(EXISTING_LOCKED_YEARS).toContain(2025);
    expect(LOCKED_YEARS).not.toContain(2025);
    expect(isLockedSaleDate("2025-06-01T10:00:00-03:00")).toBe(false);
    expect(isExistingLockedSaleDate("2025-06-01T10:00:00-03:00")).toBe(true);
    expect(isImmutableSaleDate("2025-06-01T10:00:00-03:00")).toBe(true);
    expect(isImmutableSaleDate("2026-06-01T10:00:00-03:00")).toBe(false);
    expect(existingLockedReason(2025)).toBe("Venda de 2025 blindada — já registrada, sem alteração");
    expect(existingLockedBanner(2025)).toBe("2025 blindado — vendas registradas não alteram; só entram vendas novas.");
  });

  it("planilha interna: venda existente de 2025 não atualiza, não cancela e não ganha pacote novo", () => {
    const plan = planInternal(parseInternalRows([H,
      row("100", "02/11/2025", 999), // atualização da existente
      cancelledRow("100", "02/11/2025"), // cancelamento da existente
    ]), existing2025);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates).toHaveLength(0);
    expect(plan.cancelled).toBe(0);
    expect(plan.details).toHaveLength(2);
    expect(plan.details.every((d) => d.category === "ignorada" && d.reason === existingLockedReason(2025))).toBe(true);
    expect(plan.details.every((d) => !d.row)).toBe(true); // sem "Salvar como venda"

    // Pacote novo (SKU B) de venda existente de 2025: barrado igual.
    const pkg = row("100", "02/11/2025", 70);
    pkg[11] = "B";
    const planPkg = planInternal(parseInternalRows([H, pkg]), existing2025);
    expect(planPkg.inserts).toHaveLength(0);
    expect(planPkg.updates).toHaveLength(0);
    expect(planPkg.details[0]).toMatchObject({ category: "ignorada", reason: existingLockedReason(2025) });
  });

  it("planilha interna: venda nova de 2025 entra, inclusive cancelada nova", () => {
    const plan = planInternal(parseInternalRows([H,
      row("300", "02/11/2025"),
      cancelledRow("400", "02/11/2025"),
    ]), existing2025);
    expect(plan.inserts).toHaveLength(2);
    expect(plan.details.map((d) => d.category)).toEqual(["inserida", "cancelada"]);
    expect(plan.inserts[1]).toMatchObject({ external_id: "400", is_cancelled: true, refunds: 50 });
  });

  it("complemento compacto mirando venda de 2025 não altera metragem nem Pedido G3", () => {
    const rows = parseInternalRows([["N.º de venda", "METRAGEM", "N° Pedido G3"], ["100", 99, "G3-NOVO"]]);
    const plan = planInternal(rows, existing2025);
    expect(plan.updates).toHaveLength(0);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.details[0]).toMatchObject({ category: "ignorada", reason: existingLockedReason(2025) });
  });

  it("plataforma: existente de 2025 não atualiza/cancela nem ganha pacote; nova entra", () => {
    const shopee = (id: string, status: string, sku = "A", gross = 10) =>
      parseShopeeRows([["ID do pedido", "Data de criação do pedido", "Status do pedido", "Número de referência SKU", "Valor Total"], [id, "2025-11-02 18:13", status, sku, gross]]);
    const existing = new Map([
      ["shopee|S1|A|vol1", { is_cancelled: false, status: "Concluído", gross: 10, refunds: 0, sale_date: "2025-11-02T18:13:00-03:00" }],
    ]);
    const saleRows = new Map([["S1", [{
      order_key: "shopee|S1|A|vol1", channel: "shopee", external_id: "S1", sku: "A",
      title: "Cabo", buyer_name: "Flavio", awaiting: false,
      is_cancelled: false, status: "Concluído", gross: 10, refunds: 0,
      sale_date: "2025-11-02T18:13:00-03:00",
    }]]]);

    // Cancelamento da existente: ignorado com o motivo da blindagem.
    const planCancel = planSync(shopee("S1", "Cancelado"), existing, saleRows);
    expect(planCancel.toWrite).toHaveLength(0);
    expect(planCancel.cancelled).toBe(0);
    expect(planCancel.details[0]).toMatchObject({ category: "ignorada", reason: existingLockedReason(2025) });

    // Pacote novo (SKU B) da venda existente: barrado, não cria.
    const planPkg = planSync(shopee("S1", "Concluído", "B", 70), existing, saleRows);
    expect(planPkg.toWrite).toHaveLength(0);
    expect(planPkg.created).toBe(0);
    expect(planPkg.details[0]).toMatchObject({ category: "ignorada", reason: existingLockedReason(2025) });

    // Venda nova de 2025 entra normal, inclusive cancelada nova.
    const planNew = planSync(shopee("S2", "Concluído"), existing, saleRows);
    expect(planNew.created).toBe(1);
    const planNewCancelled = planSync(shopee("S3", "Cancelado"), existing, saleRows);
    expect(planNewCancelled.created).toBe(1);
    expect(planNewCancelled.toWrite[0]).toMatchObject({ external_id: "S3", is_cancelled: true });
  });

  it("planilha interna: pré-cadastro manual de 2025 não é completado nem duplicado", () => {
    const manual2025 = [{ order_key: "manual|900|A|vol1", external_id: "900", sku: "A", channel: "manual", is_cancelled: false, status: "Concluída", refunds: 0, gross: 0, sale_date: "2025-11-01T10:00:00-03:00" }];
    const plan = planInternal(parseInternalRows([H, row("900", "02/11/2025", 80)]), manual2025);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates).toHaveLength(0);
    expect(plan.details[0]).toMatchObject({ category: "ignorada", reason: existingLockedReason(2025) });
  });

  it("plataforma: pré-cadastro manual de 2025 não é completado pela planilha", () => {
    const incoming = parseShopeeRows([["ID do pedido", "Data de criação do pedido", "Status do pedido", "Número de referência SKU", "Valor Total"], ["S9", "2025-11-02 18:13", "Concluído", "A", 10]]);
    const placeholders = new Map([["S9", [{
      order_key: "manual|S9|A|vol1", channel: "manual", external_id: "S9", sku: "A",
      title: "", buyer_name: "", awaiting: true,
      is_cancelled: false, status: "Concluída", gross: 0, refunds: 0,
      sale_date: "2025-11-01T10:00:00-03:00",
    }]]]);
    const plan = planSync(incoming, new Map(), placeholders);
    expect(plan.toWrite).toHaveLength(0);
    expect(plan.updated).toBe(0);
    expect(plan.created).toBe(0);
    expect(plan.details[0]).toMatchObject({ category: "ignorada", reason: existingLockedReason(2025) });
  });
});
