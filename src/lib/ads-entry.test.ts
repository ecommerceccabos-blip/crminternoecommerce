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

import { adsMonthLabel, adsYearOptions, buildAdsMonth, defaultAdsPeriod } from "./ads-entry";

describe("seletores de mês/ano do ADS", () => {
  it("monta AAAA-MM e rotula em português", () => {
    expect(buildAdsMonth("2026", "01")).toBe("2026-01");
    expect(adsMonthLabel("2026-01-01")).toBe("janeiro de 2026");
    expect(adsMonthLabel("2025-12")).toBe("dezembro de 2025");
  });
  it("padrão é o mês atual em America/Sao_Paulo", () => {
    // 2026-01-01T02:00Z ainda é 31/12/2025 em São Paulo (-03).
    expect(defaultAdsPeriod(new Date("2026-01-01T02:00:00Z"))).toEqual({ month: "12", year: "2025" });
    expect(defaultAdsPeriod(new Date("2026-06-15T15:00:00Z"))).toEqual({ month: "06", year: "2026" });
  });
  it("anos de 2025 até o ano que vem", () => {
    expect(adsYearOptions(new Date("2026-06-15T15:00:00Z"))).toEqual(["2025", "2026", "2027"]);
  });
  it("lançamento pelos seletores grava AAAA-MM-01", () => {
    expect(parseAdsEntry(buildAdsMonth("2026", "03"), "2.500,00"))
      .toEqual({ ok: true, entry: { month: "2026-03-01", amount: 2500 } });
  });
});
