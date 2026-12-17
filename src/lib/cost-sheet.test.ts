import { describe, expect, it } from "vitest";
import { parseCostNumber, parseCostRows } from "./cost-sheet";

describe("planilha de preço do metro G3", () => {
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
  it("junta aliases e SKUs numéricos de desova no cadastro único Desova R$ 0", () => {
    const r = parseCostRows([["SKU", "Descrição", "Preço do metro (R$/m)"], ["Desova/Cabo", "x", 3], ["Desova/Disjuntor", "y", 0], ["1010057", "z", 2], ["100038", "z", 2], ["101005", "z", 2], ["101013", "z", 2], ["104002", "Cabo", "1,04"]]);
    expect(r.items).toEqual([
      { sku: "Desova", description: "Produto de Desova Cabo/Disjuntor", unit_cost: 0 },
      { sku: "104002", description: "Cabo", unit_cost: 1.04 },
    ]);
  });
});

describe("preço do metro na planilha", () => {
  it("lê a coluna Preço do metro (R$/m) e mantém o cabeçalho antigo Custo", () => {
    const novo = parseCostRows([["SKU", "Descrição", "Preço do metro (R$/m)"], ["104095", "Cabo", "2,50"]]);
    expect(novo.items).toEqual([{ sku: "104095", description: "Cabo", unit_cost: 2.5 }]);
    const antigo = parseCostRows([["SKU", "Custo"], ["104095", "2,50"]]);
    expect(antigo.items).toEqual([{ sku: "104095", description: "", unit_cost: 2.5 }]);
  });
});
