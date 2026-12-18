import type { CostMap } from "./finance";

/**
 * Cadastro de SKU da aba Custo G3 (tabela sku_costs):
 * - description = título/nome do cabo (editável na tela);
 * - unit_cost = preço do metro (R$/m), base de metro × LANCE.
 *
 * Preço zerado NÃO é preço: linha só com título grava unit_cost 0 e
 * fica fora do mapa de custos, senão venda sem Custo G3 gravado
 * calcularia custo R$ 0 e sumiria do aviso "sem Custo G3".
 * Limpar preço e título apaga a linha inteira.
 *
 * Exceção Desova (2026-12-17, refinada em 2026-12-18): "Desova"
 * é o cadastro certo e continua no Custo G3; disjuntor foi
 * EXCLUÍDO como produto de tudo. "Desova", "Desova/Cabo",
 * "Desova/Disjuntor", "Disjuntor" e os SKUs 1010057, 100038,
 * 101005, 101013, 401012, 401011, 104059 e 101143 são o MESMO cadastro — SKU canônico "Desova",
 * título "Produto de Desova" e preço do metro R$ 0
 * cadastrado de propósito (estoque velho/desova). O alias vale só
 * para cadastro, custo e exibição: nenhuma venda é alterada (o SKU
 * gravado na venda continua o que veio, inclusive nas blindadas
 * 2024/2025, que seguem usando só o custo gravado).
 */
export const DESOVA_SKU = "Desova";
export const DESOVA_TITLE = "Produto de Desova";
/** Todos os nomes/códigos que juntam no cadastro único Desova. */
export const DESOVA_ALIASES = ["Desova", "Desova/Cabo", "Desova/Disjuntor", "Disjuntor", "1010057", "100038", "101005", "101013", "401012", "401011", "104059", "101143"] as const;
const DESOVA_ALIAS_SET = new Set<string>(DESOVA_ALIASES.map((a) => a.toLowerCase()));

export function isDesovaSku(sku: string): boolean {
  const v = String(sku ?? "").trim().toLowerCase();
  // Disjuntor não é produto: qualquer variação com a palavra
  // (ex.: "Disjuntor 32A") junta no cadastro único Desova.
  return DESOVA_ALIAS_SET.has(v) || /\bdisjuntor(es)?\b/.test(v);
}

/**
 * SKUs excluídos do cadastro (2026-12-18): "kitsolar6" e
 * "kitsolar4" são o Kit Solar antigo — Kah mandou excluir esse SKU
 * e deixar as vendas dele pendentes para ajustar para o SKU novo.
 * O cadastro deles não é usado para nome nem preço (sem custo
 * inventado e sem linha na aba Custo G3); nenhuma venda é apagada
 * nem tem o SKU gravado alterado, e blindados 2024/2025 seguem só
 * com o custo gravado. Venda 2026+ com esse SKU é problema/
 * Pendências até ele trocar pelo SKU novo.
 */
export const EXCLUDED_SKUS = ["kitsolar6", "kitsolar4"] as const;
const EXCLUDED_SKU_SET = new Set<string>(EXCLUDED_SKUS);
export const KIT_SOLAR_PROBLEM = "SKU Kit Solar antigo";
export const KIT_SOLAR_NOTE =
  "SKU Kit Solar antigo (kitsolar6/kitsolar4) excluído — ajustar para o SKU novo.";

export function isExcludedSku(sku: string): boolean {
  return EXCLUDED_SKU_SET.has(String(sku ?? "").trim().toLowerCase());
}

/**
 * Alias de SKU eliminado (2026-12-18): "104001I" (com I) é
 * eliminado como cadastro e toda venda dele passa a ser tratada
 * como SKU "104001" — exibição, busca, nome/preço pelo cadastro do
 * 104001, dashboard e Top 10. Sem apagar venda, sem alterar o SKU
 * gravado na venda nem números blindados 2024/2025 (custo gravado
 * continua mandando; alias só resolve cadastro/exibição).
 */
export const SKU_ALIASES: Record<string, string> = { "104001i": "104001" };

export function isSkuAlias(sku: string): boolean {
  return String(sku ?? "").trim().toLowerCase() in SKU_ALIASES;
}

/** SKU canônico do cadastro: alias de desova vira "Desova" e
 *  SKU eliminado (104001I) vira o SKU certo (104001). */
export function canonicalSku(sku: string): string {
  if (isDesovaSku(sku)) return DESOVA_SKU;
  return SKU_ALIASES[String(sku ?? "").trim().toLowerCase()] ?? sku;
}

/** Chaves do mapa para um SKU canônico: ele e os aliases dele. */
function aliasKeys(canonical: string): string[] {
  const keys = [canonical];
  for (const [alias, target] of Object.entries(SKU_ALIASES)) {
    if (target === canonical) keys.push(alias, alias.toUpperCase());
  }
  return keys;
}

export type SkuCostRow = { sku: string; description: string; unit_cost: number };

export type SkuCostDisplayRow = {
  sku: string;
  /** Título cadastrado (sku_costs.description); vazio = sem título. */
  description: string;
  /** Título como veio nas vendas — só referência, nunca gravado sozinho. */
  soldTitle: string;
  /** Preço do metro cadastrado; null = sem preço. Desova = 0 cadastrado. */
  unit_cost: number | null;
  /** Existe linha em sku_costs (título e/ou preço) para limpar. */
  hasSaved: boolean;
  /** Cadastro fixo (Desova R$ 0): exibido cadastrado, sem edição. */
  locked?: boolean;
};

export type SkuNameMap = Record<string, string>;

/** Nome cadastrado do cabo por SKU (sku_costs.description) — é o
 *  nome exibido; título de print/manual nunca sobe. Os aliases de
 *  desova exibem sempre o título canônico, sem tocar na venda. */
export function buildSkuNameMap(rows: SkuCostRow[]): SkuNameMap {
  const map: SkuNameMap = {};
  // Cadastro do SKU certo manda; linha do alias eliminado só entra
  // se o certo não tiver nome. Mapa responde pelo alias também,
  // para a venda 104001I exibir o nome do 104001.
  for (const pass of [false, true]) {
    for (const r of rows) {
      if (isDesovaSku(r.sku) || isExcludedSku(r.sku)) continue;
      if (isSkuAlias(r.sku) !== pass) continue;
      const name = (r.description ?? "").trim();
      if (!name) continue;
      for (const key of aliasKeys(canonicalSku(r.sku))) if (!map[key]) map[key] = name;
    }
  }
  for (const alias of DESOVA_ALIASES) map[alias] = DESOVA_TITLE;
  return map;
}

export function buildCostMap(rows: SkuCostRow[]): CostMap {
  const map: CostMap = {};
  // Preço do SKU certo manda sobre o alias eliminado (104001I usa
  // o preço do 104001); mapa responde pelo alias também.
  for (const pass of [false, true]) {
    for (const r of rows) {
      if (isDesovaSku(r.sku) || isExcludedSku(r.sku)) continue;
      if (isSkuAlias(r.sku) !== pass) continue;
      const price = Number(r.unit_cost);
      if (!isFinite(price) || price <= 0) continue;
      for (const key of aliasKeys(canonicalSku(r.sku))) if (map[key] === undefined) map[key] = price;
    }
  }
  // Desova é R$ 0 cadastrado de propósito: entra no mapa com 0 para
  // a venda de ano aberto sem custo gravado fechar em R$ 0 e sair
  // do aviso "sem Custo G3" (blindadas não usam fallback).
  for (const alias of DESOVA_ALIASES) map[alias] = 0;
  return map;
}

/** Junta SKUs vendidos com o cadastro salvo. O título da venda não
 *  vira título cadastrado: aparece só como referência (soldTitle).
 *  Todo alias de desova (inclusive 1010057/100038/101005/101013/401012/401011/104059/101143)
 *  junta na linha única "Desova",
 *  primeira da lista, já com título e R$ 0 cadastrados — fora da
 *  lista de sem título/sem preço. */
export function mergeSkuCostRows(saved: SkuCostRow[], soldTitles: Map<string, string>): SkuCostDisplayRow[] {
  const savedBySku = new Map<string, SkuCostRow>();
  for (const pass of [false, true]) {
    for (const r of saved) {
      if (isSkuAlias(r.sku) !== pass) continue;
      const sku = canonicalSku(r.sku);
      if (!savedBySku.has(sku)) savedBySku.set(sku, r);
    }
  }
  const all = new Map<string, SkuCostDisplayRow>();
  const add = (rawSku: string) => {
    if (isExcludedSku(rawSku)) return; // Kit Solar antigo: fora do cadastro
    const sku = canonicalSku(rawSku);
    if (all.has(sku)) {
      const row = all.get(sku)!;
      if (!row.soldTitle) row.soldTitle = soldTitles.get(rawSku) ?? "";
      return;
    }
    if (sku === DESOVA_SKU) {
      all.set(sku, {
        sku,
        description: DESOVA_TITLE,
        soldTitle: soldTitles.get(rawSku) ?? "",
        unit_cost: 0,
        hasSaved: true,
        locked: true,
      });
      return;
    }
    const s = savedBySku.get(sku);
    const price = s ? Number(s.unit_cost) : NaN;
    all.set(sku, {
      sku,
      description: s?.description ?? "",
      soldTitle: soldTitles.get(rawSku) ?? "",
      unit_cost: isFinite(price) && price > 0 ? price : null,
      hasSaved: s != null,
    });
  };
  for (const sku of soldTitles.keys()) add(sku);
  for (const r of saved) add(r.sku);
  return [...all.values()].sort(
    (a, b) =>
      (a.sku === DESOVA_SKU ? -1 : 0) - (b.sku === DESOVA_SKU ? -1 : 0) ||
      (a.unit_cost === null ? -1 : 0) - (b.unit_cost === null ? -1 : 0) ||
      a.sku.localeCompare(b.sku),
  );
}

export type SkuCostWrite =
  | { action: "delete"; sku: string }
  | { action: "upsert"; row: SkuCostRow };

/**
 * O que gravar ao editar título/preço de um SKU: sem título e sem
 * preço a linha some (limpar de verdade); só título grava preço 0
 * (fora do mapa); preço sem título mantém título vazio.
 * Alias de desova grava sempre no cadastro único "Desova", com o
 * título canônico e R$ 0 — nunca cria linha separada.
 */
export function skuCostWrite(sku: string, description: string, unitCost: number | null): SkuCostWrite {
  if (isDesovaSku(sku)) {
    return { action: "upsert", row: { sku: DESOVA_SKU, description: DESOVA_TITLE, unit_cost: 0 } };
  }
  // SKU excluído não cadastra nome/preço: editar apaga a linha dele.
  if (isExcludedSku(sku)) return { action: "delete", sku };
  // Alias eliminado grava no SKU certo (104001I -> 104001).
  const canonical = canonicalSku(sku);
  const title = description.trim();
  const price = unitCost != null && isFinite(unitCost) && unitCost > 0 ? unitCost : null;
  if (!title && price === null) return { action: "delete", sku: canonical };
  return { action: "upsert", row: { sku: canonical, description: title, unit_cost: price ?? 0 } };
}
