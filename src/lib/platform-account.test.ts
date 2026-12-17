import { describe, expect, it } from "vitest";
import { mlSaleSummary, platformAccount, saleProfit } from "./platform-account";

describe("platformAccount", () => {
  it("171 - 23,08 - 20,45 = 127,47 e bate com o documento", () => {
    expect(platformAccount({
      gross: 171, platformFees: 23.08, shippingFees: 20.45, documentTotal: 127.47,
    })).toEqual({
      totalDiscounts: 43.53,
      netDiscounts: 43.53,
      totalToReceive: 127.47,
      difference: 0,
      matchesDocument: true,
    });
  });

  it("conta completa com cupom, bônus, outras, reverso e estorno; diferença destacável", () => {
    const account = platformAccount({
      gross: 328.8, platformFees: 36.12, shippingFees: 27.05, coupon: 10,
      bonuses: 8.27, otherFees: 2, reverseShipping: 5, refunds: 1,
      documentTotal: 265.63,
    });
    expect(account.totalDiscounts).toBe(81.17);
    expect(account.netDiscounts).toBe(72.9);
    expect(account.totalToReceive).toBe(255.9);
    expect(account.difference).toBe(-9.73);
    expect(account.matchesDocument).toBe(false);
  });

  it("sem total do documento não inventa diferença", () => {
    const account = platformAccount({ gross: 100, platformFees: 10 });
    expect(account.totalToReceive).toBe(90);
    expect(account.difference).toBeNull();
    expect(account.matchesDocument).toBeNull();
  });
});

describe("saleProfit (gordura)", () => {
  it("total a receber menos Custo G3 dos pacotes = gordura", () => {
    expect(saleProfit(127.47, [28.3])).toEqual({ g3Total: 28.3, profit: 99.17, missingPackages: 0 });
    expect(saleProfit(127.47, [50, 30.5])).toEqual({ g3Total: 80.5, profit: 46.97, missingPackages: 0 });
  });

  it("custo maior que o total a receber = prejuízo (negativo)", () => {
    expect(saleProfit(97.05, [83.4, 20])).toEqual({ g3Total: 103.4, profit: -6.35, missingPackages: 0 });
  });

  it("pacote sem custo conta como faltante, sem inventar zero", () => {
    expect(saleProfit(127.47, [28.3, null])).toEqual({ g3Total: 28.3, profit: 99.17, missingPackages: 1 });
  });
});

describe("mlSaleSummary (quadro TOTAL DA VENDA – MERCADO LIVRE)", () => {
  it("sem publicidade: sobra = total ML - Total G3", () => {
    expect(mlSaleSummary(171, 127.47, [28.3], false)).toEqual({ g3Total: 28.3, profit: 99.17, missingPackages: 0, adFee: 0, remainder: 99.17 });
  });
  it("com publicidade: Taxa de publicidade 10% do bruto separada entra na sobra", () => {
    expect(mlSaleSummary(171, 127.47, [28.3], true)).toEqual({ g3Total: 28.3, profit: 99.17, missingPackages: 0, adFee: 17.1, remainder: 82.07 });
  });
});
