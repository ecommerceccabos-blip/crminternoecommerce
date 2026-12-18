import { describe, expect, it } from "vitest";
import {
  importFlagExternalId, parseReviewKey, rejectedExternalId, removeImportFlag,
  findSaleByDeepLink, resolveSaleIdentity, saleIdentityFromOrderKey, type ExistingSaleRef,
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

describe("Abrir venda não pode ser clique morto", () => {
  it("Shopee registrada resolve e abre", () => {
    const existing = [ref("shopee|260901ABC|101131|vol1", "shopee", "260901ABC")];
    expect(resolveSaleIdentity("shopee|260901ABC|101131|vol1", existing, "shopee"))
      .toEqual({ kind: "sale", identity: "shopee|260901ABC" });
  });

  it("marca com canal divergente resolve pelo nº da venda", () => {
    const existing = [ref("shopee|260901ABC|101131|vol1", "shopee", "260901ABC")];
    expect(resolveSaleIdentity("manual|260901ABC|101131|vol1", existing, "manual"))
      .toEqual({ kind: "sale", identity: "shopee|260901ABC" });
  });

  it("filha ML resolve para a mãe pelo alias em notes", () => {
    const existing = [{
      order_key: "mercadolivre|200001|104004|vol1", channel: "mercadolivre",
      external_id: "200001", notes: "[[ml-filha:200002]]",
    }];
    expect(resolveSaleIdentity("mercadolivre|200002|104004|vol1", existing, "mercadolivre"))
      .toEqual({ kind: "sale", identity: "mercadolivre|200001" });
  });

  it("deep-link acha por identidade, order_key, nº puro e alias da filha", () => {
    const sales = [
      { key: "shopee|260901ABC", external_id: "260901ABC", packages: [{ order_key: "shopee|260901ABC|101131|vol1", external_id: "260901ABC", notes: "" }] },
      { key: "mercadolivre|200001", external_id: "200001", packages: [{ order_key: "mercadolivre|200001|104004|vol1", external_id: "200001", notes: "[[ml-filha:200002]]" }] },
    ];
    expect(findSaleByDeepLink(sales, "shopee|260901ABC")?.key).toBe("shopee|260901ABC");
    expect(findSaleByDeepLink(sales, "shopee|260901ABC|101131|vol1")?.key).toBe("shopee|260901ABC");
    expect(findSaleByDeepLink(sales, "260901ABC")?.key).toBe("shopee|260901ABC");
    expect(findSaleByDeepLink(sales, "mercadolivre|200002")?.key).toBe("mercadolivre|200001");
    expect(findSaleByDeepLink(sales, "200002")?.key).toBe("mercadolivre|200001");
    expect(findSaleByDeepLink(sales, "999")).toBeUndefined();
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
  it("marca rejeitada, problema e ignorada real; cancelada e benigna não", async () => {
    const { autoFlagDetails, mergeAutoPendencias } = await import("./pendencias");
    const base = { channel: "mercadolivre", sku: "104004", title: "", buyer_name: "", sale_date: null, gross: 10, status: "" };
    const details = [
      { ...base, order_key: "rejeitada:1", external_id: "1", category: "rejeitada", reason: "data inválida" },
      { ...base, order_key: "mercadolivre|2|104004|vol1", external_id: "2", category: "cancelamento", reason: "Cancelada na planilha, estava como venda no sistema" },
      { ...base, order_key: "mercadolivre|7|104004|vol1", external_id: "7", category: "cancelada", reason: "Cancelada limpa" },
      { ...base, order_key: "mercadolivre|3|104004|vol1", external_id: "3", category: "problema", reason: "Sem Custo G3; Sem NF-e" },
      { ...base, order_key: "mercadolivre|4|104004|vol1", external_id: "4", category: "ignorada", reason: "Sem campo vazio a completar: já cadastrada" },
      { ...base, order_key: "mercadolivre|5|104004|vol1", external_id: "5", category: "ignorada", reason: "2025 blindado" },
      { ...base, order_key: "mercadolivre|3|104004|vol1", external_id: "3", category: "problema", reason: "dup" },
      { ...base, order_key: "mercadolivre|6|104004|vol1", external_id: "6", category: "atualizada", reason: "completou" },
    ];
    expect(autoFlagDetails(details).map((d) => d.external_id)).toEqual(["1", "3"]);
    const entry = { order_key: "mercadolivre|3|104004|vol1", external_id: "3", channel: "mercadolivre", sku: "104004", title: "", sale_date: null, gross: 10, status: "problema", packages: 1, note: "Sem Custo G3" };
    const once = mergeAutoPendencias({}, [entry], "2026-12-18T16:00:00.000Z");
    const twice = mergeAutoPendencias(once, [{ ...entry, note: "Sem NF-e" }], "2026-12-18T17:00:00.000Z");
    expect(Object.keys(twice)).toHaveLength(1);
    expect(twice[entry.order_key]).toMatchObject({ note: "Sem NF-e", createdAt: "2026-12-18T16:00:00.000Z" });
  });
});

describe("marcas antigas de cancelada se concluem sozinhas", () => {
  it("limpa Revisão e pendência de cancelamento, mantém problema/rejeitada/manual", async () => {
    const { loadImportFlags, loadPendencias, pruneCancelledMarks } = await import("./pendencias");
    const store = new Map<string, string>();
    // @ts-expect-error stub mínimo de localStorage para o teste
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    };
    const reviewKey = "revisao-importacao:bruta-ml.xlsx:2026-12-18T16:25:00.000Z";
    store.set(reviewKey, JSON.stringify({
      note: "", status: "pendente",
      flagged: ["mercadolivre|2|104004|vol1", "mercadolivre|3|104004|vol1", "rejeitada:1"],
      flaggedDetails: {
        "mercadolivre|2|104004|vol1": { external_id: "2", category: "cancelamento", reason: "⚠ Cancelada na planilha, estava como venda no sistema — abra a venda, confira a NF-e" },
        "mercadolivre|3|104004|vol1": { external_id: "3", category: "problema", reason: "Sem Custo G3" },
        "rejeitada:1": { external_id: "1", category: "rejeitada", reason: "data inválida" },
      },
    }));
    const onlyCancelled = "revisao-importacao:outra.xlsx:2026-12-18T16:26:00.000Z";
    store.set(onlyCancelled, JSON.stringify({
      flagged: ["mercadolivre|9|104004|vol1"],
      flaggedDetails: { "mercadolivre|9|104004|vol1": { external_id: "9", category: "cancelada", reason: "Cancelada limpa" } },
    }));
    store.set("pendencias-vendas:v1", JSON.stringify({
      "mercadolivre|2|104004|vol1": { order_key: "mercadolivre|2|104004|vol1", external_id: "2", note: "⚠ Cancelada na planilha, estava como venda no sistema — abra a venda" },
      "mercadolivre|3|104004|vol1": { order_key: "mercadolivre|3|104004|vol1", external_id: "3", note: "Continua com problema depois da planilha: Sem Custo G3" },
      "mercadolivre|8|104004|vol1": { order_key: "mercadolivre|8|104004|vol1", external_id: "8", note: "conferir se foi cancelada pelo cliente" },
    }));
    pruneCancelledMarks();
    expect(loadImportFlags().map((f) => f.order_key).sort())
      .toEqual(["mercadolivre|3|104004|vol1", "rejeitada:1"]);
    expect(store.has(onlyCancelled)).toBe(false);
    expect(Object.keys(loadPendencias()).sort())
      .toEqual(["mercadolivre|3|104004|vol1", "mercadolivre|8|104004|vol1"]);
  });
});
