import { describe, expect, it } from "vitest";
import { saleFinancialSummary } from "./platform-account";

describe("saleFinancialSummary (resumo simplificado, dois blocos)", () => {
  it("total líquido = bruto + bônus - taxas - frete - cupom; sobra = líquido - G3", () => {
    expect(saleFinancialSummary({
      gross: 171, bonuses: 0, platformFees: 23.08, shippingFees: 20.45, coupon: 0,
      packageCosts: [28.3],
    })).toEqual({
      gross: 171, bonuses: 0, platformFees: 23.08, shippingFees: 20.45, coupon: 0,
      refunds: 0, reverseShipping: 0,
      netTotal: 127.47, adFee: 0, g3Total: 28.3, missingPackages: 0, remainder: 99.17,
    });
  });

  it("bônus soma e cupom desconta no total líquido", () => {
    const s = saleFinancialSummary({
      gross: 328.8, bonuses: 8.27, platformFees: 36.12, shippingFees: 27.05, coupon: 10,
      packageCosts: [50, 30.5],
    });
    expect(s.netTotal).toBe(263.9);
    expect(s.g3Total).toBe(80.5);
    expect(s.remainder).toBe(183.4);
  });

  it("publicidade: Taxa de publicidade 10% do bruto separada entra só na sobra", () => {
    const s = saleFinancialSummary({
      gross: 171, platformFees: 23.08, shippingFees: 20.45,
      packageCosts: [28.3], isAdSale: true,
    });
    expect(s.netTotal).toBe(127.47);
    expect(s.adFee).toBe(17.1);
    expect(s.remainder).toBe(82.07);
  });

  it("custo maior que o líquido = sobra negativa (prejuízo)", () => {
    expect(saleFinancialSummary({ gross: 100, platformFees: 10, packageCosts: [95] }).remainder).toBe(-5);
  });

  it("estorno e frete reverso descontam do líquido quando têm valor (devolução)", () => {
    const s = saleFinancialSummary({
      gross: 171, platformFees: 23.08, shippingFees: 20.45,
      refunds: 50, reverseShipping: 18.9, packageCosts: [28.3],
    });
    expect(s.refunds).toBe(50);
    expect(s.reverseShipping).toBe(18.9);
    expect(s.netTotal).toBe(58.57);
    expect(s.remainder).toBe(30.27);
  });

  it("sem estorno/frete reverso o líquido não muda (não é regra)", () => {
    const s = saleFinancialSummary({
      gross: 171, platformFees: 23.08, shippingFees: 20.45,
      refunds: 0, reverseShipping: null, packageCosts: [28.3],
    });
    expect(s.netTotal).toBe(127.47);
    expect(s.remainder).toBe(99.17);
  });

  it("pacote sem custo conta como faltante, sem inventar zero", () => {
    const s = saleFinancialSummary({ gross: 171, platformFees: 23.08, shippingFees: 20.45, packageCosts: [28.3, null] });
    expect(s.g3Total).toBe(28.3);
    expect(s.missingPackages).toBe(1);
  });
});
