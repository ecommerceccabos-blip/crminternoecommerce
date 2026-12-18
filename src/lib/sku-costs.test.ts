import { describe, expect, it } from "vitest";
import { isMissingG3Cost, lineCmv, meterPriceTotal } from "./finance";
import { buildCostMap, buildSkuNameMap, canonicalSku, DESOVA_TITLE, isDesovaSku, isExcludedSku, mergeSkuCostRows, skuCostWrite } from "./sku-costs";

describe("buildCostMap", () => {
  it("preço zerado (linha só com título) fica fora do mapa", () => {
    const map = buildCostMap([
      { sku: "104002", description: "Cabo X", unit_cost: 0 },
      { sku: "104003", description: "", unit_cost: 1.07 },
    ]);
    expect(map["104002"]).toBeUndefined();
    expect(map["104003"]).toBe(1.07);
  });

  it("Desova e aliases entram com R$ 0 cadastrado e fecham a conta", () => {
    const map = buildCostMap([
      { sku: "Desova/Cabo", description: "Desova/Cabo", unit_cost: 0 },
      { sku: "Desova/Disjuntor", description: "", unit_cost: 0 },
    ]);
    expect(map).toMatchObject({ Desova: 0, "Desova/Cabo": 0, "Desova/Disjuntor": 0, "1010057": 0, "100038": 0, "101005": 0, "101013": 0, "401012": 0, "401011": 0, "104059": 0, "101143": 0 });
    const venda = { sku: "Desova/Cabo", total_meters: 100, quantity: 2 };
    expect(meterPriceTotal(venda, map)).toBe(0);
    expect(isMissingG3Cost({ ...venda, g3_cost: null, g3_unit_cost: null }, map)).toBe(false);
    expect(lineCmv({ ...venda, is_cancelled: false, g3_cost: null, g3_unit_cost: null, sale_date: "2026-12-10T10:00:00-03:00" }, map)).toBe(0);
    // Blindada continua só com o custo gravado, alias não mexe.
    expect(lineCmv({ ...venda, is_cancelled: false, g3_cost: 50, g3_unit_cost: null, sale_date: "2025-06-10T10:00:00-03:00" }, map)).toBe(50);
    // SKUs numéricos de desova: ano aberto fecha R$ 0 sem aviso; blindada mantém o gravado.
    for (const sku of ["1010057", "100038", "101005", "101013", "401012", "401011", "104059", "101143"]) {
      const v = { sku, total_meters: 100, quantity: 1, is_cancelled: false, g3_cost: null, g3_unit_cost: null };
      expect(isMissingG3Cost(v, map)).toBe(false);
      expect(lineCmv({ ...v, sale_date: "2026-12-10T10:00:00-03:00" }, map)).toBe(0);
      expect(lineCmv({ ...v, g3_cost: 50, sale_date: "2024-06-10T10:00:00-03:00" }, map)).toBe(50);
    }
  });
});

describe("buildSkuNameMap", () => {
  it("nome cadastrado por SKU; sem descrição fica fora", () => {
    const map = buildSkuNameMap([
      { sku: "104027", description: "Cabo manga 6x22", unit_cost: 0 },
      { sku: "104095", description: "  ", unit_cost: 2.42 },
    ]);
    expect(map["104027"]).toBe("Cabo manga 6x22");
    expect(map["104095"]).toBeUndefined();
  });

  it("aliases de desova exibem o título canônico único", () => {
    const map = buildSkuNameMap([{ sku: "Desova/Cabo", description: "outro", unit_cost: 0 }]);
    expect(map["Desova"]).toBe(DESOVA_TITLE);
    expect(map["Desova/Cabo"]).toBe(DESOVA_TITLE);
    expect(map["Desova/Disjuntor"]).toBe(DESOVA_TITLE);
    expect(canonicalSku(" desova/disjuntor ")).toBe("Desova");
    for (const sku of ["1010057", "100038", "101005", "101013", "401012", "401011", "104059", "101143"]) {
      expect(map[sku]).toBe(DESOVA_TITLE);
      expect(canonicalSku(sku)).toBe("Desova");
      expect(isDesovaSku(sku)).toBe(true);
    }
    expect(isDesovaSku("104027")).toBe(false);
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

  it("junta Desova, aliases e SKUs 1010057/100038/101005/101013/401012/401011/104059/101143 numa linha só, primeira, com título e R$ 0", () => {
    const rows = mergeSkuCostRows(
      [
        { sku: "Desova", description: DESOVA_TITLE, unit_cost: 0 },
        { sku: "Desova/Cabo", description: "Desova/Cabo", unit_cost: 0 },
        { sku: "Desova/Disjuntor", description: "Desova/Disjuntor", unit_cost: 0 },
        { sku: "1010057", description: "Desova", unit_cost: 0 },
        { sku: "100038", description: "Desova", unit_cost: 0 },
        { sku: "101005", description: "Desova", unit_cost: 0 },
        { sku: "101013", description: "Desova", unit_cost: 0 },
        { sku: "401012", description: "excluir após compra", unit_cost: 9.99 },
        { sku: "401011", description: "fiobras 4,00mm²", unit_cost: 9.99 },
        { sku: "104002", description: "", unit_cost: 0 },
      ],
      new Map([["Desova/Cabo", ""], ["Desova/Disjuntor", ""], ["Desova", ""], ["1010057", ""], ["100038", ""], ["101005", ""], ["101013", ""], ["401012", ""], ["401011", ""], ["104002", ""]]),
    );
    expect(rows.map((r) => r.sku)).toEqual(["Desova", "104002"]);
    expect(rows[0]).toMatchObject({ description: DESOVA_TITLE, unit_cost: 0, hasSaved: true, locked: true });
    expect(rows[1]!.unit_cost).toBeNull();
  });
});

describe("skuCostWrite", () => {
  it("limpar título e preço apaga a linha", () => {
    expect(skuCostWrite("104002", "  ", null)).toEqual({ action: "delete", sku: "104002" });
    expect(skuCostWrite("104002", "", 0)).toEqual({ action: "delete", sku: "104002" });
  });

  it("alias de desova grava sempre no cadastro único Desova R$ 0", () => {
    expect(skuCostWrite("Desova/Cabo", "qualquer", 5)).toEqual({
      action: "upsert",
      row: { sku: "Desova", description: DESOVA_TITLE, unit_cost: 0 },
    });
    expect(skuCostWrite("Desova/Disjuntor", "", null)).toEqual({
      action: "upsert",
      row: { sku: "Desova", description: DESOVA_TITLE, unit_cost: 0 },
    });
    for (const sku of ["1010057", "100038", "101005", "101013", "401012", "401011", "104059", "101143"]) {
      expect(skuCostWrite(sku, "qualquer", 5)).toEqual({
        action: "upsert",
        row: { sku: "Desova", description: DESOVA_TITLE, unit_cost: 0 },
      });
    }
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

describe("disjuntor excluído como produto, Desova é o cadastro certo", () => {
  it("Disjuntor puro e variações juntam no Desova R$ 0, título sem disjuntor", () => {
    expect(DESOVA_TITLE).toBe("Produto de Desova");
    for (const sku of ["Disjuntor", "disjuntor", "Disjuntor 32A", "Desova/Disjuntor"]) {
      expect(isDesovaSku(sku)).toBe(true);
      expect(canonicalSku(sku)).toBe("Desova");
      expect(skuCostWrite(sku, "Disjuntor", 9)).toEqual({
        action: "upsert", row: { sku: "Desova", description: "Produto de Desova", unit_cost: 0 },
      });
    }
    const rows = mergeSkuCostRows(
      [{ sku: "Disjuntor", description: "Disjuntor", unit_cost: 5 }],
      new Map([["Disjuntor", "Disjuntor 32A"]]),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sku: "Desova", description: "Produto de Desova", unit_cost: 0, locked: true });
    expect(buildSkuNameMap([])["Disjuntor"]).toBe("Produto de Desova");
    expect(buildCostMap([])["Disjuntor"]).toBe(0);
  });
});

describe("Kit Solar antigo excluído do cadastro (kitsolar6/kitsolar4)", () => {
  it("cadastro não é usado para nome nem preço, sem custo inventado", () => {
    for (const sku of ["kitsolar6", "kitsolar4", "KITSOLAR6", " KitSolar4 "]) {
      expect(isExcludedSku(sku)).toBe(true);
    }
    expect(isExcludedSku("kitsolar")).toBe(false);
    const saved = [
      { sku: "kitsolar6", description: "Kit Solar 6", unit_cost: 9 },
      { sku: "KITSOLAR4", description: "Kit Solar 4", unit_cost: 7 },
      { sku: "104002", description: "Cabo manga", unit_cost: 1.04 },
    ];
    expect(buildSkuNameMap(saved)).toEqual(expect.objectContaining({ "104002": "Cabo manga" }));
    expect(buildSkuNameMap(saved)["kitsolar6"]).toBeUndefined();
    expect(buildCostMap(saved)["kitsolar6"]).toBeUndefined();
    expect(buildCostMap(saved)["KITSOLAR4"]).toBeUndefined();
    const rows = mergeSkuCostRows(saved, new Map([["kitsolar6", "Kit Solar"], ["104002", "Cabo"]]));
    expect(rows.map((r) => r.sku)).not.toContain("kitsolar6");
    expect(rows.map((r) => r.sku.toLowerCase())).not.toContain("kitsolar4");
    expect(skuCostWrite("kitsolar6", "Kit Solar", 9)).toEqual({ action: "delete", sku: "kitsolar6" });
  });
});

describe("104001I eliminado, venda passa para o 104001", () => {
  it("canônico, nome e preço pelo cadastro do 104001", () => {
    expect(canonicalSku("104001I")).toBe("104001");
    expect(canonicalSku("104001i")).toBe("104001");
    expect(canonicalSku("104001")).toBe("104001");
    const saved = [
      { sku: "104001I", description: "Nome antigo", unit_cost: 9 },
      { sku: "104001", description: "Cabo certo", unit_cost: 2.5 },
    ];
    expect(buildSkuNameMap(saved)["104001I"]).toBe("Cabo certo");
    expect(buildSkuNameMap(saved)["104001"]).toBe("Cabo certo");
    expect(buildCostMap(saved)["104001I"]).toBe(2.5);
    expect(buildCostMap(saved)["104001i"]).toBe(2.5);
    const rows = mergeSkuCostRows(saved, new Map([["104001I", "titulo venda"]]));
    expect(rows.map((r) => r.sku)).toEqual(["104001"]);
    expect(rows[0]).toMatchObject({ description: "Cabo certo", unit_cost: 2.5 });
    expect(skuCostWrite("104001I", "Cabo certo", 2.5)).toEqual({
      action: "upsert", row: { sku: "104001", description: "Cabo certo", unit_cost: 2.5 },
    });
  });
});
