import { describe, expect, it } from "vitest";
import { parseCostNumber, parseCostRows } from "./cost-sheet";

describe("planilha de custo G3", () => {
  it("lê SKU e custo em formato brasileiro", () => {
    const r = parseCostRows([["SKU", "Descrição", "Custo"], ["101126", "Cabo", "1.234,50"], ["104004", "", 3]]);
    expect(r.items).toEqual([{ sku: "101126", description: "Cabo", unit_cost: 1234.5 }, { sku: "104004", description: "", unit_cost: 3 }]);
  });
  it("ignora linhas sem custo válido", () => {
    const r = parseCostRows([["SKU", "Custo"], ["A", ""], ["B", "-2"], ["C", "R$ 5,00"]]);
    expect(r.items.map((i) => i.sku)).toEqual(["C"]);
    expect(r.skipped).toBe(2);
  });
  it("exige colunas SKU e Custo", () => {
    expect(() => parseCostRows([["Produto", "Preço"]])).toThrow();
  });
  it("converte números", () => { expect(parseCostNumber("12,5")).toBe(12.5); });
});
