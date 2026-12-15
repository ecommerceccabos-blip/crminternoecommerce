import { describe, it, expect } from "vitest";
import { LOCKED_YEARS, isLockedSaleDate, lockedYearReason } from "./locked-years";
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

  it("custo por SKU (preço novo) não muda o DRE de 2024; 2025 usa a tabela", () => {
    const orders2024 = [o({ external_id: "1" }), o({ external_id: "2", g3_cost: 30 })];
    const before = computeDre(orders2024, { A: 20 });
    const after = computeDre(orders2024, { A: 999 });
    expect(before.cmv).toBe(30); // só o custo gravado; sem fallback de SKU em 2024
    expect(after.cmv).toBe(30);
    expect(after.profit).toBe(before.profit);
    expect(after.missingCostSkus).toEqual([]);

    const dre2025 = computeDre([o({ sale_date: "2025-11-02T18:13:00-03:00", total_meters: 2 })], { A: 20 });
    expect(dre2025.cmv).toBe(40); // preço do metro x LANCE, ano aberto
  });

  it("recálculo de recompra nunca escreve em 2024, mas usa 2024 como referência", () => {
    const updates = planRepeatCustomerUpdates([
      { id: "a", channel: "mercadolivre", external_id: "1", document: "123", sale_date: "2024-05-01T10:00:00-03:00", is_repeat_customer: true },
      { id: "b", channel: "mercadolivre", external_id: "2", document: "123", sale_date: "2025-05-01T10:00:00-03:00", is_repeat_customer: false },
    ]);
    expect(updates).toEqual([{ id: "b", is_repeat_customer: true }]);
  });
});
