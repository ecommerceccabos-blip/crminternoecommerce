import { describe, it, expect } from "vitest";
import { cleanYearBlockReason, cleanYearConfirmed, cleanYearOptions, isCleanableYear, yearRangeUtc } from "./clean-year";
import { saleYear } from "./locked-years";

describe("limpar ano", () => {
  it("intervalo do ano em America/Sao_Paulo vira 03:00Z a 03:00Z", () => {
    expect(yearRangeUtc(2025)).toEqual({
      start: "2025-01-01T03:00:00.000Z",
      end: "2026-01-01T03:00:00.000Z",
    });
    expect(yearRangeUtc(2026).end).toBe("2027-01-01T03:00:00.000Z");
  });

  it("a virada do ano cai no ano certo dos dois lados", () => {
    const { start, end } = yearRangeUtc(2025);
    // 31/12/2024 23:59 -03 ainda é 2024; 01/01/2025 00:00 -03 já é 2025.
    expect("2025-01-01T02:59:59.000Z" < start).toBe(true);
    expect(saleYear("2025-01-01T02:59:59.000Z")).toBe(2024);
    expect(saleYear(start)).toBe(2025);
    // 31/12/2025 23:59 -03 é 2025; o fim exclusive já é 2026.
    expect(saleYear("2026-01-01T02:59:59.000Z")).toBe(2025);
    expect(saleYear(end)).toBe(2026);
  });

  it("2024 e 2025 blindados nunca podem ser limpos; 2026 pode", () => {
    expect(isCleanableYear(2024)).toBe(false);
    expect(cleanYearBlockReason(2024)).toContain("Ano 2024 fechado/blindado");
    // 2025: vendas registradas imutáveis — limpar apagaria a blindagem.
    expect(isCleanableYear(2025)).toBe(false);
    expect(cleanYearBlockReason(2025)).toContain("Ano 2025 blindado");
    expect(isCleanableYear(2026)).toBe(true);
    expect(cleanYearBlockReason(2026)).toBeNull();
    expect(isCleanableYear(2025.5)).toBe(false);
    expect(isCleanableYear(1999)).toBe(false);
  });

  it("seletor junta anos presentes, 2025/2026 e o blindado", () => {
    expect(cleanYearOptions([2024, 2025])).toEqual([2026, 2025, 2024]);
    expect(cleanYearOptions([])).toEqual([2026, 2025, 2024]);
    expect(cleanYearOptions([2027, 2025, 2025])).toEqual([2027, 2026, 2025, 2024]);
  });

  it("confirmação exige digitar o ano exato", () => {
    expect(cleanYearConfirmed("2025", 2025)).toBe(true);
    expect(cleanYearConfirmed(" 2025 ", 2025)).toBe(true);
    expect(cleanYearConfirmed("202", 2025)).toBe(false);
    expect(cleanYearConfirmed("2026", 2025)).toBe(false);
    expect(cleanYearConfirmed("", 2025)).toBe(false);
  });
});
