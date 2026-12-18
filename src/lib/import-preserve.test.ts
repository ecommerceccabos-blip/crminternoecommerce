import { describe, it, expect } from "vitest";
import { appendNotes, estadoNote, fillOnlyEmpty, isEmptyValue, isPreserveYear, mergeNotes, sheetDateOverride } from "./import-preserve";

describe("padrão 2026/2027+ — importação só completa vazio", () => {
  it("vale de 2026 em diante, não em 2024/2025", () => {
    expect(isPreserveYear("2026-01-01T10:00:00-03:00")).toBe(true);
    expect(isPreserveYear("2027-05-01T10:00:00-03:00")).toBe(true);
    expect(isPreserveYear("2025-12-31T10:00:00-03:00")).toBe(false);
    expect(isPreserveYear(null, "2026-02-01T00:00:00-03:00")).toBe(true);
  });
  it("vazio é null, branco, zero e false; preenchido fica", () => {
    expect(isEmptyValue(null)).toBe(true);
    expect(isEmptyValue("  ")).toBe(true);
    expect(isEmptyValue(0)).toBe(true);
    expect(isEmptyValue(false)).toBe(true);
    expect(isEmptyValue("104026")).toBe(false);
    expect(isEmptyValue(0.01)).toBe(false);
    expect(isEmptyValue(true)).toBe(false);
  });
  it("completa só campo vazio, nunca sobrescreve o cadastrado", () => {
    const { patch, filled } = fillOnlyEmpty(
      { gross: 100, title: "", invoice_number: "123", total_meters: 0 },
      { gross: 999, title: "Cabo", invoice_number: "456", total_meters: 30 },
      [["gross", "bruto"], ["title", "título"], ["invoice_number", "NF-e"], ["total_meters", "LANCE"]],
    );
    expect(patch).toEqual({ title: "Cabo", total_meters: 30 });
    expect(filled).toEqual(["título", "LANCE"]);
  });
  it("exceção: data/hora da planilha prevalece; assumida/igual não", () => {
    expect(sheetDateOverride("2026-10-01T08:00:00-03:00", "2026-10-10T23:45:00-03:00")).toBe("2026-10-10T23:45:00-03:00");
    expect(sheetDateOverride(null, "2026-10-10T23:45:00-03:00")).toBe("2026-10-10T23:45:00-03:00");
    expect(sheetDateOverride("2026-10-01T08:00:00-03:00", "2026-10-10T23:45:00-03:00", "data assumida")).toBeNull();
    expect(sheetDateOverride("2026-10-10T23:45:00-03:00", "2026-10-11T02:45:00+00:00")).toBeNull();
    expect(sheetDateOverride("2026-10-01T08:00:00-03:00", null)).toBeNull();
  });
});

describe("coluna Estado vai para as Observações", () => {
  it("Estado integral vira linha de observação; vazio não inventa", () => {
    expect(estadoNote("Entregue")).toBe("Estado: Entregue");
    expect(estadoNote("  Cancelada pelo comprador ")).toBe("Estado: Cancelada pelo comprador");
    expect(estadoNote("")).toBe("");
    expect(estadoNote(null)).toBe("");
  });
  it("acrescenta sem sobrescrever observação cadastrada", () => {
    expect(appendNotes("conferir nota", "Estado: Entregue")).toBe("conferir nota\nEstado: Entregue");
    expect(mergeNotes("conferir nota", "Estado: Entregue")).toBe("conferir nota\nEstado: Entregue");
    expect(mergeNotes("", "Estado: Entregue")).toBe("Estado: Entregue");
  });
  it("re-subida não duplica a linha do Estado", () => {
    expect(appendNotes("conferir nota\nEstado: Entregue", "Estado: Entregue")).toBeNull();
    expect(mergeNotes("Estado: Entregue", "Estado: Entregue")).toBe("Estado: Entregue");
  });
});
