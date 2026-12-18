import { describe, it, expect } from "vitest";
import { countMissingG3Sales, countNegativeSales, countProblemSales, hasProblem, isMissingG3, isNegativeSale, matchesExactSku, matchesOrderSearch, saleMatchesFilters, saleProblems } from "./order-filter";
import type { Order } from "./finance";

const o = (p: Partial<Order>): Order => ({
  id: "x", order_key: "k", channel: "mercadolivre", external_id: "2000010797153337", sale_date: "2026-12-10T10:00:00-03:00",
  status: "Integrado", is_cancelled: false, sku: "104015", title: "", quantity: 1, gross: 100, platform_fees: 0,
  shipping_fees: 0, reverse_shipping: 0, other_fees: 0, bonuses: 0, refunds: 0, is_ad_sale: false, buyer_name: "Maria",
  document: "12345678901", doc_type: "CPF", city: "", state: "", cep: "", notes: "", created_at: "", updated_at: "",
  invoice_number: "", cancel_invoice_number: "", internal_order_id: "", import_position: 1, total_meters: 0,
  g3_unit_cost: null, g3_cost: null, stock_source: "", is_repeat_customer: false, discounts: 0, purpose: "", ...p,
});
const sale = (packages: Order[], p: Partial<{ channel: string; isCancelled: boolean }> = {}) => ({
  channel: packages[0]?.channel ?? "mercadolivre", isCancelled: packages[0]?.is_cancelled ?? false, packages, ...p,
});

describe("busca de Pedidos", () => {
  it("acha por SKU parcial, sem diferenciar maiúsculas", () => {
    expect(matchesOrderSearch(o({ sku: "104015I" }), "104015")).toBe(true);
    expect(matchesOrderSearch(o({ sku: "Desova" }), "deso")).toBe(true);
    expect(matchesOrderSearch(o({ sku: "104015" }), "999999")).toBe(false);
  });
  it("acha por ID, NF-e e Pedido G3; nome/documento não busca (LGPD)", () => {
    expect(matchesOrderSearch(o({}), "797153337")).toBe(true);
    expect(matchesOrderSearch(o({}), "maria")).toBe(false);
    expect(matchesOrderSearch(o({}), "123.456")).toBe(false);
    expect(matchesOrderSearch(o({ invoice_number: "NF123" }), "nf123")).toBe(true);
    expect(matchesOrderSearch(o({ internal_order_id: "G3-77" }), "g3-77")).toBe(true);
    expect(matchesOrderSearch(o({}), "")).toBe(true);
    expect(matchesOrderSearch(o({ invoice_number: "123456" }), "série 02")).toBe(true);
    expect(matchesOrderSearch(o({ channel: "shopee", invoice_number: "123456" }), "série 04")).toBe(true);
    expect(matchesOrderSearch(o({ channel: "manual", invoice_number: "123456" }), "série")).toBe(false);
  });
  it("SKU exato não traz SKU vizinho", () => {
    expect(matchesExactSku(o({ sku: "104015" }), "104015")).toBe(true);
    expect(matchesExactSku(o({ sku: "104015I" }), "104015")).toBe(false);
    expect(matchesExactSku(o({ sku: "desova" }), "Desova")).toBe(true);
    // Disjuntor excluído como produto: busca acha a venda Desova.
    expect(matchesOrderSearch(o({ sku: "Desova" }), "disjuntor")).toBe(true);
    expect(matchesExactSku(o({ sku: "Desova/Disjuntor" }), "Disjuntor")).toBe(true);
    // 104001I eliminado: busca/exato tratam como 104001.
    expect(matchesExactSku(o({ sku: "104001I" }), "104001")).toBe(true);
    expect(matchesExactSku(o({ sku: "104001" }), "104001I")).toBe(true);
    expect(matchesOrderSearch(o({ sku: "104001" }), "104001I")).toBe(true);
  });
});

describe("filtro Sem Custo G3", () => {
  it("só g3_cost nulo é problema; zero gravado (desova) fica fora", () => {
    expect(isMissingG3(o({ g3_cost: null }))).toBe(true);
    expect(isMissingG3(o({ g3_cost: 0 }))).toBe(false);
    expect(isMissingG3(o({ g3_cost: 50 }))).toBe(false);
  });
  it("isola as vendas sem custo combinando com SKU, ano, plataforma e busca", () => {
    const semCusto = sale([o({ sku: "104015", g3_cost: null })]);
    const comCusto = sale([o({ sku: "104015", g3_cost: 60 })]);
    const desova = sale([o({ sku: "104015", g3_cost: 0 })]);
    const shopee2024 = sale([o({ channel: "shopee", sku: "104015", g3_cost: null, sale_date: "2024-05-01T10:00:00-03:00" })]);
    const todas = [semCusto, comCusto, desova, shopee2024];
    expect(todas.filter((g) => saleMatchesFilters(g, { missingG3: true }))).toEqual([semCusto]);
    expect(todas.filter((g) => saleMatchesFilters(g, { missingG3: true, sku: "104015", year: "2026", channel: "mercadolivre" }))).toEqual([semCusto]);
    expect(todas.filter((g) => saleMatchesFilters(g, { missingG3: true, query: "797153337" }))).toEqual([semCusto]);
    expect(countMissingG3Sales(todas)).toBe(1);
  });
  it("venda com vários pacotes entra inteira se um pacote está sem custo", () => {
    const multi = sale([o({ sku: "A", g3_cost: 10 }), o({ sku: "B", g3_cost: null })]);
    expect(saleMatchesFilters(multi, { missingG3: true })).toBe(true);
    expect(saleMatchesFilters(multi, { sku: "B", missingG3: true })).toBe(true);
  });
});

describe("filtro Sem Custo G3 com preço do metro", () => {
  it("com preço cadastrado e LANCE, a venda sai do filtro mesmo sem total gravado", () => {
    const calculada = sale([o({ sku: "104095", g3_cost: null, total_meters: 30 })]);
    const semPreco = sale([o({ sku: "104004", g3_cost: null, total_meters: 30 })]);
    const semLance = sale([o({ sku: "104095", g3_cost: null, total_meters: 0 })]);
    const costs = { "104095": 2.5 };
    expect(isMissingG3(calculada.packages[0]!, costs)).toBe(false);
    expect(saleMatchesFilters(calculada, { missingG3: true, costs })).toBe(false);
    expect(saleMatchesFilters(semPreco, { missingG3: true, costs })).toBe(true);
    expect(saleMatchesFilters(semLance, { missingG3: true, costs })).toBe(true);
    expect(countMissingG3Sales([calculada, semPreco, semLance], costs)).toBe(2);
  });
});

describe("filtro VENDA NEGATIVA", () => {
  it("venda com gordura negativa entra; positiva e zerada ficam fora", () => {
    // bruto 100 - taxas 10 - G3 120 = -30
    const negativa = sale([o({ gross: 100, platform_fees: 10, g3_cost: 120 })]);
    // bruto 100 - taxas 10 - G3 50 = 40
    const positiva = sale([o({ gross: 100, platform_fees: 10, g3_cost: 50 })]);
    // bruto 100 - taxas 10 - G3 90 = 0
    const zerada = sale([o({ gross: 100, platform_fees: 10, g3_cost: 90 })]);
    expect(isNegativeSale(negativa.packages)).toBe(true);
    expect(isNegativeSale(positiva.packages)).toBe(false);
    expect(isNegativeSale(zerada.packages)).toBe(false);
    expect(countNegativeSales([negativa, positiva, zerada])).toBe(1);
    expect(saleMatchesFilters(negativa, { negativeSale: true })).toBe(true);
    expect(saleMatchesFilters(positiva, { negativeSale: true })).toBe(false);
  });
  it("cancelada limpa fecha em zero e nunca entra no filtro", () => {
    const cancelada = sale([o({
      gross: 100, platform_fees: 10, g3_cost: 120, is_cancelled: true,
      status: "Cancelado", sale_date: "2025-12-10T10:00:00-03:00",
    })], { isCancelled: true });
    expect(isNegativeSale(cancelada.packages)).toBe(false);
    expect(saleMatchesFilters(cancelada, { negativeSale: true })).toBe(false);
  });
  it("vários pacotes: vale o total da venda, não um pacote isolado", () => {
    // pacote 1: -30; pacote 2: +50 => total +20, fora do filtro
    const multiPositiva = sale([
      o({ gross: 100, platform_fees: 10, g3_cost: 120 }),
      o({ gross: 100, platform_fees: 10, g3_cost: 40 }),
    ]);
    // pacote 1: +40; pacote 2: -80 => total -40, entra
    const multiNegativa = sale([
      o({ gross: 100, platform_fees: 10, g3_cost: 50 }),
      o({ gross: 100, platform_fees: 10, g3_cost: 170 }),
    ]);
    expect(isNegativeSale(multiPositiva.packages)).toBe(false);
    expect(isNegativeSale(multiNegativa.packages)).toBe(true);
    expect(saleMatchesFilters(multiNegativa, { negativeSale: true, year: "2026" })).toBe(true);
    expect(saleMatchesFilters(multiNegativa, { negativeSale: true, year: "2024" })).toBe(false);
  });
});

describe("venda com problema (linha vermelha)", () => {
  const ok2026 = o({ sale_date: "2026-12-10T10:00:00-03:00", gross: 100, g3_cost: 50, total_meters: 30, invoice_number: "123", internal_order_id: "G3-1" });
  it("venda completa e positiva não tem problema", () => {
    expect(saleProblems([ok2026])).toEqual([]);
    expect(hasProblem([ok2026])).toBe(false);
  });
  it("2026: falta de SKU, LANCE, NF-e e Pedido G3 são problema", () => {
    const falta = o({ sale_date: "2026-12-10T10:00:00-03:00", gross: 100, g3_cost: 50, sku: "", total_meters: 0, invoice_number: "", internal_order_id: "" });
    expect(saleProblems([falta])).toEqual(["Sem SKU", "Sem LANCE", "Sem cupom fiscal (NF-e)", "Sem Pedido G3"]);
  });
  it("2024/2025 blindados nunca são problema (só falta nome do cabo)", () => {
    const antiga = o({ sale_date: "2025-12-10T10:00:00-03:00", gross: 100, g3_cost: 50, sku: "", total_meters: 0, invoice_number: "", internal_order_id: "" });
    expect(saleProblems([antiga])).toEqual([]);
    const semCusto = sale([o({ sale_date: "2024-05-01T10:00:00-03:00", gross: 100, g3_cost: null })]);
    expect(saleProblems(semCusto.packages)).toEqual([]);
    const negativa = sale([o({ sale_date: "2025-12-10T10:00:00-03:00", gross: 100, g3_cost: 150 })]);
    expect(saleProblems(negativa.packages)).toEqual([]);
    // Fora dos contadores/filtros e dentro do painel normal.
    expect(countProblemSales([semCusto, negativa])).toBe(0);
    expect(countNegativeSales([negativa])).toBe(0);
    expect(countMissingG3Sales([semCusto])).toBe(0);
    expect(saleMatchesFilters(negativa, { withProblem: true })).toBe(false);
    expect(saleMatchesFilters(negativa, { negativeSale: true })).toBe(false);
    expect(saleMatchesFilters(semCusto, { missingG3: true })).toBe(false);
    expect(saleMatchesFilters(negativa, {})).toBe(true);
    expect(saleMatchesFilters(semCusto, {})).toBe(true);
  });
  it("cancelada limpa R$ 0 e desova custo zero não são problema", () => {
    const cancelada = o({ sale_date: "2026-12-10T10:00:00-03:00", gross: 100, refunds: 100, g3_cost: 0, is_cancelled: true, status: "Cancelado", sku: "", total_meters: 0 });
    expect(saleProblems([cancelada])).toEqual([]);
    const desova = o({ sale_date: "2026-12-10T10:00:00-03:00", gross: 100, g3_cost: 0, sku: "Desova", total_meters: 10, invoice_number: "1", internal_order_id: "2" });
    expect(saleProblems([desova])).toEqual([]);
    for (const sku of ["104059", "101143"]) {
      expect(saleProblems([{ ...desova, sku, g3_cost: null }])).toEqual([]);
    }
    // Sem SKU com custo zero gravado é Desova; custo vazio continua problema.
    const semSkuDesova = o({ sale_date: "2026-06-10T10:00:00-03:00", gross: 100, g3_cost: 0, sku: "", total_meters: 0, invoice_number: "1", internal_order_id: "2" });
    expect(saleProblems([semSkuDesova])).toEqual([]);
    expect(saleProblems([{ ...semSkuDesova, g3_cost: null }])).toContain("Sem SKU");
  });
  it("Kit Solar antigo (kitsolar6/kitsolar4) é problema em 2026+, blindado e cancelada fora", () => {
    const kit = o({ sale_date: "2026-06-10T10:00:00-03:00", gross: 500, g3_cost: 200, sku: "KitSolar6", total_meters: 10, invoice_number: "1", internal_order_id: "2" });
    expect(saleProblems([kit])).toEqual(["SKU Kit Solar antigo"]);
    expect(saleProblems([{ ...kit, sku: "kitsolar4" }])).toEqual(["SKU Kit Solar antigo"]);
    expect(countProblemSales([sale([kit])])).toBe(1);
    expect(saleMatchesFilters(sale([kit]), { withProblem: true })).toBe(true);
    // Blindado 2025: número não muda, não vira problema.
    expect(saleProblems([{ ...kit, sale_date: "2025-06-10T10:00:00-03:00" }])).toEqual([]);
    // Cancelada limpa não é problema.
    expect(saleProblems([{ ...kit, is_cancelled: true, refunds: 500, g3_cost: 0 }])).toEqual([]);
  });
  it("filtro COM PROBLEMA isola as vermelhas e contador bate", () => {
    const problema = sale([o({ sale_date: "2026-12-10T10:00:00-03:00", gross: 100, g3_cost: null, total_meters: 30, invoice_number: "1", internal_order_id: "2" })]);
    const ok = sale([ok2026]);
    expect(saleMatchesFilters(problema, { withProblem: true })).toBe(true);
    expect(saleMatchesFilters(ok, { withProblem: true })).toBe(false);
    expect(countProblemSales([problema, ok])).toBe(1);
    // Painel normal: problema fora, ok dentro; corrigida volta.
    expect(saleMatchesFilters(problema, {})).toBe(false);
    expect(saleMatchesFilters(ok, {})).toBe(true);
    // DRE soma tudo (normal + problema).
    expect(saleMatchesFilters(problema, { includeProblems: true })).toBe(true);
    // Sem Custo G3 / VENDA NEGATIVA continuam enxergando as suas.
    expect(saleMatchesFilters(problema, { missingG3: true })).toBe(true);
  });
});
