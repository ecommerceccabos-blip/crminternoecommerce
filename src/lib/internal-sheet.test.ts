import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { buildDateFromParts, parseDate, parseHour, parseMonth } from "./parsers";
import { internalSheetNames, parseInternal, parseInternalRows, parseInternalRowsDetailed, parseInternalWithRejections, planInternal, splitSaleCell } from "./internal-sheet";
import { getBrazilHoliday, getDayType, getWeekdayLabel } from "./finance";

const H = ["NF-e Saída", "NF-e Devolução", "PEDIDO G3", "Status Venda", "Valor Estornado", "VENDA", "Data", "DIA DA SEMANA", "PLATAFORMA", "FINALIDADE", "DESTINO", "SKU", "LANCE", "VENDA BRUTA", "DESCONTOS", "TARIFA", "ENVIO", "BONIFICAÇÃO", "LIQUÍDO", "METRO REAL", "TOTAL G3", "GORDURA", "Full", "Recompra"];

describe("planilha interna", () => {
  it("coluna Full grava full; vazia fica sem dado e sem coluna não toca", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "", "", "100", "02/11/2025", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 8, "Full", "Sim"],
      ["2", "", "G2", "", "", "200", "02/11/2025", "", "Manual", "", "RJ", "B", 1, 50, 0, 0, 0, 0, 50, 5, 10, 0, "", ""],
      ["3", "", "G3", "", "", "300", "02/11/2025", "", "Manual", "", "RJ", "C", 1, 50, 0, 0, 0, 0, 50, 5, 10, 0, "Ccabos", ""]]);
    expect(rows[0]!.stock_source).toBe("full");
    expect(rows[0]!.is_repeat_customer).toBe(true);
    // Célula vazia não assume Ccabos: origem sem preenchimento.
    expect(rows[1]!.stock_source).toBe("");
    expect(rows[2]!.stock_source).toBe("ccabos");
    const noCol = parseInternalRows([["VENDA", "SKU", "Data"], ["4", "D", "02/11/2025"]]);
    expect(noCol[0]!.stock_source).toBeNull();
  });
  it("padrão 2026+: planilha cancela venda existente (exceção) — cancelada limpa", () => {
    const rows = parseInternalRows([H, ["1", "99", "G1", "Cancelado", "30", "100", "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""]]);
    const plan = planInternal(rows, [{ order_key: "mercadolivre|100|A", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-11-02T00:00:00-03:00" }]);
    // Sem linha extra: bruto conta uma vez, estorno = bruto (50, não
    // os 30 da planilha), taxas/frete/cupons/bônus/G3 zerados.
    // LANCE não é tocado pelo update parcial.
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0]).toMatchObject({
      order_key: "mercadolivre|100|A", is_cancelled: true, gross: 50, refunds: 50,
      platform_fees: 0, shipping_fees: 0, discounts: 0, bonuses: 0, g3_cost: 0,
    });
    expect(plan.cancelled).toBe(1);
    expect(plan.details[0]).toMatchObject({ category: "cancelada" });
    expect(plan.details[0]!.reason).toContain("exceção ao preservar");
  });
  it("padrão 2026+: data/hora da planilha prevalece sobre a cadastrada (exceção)", () => {
    const rows = parseInternalRows([["VENDA", "SKU", "PLATAFORMA"], ["100001 30 jan 2026 20h58.", "A", "Mercado Livre"]]);
    const plan = planInternal(rows, [{ order_key: "mercadolivre|100001|A", external_id: "100001", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-12-16T09:00:00-03:00" }]);
    expect(plan.updates[0]).toMatchObject({ order_key: "mercadolivre|100001|A", sale_date: "2026-01-30T20:58:00-03:00" });
    expect(plan.details[0]!.reason).toContain("data/hora");
  });
  it("data assumida da planilha interna não sobrescreve a cadastrada", () => {
    const rows = parseInternalRows([["VENDA", "SKU", "PLATAFORMA", "DATA"], ["100001", "A", "Mercado Livre", "02/11/2026"], ["100002", "A", "Mercado Livre", ""]]);
    expect(rows[1]!.date_assumed_note).toBeTruthy();
    const plan = planInternal([rows[1]!], [{ order_key: "mercadolivre|100002|A", external_id: "100002", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-10-01T08:00:00-03:00" }]);
    for (const u of plan.updates) expect(u).not.toHaveProperty("sale_date");
  });
  it("linha Amazon vira channel amazon na order_key, por plataforma ou origem", () => {
    const rows = parseInternalRows([H, ["1", "", "G1", "", "", "7021234567", "15/11/2025", "", "Amazon", "", "SP", "A", 1, 120, 0, 10, 5, 0, 105, 10, 60, 0, "", ""]]);
    expect(rows[0]).toMatchObject({ channel: "amazon", gross: 120 });
    const plan = planInternal(rows, []);
    expect(plan.inserts[0]).toMatchObject({ channel: "amazon", order_key: "amazon|7021234567|A|vol1" });
    const byOrigin = parseInternalRows([["ID DA VENDA", "SKU", "ORIGEM DA VENDA", "DATA"], ["888", "A", "AMAZON.COM.BR", "15/11/2025"]]);
    expect(byOrigin[0]!.channel).toBe("amazon");
  });
  it("cria venda que não existe no sistema", () => {
    const rows = parseInternalRows([H, ["1", "", "", "", "", "555", "02/11/2025", "", "", "", "MG", "X", 2, 80, 0, 0, 0, 0, 80, 20, 30, 0, "", ""]]);
    const plan = planInternal(rows, []);
    expect(plan.inserts[0]).toMatchObject({ order_key: "manual|555|X|vol1", gross: 80, g3_cost: 30 });
  });
  it("linha antiga cheia de campos vazios sobe igual com padrão vazio/zero", () => {
    // Coisa velha não tem UF/cidade/cliente/documento/NF-e/Pedido G3/
    // LANCE/custo/taxas: nada disso bloqueia, só data e ano blindado.
    const { rows, rejected } = parseInternalRowsDetailed([H,
      ["", "", "", "", "", "777", "02/11/2025", "", "", "", "", "", "", 120, "", "", "", "", "", "", "", "", "", ""]]);
    expect(rejected).toHaveLength(0);
    expect(rows[0]).toMatchObject({ external_id: "777", sku: "", state: "", city: "", buyer_name: "", document: "", gross: 120, platform_fees: 0, shipping_fees: 0, total_meters: 0 });
    const plan = planInternal(rows, []);
    expect(plan.inserts).toHaveLength(1);
    expect(plan.inserts[0]).toMatchObject({ external_id: "777", state: "", city: "", buyer_name: "", gross: 120 });
    for (const v of Object.values(plan.inserts[0]!)) expect(v).not.toBeUndefined();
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
  it("aceita nomes alternativos e traz só tipo B2C e cidade (LGPD)", () => {
    const rows = parseInternalRows([["NF-e", "PEDIDO", "ID DA VENDA", "CLIENTE", "DOCUMENTO", "CIDADE", "SKU", "CUPONS", "CUSTOS ENVIO", "BÔNUS", "METRO G3", "STATUS DO PEDIDO", "ESTORNO", "DATA"],
      ["N1", "P1", "777", "Ana", "123.456.789-01", "Campinas", "A", 4, 6, 2, 12, "Cancelado", 50, "02/11/2025"]]);
    expect(rows[0]).toMatchObject({ external_id: "777", invoice_number: "N1", internal_order_id: "P1", buyer_name: "", document: "", doc_type: "CPF", city: "Campinas", discounts: 4, shipping_fees: 6, bonuses: 2, total_meters: 0, is_cancelled: true, refunds: 50 });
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
    const rows = parseInternalRows([["ID DA VENDA", "SKU", "REGIÃO", "DATA"], ["100001", "A", "Sudeste", "02/11/2026"]]);
    expect(rows[0]).toMatchObject({ state: "Sudeste", city: "" });
    const plan = planInternal(rows, [{ order_key: "mercadolivre|100001|A", external_id: "100001", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50 }]);
    expect(plan.updates[0]).toMatchObject({ state: "Sudeste" });
    expect(plan.inserts).toHaveLength(0);
  });
  it("LANCE e a metragem, METRO G3 e custo por metro e origem publicidade marca ADS", () => {
    const rows = parseInternalRows([["ID DA VENDA", "SKU", "LANCE", "VENDA BRUTA", "METRO G3", "ORIGEM DA VENDA", "REGIÃO", "DATA"], ["9", "A", 500, 1000, 1.2, "Publicidade", "SP", "02/11/2025"]]);
    expect(rows[0]).toMatchObject({ total_meters: 500, quantity: 1, g3_cost: 600, g3_unit_cost: 1.2, is_ad_sale: true, state: "SP" });
  });
});

describe("leitor de data por colunas separadas (Dia, Mês, Ano, Hora)", () => {
  const H2 = ["ID DA VENDA", "Dia", "Mês", "Ano", "Hora", "SKU"];
  it("Dia 2, Mês nov, Ano 2025, Hora 18:13 vira 2025-11-02T18:13:00-03:00 (domingo)", () => {
    const rows = parseInternalRows([H2, ["777", "2", "nov", "2025", "18:13", "A"]]);
    expect(rows[0]).toMatchObject({ external_id: "777", sale_date: "2025-11-02T18:13:00-03:00" });
    expect(getWeekdayLabel(rows[0]!.sale_date!)).toBe("Dom");
    // 02/11 é Finados: feriado tem precedência sobre fim de semana no Dashboard.
    expect(getDayType(rows[0]!.sale_date!)).toBe("feriado");
  });
  it("mês por nome completo, abreviado e número", () => {
    expect(parseMonth("novembro")).toBe(11);
    expect(parseMonth("nov")).toBe(11);
    expect(parseMonth(11)).toBe(11);
    expect(parseMonth("11")).toBe(11);
    expect(parseMonth("fevereiro")).toBe(2);
    expect(parseMonth("fev")).toBe(2);
    expect(parseMonth("13")).toBe(null);
    expect(parseMonth("abc")).toBe(null);
    const byName = parseInternalRows([H2, ["1", "2", "novembro", "2025", "18:13", "A"]]);
    const byNumber = parseInternalRows([H2, ["2", "2", 11, 2025, "18:13", "A"]]);
    expect(byName[0]!.sale_date).toBe("2025-11-02T18:13:00-03:00");
    expect(byNumber[0]!.sale_date).toBe("2025-11-02T18:13:00-03:00");
  });
  it("monta a data matematicamente e assume 00:00 sem hora", () => {
    expect(buildDateFromParts(2, "nov", 2025, "18:13")).toEqual({ ok: true, iso: "2025-11-02T18:13:00-03:00", hourAssumedMidnight: false });
    expect(buildDateFromParts(2, "nov", 2025, undefined)).toEqual({ ok: true, iso: "2025-11-02T00:00:00-03:00", hourAssumedMidnight: true });
    const rows = parseInternalRows([H2, ["3", "2", "nov", "2025", "", "A"]]);
    expect(rows[0]).toMatchObject({ sale_date: "2025-11-02T00:00:00-03:00", hour_assumed_midnight: true });
  });
  it("29/02 vale em ano bissexto; fora dele sobe com data assumida marcada", () => {
    expect(buildDateFromParts(29, 2, 2024, "10:00").ok).toBe(true);
    expect(buildDateFromParts(29, 2, 2025, "10:00")).toEqual({ ok: false, error: "Data inválida: 29/2/2025 não existe" });
    expect(buildDateFromParts(30, 2, 2024, "10:00").ok).toBe(false);
    const ok = parseInternalRows([H2, ["4", "29", "fev", "2024", "10:00", "A"]]);
    expect(ok[0]!.sale_date).toBe("2024-02-29T10:00:00-03:00");
    const bad = parseInternalRowsDetailed([H2, ["5", "29", "fev", "2025", "10:00", "A"], ["55", "2", "nov", "2025", "10:00", "A"]]);
    expect(bad.rejected).toEqual([]);
    expect(bad.rows[0]!.sale_date).toBe("2025-01-01T00:00:00-03:00");
    expect(bad.rows[0]!.date_assumed_note).toContain("Data assumida do ano da planilha (2025)");
  });
  it("ano em branco assume ano da planilha; ano de 2 dígitos é explícito", () => {
    expect(buildDateFromParts(2, "nov", "", "18:13")).toEqual({ ok: false, error: "Ano ausente ou inválido — a coluna Ano é obrigatória (4 dígitos)" });
    expect(buildDateFromParts(2, "nov", 25, "18:13").ok).toBe(false);
    const detailed = parseInternalRowsDetailed([H2,
      ["6", "2", "nov", "", "18:13", "A"],
      ["7", "2", "nov", "2025", "18:13", "A"],
      ["8", "3", "nov", "25", "18:13", "A"]]);
    expect(detailed.rejected).toEqual([]);
    expect(detailed.rows.map((r) => r.external_id)).toEqual(["6", "7", "8"]);
    expect(detailed.rows[0]!.sale_date).toBe("2025-11-02T00:00:00-03:00");
    expect(detailed.rows[0]!.date_assumed_note).toContain("(2025)");
    expect(detailed.rows[2]!.sale_date).toBe("2025-11-03T18:13:00-03:00");
    expect(detailed.rows[2]!.date_assumed_note).toBeUndefined();
  });
  it("colunas separadas têm precedência sobre a data embutida na célula da venda", () => {
    // A célula traz 5 dez, mas as colunas dizem 2 nov 2025 18:13 — valem as colunas.
    const rows = parseInternalRows([H2, ["#2000015826576379 5 dez 18:13 hs", "2", "nov", "2025", "18:13", "A"]]);
    expect(rows[0]).toMatchObject({ external_id: "2000015826576379", sale_date: "2025-11-02T18:13:00-03:00" });
  });
  it("não confunde 'Dia' com 'DIA DA SEMANA'", () => {
    // Sem coluna "Dia" exata, o modo de colunas separadas não dispara e
    // o texto do dia da semana nunca vira dia/mês: só o nº da venda é
    // obrigatório, então sobe com data assumida marcada para revisão.
    const detailed = parseInternalRowsDetailed([["ID DA VENDA", "DIA DA SEMANA", "SKU"], ["8", "segunda-feira", "A"]]);
    expect(detailed.rejected).toEqual([]);
    expect(detailed.rows).toHaveLength(1);
    expect(detailed.rows[0]!.sale_date).toMatch(/-01-01T00:00:00-03:00$/);
    expect(detailed.rows[0]!.date_assumed_note).toContain("Data assumida");
  });
});

describe("hora em todas as formas possíveis", () => {
  it("aceita dois-pontos, h, ponto, vírgula, AM/PM, número e fração do Excel", () => {
    expect(parseHour("20:58")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("20:58:00")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("20h58")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("20h58min")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("20h")).toEqual({ hour: 20, minute: 0 });
    expect(parseHour("20")).toEqual({ hour: 20, minute: 0 });
    expect(parseHour("2058")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("20.58")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("20,58")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("8:58 PM")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour("8:58 AM")).toEqual({ hour: 8, minute: 58 });
    expect(parseHour("20:58 hs")).toEqual({ hour: 20, minute: 58 });
    expect(parseHour(20)).toEqual({ hour: 20, minute: 0 });
    expect(parseHour(2058)).toEqual({ hour: 20, minute: 58 });
    expect(parseHour(0.87)).toEqual({ hour: 20, minute: 52 });
    expect(parseHour("0,87")).toEqual({ hour: 20, minute: 52 });
    expect(parseHour("")).toBe(null);
    expect(parseHour(null)).toBe(null);
    expect(parseHour("25:00")).toBe(null);
    expect(parseHour("abc")).toBe(null);
  });
  it("hora da planilha manual em vários formatos vira a mesma data", () => {
    const H2 = ["ID DA VENDA", "Dia", "Mês", "Ano", "Hora", "SKU"];
    for (const [hora, esperado] of [
      ["20h58", "2025-11-02T20:58:00-03:00"],
      ["20:58:00", "2025-11-02T20:58:00-03:00"],
      ["20", "2025-11-02T20:00:00-03:00"],
      [2058, "2025-11-02T20:58:00-03:00"],
      ["8:58 PM", "2025-11-02T20:58:00-03:00"],
    ] as const) {
      const rows = parseInternalRows([H2, ["9", "2", "nov", "2025", hora, "A"]]);
      expect(rows[0]!.sale_date).toBe(esperado);
    }
  });
});

describe("dia da semana, fim de semana e feriado calculados da data", () => {
  it("dia da semana vem da data, nunca da planilha", () => {
    expect(getWeekdayLabel("2025-11-02T18:13:00-03:00")).toBe("Dom");
    expect(getWeekdayLabel("2025-11-03T10:00:00-03:00")).toBe("Seg");
    expect(getWeekdayLabel("2024-02-29T10:00:00-03:00")).toBe("Qui");
    expect(getDayType("2025-11-03T10:00:00-03:00")).toBe("util");
    expect(getDayType("2025-11-01T10:00:00-03:00")).toBe("fim de semana");
    // 02/11/2025 é domingo, mas é Finados: feriado vence o fim de semana.
    expect(getDayType("2025-11-02T18:13:00-03:00")).toBe("feriado");
  });
  it("feriados fixos e móveis (Páscoa)", () => {
    expect(getBrazilHoliday("2026-01-01T00:00:00-03:00")).toEqual({ name: "Confraternização Universal", kind: "feriado" });
    expect(getBrazilHoliday("2026-04-03T00:00:00-03:00")).toEqual({ name: "Sexta-feira Santa", kind: "feriado" });
    expect(getBrazilHoliday("2026-02-16T10:00:00-03:00")).toEqual({ name: "Carnaval (segunda-feira)", kind: "ponto facultativo" });
    expect(getBrazilHoliday("2026-02-17T10:00:00-03:00")).toEqual({ name: "Carnaval (terça-feira)", kind: "ponto facultativo" });
    expect(getBrazilHoliday("2026-06-04T10:00:00-03:00")).toEqual({ name: "Corpus Christi", kind: "ponto facultativo" });
    expect(getDayType("2026-02-16T10:00:00-03:00")).toBe("ponto facultativo");
    expect(getDayType("2026-04-03T10:00:00-03:00")).toBe("feriado");
    expect(getDayType("2026-01-01T00:00:00-03:00")).toBe("feriado");
    expect(getBrazilHoliday("2025-11-03T10:00:00-03:00")).toBe(null);
  });
});

describe("pacotes múltiplos do mesmo SKU na planilha manual", () => {
  it("duas linhas com mesma venda e SKU geram inserts vol1 e vol2, sem descarte", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "", "", "555", "02/11/2025", "", "Manual", "", "MG", "X", 2, 80, 0, 0, 0, 0, 80, 20, 30, 0, "", ""],
      ["2", "", "G2", "", "", "555", "02/11/2025", "", "Manual", "", "MG", "X", 1, 40, 0, 0, 0, 0, 40, 10, 15, 0, "", ""]]);
    const plan = planInternal(rows, []);
    expect(plan.inserts).toHaveLength(2);
    expect(plan.inserts.map((r) => r.order_key)).toEqual(["manual|555|X|vol1", "manual|555|X|vol2"]);
  });
  it("padrão 2026+: cancelamento cancela pacotes já cadastrados (exceção)", () => {
    const rows = parseInternalRows([H, ["1", "99", "G1", "Cancelado", "30", "100", "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""]]);
    const existing = [
      { order_key: "mercadolivre|100|A|vol1", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-11-02T00:00:00-03:00" },
      { order_key: "mercadolivre|100|A|vol2", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-11-02T00:00:00-03:00" },
    ];
    const plan = planInternal(rows, existing);
    expect(plan.updates).toHaveLength(2);
    expect(plan.updates.every((u) => u.is_cancelled && u.refunds === 50)).toBe(true);
    expect(plan.details[0]!.category).toBe("cancelada");
  });
  it("venda existente com 1 pacote e 3 linhas na planilha: complementa vol1 e cria vol2 e vol3, sem descartar", () => {
    const id = "2000006446316969";
    const rows = parseInternalRows([H,
      ["1", "", "G1", "", "", id, "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""],
      ["1", "", "G1", "", "", id, "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 30, 10, 20, 0, "", ""],
      ["1", "", "G1", "", "", id, "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 20, 10, 20, 0, "", ""]]);
    const existing = [
      { order_key: `mercadolivre|${id}|A|vol1`, external_id: id, sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50 },
    ];
    const plan = planInternal(rows, existing);
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0]).toMatchObject({ order_key: `mercadolivre|${id}|A|vol1` });
    expect(plan.inserts).toHaveLength(2);
    expect(plan.inserts.map((r) => r.order_key)).toEqual([`mercadolivre|${id}|A|vol2`, `mercadolivre|${id}|A|vol3`]);
    expect(plan.details.map((d) => d.category)).toEqual(["complementada", "inserida", "inserida"]);
    expect(plan.details[1]!.reason).toContain("Pacote 2 adicional");
  });
  it("SKU da planilha diferente do SKU da plataforma: 3 linhas criam vol2 e vol3 mesmo assim", () => {
    const id = "2000006446316969";
    const rows = parseInternalRows([H,
      ["1", "", "G1", "", "", id, "02/11/2026", "", "Mercado Livre", "", "SP", "Desova/Cabo", 1, 25.71, 0, 0, 0, 0, 42, 10, 20, 0, "", ""],
      ["1", "", "G1", "", "", id, "02/11/2026", "", "Mercado Livre", "", "SP", "Desova/Cabo", 1, 25.71, 0, 0, 0, 0, 30, 10, 20, 0, "", ""],
      ["1", "", "G1", "", "", id, "02/11/2026", "", "Mercado Livre", "", "SP", "Desova/Cabo", 1, 25.71, 0, 0, 0, 0, 20, 10, 20, 0, "", ""]]);
    const existing = [
      { order_key: `mercadolivre|${id}|OUTRO|vol1`, external_id: id, sku: "OUTRO", channel: "mercadolivre", is_cancelled: false, status: "Integrado", refunds: 0, gross: 25.71 },
    ];
    const plan = planInternal(rows, existing);
    expect(plan.updates).toHaveLength(1);
    expect(plan.inserts).toHaveLength(2);
    expect(plan.details.map((d) => d.category)).toEqual(["complementada", "inserida", "inserida"]);
    expect(plan.details.filter((d) => d.reason.includes("Linha repetida"))).toHaveLength(0);
  });
  it("linha de cancelamento na mesma importação cancela a venda criada, em vez de virar pacote vol2", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "Integrado", 0, "2000009992274496", "02/11/2026", "", "Mercado Livre", "", "SP", "105030", 100, 450, 0, 0, 0, 0, 3.45, 345, 0, "", ""],
      ["", "99", "G1", "Cancelado", 450, "2000009992274496", "02/11/2026", "", "Mercado Livre", "", "SP", "105030", 1, 450, 0, 0, 0, 0, 0, 0, 0, "", ""]]);
    const plan = planInternal(rows, []);
    expect(plan.inserts).toHaveLength(1); // sem vol2: bruto uma vez só
    expect(plan.updates).toHaveLength(0);
    expect(plan.cancelled).toBe(1);
    expect(plan.details.map((d) => d.category)).toEqual(["inserida", "cancelada"]);
    expect(plan.inserts[0]).toMatchObject({ order_key: "mercadolivre|2000009992274496|105030|vol1", is_cancelled: true, status: "Cancelado", gross: 450, refunds: 450, g3_cost: 0, total_meters: 100 });
  });
  it("segunda linha com 1 campo diferente (bruto 25,71 → 25,72) vira pacote novo, não repetida", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "Integrado", 0, "2000006446316969", "02/11/2026", "", "Mercado Livre", "", "SP", "Desova/Cabo", 1, 25.71, 0, 0, 0, 0, 42, 10, 20, 0, "", ""],
      ["1", "", "G1", "Integrado", 0, "2000006446316969", "02/11/2026", "", "Mercado Livre", "", "SP", "Desova/Cabo", 1, 25.72, 0, 0, 0, 0, 30, 10, 20, 0, "", ""]]);
    const existing = [
      { order_key: "mercadolivre|2000006446316969|Desova/Cabo|vol1", external_id: "2000006446316969", sku: "Desova/Cabo", channel: "mercadolivre", is_cancelled: false, status: "Integrado", refunds: 0, gross: 25.71 },
    ];
    const plan = planInternal(rows, existing);
    expect(plan.updates).toHaveLength(1);
    expect(plan.inserts).toHaveLength(1);
    expect(plan.inserts[0]!.order_key).toBe("mercadolivre|2000006446316969|Desova/Cabo|vol2");
    expect(plan.details.map((d) => d.category)).toEqual(["complementada", "inserida"]);
    expect(plan.details.filter((d) => d.reason.includes("Linha repetida"))).toHaveLength(0);
  });
  it("segunda linha com SKU diferente cai no mesmo pacote mas difere: vira pacote novo, não repetida", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "Integrado", 0, "100", "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 0, 0, 0, 42, 10, 20, 0, "", ""],
      ["1", "", "G1", "Integrado", 0, "100", "02/11/2026", "", "Mercado Livre", "", "SP", "B", 1, 50, 0, 0, 0, 0, 30, 10, 20, 0, "", ""]]);
    const existing = [
      { order_key: "mercadolivre|100|A|vol1", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Integrado", refunds: 0, gross: 50 },
    ];
    const plan = planInternal(rows, existing);
    expect(plan.updates).toHaveLength(1);
    expect(plan.inserts).toHaveLength(1);
    expect(plan.inserts[0]!.order_key).toBe("mercadolivre|100|B|vol1");
    expect(plan.details.map((d) => d.category)).toEqual(["complementada", "inserida"]);
    expect(plan.details.filter((d) => d.reason.includes("Linha repetida"))).toHaveLength(0);
  });
  it("complemento compacto completa vazio; cancelamento de existente cancela (exceção)", () => {
    const HC = ["NF-e Saída", "NF-e Devolução", "PEDIDO G3", "Status Venda", "Valor Estornado", "VENDA", "PLATAFORMA", "DESTINO", "METRAGEM", "VENDA BRUTA", "DIA", "MÊS", "ANO", "HORA"];
    const rows = parseInternalRows([HC,
      ["", "", "G1", "Integrado", 0, "100", "Mercado Livre", "SP", 42, 50, 10, 10, 2026, "23:45"],
      ["", "99", "G1", "Cancelado", 30, "100", "Mercado Livre", "SP", 0, 0, 10, 10, 2026, "23:45"]]);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.compact).toBe(true);
    const existing = [
      { order_key: "mercadolivre|100|A|vol1", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Integrado", refunds: 0, gross: 50 },
    ];
    const plan = planInternal(rows, existing);
    // Complemento + cancelamento do mesmo pacote viram UM write só:
    // upsert em lote com a mesma order_key duas vezes é recusado pelo
    // Postgres e derrubava a importação inteira.
    expect(plan.updates.length).toBeGreaterThanOrEqual(1);
    expect(plan.updates[0]).toMatchObject({ order_key: "mercadolivre|100|A|vol1", internal_order_id: "G1", total_meters: 42 });
    expect(plan.updates.some((u) => u.is_cancelled && u.refunds === 50)).toBe(true);
    expect(plan.cancelled).toBe(1);
    expect(plan.details.map((d) => d.category)).toEqual(["complementada", "cancelada"]);
    expect(plan.details.filter((d) => d.reason.includes("Linha repetida"))).toHaveLength(0);
  });
  it("padrão 2026+: cancelamento de venda com 2 pacotes cadastrados cancela os dois", () => {
    const rows = parseInternalRows([H, ["1", "99", "G1", "Cancelado", "30", "100", "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""]]);
    const existing = [
      { order_key: "mercadolivre|100|A|vol1", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-11-02T00:00:00-03:00" },
      { order_key: "mercadolivre|100|A|vol2", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-11-02T00:00:00-03:00" },
    ];
    const plan = planInternal(rows, existing);
    expect(plan.updates).toHaveLength(2);
    expect(plan.cancelled).toBe(2);
    expect(plan.details.map((d) => d.category)).toEqual(["cancelada"]);
  });
});

describe("relatório de importação interna: motivo por linha", () => {
  it("inserida, complementada, cancelada e ignorada somam o total de linhas", () => {
    const rows = parseInternalRows([H,
      ["", "", "", "", "", "555", "02/11/2026", "", "Manual", "", "MG", "X", 2, 80, 0, 0, 0, 0, 80, 20, 30, 0, "", ""],
      ["1", "", "G1", "", "", "100", "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""],
      ["1", "99", "G1", "Cancelado", "30", "200", "02/11/2026", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""],
      ["", "", "", "", "", "300", "02/11/2026", "", "Mercado Livre", "", "", "A", 0, 0, 0, 0, 0, 0, "", "", "", "", ""]]);
    const existing = [
      { order_key: "mercadolivre|100|A", external_id: "100", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-11-02T00:00:00-03:00" },
      { order_key: "mercadolivre|200|A", external_id: "200", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 50, sale_date: "2026-11-02T00:00:00-03:00" },
      { order_key: "mercadolivre|300|A", external_id: "300", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 0, sale_date: "2026-11-02T00:00:00-03:00" },
    ];
    const plan = planInternal(rows, existing);
    expect(plan.details.map((d) => d.category)).toEqual(["inserida", "complementada", "cancelada", "complementada"]);
    expect(plan.details[1]!.reason).toContain("Pedido G3");
    expect(plan.details[2]!.reason).toContain("exceção ao preservar");
    expect(plan.details[3]!.reason).toContain("campo vazio");
    expect(plan.inserts).toHaveLength(1); // só a inserida; cancelamento não cria linha extra
    expect(plan.updates).toHaveLength(3);
    expect(plan.cancelled).toBe(1);
  });
});

describe("sequência da planilha", () => {
  it("mantém a ordem das novas linhas e não envia posição nas atualizações", () => {
    const rows = parseInternalRows([["ID DA VENDA", "SKU", "PLATAFORMA", "LANCE", "METRO G3", "DATA"],
      ["300003", "C", "Mercado Livre", 500, 1.94, "02/11/2026"],
      ["100001", "A", "Mercado Livre", 100, 5.99, "02/11/2026"],
      ["200002", "B", "Mercado Livre", 5, 4.19, "02/11/2026"]]);
    const plan = planInternal(rows, [{order_key: "mercadolivre|100001|A", external_id: "100001", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Entregue", refunds: 0, gross: 815}]);
    expect(plan.inserts.map(r => r.external_id)).toEqual(["300003", "200002"]);
    expect(plan.updates[0]).not.toHaveProperty("import_position");
    expect(plan.updates[0]).toMatchObject({total_meters: 100, g3_unit_cost: 5.99});
  });
});

describe("cancelamento antes do registro (venda cancelada sem linha integrada)", () => {
  it("só a linha de cancelamento também entra no banco — o dinheiro entrou e saiu", () => {
    const rows = parseInternalRows([H,
      ["", "99", "G1", "Cancelado", 186, "20000069931041909", "02/11/2026", "", "Mercado Livre", "", "SP", "101126", 1, 186, 0, 0, 0, 0, 0, 0, 0, "", ""]]);
    const plan = planInternal(rows, []);
    expect(plan.inserts).toHaveLength(1);
    expect(plan.inserts[0]).toMatchObject({ order_key: "mercadolivre|20000069931041909|101126|vol1", is_cancelled: true, status: "Cancelado", gross: 186, refunds: 186 });
  });
  it("linha de cancelamento com canal em branco ainda cancela o pacote criado na mesma importação", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "Integrado", 0, "20000069931041909", "02/11/2026", "", "Mercado Livre", "", "SP", "101126", 1, 186, 0, 0, 0, 0, 100, 50, 0, "", ""],
      ["", "99", "G1", "Cancelado", 186, "20000069931041909", "02/11/2026", "", "", "", "SP", "101126", 1, 186, 0, 0, 0, 0, 0, 0, 0, "", ""]]);
    const plan = planInternal(rows, []);
    expect(plan.details.map((d) => d.category)).toEqual(["inserida", "cancelada"]);
    expect(plan.inserts).toHaveLength(1); // só vol1 cancelada limpa
    expect(plan.inserts[0]).toMatchObject({ order_key: "mercadolivre|20000069931041909|101126|vol1", is_cancelled: true, status: "Cancelado", refunds: 186 });
  });
  it("toda venda marcada cancelada no relatório existe nos writes", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "Integrado", 0, "2000009992274496", "02/11/2025", "", "Mercado Livre", "", "SP", "105030", 1, 450, 0, 0, 0, 0, 100, 345, 0, "", ""],
      ["", "99", "G1", "Cancelado", 450, "2000009992274496", "02/11/2025", "", "Mercado Livre", "", "SP", "105030", 1, 450, 0, 0, 0, 0, 0, 0, 0, "", ""],
      ["", "99", "G1", "Cancelado", 186, "20000069931041909", "02/11/2025", "", "Mercado Livre", "", "SP", "101126", 1, 186, 0, 0, 0, 0, 0, 0, 0, "", ""]]);
    const plan = planInternal(rows, []);
    const written = new Set([...plan.updates.map((u) => String((u as { order_key?: unknown }).order_key ?? "")), ...plan.inserts.map((i) => i.order_key)]);
    for (const d of plan.details.filter((x) => x.category === "cancelada")) {
      expect(written.has(d.order_key)).toBe(true);
    }
    expect(plan.inserts.filter((i) => i.is_cancelled)).toHaveLength(2); // uma por venda, sem linha extra
  });
});

describe("ID repetido para vendas diferentes (blindagem da planilha)", () => {
  const HC = [...H, "CLIENTE"];
  const id = "2000009931041900";
  const jamerson = ["1", "", "G1", "Integrado", 0, id, "02/11/2026", "", "Mercado Livre", "", "SP", "120100", 1000, 6990, 0, 0, 0, 0, 6990, 1000, 6590, 400, "", "", "Jamerson Fernandes"];
  const rodrigo = ["", "99", "G2", "Cancelado", 186, id, "02/11/2026", "", "Mercado Livre", "", "SP", "101126", 100, 186, 0, 0, 0, 0, 0, 0, 0, 0, "", "", "Rodrigo Teles Da Silva"];

  it("cancelamento de outro cliente não cancela a venda do mesmo ID", () => {
    const rows = parseInternalRows([HC, jamerson, rodrigo]);
    const plan = planInternal(rows, []);
    expect(plan.details.map((d) => d.category)).toEqual(["inserida", "cancelada"]);
    expect(plan.details[1]!.reason).toContain("ID repetido de outra venda");
    expect(plan.inserts).toHaveLength(2);
    expect(plan.inserts[0]).toMatchObject({
      order_key: `mercadolivre|${id}|120100|vol1`, external_id: id,
      buyer_name: "", gross: 6990, refunds: 0, g3_cost: 6590, is_cancelled: false,
    });
    expect(plan.inserts[1]).toMatchObject({
      order_key: `mercadolivre|${id}#2|101126|vol1`, external_id: id,
      buyer_name: "", gross: 186, refunds: 186, is_cancelled: true,
    });
    // Preços da planilha preservados: bruto e estorno somam uma vez cada.
    expect(plan.inserts.reduce((s, r) => s + Number(r.gross), 0)).toBe(7176);
    expect(plan.inserts.reduce((s, r) => s + Number(r.refunds), 0)).toBe(186);
  });

  it("reimportar a mesma planilha não duplica nem recancela a venda errada", () => {
    const rows = parseInternalRows([HC, jamerson, rodrigo]);
    const first = planInternal(rows, []);
    const existing = first.inserts.map((r) => ({
      order_key: r.order_key, external_id: r.external_id, sku: r.sku, channel: r.channel,
      is_cancelled: r.is_cancelled, status: r.status, refunds: Number(r.refunds), gross: Number(r.gross),
      buyer_name: r.buyer_name, document: r.document,
    }));
    const second = planInternal(rows, existing);
    expect(second.inserts).toHaveLength(0);
    // Re-subida reaplica a limpeza na cancelada (sem duplicar nem
    // tocar na venda ativa do outro cliente).
    expect(second.details.map((d) => d.category)).toEqual(["complementada", "complementada"]);
    // Padrão 2026+: re-subida não reescreve bruto/estorno/G3 já
    // cadastrados; só completa campo vazio.
    expect(second.updates.every((u) => !("gross" in u) && !("refunds" in u))).toBe(true);
  });

  it("preços em formato brasileiro entram sem perder centavos", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "Integrado", "R$ 1.234,56", "777", "02/11/2026", "", "Mercado Livre", "", "SP", "120100", 100, "R$ 6.990,00", "R$ 10,50", "R$ 1.234,56", "R$ 98,76", "R$ 12,34", 0, 100, "R$ 6.590,00", 0, "", ""]]);
    expect(rows[0]).toMatchObject({
      gross: 6990, discounts: 10.5, platform_fees: 1234.56, shipping_fees: 98.76,
      bonuses: 12.34, refunds: 1234.56, g3_cost: 6590,
    });
  });
});

describe("separador de data e serial do Excel na Hora (FECHAMENTO 2025)", () => {
  const HS = ["ID DA VENDA", "Dia", "Mês", "Ano", "Hora", "SKU", "CLIENTE", "VENDA BRUTA"];
  it("as 7 linhas do print viram ignoradas com motivo, sem rejeição e sem salvar como venda", () => {
    const detailed = parseInternalRowsDetailed([HS,
      ["2507036", "", "", "", 45841, "", "", 0],
      ["25070378", "", "", "", 45841, "", "", 0],
      ["251008", "", "", "", 45937, "", "", 0],
      ["251008", "", "", "", 45937, "", "", 0],
      ["251008", "", "", "", 45937, "", "", 0],
      ["251008", "", "", "", 45937, "", "", 0],
      ["251008", "", "", "", 45938, "", "", 0],
      ["900001", "2", "nov", "2025", "18:13", "A", "Ana", 100],
    ]);
    expect(detailed.rejected).toEqual([]);
    expect(detailed.rows.filter((r) => r.separator)).toHaveLength(7);
    const plan = planInternal(detailed.rows, []);
    expect(plan.inserts).toHaveLength(1);
    const ignored = plan.details.filter((d) => d.category === "ignorada");
    expect(ignored).toHaveLength(7);
    expect(ignored.every((d) => d.reason === "Linha sem venda (separador/cabeçalho) — ignorada" && !d.row)).toBe(true);
    // Somas do relatório fecham: 1 inserida + 7 ignoradas = 8 linhas.
    expect(plan.details).toHaveLength(detailed.rows.length);
  });
  it("complemento só com ID + LANCE/G3/NF-e/Pedido G3 completa a existente, sem apagar dados", () => {
    const HC = ["ID DA VENDA", "Dia", "Mês", "Ano", "Hora", "SKU", "CLIENTE", "VENDA BRUTA", "LANCE", "TOTAL G3", "NF-E SAIDA", "PEDIDO G3"];
    const detailed = parseInternalRowsDetailed([HC,
      ["2000010785773727", "", "", "", "", "", "", 0, 100, 450, "12345", "G3-9"]]);
    expect(detailed.rows[0]!.separator).toBeUndefined();
    const existing = [{ order_key: "mercadolivre|2000010785773727|104026|vol1", external_id: "2000010785773727", sku: "104026", channel: "mercadolivre", is_cancelled: false, status: "Concluída", refunds: 0, gross: 500, sale_date: "2026-12-10T10:00:00-03:00" }];
    const plan = planInternal(detailed.rows, existing);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.details[0]).toMatchObject({ category: "complementada" });
    expect(plan.updates[0]).toMatchObject({ total_meters: 100, g3_cost: 450, invoice_number: "12345", internal_order_id: "G3-9" });
    // Data assumida do complemento não sobrescreve a data real, e campo
    // vazio não apaga o que já estava gravado.
    expect(plan.updates[0]).not.toHaveProperty("sale_date");
    expect(plan.updates[0]).not.toHaveProperty("purpose");
  });
  it("linha só com nº de venda longo nunca é separador; sem ID continua fora", () => {
    const detailed = parseInternalRowsDetailed([HS,
      ["200001062618707", "", "", "", "", "", "", 0],
      ["", "", "", "", "", "", "", 0]]);
    expect(detailed.rows).toHaveLength(1);
    expect(detailed.rows[0]!.separator).toBeUndefined();
  });
  it("venda de verdade com serial inteiro na Hora assume 00:00 e mantém Dia/Mês/Ano", () => {
    expect(buildDateFromParts(2, "nov", 2025, 45937)).toEqual({ ok: true, iso: "2025-11-02T00:00:00-03:00", hourAssumedMidnight: true });
    expect(buildDateFromParts(2, "nov", 2025, "45841")).toEqual({ ok: true, iso: "2025-11-02T00:00:00-03:00", hourAssumedMidnight: true });
    const rows = parseInternalRows([HS, ["900002", "2", "nov", "2025", 45938, "A", "Ana", 100]]);
    expect(rows[0]).toMatchObject({ sale_date: "2025-11-02T00:00:00-03:00", hour_assumed_midnight: true, gross: 100 });
    expect(rows[0]!.separator).toBeUndefined();
  });
  it("venda de verdade com data inválida sobe assumida e marcada no relatório", () => {
    const detailed = parseInternalRowsDetailed([HS,
      ["900003", "30", "fev", "2025", 45937, "A", "Ana", 100],
      ["900004", "2", "nov", "2025", "18:13", "A", "Ana", 100]]);
    expect(detailed.rejected).toEqual([]);
    expect(detailed.rows[0]!.sale_date).toBe("2025-01-01T00:00:00-03:00");
    const plan = planInternal(detailed.rows, []);
    expect(plan.inserts).toHaveLength(2);
    expect(plan.details[0]!.reason).toContain("Data assumida do ano da planilha (2025) — revisar");
  });
  it("data assumida em ano blindado cai na blindagem, não grava", () => {
    const detailed = parseInternalRowsDetailed([HS,
      ["900005", "", "", "", "", "A", "Ana", 100],
      ["900006", "2", "nov", "2024", "18:13", "A", "Ana", 100]]);
    expect(detailed.rows[0]!.sale_date).toBe("2024-01-01T00:00:00-03:00");
    const plan = planInternal(detailed.rows, []);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.details.every((d) => d.category === "ignorada" && d.reason.includes("blindado"))).toBe(true);
  });
});

describe("planilha interna sobre pré-cadastro manual com mais de 1 SKU", () => {
  const manualPackages = [
    { order_key: "mercadolivre|900|A|vol1", external_id: "900", sku: "A", channel: "mercadolivre", is_cancelled: false, status: "Concluída", refunds: 0, gross: 0 },
    { order_key: "mercadolivre|900|B|vol2", external_id: "900", sku: "B", channel: "mercadolivre", is_cancelled: false, status: "Concluída", refunds: 0, gross: 0 },
  ];

  it("cada linha complementa o pacote manual do seu SKU, sem duplicar", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "", "", "900", "02/12/2026", "", "Mercado Livre", "", "SP", "B", 25, 80, 0, 5, 3, 0, 72, 1.6, 40, 0, "", ""],
      ["1", "", "G1", "", "", "900", "02/12/2026", "", "Mercado Livre", "", "SP", "A", 10, 50, 0, 5, 3, 0, 42, 2, 20, 0, "", ""]]);
    const plan = planInternal(rows, manualPackages);
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates.map((u) => u.order_key).sort()).toEqual([
      "mercadolivre|900|A|vol1",
      "mercadolivre|900|B|vol2",
    ]);
    const byKey = new Map(plan.updates.map((u) => [u.order_key, u]));
    expect(byKey.get("mercadolivre|900|A|vol1")).toMatchObject({ g3_cost: 20, total_meters: 10 });
    expect(byKey.get("mercadolivre|900|B|vol2")).toMatchObject({ g3_cost: 40, total_meters: 25 });
  });

  it("SKU que não existe nos pacotes manuais entra como pacote novo, sem apagar os manuais", () => {
    const rows = parseInternalRows([H,
      ["1", "", "G1", "", "", "900", "02/12/2026", "", "Mercado Livre", "", "SP", "C", 1, 70, 0, 5, 3, 0, 62, 15, 30, 0, "", ""]]);
    const plan = planInternal(rows, manualPackages);
    expect(plan.updates).toHaveLength(0);
    expect(plan.inserts).toHaveLength(1);
    expect(plan.inserts[0]).toMatchObject({ order_key: "mercadolivre|900|C|vol1", sku: "C", gross: 70 });
    expect(plan.details[0]!.reason).toContain("Pacote adicional");
  });

  it("ignora abas ocultas e lê a aba visível com cabeçalho", () => {
    const row = (id: string, gross: number) => ["1", "", "G1", "", "", id, "02/11/2025", "", "Mercado Livre", "", "SP", "A", 1, gross, 0, 5, 3, 0, 42, 10, 20, 0, "", ""];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["sem", "cabecalho"]]), "Planilha1");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H, row("111", 10)]), "Cancelamentos");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H, row("222", 100), row("333", 200)]), "2025");
    wb.Workbook = { Sheets: [
      { name: "Planilha1", Hidden: 1 },
      { name: "Cancelamentos", Hidden: 1 },
      { name: "2025", Hidden: 0 },
    ] };
    expect(internalSheetNames(wb)).toEqual(["2025"]);
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const { rows } = parseInternalWithRejections(buf);
    expect(rows.map((r) => r.external_id)).toEqual(["222", "333"]);
    expect(parseInternal(buf).map((r) => r.external_id)).toEqual(["222", "333"]);
  });

  it("todas as abas ocultas mantém o comportamento antigo", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H,
      ["1", "", "G1", "", "", "444", "02/11/2025", "", "Mercado Livre", "", "SP", "A", 1, 50, 0, 5, 3, 0, 42, 10, 20, 0, "", ""]]), "Oculta");
    wb.Workbook = { Sheets: [{ name: "Oculta", Hidden: 1 }] };
    expect(internalSheetNames(wb)).toEqual(["Oculta"]);
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    expect(parseInternal(buf).map((r) => r.external_id)).toEqual(["444"]);
  });
});

describe("planilha trabalhada 2026 (FECHAMENTO_2026 real, 2026-12-18)", () => {
  const HW = ["", "NF-e Saída", "NF-e Devolução", "PEDIDO G3", "Status Venda", "Valor Estornado", "VENDA", "Mês", "DIA DA SEMANA", "PLATAFORMA", "FINALIDADE", "DESTINO", "SKU", "LANCE", "VENDA BRUTA", "DESCONTOS", "TARIFA", "ENVIO", "BONIFICAÇÃO", "LIQUÍDO", "METRO REAL", "TOTAL G3", "GORDURA", "ORIGEM PEDIDO", "Full", "Recompra"];
  it("METRO REAL é preço do metro, LANCE é metragem, Não Possui não cancela", () => {
    const rows = parseInternalRowsDetailed([HW,
      ["", "000.001.655/02", "Não Possui", "049838.0", "Integrada", 0, "Venda #2000010855208977 #48410047384 2 jul 14:32 hs", "JUL", "Quinta-feira", "Mercado Livre", "CPF", "Sudeste", "104004", 100, 289, 0, 40, 52.02, 0, 196.98, 2.83, 283, -86.02, "Orgânico", "Não", "Não"],
      ["", "Documento fiscal não emitido", "Não Possui", "G3 não emitido.", "Integrado", 0, "ID do Pedido 260103CE1UJQ42 03/01/2026 12:34", "JAN", "", "Shopee", "CNPJ", "Sul", "105030", 50, 200, 0, 20, 10, 0, 170, 3.45, 172.5, -2.5, "Publicidade", "", ""],
    ], 2026).rows;
    expect(rows[0]).toMatchObject({
      external_id: "2000010855208977", sale_date: "2026-07-02T14:32:00-03:00", is_cancelled: false,
      total_meters: 100, quantity: 1, g3_unit_cost: 2.83, g3_cost: 283,
      invoice_number: "000.001.655/02", cancel_invoice_number: "", doc_type: "CPF", state: "Sudeste",
    });
    expect(rows[1]).toMatchObject({
      external_id: "260103CE1UJQ42", sale_date: "2026-01-03T12:34:00-03:00", is_cancelled: false,
      total_meters: 50, g3_unit_cost: 3.45, g3_cost: 172.5, invoice_number: "", internal_order_id: "", doc_type: "CNPJ",
    });
  });
  it("Amazon: ID com hífens inteiro e Pedido G3 sem decimal espúrio", () => {
    const rows = parseInternalRowsDetailed([HW,
      ["", "", "", "052646.0", "Integrada", 0, " # 702-1130624-6849808  5 de abr. de 2026, 12:21 BRT", "ABR", "Domingo", "Amazon", "CPF", "Sudeste", "120004", 50, 350, 0, 0, 36.95, 0, 313.05, 5.37, 268.5, 44.55, "Orgânico", "", ""],
    ], 2026).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      external_id: "702-1130624-6849808", channel: "amazon",
      sale_date: "2026-04-05T12:21:00-03:00", is_cancelled: false,
      sku: "120004", total_meters: 50, quantity: 1, gross: 350,
      shipping_fees: 36.95, g3_unit_cost: 5.37, g3_cost: 268.5,
      internal_order_id: "052646", doc_type: "CPF", state: "Sudeste",
    });
    expect(splitSaleCell("# 702-1130624-6849808  5 de abr. de 2026, 12:21 BRT", 2026).id)
      .toBe("702-1130624-6849808");
  });
  it("complemento ATUALIZAÇÃO_MANUAL: METRAGEM é LANCE e UNIDADES é quantidade", () => {
    const rows = parseInternalRows([["", "VENDA", "METRAGEM", "PEDIDO", "UNIDADES"],
      ["", "#2000019775233850", 100, "61778", 2]]);
    expect(rows[0]).toMatchObject({ external_id: "2000019775233850", total_meters: 100, quantity: 2, internal_order_id: "61778", compact: true });
  });
});
