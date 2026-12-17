import { describe, expect, it } from "vitest";
import { buildCostMap, buildSkuNameMap, mergeSkuCostRows, skuCostWrite } from "./sku-costs";

describe("buildCostMap", () => {
  it("preço zerado (linha só com título) fica fora do mapa", () => {
    expect(buildCostMap([
      { sku: "104002", description: "Cabo X", unit_cost: 0 },
      { sku: "104003", description: "", unit_cost: 1.07 },
    ])).toEqual({ "104003": 1.07 });
  });
});

describe("buildSkuNameMap", () => {
  it("nome cadastrado por SKU; sem descrição fica fora", () => {
    expect(buildSkuNameMap([
      { sku: "104027", description: "Cabo manga 6x22", unit_cost: 0 },
      { sku: "104095", description: "  ", unit_cost: 2.42 },
    ])).toEqual({ "104027": "Cabo manga 6x22" });
  });
});

describe("mergeSkuCostRows", () => {
  it("título da venda é só referência, não vira título cadastrado", () => {
    const rows = mergeSkuCostRows(
      [{ sku: "104002", description: "", unit_cost: 1.04 }],
      new Map([["104002", "Título do anúncio"], ["700003", "Kit solar"]]),
    );
    const a = rows.find((r) => r.sku === "104002")!;
    expect(a.description).toBe("");
    expect(a.soldTitle).toBe("Título do anúncio");
    expect(a.unit_cost).toBe(1.04);
    expect(a.hasSaved).toBe(true);
    const b = rows.find((r) => r.sku === "700003")!;
    expect(b.unit_cost).toBeNull();
    expect(b.hasSaved).toBe(false);
  });

  it("linha salva só com título aparece sem preço e limpável", () => {
    const [row] = mergeSkuCostRows([{ sku: "114001", description: "Desova", unit_cost: 0 }], new Map());
    expect(row!.description).toBe("Desova");
    expect(row!.unit_cost).toBeNull();
    expect(row!.hasSaved).toBe(true);
  });
});

describe("skuCostWrite", () => {
  it("limpar título e preço apaga a linha", () => {
    expect(skuCostWrite("104002", "  ", null)).toEqual({ action: "delete", sku: "104002" });
    expect(skuCostWrite("104002", "", 0)).toEqual({ action: "delete", sku: "104002" });
  });

  it("só título grava preço zero; preço mantém título editado", () => {
    expect(skuCostWrite("104002", " Cabo manga ", null)).toEqual({
      action: "upsert",
      row: { sku: "104002", description: "Cabo manga", unit_cost: 0 },
    });
    expect(skuCostWrite("104002", "Cabo manga", 1.04)).toEqual({
      action: "upsert",
      row: { sku: "104002", description: "Cabo manga", unit_cost: 1.04 },
    });
  });
});
