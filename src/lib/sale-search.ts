import { consolidateSales, type ConsolidatedSale, type CostMap, type Order } from "./finance";
import { normalizeSaleNumber } from "./manual-order";

/**
 * Busca rápida da Prévia do Mês: ele digita o número do pedido/venda
 * (com ou sem #) e abre o Drawer para completar algo rápido, sem ir
 * para Pedidos. A busca é em TODAS as vendas (não só no mês aberto),
 * pelo external_id exato já normalizado.
 */
export function saleSearchTerm(v: string): string {
  return normalizeSaleNumber(v);
}

/**
 * Das linhas encontradas (pacotes), escolhe a venda a abrir: agrupa
 * por identidade e, se o mesmo número existir em vendas distintas
 * (ex.: ID repetido #2 de outro cliente), abre a mais recente.
 * Retorna também quantas vendas distintas casaram, para avisar.
 */
export function pickSaleToOpen(
  rows: Order[],
  costs: CostMap,
): { sale: ConsolidatedSale; distinct: number } | null {
  if (!rows.length) return null;
  const sales = consolidateSales(rows, costs);
  const sorted = [...sales].sort((a, b) =>
    String(b.representative.sale_date ?? "").localeCompare(String(a.representative.sale_date ?? "")),
  );
  return { sale: sorted[0]!, distinct: sales.length };
}
