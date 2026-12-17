import { describe, it, expect } from "vitest";
import { mlDaughterIdFromNotes, mlDaughterMarker, notesWithMlDaughter, notesWithoutMlDaughter } from "./ml-pack";
import { parseMercadoLivreRows, planSync } from "./parsers";
import { pickSaleToOpen, saleSearchOrFilter, saleSearchScore } from "./sale-search";
import { matchesOrderSearch } from "./order-filter";
import type { Order } from "./finance";

const header = ["N.º de venda", "Data de venda", "Estado", "Descrição do status",
  "Pacote de diversos produtos", "Unidades", "Receita por produtos (BRL)",
  "Tarifa de venda e impostos (BRL)", "Receita por envio (BRL)", "Tarifas de envio (BRL)",
  "Descontos e bônus", "Cancelamentos e reembolsos (BRL)", "Total (BRL)",
  "Venda por publicidade", "SKU", "Título do anúncio",
  "Preço unitário de venda do anúncio (BRL)", "Cidade", "Estado"];
// Exemplo real mercado.xlsx 2026-12-04: mãe 2000016448630237 com os
// valores, filhas zeradas com SKU/título.
const motherRows = [header,
  ["2000016448630237", "4 de dezembro de 2026 13:16 hs.", "Pacote de 2 produtos", "", "", "",
    954.9, -171.88, "", -96, "", "", 687.02, "", "", "", "", "Castro", "Paraná"],
  ["2000019987556148", "4 de dezembro de 2026 13:16 hs.", "Entregue", "Chegou em 9 de dezembro", "Sim", 1,
    "", "", "", "", "", "", "", "", "102200", "Cabo 2x1,00mm² Comando Blindado 50 Metros", 425, "", ""],
  ["2000019987549508", "4 de dezembro de 2026 13:16 hs.", "Entregue", "Chegou em 9 de dezembro", "Sim", 1,
    "", "", "", "", "", "", "", "", "102026", "50 Metros Cabo 6x1mm2 Comando", 529.9, "", ""]];

describe("venda mãe ML concentra as filhas", () => {
  it("filhas viram pacotes da mãe, valores uma vez só", () => {
    const rows = parseMercadoLivreRows(motherRows);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.external_id)).toEqual(["2000016448630237", "2000016448630237"]);
    expect(rows.map((r) => r.sku)).toEqual(["102200", "102026"]);
    expect(rows.map((r) => r.total_meters)).toEqual([50, 50]);
    expect(rows.reduce((s, r) => s + r.gross, 0)).toBeCloseTo(954.9, 2);
    expect(rows.reduce((s, r) => s + r.platform_fees, 0)).toBeCloseTo(171.88, 2);
    expect(rows.reduce((s, r) => s + r.shipping_fees, 0)).toBeCloseTo(96, 2);
    expect(rows[0]).toMatchObject({ city: "Castro", state: "PR", status: "Entregue" });
    expect(rows.map((r) => mlDaughterIdFromNotes(r.notes)))
      .toEqual(["2000019987556148", "2000019987549508"]);
  });
  it("soma unitária divergente não agrupa (identificação segura)", () => {
    const bad = motherRows.map((r) => [...r]);
    bad[2]![16] = 100;
    expect(parseMercadoLivreRows(bad)).toHaveLength(3);
  });
  it("todas as filhas canceladas: mãe cancelada limpa, resultado zero", () => {
    const cancelled = motherRows.map((r) => [...r]);
    cancelled[1]![6] = 493.28; cancelled[1]![12] = 0;
    cancelled[2]![2] = "Cancelada pelo comprador"; cancelled[2]![16] = 70.81;
    cancelled[3]![2] = "Cancelada pelo comprador"; cancelled[3]![16] = 422.47;
    const rows = parseMercadoLivreRows(cancelled);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.is_cancelled)).toBe(true);
    expect(rows.reduce((s, r) => s + r.gross - r.refunds, 0)).toBe(0);
    expect(rows.reduce((s, r) => s + r.platform_fees + r.shipping_fees, 0)).toBe(0);
  });
  it("já subidas separadas: mãe e filhas reaproveitadas, sem duplicar", () => {
    const incoming = parseMercadoLivreRows(motherRows);
    const placeholders = new Map([
      ["2000016448630237", [{ order_key: "mercadolivre|2000016448630237||vol1", channel: "mercadolivre",
        external_id: "2000016448630237", sku: "", title: "", gross: 954.9, refunds: 0,
        platform_fees: 171.88, shipping_fees: 96, is_cancelled: false, status: "Pacote de 2 produtos",
        sale_date: "2026-12-04T13:16:00-03:00", city: "Castro", state: "PR" }]],
      ["2000019987556148", [{ order_key: "mercadolivre|2000019987556148|102200|vol1", channel: "mercadolivre",
        external_id: "2000019987556148", sku: "102200", title: "Cabo 50 Metros", gross: 0, refunds: 0,
        is_cancelled: false, status: "Entregue", sale_date: "2026-12-04T13:16:00-03:00", quantity: 1 }]],
      ["2000019987549508", [{ order_key: "mercadolivre|2000019987549508|102026|vol1", channel: "mercadolivre",
        external_id: "2000019987549508", sku: "102026", title: "50 Metros Cabo", gross: 0, refunds: 0,
        is_cancelled: false, status: "Entregue", sale_date: "2026-12-04T13:16:00-03:00", quantity: 1 }]],
    ]);
    const plan = planSync(incoming, new Map(), placeholders);
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(2);
    // Writes nas order_keys já existentes (mãe + 1 filha), nada novo;
    // a outra filha é a linha da mãe reaproveitada como pacote 1.
    expect(plan.toWrite.map((r) => r.order_key).sort()).toEqual([
      "mercadolivre|2000016448630237||vol1",
      "mercadolivre|2000019987549508|102026|vol1",
    ]);
    expect(plan.toWrite.every((r) => r.external_id === "2000016448630237")).toBe(true);
    // Sobra 1 linha (mãe + 2 filhas = 3 linhas, 2 pacotes): só
    // identificada como redundante, nada apagado na importação.
    expect(plan.redundantExisting.map((r) => r.external_id)).toEqual(["2000019987556148"]);
    // Reimportação depois de agrupado não cria nem atualiza de novo.
    const grouped = new Map([["2000016448630237", incoming.map((r) => ({
      order_key: r.order_key, channel: "mercadolivre", external_id: r.external_id, sku: r.sku,
      title: r.title, gross: r.gross, refunds: r.refunds, platform_fees: r.platform_fees,
      shipping_fees: r.shipping_fees, discounts: r.discounts ?? 0, bonuses: r.bonuses,
      is_cancelled: false, status: r.status ?? "", sale_date: r.sale_date,
      total_meters: r.total_meters ?? null, quantity: r.quantity, city: r.city, state: r.state,
      notes: r.notes ?? "",
    }))]]);
    const again = planSync(incoming, new Map(incoming.map((r) => [r.order_key, {
      is_cancelled: false, status: r.status ?? "", gross: r.gross, refunds: r.refunds,
      sku: r.sku, title: r.title, sale_date: r.sale_date, total_meters: r.total_meters ?? null,
      quantity: r.quantity, city: r.city, state: r.state, notes: r.notes ?? "",
      platform_fees: r.platform_fees, shipping_fees: r.shipping_fees, bonuses: r.bonuses,
      discounts: r.discounts ?? 0,
    }])), grouped);
    expect(again.created).toBe(0);
  });
});

describe("alias mãe/filha na busca", () => {
  const pkg = (p: Partial<Order>): Order => ({
    id: "1", order_key: "mercadolivre|2000016448630237|102200|vol1", channel: "mercadolivre",
    external_id: "2000016448630237", sale_date: "2026-12-04T13:16:00-03:00", status: "Entregue",
    is_cancelled: false, sku: "102200", title: "", quantity: 1, gross: 954.9, platform_fees: 171.88,
    shipping_fees: 96, reverse_shipping: 0, other_fees: 0, bonuses: 0, refunds: 0, is_ad_sale: false,
    buyer_name: "", document: "", doc_type: "", city: "Castro", state: "PR", cep: "",
    notes: mlDaughterMarker("2000019987556148"), created_at: "", updated_at: "",
    invoice_number: "", cancel_invoice_number: "", internal_order_id: "", import_position: 1,
    total_meters: 50, g3_unit_cost: null, g3_cost: null, stock_source: "",
    is_repeat_customer: false, discounts: 0, purpose: "", ...p,
  });
  const packages = [pkg({}), pkg({ id: "2", sku: "102026", gross: 0, platform_fees: 0, shipping_fees: 0,
    order_key: "mercadolivre|2000016448630237|102026|vol1",
    notes: mlDaughterMarker("2000019987549508"), import_position: 2 })];
  it("buscar mãe ou qualquer filha abre a mesma venda com tudo dentro", () => {
    for (const term of ["2000016448630237", "#2000019987556148", "2000019987549508"]) {
      const picked = pickSaleToOpen(packages, {}, term);
      expect(picked?.sale.external_id).toBe("2000016448630237");
      expect(picked?.sale.packageCount).toBe(2);
      expect(picked?.sale.gross).toBeCloseTo(954.9, 2);
    }
    expect(saleSearchScore(packages[1]!, "2000019987549508")).toBe(3);
    expect(saleSearchOrFilter("2000019987549508")).toContain("notes.ilike.*ml-filha:2000019987549508*");
    expect(matchesOrderSearch(packages[1] as never, "#2000019987549508")).toBe(true);
  });
  it("marcador fora da observação exibida e preservado ao salvar", () => {
    expect(notesWithoutMlDaughter(`conferir\n${mlDaughterMarker("123")}`)).toBe("conferir");
    expect(notesWithMlDaughter("conferir", "123")).toBe(`conferir\n${mlDaughterMarker("123")}`);
  });
});
