import { describe, it, expect } from "vitest";
import { parseDate } from "./parsers";
import { parseInternalRows, planInternal, splitSaleCell } from "./internal-sheet";

const H = ["NF-e Saída", "NF-e Devolução", "PEDIDO G3", "Status Venda", "Valor Estornado", "VENDA", "Mês", "DIA DA SEMANA", "PLATAFORMA", "FINALIDADE", "DESTINO", "SKU", "LANCE", "VENDA BRUTA", "DESCONTOS", "TARIFA", "ENVIO", "BONIFICAÇÃO", "LIQUÍDO", "METRO REAL", "TOTAL G3", "GORDURA", "Full", "Recompra"];

describe("planilha interna", () => {
  it("coluna Full grava full; vazia ou sem coluna grava ccabos", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "", "", "100", "", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 8, "Full", "Sim"],
      ["2", "", "G2", "", "", "200", "", "", "Manual", "", "RJ", "B", 1, 50, 0, 0, 0, 0, 50, 5, 10, 0, "", ""]]);
    expect(rows[0]!.stock_source).toBe("full");
    expect(rows[0]!.is_repeat_customer).toBe(true);
    expect(rows[1]!.stock_source).toBe("ccabos");
    const noCol = parseInternalRows([["VENDA", "SKU"], ["3", "C"]]);
    expect(noCol[0]!.stock_source).toBe("ccabos");
  });
  it("complementa venda existente e aplica cancelamento com NF de devolução", () => {
    const rows = parseInternalRows([H, ["1", "99", "G1", "", "30", "100", "", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""]]);
    const plan = planInternal(rows, [{ order_key: "mercadolivre|100|A", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50 }]);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates[0]).toMatchObject({ order_key: "mercadolivre|100|A", is_cancelled: true, refunds: 30, cancel_invoice_number: "99", g3_cost: 20 });
    expect(plan.cancelled).toBe(1);
  });
  it("atualiza a data de uma venda existente quando a planilha traz a data", () => {
    const rows = parseInternalRows([["VENDA", "SKU", "PLATAFORMA"], ["100001 30 jan 2024 20h58.", "A", "Mercado Livre"]]);
    const plan = planInternal(rows, [{ order_key: "mercadolivre|100001|A", external_id: "100001", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50 }]);
    expect(plan.updates[0]).toMatchObject({ order_key: "mercadolivre|100001|A", sale_date: "2024-01-30T20:58:00-03:00" });
  });
  it("cria venda que não existe no sistema", () => {
    const rows = parseInternalRows([H, ["1", "", "", "", "", "555", "", "", "", "", "MG", "X", 2, 80, 0, 0, 0, 0, 80, 20, 30, 0, "", ""]]);
    const plan = planInternal(rows, []);
    expect(plan.inserts[0]).toMatchObject({ order_key: "manual|555|X", gross: 80, g3_cost: 30 });
  });
  it("separa ID e data da célula VENDA usando a coluna Ano", () => {
    expect(splitSaleCell("#2000015826576379 #48410047384 2 nov 18:13 hs", 2024)).toEqual({ id: "2000015826576379", date: "2024-11-02T18:13:00-03:00" });
    const rows = parseInternalRows([["VENDA", "Ano", "SKU"], ["#2000015826576379 #48410047384 2 nov 18:13 hs", 2023, "A"]]);
    expect(rows[0]).toMatchObject({ external_id: "2000015826576379", sale_date: "2023-11-02T18:13:00-03:00" });
  });
});

describe("planilha de complemento (3 colunas)", () => {
  it("localiza a venda e só acrescenta metragem e Pedido G3", () => {
    const rows = parseInternalRows([["N.º de venda", "METRAGEM", "N° Pedido G3"], ["2000015826576379", 25, "G3-77"], ["999", 5, "X"]]);
    const plan = planInternal(rows, [{ order_key: "k1", external_id: "2000015826576379", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 100 }]);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates).toEqual([{ order_key: "k1", channel: "mercadolivre", external_id: "2000015826576379", internal_order_id: "G3-77", total_meters: 25 }]);
  });
});

describe("modelo novo da planilha manual", () => {
  it("aceita nomes alternativos e traz cliente, documento e cidade", () => {
    const rows = parseInternalRows([["NF-e", "PEDIDO", "ID DA VENDA", "CLIENTE", "DOCUMENTO", "CIDADE", "SKU", "CUPONS", "CUSTOS ENVIO", "BÔNUS", "METRO G3", "STATUS DO PEDIDO", "ESTORNO"],
      ["N1", "P1", "777", "Ana", "123.456.789-01", "Campinas", "A", 4, 6, 2, 12, "Cancelado", 50]]);
    expect(rows[0]).toMatchObject({ external_id: "777", invoice_number: "N1", internal_order_id: "P1", buyer_name: "Ana", document: "123.456.789-01", city: "Campinas", discounts: 4, shipping_fees: 6, bonuses: 2, total_meters: 0, is_cancelled: true, refunds: 50 });
  });
  it("reconhece dia da semana, mês por extenso ou abreviado, ano e hora com h", () => {
    expect(parseDate("sábado, 20 de janeiro de 2024")).toBe("2024-01-20T00:00:00-03:00");
    expect(parseDate("30 jan 2024 20h58.")).toBe("2024-01-30T20:58:00-03:00");
    expect(splitSaleCell("Venda #2000005466506489 29 fev 2024 15h48.")).toEqual({ id: "2000005466506489", date: "2024-02-29T15:48:00-03:00" });
    expect(splitSaleCell("#2000015826576379 segunda-feira, 2 de novembro de 2024 18:13 hs")).toEqual({ id: "2000015826576379", date: "2024-11-02T18:13:00-03:00" });
  });
});

describe("campos da estrutura oficial", () => {
  it("salva Região como destino e atualiza a venda existente sem criar cidade", () => {
    const rows = parseInternalRows([["ID DA VENDA", "SKU", "REGIÃO"], ["100001", "A", "Sudeste"]]);
    expect(rows[0]).toMatchObject({ state: "Sudeste", city: "" });
    const plan = planInternal(rows, [{ order_key: "mercadolivre|100001|A", external_id: "100001", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50 }]);
    expect(plan.updates[0]).toMatchObject({ state: "Sudeste" });
    expect(plan.inserts).toHaveLength(0);
  });
  it("LANCE e a metragem, METRO G3 e custo por metro e origem publicidade marca ADS", () => {
    const rows = parseInternalRows([["ID DA VENDA", "SKU", "LANCE", "VENDA BRUTA", "METRO G3", "ORIGEM DA VENDA", "REGIÃO"], ["9", "A", 500, 1000, 1.2, "Publicidade", "SP"]]);
    expect(rows[0]).toMatchObject({ total_meters: 500, quantity: 1, g3_cost: 600, g3_unit_cost: 1.2, is_ad_sale: true, state: "SP" });
  });
});

describe("sequência da planilha", () => {
  it("mantém a ordem das novas linhas e não envia posição nas atualizações", () => {
    const rows = parseInternalRows([["ID DA VENDA", "SKU", "PLATAFORMA", "LANCE", "METRO G3"],
      ["300003", "C", "Mercado Livre", 500, 1.94],
      ["100001", "A", "Mercado Livre", 100, 5.99],
      ["200002", "B", "Mercado Livre", 5, 4.19]]);
    const plan = planInternal(rows, [{order_key: "mercadolivre|100001|A", external_id: "100001", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 815}]);
    expect(plan.inserts.map(r => r.external_id)).toEqual(["300003", "200002"]);
    expect(plan.updates[0]).not.toHaveProperty("import_position");
    expect(plan.updates[0]).toMatchObject({total_meters: 100, g3_unit_cost: 5.99});
  });
});
