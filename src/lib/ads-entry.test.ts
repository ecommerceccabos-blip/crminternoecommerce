import { describe, expect, it } from "vitest";
import { parseAdsEntry } from "./ads-entry";

describe("parseAdsEntry", () => {
  it("aceita valor brasileiro com milhar e vírgula", () => {
    expect(parseAdsEntry("2026-12", "1.234,56")).toEqual({ ok: true, entry: { month: "2026-12-01", amount: 1234.56 } });
  });
  it("aceita R$, espaços e ponto decimal", () => {
    expect(parseAdsEntry("2026-12", "R$ 1.234,56")).toEqual({ ok: true, entry: { month: "2026-12-01", amount: 1234.56 } });
    expect(parseAdsEntry("2026-01", "123.45")).toEqual({ ok: true, entry: { month: "2026-01-01", amount: 123.45 } });
    expect(parseAdsEntry("2026-01", "500")).toEqual({ ok: true, entry: { month: "2026-01-01", amount: 500 } });
  });
  it("mês inválido ou vazio pede o mês", () => {
    expect(parseAdsEntry("", "100")).toMatchObject({ ok: false });
    expect(parseAdsEntry("2026-13", "100")).toMatchObject({ ok: false });
    expect(parseAdsEntry("12/2026", "100")).toMatchObject({ ok: false });
  });
  it("valor vazio, inválido ou zero pede valor válido", () => {
    expect(parseAdsEntry("2026-12", "")).toMatchObject({ ok: false });
    expect(parseAdsEntry("2026-12", "abc")).toMatchObject({ ok: false });
    expect(parseAdsEntry("2026-12", "0")).toMatchObject({ ok: false });
    expect(parseAdsEntry("2026-12", "-50")).toMatchObject({ ok: false });
  });
});
