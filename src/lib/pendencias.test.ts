import { describe, expect, it } from "vitest";
import {
  importFlagExternalId, parseReviewKey, rejectedExternalId, removeImportFlag,
  resolveSaleIdentity, saleIdentityFromOrderKey, type ExistingSaleRef,
} from "./pendencias";

const ref = (order_key: string, channel: string, external_id: string): ExistingSaleRef =>
  ({ order_key, channel, external_id });

describe("deep-link da venda a partir da pendência", () => {
  it("order_key de pacote vira identidade canal|id (inclusive ID repetido #2)", () => {
    expect(saleIdentityFromOrderKey("mercadolivre|2000009931041900|120100|vol1"))
      .toBe("mercadolivre|2000009931041900");
    expect(saleIdentityFromOrderKey("mercadolivre|2000009931041900#2|101126|vol1"))
      .toBe("mercadolivre|2000009931041900#2");
    expect(saleIdentityFromOrderKey("amazon|7021234567|A|vol2")).toBe("amazon|7021234567");
  });

  it("chave de rejeitada não é venda", () => {
    expect(saleIdentityFromOrderKey("rejeitada:2507036")).toBeNull();
    expect(rejectedExternalId("rejeitada:2507036")).toBe("2507036");
    expect(rejectedExternalId("shopee|241202|101131|vol1")).toBeNull();
  });

  it("pendência de venda registrada resolve para a identidade que abre o Drawer", () => {
    const existing = [
      ref("mercadolivre|2000009931041900|120100|vol1", "mercadolivre", "2000009931041900"),
      ref("mercadolivre|2000009931041900#2|101126|vol1", "mercadolivre", "2000009931041900"),
    ];
    // Marcada no pacote da venda #2: abre a #2, não a primeira com o mesmo ID.
    expect(resolveSaleIdentity("mercadolivre|2000009931041900#2|101126|vol1", existing))
      .toEqual({ kind: "sale", identity: "mercadolivre|2000009931041900#2" });
    // Pacote marcado sumiu, mas outro pacote da mesma venda existe: abre a venda.
    expect(resolveSaleIdentity("mercadolivre|2000009931041900|999999|vol3", existing))
      .toEqual({ kind: "sale", identity: "mercadolivre|2000009931041900" });
    // Venda que não está mais no banco: sem clique morto.
    expect(resolveSaleIdentity("shopee|999|101131|vol1", existing))
      .toEqual({ kind: "not-found", external_id: "999" });
  });

  it("rejeitada sem venda registrada (separador 2507036) não abre nada", () => {
    expect(resolveSaleIdentity("rejeitada:2507036", []))
      .toEqual({ kind: "rejected-no-sale", external_id: "2507036" });
    expect(resolveSaleIdentity("rejeitada:251008", [
      ref("mercadolivre|123|101126|vol1", "mercadolivre", "123"),
    ])).toEqual({ kind: "rejected-no-sale", external_id: "251008" });
  });

  it("rejeitada cujo ID existe como venda registrada abre essa venda", () => {
    const existing = [ref("shopee|241202|101131|vol1", "shopee", "241202")];
    expect(resolveSaleIdentity("rejeitada:241202", existing, "shopee"))
      .toEqual({ kind: "sale", identity: "shopee|241202" });
    // Canal conhecido diferente do da venda: não abre a venda errada.
    expect(resolveSaleIdentity("rejeitada:241202", existing, "mercadolivre"))
      .toEqual({ kind: "rejected-no-sale", external_id: "241202" });
  });

  it("rejeitada com ID repetido em duas vendas é ambígua, não abre a errada", () => {
    const existing = [
      ref("mercadolivre|2000009931041900|120100|vol1", "mercadolivre", "2000009931041900"),
      ref("mercadolivre|2000009931041900#2|101126|vol1", "mercadolivre", "2000009931041900"),
    ];
    expect(resolveSaleIdentity("rejeitada:2000009931041900", existing))
      .toEqual({
        kind: "ambiguous", external_id: "2000009931041900",
        identities: ["mercadolivre|2000009931041900", "mercadolivre|2000009931041900#2"],
      });
  });
});

describe("chave da revisão de importação", () => {
  it("separa arquivo e ISO mesmo com ':' dentro da data", () => {
    expect(parseReviewKey("revisao-importacao:FECHAMENTO EM ANDAMENTO 2025.xlsx:2026-12-14T19:02:11.000Z"))
      .toEqual({ file: "FECHAMENTO EM ANDAMENTO 2025.xlsx", at: "2026-12-14T19:02:11.000Z" });
    expect(parseReviewKey("outra-chave")).toBeNull();
  });
});


describe("marca de importação sem venda: remover e cadastrar", () => {
  it("remove só a marca escolhida e apaga o registro quando esvazia", () => {
    const store = new Map<string, string>();
    // @ts-expect-error stub mínimo de localStorage para o teste
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    };
    const key = "revisao-importacao:FECHAMENTO 2025.xlsx:2026-12-14T19:02:00.000Z";
    store.set(key, JSON.stringify({
      status: "pendente",
      flagged: ["rejeitada:2507036", "rejeitada:251008"],
      flaggedDetails: { "rejeitada:2507036": { external_id: "2507036" } },
    }));
    const flag = { file: "FECHAMENTO 2025.xlsx", at: "2026-12-14T19:02:00.000Z", note: "", status: "pendente", order_key: "rejeitada:2507036" };
    expect(importFlagExternalId(flag)).toBe("2507036");
    removeImportFlag(flag);
    const left = JSON.parse(store.get(key)!);
    expect(left.flagged).toEqual(["rejeitada:251008"]);
    expect(left.flaggedDetails["rejeitada:2507036"]).toBeUndefined();
    removeImportFlag({ ...flag, order_key: "rejeitada:251008" });
    expect(store.has(key)).toBe(false);
  });
});

describe("bruta: deu ruim vai sozinho para Pendências, sem duplicar", () => {
  it("marca rejeitada, cancelada, problema e ignorada real; benigna não", async () => {
    const { autoFlagDetails, mergeAutoPendencias } = await import("./pendencias");
    const base = { channel: "mercadolivre", sku: "104004", title: "", buyer_name: "", sale_date: null, gross: 10, status: "" };
    const details = [
      { ...base, order_key: "rejeitada:1", external_id: "1", category: "rejeitada", reason: "data inválida" },
      { ...base, order_key: "mercadolivre|2|104004|vol1", external_id: "2", category: "cancelamento", reason: "⚠ Cancelada na planilha" },
      { ...base, order_key: "mercadolivre|3|104004|vol1", external_id: "3", category: "problema", reason: "Sem Custo G3; Sem NF-e" },
      { ...base, order_key: "mercadolivre|4|104004|vol1", external_id: "4", category: "ignorada", reason: "Sem campo vazio a completar: já cadastrada" },
      { ...base, order_key: "mercadolivre|5|104004|vol1", external_id: "5", category: "ignorada", reason: "2025 blindado" },
      { ...base, order_key: "mercadolivre|3|104004|vol1", external_id: "3", category: "problema", reason: "dup" },
      { ...base, order_key: "mercadolivre|6|104004|vol1", external_id: "6", category: "atualizada", reason: "completou" },
    ];
    expect(autoFlagDetails(details).map((d) => d.external_id)).toEqual(["1", "2", "3"]);
    const entry = { order_key: "mercadolivre|3|104004|vol1", external_id: "3", channel: "mercadolivre", sku: "104004", title: "", sale_date: null, gross: 10, status: "problema", packages: 1, note: "Sem Custo G3" };
    const once = mergeAutoPendencias({}, [entry], "2026-12-18T16:00:00.000Z");
    const twice = mergeAutoPendencias(once, [{ ...entry, note: "Sem NF-e" }], "2026-12-18T17:00:00.000Z");
    expect(Object.keys(twice)).toHaveLength(1);
    expect(twice[entry.order_key]).toMatchObject({ note: "Sem NF-e", createdAt: "2026-12-18T16:00:00.000Z" });
  });
});
