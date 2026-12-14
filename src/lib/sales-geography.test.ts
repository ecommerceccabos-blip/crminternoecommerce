import { describe, expect, it } from "vitest";
import { orderRegion, regionStates, shadedStates } from "./sales-geography";

const sale = { channel: "mercadolivre", external_id: "1", state: "", city: "", is_cancelled: false };

describe("destinos regionais", () => {
  it.each([
    ["Sul", ["PR", "RS", "SC"]],
    ["Sudeste", ["ES", "MG", "RJ", "SP"]],
    ["Norte", ["AC", "AP", "AM", "PA", "RO", "RR", "TO"]],
    ["Nordeste", ["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"]],
    ["Centro Oeste", ["DF", "GO", "MT", "MS"]],
  ])("resolve %s sem inventar um estado", (region, states) => {
    expect(regionStates(String(region))).toEqual(states);
  });
  it("pinta Sul e Sudeste com três vendas, sem duplicar os pacotes", () => {
    const orders = [
      { ...sale, state: "Sul" },
      { ...sale, external_id: "2", state: "Sudeste" },
      { ...sale, external_id: "3", city: "Sudeste" },
      { ...sale, external_id: "3", city: "Sudeste" },
    ];
    expect([...shadedStates(orders)]).toEqual([["PR", 1], ["RS", 1], ["SC", 1], ["ES", 2], ["MG", 2], ["RJ", 2], ["SP", 2]]);
  });
  it("não pinta canceladas e mantém a cidade reconhecida como ponto", () => {
    expect([...shadedStates([{ ...sale, state: "Sul", is_cancelled: true }])]).toEqual([]);
    expect([...shadedStates([{ ...sale, state: "SP", city: "Campinas" }], { "SP|campinas": [-22.9, -47.1] })]).toEqual([]);
    expect([...shadedStates([{ ...sale, state: "SP" }])]).toEqual([["SP", 1]]);
  });
});
describe("filtro de região do Dashboard", () => {
  it("resolve UF, destino só regional e desconhecido", () => {
    expect(orderRegion({ state: "SP", city: "Campinas" })).toBe("Sudeste");
    expect(orderRegion({ state: "Centro Oeste", city: "" })).toBe("Centro-Oeste");
    expect(orderRegion({ state: "", city: "Nordeste" })).toBe("Nordeste");
    expect(orderRegion({ state: "", city: "" })).toBe("N/I");
  });
});
