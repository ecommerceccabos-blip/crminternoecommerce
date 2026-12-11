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
    buyer_name: "Flavio", sale_date: "2024-10-10T23:45:00-03:00", gross,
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
