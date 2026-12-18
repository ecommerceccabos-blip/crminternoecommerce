import { formatInvoiceNumber, isMissingG3Cost, lineProfit, type CostMap, type Order } from "./finance";
import { saleYear } from "./locked-years";
import { fiscalCouponFromNotes } from "./fiscal-coupon";
import { mlDaughterIdFromNotes } from "./ml-pack";
import { canonicalSku, DESOVA_ALIASES, isDesovaSku, isExcludedSku, KIT_SOLAR_PROBLEM } from "./sku-costs";

/**
 * Busca e filtros da lista de Pedidos.
 *
 * A busca casa por ID da venda, cliente, documento, SKU (parcial, sem
 * diferenciar maiúsculas), cupom fiscal (NF-e) e Pedido G3 — se qualquer pacote da
 * venda casa, a venda inteira entra. Sozinha ela não isola as vendas
 * com problema: buscar um SKU traz todas as vendas daquele SKU, com e
 * sem custo. Quem isola é o filtro "Sem Custo G3" abaixo.
 */

export function matchesOrderSearch(o: SearchablePackage, query: string): boolean {
  const s = query.trim().toLowerCase();
  if (!s) return true;
  const digits = s.replace(/\D/g, "");
  return (
    o.external_id.toLowerCase().includes(s) ||
    String(o.sku ?? "").toLowerCase().includes(s) ||
    // Busca pelo alias eliminado (104001I) acha a venda 104001 e vice-versa.
    canonicalSku(String(o.sku ?? "")).toLowerCase().includes(canonicalSku(s).toLowerCase()) ||
    // Busca por disjuntor/desova acha a venda Desova (alias único).
    (isDesovaSku(String(o.sku ?? "")) && DESOVA_ALIASES.some((a) => a.toLowerCase().includes(s))) ||
    (!!o.invoice_number && formatInvoiceNumber(o.invoice_number, o.channel).toLowerCase().includes(s)) ||
    String(o.internal_order_id ?? "").toLowerCase().includes(s) ||
    fiscalCouponFromNotes(o.notes).toLowerCase().includes(s) || // marcador transitório antigo; cupom = NF-e
    mlDaughterIdFromNotes(o.notes).toLowerCase().includes(s.replace(/^#/, "")) // filha ML abre a mãe
  );
}

/** SKU exato (sem diferenciar maiúsculas) — é o clique num SKU do
 *  aviso "sem Custo G3", que não pode trazer SKU vizinho nem casar
 *  com ID/documento como a busca livre faz. */
export function matchesExactSku(o: Pick<Order, "sku">, sku: string): boolean {
  const wanted = sku.trim().toLowerCase();
  if (!wanted) return true;
  return canonicalSku(String(o.sku ?? "").trim()).toLowerCase() === canonicalSku(wanted).toLowerCase();
}

/**
 * Pacote sem Custo G3: sem total gravado E sem conta pelo preço do
 * metro (sem preço cadastrado na aba Custo G3 ou sem LANCE). Zero
 * gravado NÃO é problema — é desova/estoque velho com custo zero de
 * propósito. Linha de cancelamento (g3_cost 0) também fica fora.
 */
export function isMissingG3(
  o: Pick<Order, "sku" | "g3_cost" | "total_meters">,
  costs: CostMap = {},
): boolean {
  return isMissingG3Cost(o, costs);
}

/**
 * Venda negativa: resultado (gordura) da venda consolidada abaixo de
 * zero, somando o lucro de todos os pacotes pela mesma régua do DRE
 * (lineProfit). Cancelada limpa fecha em R$ 0 e fica fora; venda de
 * vários pacotes entra inteira só se o total da venda é negativo.
 */
export function isNegativeSale(packages: Order[], costs: CostMap = {}): boolean {
  const profit = packages.reduce((s, p) => s + lineProfit(p, costs), 0);
  return profit < -0.005;
}

/** Ano ajustável manualmente: 2026 em diante. 2024/2025 blindados
 *  só falta nome dos cabos — nunca são problema, negativa nem sem
 *  custo para ajuste, e aparecem normalmente no painel. */
export function isAdjustableSale(packages: Order[]): boolean {
  const year = saleYear(packages[0]?.sale_date);
  return year == null || year >= 2026;
}

/**
 * Problemas da venda para ajuste manual (linha vermelha em Pedidos),
 * só de 2026 em diante: sem Custo G3 efetivo, venda negativa e falta
 * de cadastro (SKU, LANCE/metragem, cupom fiscal (NF-e), Pedido G3). 2024/2025
 * blindados retornam sem problema. Cancelada limpa fecha em R$ 0.
 */
/** Venda sem SKU com custo G3 zero gravado é Desova (2026-12-18):
 *  fora dos avisos de SKU/LANCE/custo. Sem SKU e custo vazio continua
 *  problema, para ele cadastrar a venda nova. */
export function isNoSkuDesova(p: Pick<Order, "sku" | "g3_cost" | "is_cancelled">): boolean {
  return !p.is_cancelled && !String(p.sku ?? "").trim() && p.g3_cost != null && Number(p.g3_cost) === 0;
}

export function saleProblems(packages: Order[], costs: CostMap = {}): string[] {
  if (!isAdjustableSale(packages)) return [];
  const active = packages.filter((p) => !p.is_cancelled);
  const problems: string[] = [];
  // Kit Solar antigo (kitsolar6/kitsolar4) excluído do cadastro:
  // venda fica pendente até ajustar para o SKU novo.
  if (active.some((p) => isExcludedSku(String(p.sku ?? "")))) problems.push(KIT_SOLAR_PROBLEM);
  if (active.some((p) => isMissingG3(p, costs))) problems.push("Sem Custo G3");
  if (isNegativeSale(packages, costs)) problems.push("Negativa");
  if (active.length > 0) {
    if (active.some((p) => !String(p.sku ?? "").trim() && !isNoSkuDesova(p))) problems.push("Sem SKU");
    if (active.some((p) => !(Number(p.total_meters) > 0) && !isNoSkuDesova(p) && !isDesovaSku(String(p.sku ?? "")))) problems.push("Sem LANCE");
    if (!packages.some((p) => String(p.invoice_number ?? "").trim())) problems.push("Sem cupom fiscal (NF-e)");
    if (!packages.some((p) => String(p.internal_order_id ?? "").trim())) problems.push("Sem Pedido G3");
  }
  return problems;
}

export function hasProblem(packages: Order[], costs: CostMap = {}): boolean {
  return saleProblems(packages, costs).length > 0;
}

export type OrderListFilters = {
  query?: string;
  sku?: string;
  channel?: string;
  status?: string;
  year?: string;
  missingG3?: boolean;
  negativeSale?: boolean;
  withProblem?: boolean;
  /** Só para o DRE do topo: soma normal + com problema (tudo). */
  includeProblems?: boolean;
  /** Preços do metro por SKU, para o filtro sem Custo G3 saber quem
   *  já tem custo calculado (metro × LANCE). */
  costs?: CostMap;
};

type FilterableSale = {
  channel: string;
  isCancelled: boolean;
  packages: Order[];
};

/** Filtros combináveis da lista: busca + SKU exato + plataforma +
 *  status + ano + sem Custo G3. Uma linha por venda continua valendo:
 *  o filtro decide quais vendas entram, nunca quebra a venda. */
export function saleMatchesFilters(g: FilterableSale, f: OrderListFilters): boolean {
  if (f.channel && f.channel !== "all" && g.channel !== f.channel) return false;
  if (f.status && f.status !== "all" && (f.status === "cancelled") !== g.isCancelled) return false;
  if (f.year && f.year !== "all" && !g.packages.some((p) => String(p.sale_date ?? "").slice(0, 4) === f.year)) return false;
  if (f.missingG3 && !(isAdjustableSale(g.packages) && g.packages.some((p) => isMissingG3(p, f.costs ?? {})))) return false;
  if (f.negativeSale && !(isAdjustableSale(g.packages) && isNegativeSale(g.packages, f.costs ?? {}))) return false;
  // Painel normal mostra só venda sem problema; as com problema ficam
  // só dentro do botão vermelho COM PROBLEMA (withProblem). Os filtros
  // Sem Custo G3 / VENDA NEGATIVA continuam enxergando as suas, e o DRE
  // (includeProblems) soma tudo, sem mudar número.
  if (f.withProblem) { if (!hasProblem(g.packages, f.costs ?? {})) return false; }
  else if (!f.includeProblems && !f.missingG3 && !f.negativeSale && hasProblem(g.packages, f.costs ?? {})) return false;
  if (f.sku && !g.packages.some((p) => matchesExactSku(p, f.sku!))) return false;
  if (f.query && !g.packages.some((p) => matchesOrderSearch(p, f.query!))) return false;
  return true;
}

/** Quantas vendas têm algum pacote sem Custo G3 (contador do botão). */
export function countMissingG3Sales(sales: FilterableSale[], costs: CostMap = {}): number {
  return sales.filter((g) => isAdjustableSale(g.packages) && g.packages.some((p) => isMissingG3(p, costs))).length;
}

/** Quantas vendas estão negativas (contador do botão VENDA NEGATIVA). */
export function countNegativeSales(sales: FilterableSale[], costs: CostMap = {}): number {
  return sales.filter((g) => isAdjustableSale(g.packages) && isNegativeSale(g.packages, costs)).length;
}

/** Quantas vendas têm problema (contador do botão COM PROBLEMA). */
export function countProblemSales(sales: FilterableSale[], costs: CostMap = {}): number {
  return sales.filter((g) => hasProblem(g.packages, costs)).length;
}
