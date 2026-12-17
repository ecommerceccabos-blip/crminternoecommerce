import { describe, expect, it } from "vitest";
import { platformAccount } from "./platform-account";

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
