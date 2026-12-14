import { describe, it, expect } from "vitest";
import { parseHour, planSync } from "./parsers";
import type { OrderInput } from "./finance";

describe("parseHour — formatos da coluna Hora", () => {
  it.each([
    ["20h43", 20, 43],
    ["20H43", 20, 43],
    ["20h 43", 20, 43],
    ["20h43.", 20, 43],
    ["20h43min", 20, 43],
    ["20h43 hs", 20, 43],
    ["20.43", 20, 43],
    ["20,43", 20, 43],
    ["20:43", 20, 43],
    ["20:43h", 20, 43],
    ["2043", 20, 43],
  ])("lê %s como %i:%i", (value, hh, mm) => {
    expect(parseHour(value)).toEqual({ hour: hh, minute: mm });
  });
});

function incomingRow(order_key: string, external_id: string, gross = 25.71): OrderInput {
  return {
    order_key, channel: "mercadolivre", external_id, sku: "A", title: "Cabo",
    buyer_name: "Flavio", sale_date: "2025-10-10T23:45:00-03:00", gross,
    status: "Concluída", is_cancelled: false, quantity: 1,
    platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0,
    discounts: 0, bonuses: 0, refunds: 0,
  } as unknown as OrderInput;
}

describe("planSync — pré-cadastro manual", () => {
  it("planilha da plataforma atualiza o pré-cadastro no lugar, sem duplicar a venda", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|2000006446316969|A|vol1", "2000006446316969")],
      new Map(),
      new Map([["mercadolivre|2000006446316969", [
        { order_key: "mercadolivre|2000006446316969||vol1", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(1);
    expect(plan.toWrite).toHaveLength(1);
    // O upsert usa a order_key do pré-cadastro, então a linha é
    // atualizada em vez de virar uma segunda venda.
    expect(plan.toWrite[0]!.order_key).toBe("mercadolivre|2000006446316969||vol1");
    expect(plan.toWrite[0]!.gross).toBe(25.71);
    expect(plan.details[0]!.category).toBe("atualizada");
  });

  it("pré-cadastro com 2 pacotes: cada linha da planilha preenche um pacote, na ordem", () => {
    const plan = planSync(
      [
        incomingRow("mercadolivre|2000006446316969|A|vol1", "2000006446316969"),
        incomingRow("mercadolivre|2000006446316969|A|vol2", "2000006446316969"),
      ],
      new Map(),
      new Map([["mercadolivre|2000006446316969", [
        { order_key: "mercadolivre|2000006446316969||vol1", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
        { order_key: "mercadolivre|2000006446316969||vol2", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(2);
    expect(plan.toWrite.map((r) => r.order_key)).toEqual([
      "mercadolivre|2000006446316969||vol1",
      "mercadolivre|2000006446316969||vol2",
    ]);
  });

  it("sem pré-cadastro, a venda é criada normalmente", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|2000006446316969|A|vol1", "2000006446316969")],
      new Map(),
    );
    expect(plan.created).toBe(1);
    expect(plan.updated).toBe(0);
    expect(plan.toWrite[0]!.order_key).toBe("mercadolivre|2000006446316969|A|vol1");
  });
});

import { dateRejectionReason, parseDate, parseMercadoLivreRowsDetailed, parseShopeeRowsDetailed } from "./parsers";
import { parseInternalRowsDetailed } from "./internal-sheet";

describe("parseDate — nenhuma data inventada", () => {
  it("data inválida, ausente ou sem ano retorna null, nunca a data de hoje", () => {
    const hoje = new Date().toISOString().slice(0, 10);
    for (const v of ["", null, undefined, "abc", "02/11", "2 nov 18:13 hs", "30/02/2024", "29/02/2025", "2024-02-30", "31/04/2024 10:00", "02/11/2024 25:00", 0, 0.87]) {
      expect(parseDate(v)).toBeNull();
      expect(parseDate(v)?.slice(0, 10)).not.toBe(hoje);
    }
    expect(dateRejectionReason("02/11")).toContain("sem ano");
    expect(dateRejectionReason("")).toContain("ausente");
    expect(dateRejectionReason("30/02/2024")).toContain("inválida");
  });
  it("aceita ISO, dd/mm/aaaa, dd/mm/aa, mês por nome e serial do Excel com ano explícito", () => {
    expect(parseDate("2024-11-02 18:13")).toBe("2024-11-02T18:13:00-03:00");
    expect(parseDate("2024-11-02T18:13:00-03:00")).toBe("2024-11-02T18:13:00-03:00");
    expect(parseDate("02/11/2024 18:13")).toBe("2024-11-02T18:13:00-03:00");
    expect(parseDate("02/11/24")).toBe("2024-11-02T00:00:00-03:00");
    expect(parseDate("12 de novembro de 2026 10:59 hs.")).toBe("2026-11-12T10:59:00-03:00");
    expect(parseDate(45598.75902777778)).toBe("2024-11-02T18:13:00-03:00");
  });
  it("Mercado Livre e Shopee rejeitam linha sem ano/inválida com motivo, sem criar venda", () => {
    const ml = parseMercadoLivreRowsDetailed([[], [], [], [], [],
      ["N.º de venda", "Data de venda", "Estado", "Unidades", "Receita por produtos (BRL)", "SKU"],
      ["100", "02/11", "Concluída", 1, 100, "A"],
      ["200", "30/02/2024", "Concluída", 1, 100, "A"],
      ["300", "02/11/2024 18:13", "Concluída", 1, 100, "A"]]);
    expect(ml.rows.map((r) => r.external_id)).toEqual(["300"]);
    expect(ml.rejected.map((r) => r.external_id)).toEqual(["100", "200"]);
    expect(ml.rejected[0]!.reason).toContain("sem ano");
    expect(ml.rejected[1]!.reason).toContain("inválida");

    const sh = parseShopeeRowsDetailed([
      ["ID do pedido", "Data de criação do pedido", "Status do pedido", "Número de referência SKU", "Valor Total"],
      ["S1", "", "Concluído", "A", 10],
      ["S2", "2024-11-02 18:13", "Concluído", "A", 10]]);
    expect(sh.rows.map((r) => r.external_id)).toEqual(["S2"]);
    expect(sh.rejected).toHaveLength(1);
    expect(sh.rejected[0]!.reason).toContain("ausente");
  });
  it("planilha interna sem colunas separadas rejeita data ausente/sem ano/inválida", () => {
    const detailed = parseInternalRowsDetailed([["ID DA VENDA", "SKU", "DATA"],
      ["1", "A", ""], ["2", "A", "02/11"], ["3", "A", "30/02/2024"], ["4", "A", "02/11/24"]]);
    expect(detailed.rows.map((r) => r.external_id)).toEqual(["4"]);
    expect(detailed.rows[0]!.sale_date).toBe("2024-11-02T00:00:00-03:00");
    expect(detailed.rejected.map((r) => r.external_id)).toEqual(["1", "2", "3"]);
  });
});
