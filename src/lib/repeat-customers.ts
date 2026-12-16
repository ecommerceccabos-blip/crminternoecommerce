import { isImmutableSaleDate } from "./locked-years";

export type RepeatOrderRow = {
  id: string;
  channel: string;
  external_id: string;
  document: string | null;
  sale_date: string;
  is_repeat_customer: boolean;
};

/**
 * Recalcula a flag de recompra sem tocar em anos blindados.
 *
 * Substitui a RPC `recompute_repeat_customers()` do banco, que atualiza
 * a tabela inteira — inclusive vendas de 2024, ano fechado, e de 2025,
 * cujas vendas registradas são imutáveis. Aqui a primeira venda de
 * cada documento é calculada com TODAS as vendas (2024/2025 contam
 * como referência: quem comprou neles e voltou em 2026 é recompra),
 * mas só linhas de anos abertos entram na lista de updates.
 */
export function planRepeatCustomerUpdates(orders: RepeatOrderRow[]): { id: string; is_repeat_customer: boolean }[] {
  const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  const firstSaleByDoc = new Map<string, { key: string; saleDate: string }>();
  for (const o of orders) {
    const doc = digits(o.document);
    if (!doc) continue;
    const key = `${o.channel}|${o.external_id}`;
    const prev = firstSaleByDoc.get(doc);
    if (!prev || o.sale_date < prev.saleDate || (o.sale_date === prev.saleDate && key < prev.key)) {
      firstSaleByDoc.set(doc, { key, saleDate: o.sale_date });
    }
  }
  const updates: { id: string; is_repeat_customer: boolean }[] = [];
  for (const o of orders) {
    if (isImmutableSaleDate(o.sale_date)) continue; // venda blindada: nunca escreve
    const doc = digits(o.document);
    const first = doc ? firstSaleByDoc.get(doc) : undefined;
    const isRepeat = !!first && first.key !== `${o.channel}|${o.external_id}`;
    // Padrão 2026/2027+: importação não altera dado cadastrado —
    // a flag derivada só é ligada (informação nova), nunca desligada.
    if (isRepeat && !o.is_repeat_customer) updates.push({ id: o.id, is_repeat_customer: true });
  }
  return updates;
}
