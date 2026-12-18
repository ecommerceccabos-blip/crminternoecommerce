import { describe, expect, it } from "vitest";
import type { Order } from "./finance";
import {
  customerSplit,
  dailyGross,
  dayTypeRows,
  filterOrdersByRegion,
  monthlyGross,
  organicSplit,
  platformSplit,
  regionOfOrder,
  regionTotals,
  repeatSplit,
  showCustomerCard,
  stockSplit,
  topClients,
  topSkus,
  weekdayFlow,
} from "./dashboard-aggregates";

const o = (p: Partial<Order>): Order => ({
  id: "x", order_key: "mercadolivre|1|A|vol1", channel: "mercadolivre", external_id: "1",
  sale_date: "2024-11-04T10:00:00-03:00", status: "", is_cancelled: false,
  sku: "A", title: "", quantity: 1, gross: 0, platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0,
  bonuses: 0, refunds: 0, is_ad_sale: false, buyer_name: "", document: "", doc_type: "", city: "", state: "", cep: "",
  notes: "", created_at: "", updated_at: "", invoice_number: "", cancel_invoice_number: "", internal_order_id: "",
  import_position: 1, total_meters: 0, g3_unit_cost: null, g3_cost: null, stock_source: "ccabos",
  is_repeat_customer: false, discounts: 0, purpose: "", ...p,
});

describe("dashboard aggregates", () => {
  it("resolve região por UF e por destino só com região", () => {
    expect(regionOfOrder(o({ state: "SP" }))).toBe("Sudeste");
    expect(regionOfOrder(o({ state: "Sudeste" }))).toBe("Sudeste");
    expect(regionOfOrder(o({ state: "", city: "Nordeste" }))).toBe("Nordeste");
    expect(regionOfOrder(o({ state: "XX" }))).toBe("Sudeste"); // sem região identificável = Sudeste (Kah, 2026-12-18)
    expect(regionOfOrder(o({ state: "", city: "" }))).toBe("Sudeste");
  });

  it("regiões somam bruto e cancelamentos do DRE, incluindo canceladas; sem região soma no Sudeste", () => {
    const orders = [
      o({ external_id: "1", state: "SP", gross: 450, refunds: 450, is_cancelled: true }),
      o({ external_id: "1", order_key: "mercadolivre|1|A|vol2", state: "SP", gross: 450, is_cancelled: true }),
      o({ external_id: "2", state: "BA", gross: 100 }),
      o({ external_id: "3", state: "", gross: 50, refunds: 10 }),
    ];
    const totals = regionTotals(orders);
    expect(totals.reduce((s, r) => s + r.gross, 0)).toBe(1050);
    expect(totals.reduce((s, r) => s + r.refunds, 0)).toBe(460);
    expect(totals.find((r) => r.region === "Sudeste")).toMatchObject({ gross: 950, refunds: 460 });
    expect(totals.find((r) => r.region === "N/I")).toBeUndefined();
    expect(filterOrdersByRegion(orders, "Sudeste")).toHaveLength(3);
    expect(filterOrdersByRegion(orders, null)).toHaveLength(4);
  });

  it("fluxo mensal é só faturamento do ano, com canceladas", () => {
    const months = monthlyGross([
      o({ sale_date: "2024-01-10T10:00:00-03:00", gross: 100 }),
      o({ sale_date: "2024-01-20T10:00:00-03:00", gross: 50, is_cancelled: true, refunds: 50 }),
      o({ sale_date: "2023-01-10T10:00:00-03:00", gross: 999 }),
    ], "2024");
    expect(months[0]).toBe(150);
    expect(months.reduce((a, b) => a + b, 0)).toBe(150);
  });

  it("fluxo diário da Prévia do Mês só tem dias e números do mês escolhido", () => {
    const days = dailyGross([
      o({ sale_date: "2024-02-01T10:00:00-03:00", gross: 100 }),
      o({ sale_date: "2024-02-29T10:00:00-03:00", gross: 50, is_cancelled: true, refunds: 50 }),
      o({ sale_date: "2024-03-01T10:00:00-03:00", gross: 999 }),
    ], "2024-02");
    expect(days).toHaveLength(29);
    expect(days[0]).toBe(100);
    expect(days[28]).toBe(50);
    expect(days.reduce((a, b) => a + b, 0)).toBe(150);
  });

  it("splits contam vendas distintas e plataforma esconde Manual", () => {
    const orders = [
      o({ external_id: "1", gross: 100, doc_type: "CNPJ", document: "1", buyer_name: "Empresa" }),
      o({ external_id: "1", order_key: "mercadolivre|1|A|vol2", gross: 50, doc_type: "CNPJ", document: "1", buyer_name: "Empresa" }),
      o({ external_id: "2", channel: "shopee", order_key: "shopee|2|A|vol1", gross: 30, buyer_name: "Ana", is_ad_sale: true, stock_source: "full", is_repeat_customer: true }),
      o({ external_id: "3", channel: "manual", order_key: "manual|3|A|vol1", gross: 20, buyer_name: "Beto" }),
      o({ external_id: "4", channel: "amazon", order_key: "amazon|4|A|vol1", gross: 20, buyer_name: "Caio" }),
    ];
    expect(customerSplit(orders)).toEqual([
      expect.objectContaining({ label: "B2C", value: 70, sales: 3, clients: 3 }),
      expect.objectContaining({ label: "B2B", value: 150, sales: 1, clients: 1 }),
    ]);
    // ML + Shopee + Amazon somam 200 (100% das visíveis); Manual (20) fica fora.
    expect(platformSplit(orders).map((x) => [x.label, x.value, x.sales])).toEqual([["Mercado Livre", 150, 1], ["Shopee", 30, 1], ["Amazon", 20, 1]]);
    expect(stockSplit(orders).map((x) => x.value)).toEqual([190, 30]);
    expect(organicSplit(orders).map((x) => x.value)).toEqual([190, 30]);
    expect(repeatSplit(orders)).toEqual([]);
  });

  it("dia da semana conta 1 por venda; tipo de dia e tops só não canceladas", () => {
    const orders = [
      // 2024-11-04 é segunda-feira; dois pacotes da mesma venda contam 1 pedido.
      o({ external_id: "1", gross: 100, quantity: 2, buyer_name: "Ana" }),
      o({ external_id: "1", order_key: "mercadolivre|1|A|vol2", gross: 50, quantity: 1, buyer_name: "Ana" }),
      o({ external_id: "2", sale_date: "2024-11-03T10:00:00-03:00", gross: 70, buyer_name: "Beto" }),
      o({ external_id: "3", gross: 999, is_cancelled: true, refunds: 999, buyer_name: "Ana" }),
    ];
    expect(weekdayFlow(orders)).toEqual([2, 0, 0, 0, 0, 0, 1]);
    expect(dayTypeRows(orders).find((r) => r.label === "Útil")).toMatchObject({ sales: 2, gross: 150 });
    expect(dayTypeRows(orders).find((r) => r.label === "Fim de semana")).toMatchObject({ sales: 1, gross: 70 });
    expect(topSkus(orders)[0]).toMatchObject({ sku: "A", qty: 4, gross: 220 });
    expect(topClients(orders)).toEqual([]);
  });

  it("plataforma sem venda some e canal novo entra sozinho, Manual fora", () => {
    const orders = [
      o({ external_id: "1", gross: 100 }),
      o({ external_id: "2", channel: "magalu-marketplace", order_key: "magalu-marketplace|2|A|vol1", gross: 40 }),
      o({ external_id: "3", channel: "manual", order_key: "manual|3|A|vol1", gross: 999 }),
    ];
    // Sem Shopee/Amazon no período: nada de fatia 0,0% · R$ 0,00.
    expect(platformSplit(orders).map((x) => [x.label, x.value])).toEqual([
      ["Mercado Livre", 100],
      ["Magalu Marketplace", 40],
    ]);
    expect(platformSplit([])).toEqual([]);
    expect(platformSplit([o({ channel: "manual", order_key: "manual|9|A|vol1", gross: 10 })])).toEqual([]);
    // Balcão/WhatsApp não existem como canal: nunca aparecem no dashboard.
    expect(platformSplit([
      o({ channel: "balcao", order_key: "balcao|9|A|vol1", gross: 10 }),
      o({ channel: "whatsapp", order_key: "whatsapp|9|A|vol1", gross: 10 }),
    ])).toEqual([]);
  });

  it("depósito vazio só vira Full no Mercado Livre; preenchido é Ccabos", () => {
    const orders = [
      o({ external_id: "ml-vazio", gross: 100, stock_source: "" }),
      o({ external_id: "ml-deposito", order_key: "mercadolivre|2|A|vol1", gross: 50, stock_source: "Loja Ccabos" }),
      o({ external_id: "shopee-vazio", channel: "shopee", order_key: "shopee|3|A|vol1", gross: 30, stock_source: "" }),
      o({ external_id: "amazon-vazio", channel: "amazon", order_key: "amazon|4|A|vol1", gross: 20, stock_source: "" }),
    ];
    expect(stockSplit(orders).map((x) => [x.label, x.value, x.sales])).toEqual([["Ccabos", 50, 1], ["Full", 100, 1]]);
  });

  it("fatia zerada some dos splits binários e origem nova de estoque aparece", () => {
    const orders = [o({ external_id: "1", gross: 100, buyer_name: "Ana" })];
    expect(stockSplit(orders).map((x) => x.label)).toEqual(["Ccabos"]);
    expect(organicSplit(orders).map((x) => x.label)).toEqual(["Orgânicas"]);
    expect(repeatSplit(orders)).toEqual([]);
    expect(customerSplit(orders).map((x) => x.label)).toEqual(["B2C"]);
    const withNew = [...orders, o({ external_id: "2", order_key: "mercadolivre|2|A|vol1", gross: 50, stock_source: "parceiro-x" })];
    expect(stockSplit(withNew).map((x) => [x.label, x.value])).toEqual([["Ccabos", 150]]);
  });

  it("card CPF/CNPJ: 2025 sempre oculto, sem documento oculto, com documento aparece", () => {
    const withDoc = [o({ document: "12345678901", doc_type: "CPF" })];
    const noDoc = [o({ document: "", buyer_name: "Ana" })];
    expect(showCustomerCard(withDoc, "2025")).toBe(false);
    expect(showCustomerCard(noDoc, "2025")).toBe(false);
    expect(showCustomerCard(noDoc, "2024")).toBe(false);
    expect(showCustomerCard(withDoc, "2024")).toBe(true);
    expect(showCustomerCard([], "2024")).toBe(false);
  });

  it("sem preenchimento o card some: estoque, recompra e Top Clientes", () => {
    // Cenário 2025: sem origem de estoque e sem cliente identificado.
    const semDado = [
      o({ external_id: "1", gross: 100, stock_source: "", buyer_name: "", document: "" }),
      o({ external_id: "2", order_key: "mercadolivre|2|A|vol1", gross: 50, stock_source: "", buyer_name: "—", document: "" }),
    ];
    // ML com depósito vazio = Full (2026-12-18), retroativo.
    expect(stockSplit(semDado).map((x) => [x.label, x.value, x.sales])).toEqual([["Full", 150, 2]]);
    expect(repeatSplit(semDado)).toEqual([]);
    expect(topClients(semDado)).toEqual([]);
    // ML vazio entra como Full; preenchido mantém o lado dele.
    const misto = [
      ...semDado,
      o({ external_id: "3", order_key: "mercadolivre|3|A|vol1", gross: 30, stock_source: "full", buyer_name: "Ana" }),
      o({ external_id: "4", order_key: "mercadolivre|4|A|vol1", gross: 20, stock_source: "ccabos", document: "12345678901", is_repeat_customer: true }),
    ];
    expect(stockSplit(misto).map((x) => [x.label, x.value, x.sales])).toEqual([["Ccabos", 20, 1], ["Full", 180, 3]]);
    expect(repeatSplit(misto)).toEqual([]);
    expect(topClients(misto)).toEqual([]);
    // Top SKU sem SKU/título também não inventa linha em branco.
    expect(topSkus([o({ sku: "", title: "", gross: 10 })])).toEqual([]);
    // 104001I eliminado agrupa no 104001 no Top 10.
    const alias = topSkus([
      o({ sku: "104001I", title: "Cabo", quantity: 2, gross: 100 }),
      o({ sku: "104001", title: "Cabo", quantity: 3, gross: 150 }),
    ]);
    expect(alias).toEqual([{ sku: "104001", title: "Cabo", qty: 5, gross: 250 }]);
    // Disjuntor/desova agrupa só como Desova no Top 10.
    const desova = topSkus([
      o({ external_id: "d1", sku: "Disjuntor", title: "Disjuntor 32A", quantity: 2, gross: 50 }),
      o({ external_id: "d2", sku: "Desova/Cabo", quantity: 3, gross: 70 }),
      o({ external_id: "d3", sku: "1010057", quantity: 1, gross: 10 }),
    ]);
    expect(desova).toEqual([{ sku: "Desova", title: "Produto de Desova", qty: 6, gross: 130 }]);
  });

  it("região com caixa variante cai na região certa, sem N/I", () => {
    for (const state of ["centro-Oeste", "CENTRO-OESTE", "Centro Oeste", "centrooeste"]) {
      expect(regionOfOrder(o({ state }))).toBe("Centro-Oeste");
    }
    for (const state of ["SuL", "sUL", "SUL", "sul"]) {
      expect(regionOfOrder(o({ state }))).toBe("Sul");
    }
    const totals = regionTotals([
      o({ external_id: "1", state: "centro-Oeste", gross: 100 }),
      o({ external_id: "2", order_key: "mercadolivre|2|A|vol1", state: "SuL", gross: 50 }),
    ]);
    expect(totals.find((r) => r.region === "N/I")).toBeUndefined();
    expect(totals.find((r) => r.region === "Centro-Oeste")?.gross).toBe(100);
    expect(totals.find((r) => r.region === "Sul")?.gross).toBe(50);
  });

  it("tipo de dia sem venda não vira linha zerada", () => {
    const rows = dayTypeRows([o({ gross: 100 })]); // 2024-11-04, segunda útil
    expect(rows.map((r) => r.label)).toEqual(["Útil"]);
    expect(dayTypeRows([])).toEqual([]);
  });
});
