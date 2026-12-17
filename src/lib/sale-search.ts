import { consolidateSales, type ConsolidatedSale, type CostMap, type Order } from "./finance";
import { normalizeSaleNumber } from "./manual-order";
import { fiscalCouponFromNotes } from "./fiscal-coupon";
import { mlDaughterIdFromNotes } from "./ml-pack";

/**
 * Busca rápida da Prévia do Mês: ele digita um número (com ou sem #)
 * e abre o Drawer para completar algo rápido, sem ir para Pedidos.
 * Acha por Nº da venda (external_id), Pedido G3 (internal_order_id)
 * e cupom fiscal (NF-e, invoice_number) — exato ou pelo trecho FINAL
 * (ex.: digitar 62521 acha o Pedido G3 62521 ou a venda ...62521).
 * Busca em TODAS as vendas, não só no mês aberto.
 */
export function saleSearchTerm(v: string): string {
  return normalizeSaleNumber(v);
}

/** Só letras/números, maiúsculo: "000.002.925" -> "000002925". */
function normValue(v: string | null | undefined): string {
  return String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Número sem zeros à esquerda: NF-e 000002925 casa com 2925. */
function normNumeric(v: string): string {
  return /^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, "") : v;
}

/** 3 = exato, 2 = trecho final, 0 = não casa. */
function fieldScore(value: string | null | undefined, term: string): number {
  const v = normValue(value);
  if (!v || !term) return 0;
  if (v === term || normNumeric(v) === normNumeric(term)) return 3;
  if (term.length >= 3 && (v.endsWith(term) || normNumeric(v).endsWith(term))) return 2;
  return 0;
}

export function saleSearchScore(row: Order, term: string): number {
  const t = normValue(saleSearchTerm(term));
  if (!t) return 0;
  return Math.max(
    fieldScore(row.external_id, t),
    fieldScore(row.internal_order_id, t),
    fieldScore(row.invoice_number, t),
    fieldScore(fiscalCouponFromNotes(row.notes), t),
    // Alias da venda mãe ML: nº de qualquer filha abre a mãe.
    fieldScore(mlDaughterIdFromNotes(row.notes), t),
  );
}

/**
 * Filtro PostgREST (.or) para trazer os candidatos: trecho em qualquer
 * um dos três números. NF-e/Pedido G3 podem vir com pontuação
 * (000.062.521), então para termo só de dígitos entra também o padrão
 * com % entre os dígitos. O casamento final (exato/final) é conferido
 * em saleSearchScore, então candidato a mais não abre venda errada.
 */
export function saleSearchOrFilter(term: string): string {
  const t = normValue(saleSearchTerm(term));
  const parts = [
    `external_id.ilike.*${t}*`,
    `internal_order_id.ilike.*${t}*`,
    `invoice_number.ilike.*${t}*`,
    `notes.ilike.*cupom-fiscal:${t}*`, // marcador transitório antigo
    `notes.ilike.*ml-filha:${t}*`, // filha da venda mãe ML (alias)
  ];
  if (/^\d{3,}$/.test(t)) {
    const spread = t.split("").join("%");
    parts.push(`invoice_number.ilike.*${spread}*`, `internal_order_id.ilike.*${spread}*`);
  }
  return parts.join(",");
}

/**
 * Das linhas encontradas, escolhe a venda a abrir: só entram vendas
 * com o melhor casamento (exato ganha do trecho final); todos os
 * pacotes da venda entram no Drawer mesmo se só um pacote tem o
 * Pedido G3/NF-e. Mesmo número em vendas distintas: abre a mais
 * recente e conta as distintas para avisar.
 */
export function pickSaleToOpen(
  rows: Order[],
  costs: CostMap,
  term?: string,
): { sale: ConsolidatedSale; distinct: number } | null {
  if (!rows.length) return null;
  let sales = consolidateSales(rows, costs);
  if (term) {
    const scored = sales.map((sale) => ({
      sale,
      score: Math.max(...sale.packages.map((p) => saleSearchScore(p, term))),
    })).filter((s) => s.score > 0);
    if (!scored.length) return null;
    const best = Math.max(...scored.map((s) => s.score));
    sales = scored.filter((s) => s.score === best).map((s) => s.sale);
  }
  const sorted = [...sales].sort((a, b) =>
    String(b.representative.sale_date ?? "").localeCompare(String(a.representative.sale_date ?? "")),
  );
  return { sale: sorted[0]!, distinct: sales.length };
}
