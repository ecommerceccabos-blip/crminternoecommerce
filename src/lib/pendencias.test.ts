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

describe("bruta: marca automática só rejeitada e venda nova sem essencial", () => {
  it("marca rejeitada e problema; ignorada, cancelada e atualizada não", async () => {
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
      { ...base, order_key: "shopee|7|104004|vol1", external_id: "7", channel: "shopee", category: "ignorada", reason: "venda já existia, só completou" },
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

describe("essencial por plataforma: campo que a bruta não traz não marca", () => {
  it("Shopee sem NF-e/Pedido G3/custo não marca; sem SKU/LANCE/negativa marca", async () => {
    const { essentialProblems } = await import("./pendencias");
    expect(essentialProblems("shopee", ["Sem Custo G3", "Sem cupom fiscal (NF-e)", "Sem Pedido G3"])).toEqual([]);
    expect(essentialProblems("shopee", ["Sem SKU", "Sem Custo G3", "Negativa"])).toEqual(["Sem SKU", "Negativa"]);
    expect(essentialProblems("mercadolivre", ["Sem Custo G3", "Sem Pedido G3"])).toEqual(["Sem Pedido G3"]);
    expect(essentialProblems("amazon", ["Sem Custo G3"])).toEqual(["Sem Custo G3"]);
  });
});

describe("marcas automáticas de problema Shopee se concluem sozinhas", () => {
  it("limpa Revisão e pendência Shopee antiga; mantém manual, rejeitada, ML e venda nova", async () => {
    const { loadImportFlags, loadPendencias, pruneAutoImportMarks } = await import("./pendencias");
    const store = new Map<string, string>();
    // @ts-expect-error stub mínimo de localStorage para o teste
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    };
    const old = "Continua com problema depois da planilha: Sem Custo G3; Sem cupom fiscal (NF-e) — foi para a aba Pendências para mexer uma a uma.";
    const reviewKey = "revisao-importacao:Order.all.20260901_20260930.xlsx SETEMBRO.xlsx:2026-12-18T16:42:00.000Z";
    store.set(reviewKey, JSON.stringify({
      note: "", status: "pendente",
      flagged: ["shopee|260901ABC|101131|vol1", "shopee|260902DEF|101131|vol1", "rejeitada:260903", "mercadolivre|200001|104004|vol1"],
      flaggedDetails: {
        "shopee|260901ABC|101131|vol1": { external_id: "260901ABC", channel: "shopee", category: "problema", reason: old },
        "shopee|260902DEF|101131|vol1": { external_id: "260902DEF", channel: "shopee", category: "problema", reason: "Venda nova sem o essencial depois da planilha: Sem SKU — foi para a aba Pendências." },
        "rejeitada:260903": { external_id: "260903", channel: "shopee", category: "rejeitada", reason: "data inválida" },
        "mercadolivre|200001|104004|vol1": { external_id: "200001", channel: "mercadolivre", category: "problema", reason: old },
      },
    }));
    store.set("pendencias-vendas:v1", JSON.stringify({
      "shopee|260901ABC|101131|vol1": { order_key: "shopee|260901ABC|101131|vol1", external_id: "260901ABC", channel: "shopee", note: old },
      "shopee|260904GHI|101131|vol1": { order_key: "shopee|260904GHI|101131|vol1", external_id: "260904GHI", channel: "shopee", note: "conferir o custo com o fornecedor" },
      "shopee|260902DEF|101131|vol1": { order_key: "shopee|260902DEF|101131|vol1", external_id: "260902DEF", channel: "shopee", note: "Venda nova sem o essencial depois da planilha: Sem SKU — foi para a aba Pendências." },
    }));
    pruneAutoImportMarks();
    expect(loadImportFlags().map((f) => f.order_key).sort())
      .toEqual(["mercadolivre|200001|104004|vol1", "rejeitada:260903", "shopee|260902DEF|101131|vol1"]);
    expect(Object.keys(loadPendencias()).sort())
      .toEqual(["shopee|260902DEF|101131|vol1", "shopee|260904GHI|101131|vol1"]);
    // Idempotente: abrir de novo não tira mais nada.
    pruneAutoImportMarks();
    expect(Object.keys(loadPendencias())).toHaveLength(2);
  });
});

describe("abrir a venda em Pendências busca só os pacotes dela", () => {
  it("identidade exata, canal divergente, filha→mãe e ID repetido sem abrir a errada", async () => {
    const { packagesForIdentity } = await import("./pendencias");
    const rows = [
      { order_key: "shopee|260901ABC|101131|vol1", channel: "shopee", external_id: "260901ABC", notes: "" },
      { order_key: "shopee|260901ABC|101132|vol2", channel: "shopee", external_id: "260901ABC", notes: "" },
      { order_key: "mercadolivre|200001|104004|vol1", channel: "mercadolivre", external_id: "200001", notes: "[[ml-filha:200002]]" },
      { order_key: "mercadolivre|200003|104004|vol1", channel: "mercadolivre", external_id: "200003", notes: "" },
      { order_key: "mercadolivre|200003#2|101126|vol1", channel: "mercadolivre", external_id: "200003", notes: "" },
    ];
    expect(packagesForIdentity(rows, "shopee|260901ABC")).toHaveLength(2);
    expect(packagesForIdentity(rows, "manual|260901ABC")).toHaveLength(2);
    expect(packagesForIdentity(rows, "mercadolivre|200002").map((r) => r.external_id)).toEqual(["200001"]);
    expect(packagesForIdentity(rows, "mercadolivre|200003#2")).toHaveLength(1);
    expect(packagesForIdentity(rows, "manual|200003")).toEqual([]);
    expect(packagesForIdentity(rows, "shopee|999")).toEqual([]);
  });
});

describe("O que resolver mostra o motivo específico, sem frase genérica", () => {
  it("marca antiga Shopee vira o que falta e de onde completar", async () => {
    const { problemNoteFor, specificProblemNote } = await import("./pendencias");
    const generic = "Continua com problema depois da planilha: Sem Custo G3; Sem LANCE; Sem cupom fiscal (NF-e); Sem Pedido G3 — foi para a aba Pendências para mexer uma a uma.";
    expect(specificProblemNote(generic, "shopee")).toBe(
      "Falta Custo G3 e LANCE: a bruta Shopee não traz custo nem metragem; completar pela manual/complemento. " +
      "NF-e e Pedido G3 também não vêm da Shopee; completar pela manual/Novo Pedido.");
    expect(problemNoteFor("shopee", ["Sem SKU", "Negativa"])).toBe(
      "Falta SKU: a bruta Shopee não trouxe o SKU desta venda; completar pela manual/complemento. " +
      "Resultado negativo: conferir taxas, frete e custo dentro da venda.");
    expect(problemNoteFor("shopee", ["SKU Kit Solar antigo"])).toBe(
      "SKU Kit Solar antigo (kitsolar6/kitsolar4) excluído — ajustar para o SKU novo.");
    expect(problemNoteFor("mercadolivre", ["Sem Pedido G3"])).toBe(
      "Pedido G3 também não vem do Mercado Livre; completar pela manual/Novo Pedido.");
    // Nota manual dele não é reescrita.
    expect(specificProblemNote("conferir com o fornecedor", "shopee")).toBe("conferir com o fornecedor");
  });
});
