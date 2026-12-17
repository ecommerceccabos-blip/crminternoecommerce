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
 */
export type SkuCostRow = { sku: string; description: string; unit_cost: number };

export type SkuCostDisplayRow = {
  sku: string;
  /** Título cadastrado (sku_costs.description); vazio = sem título. */
  description: string;
  /** Título como veio nas vendas — só referência, nunca gravado sozinho. */
  soldTitle: string;
  /** Preço do metro cadastrado; null = sem preço. */
  unit_cost: number | null;
  /** Existe linha em sku_costs (título e/ou preço) para limpar. */
  hasSaved: boolean;
};

export type SkuNameMap = Record<string, string>;

/** Nome cadastrado do cabo por SKU (sku_costs.description) — é o
 *  nome exibido; título de print/manual nunca sobe. */
export function buildSkuNameMap(rows: SkuCostRow[]): SkuNameMap {
  const map: SkuNameMap = {};
  for (const r of rows) {
    const name = (r.description ?? "").trim();
    if (name) map[r.sku] = name;
  }
  return map;
}

export function buildCostMap(rows: SkuCostRow[]): CostMap {
  const map: CostMap = {};
  for (const r of rows) {
    const price = Number(r.unit_cost);
    if (isFinite(price) && price > 0) map[r.sku] = price;
  }
  return map;
}

/** Junta SKUs vendidos com o cadastro salvo. O título da venda não
 *  vira título cadastrado: aparece só como referência (soldTitle). */
export function mergeSkuCostRows(saved: SkuCostRow[], soldTitles: Map<string, string>): SkuCostDisplayRow[] {
  const savedBySku = new Map(saved.map((r) => [r.sku, r]));
  const all = new Map<string, SkuCostDisplayRow>();
  const add = (sku: string) => {
    const s = savedBySku.get(sku);
    const price = s ? Number(s.unit_cost) : NaN;
    all.set(sku, {
      sku,
      description: s?.description ?? "",
      soldTitle: soldTitles.get(sku) ?? "",
      unit_cost: isFinite(price) && price > 0 ? price : null,
      hasSaved: s != null,
    });
  };
  for (const sku of soldTitles.keys()) add(sku);
  for (const r of saved) if (!all.has(r.sku)) add(r.sku);
  return [...all.values()].sort(
    (a, b) => (a.unit_cost === null ? -1 : 0) - (b.unit_cost === null ? -1 : 0) || a.sku.localeCompare(b.sku),
  );
}

export type SkuCostWrite =
  | { action: "delete"; sku: string }
  | { action: "upsert"; row: SkuCostRow };

/**
 * O que gravar ao editar título/preço de um SKU: sem título e sem
 * preço a linha some (limpar de verdade); só título grava preço 0
 * (fora do mapa); preço sem título mantém título vazio.
 */
export function skuCostWrite(sku: string, description: string, unitCost: number | null): SkuCostWrite {
  const title = description.trim();
  const price = unitCost != null && isFinite(unitCost) && unitCost > 0 ? unitCost : null;
  if (!title && price === null) return { action: "delete", sku };
  return { action: "upsert", row: { sku, description: title, unit_cost: price ?? 0 } };
}
