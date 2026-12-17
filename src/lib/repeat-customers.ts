/** LGPD: sem número de documento não se recalcula recompra por
 *  pessoa; a marca que vier da planilha (coluna Recompra) fica. */
export type RepeatOrderRow = { id: string; document?: string | null; sale_date: string | null; is_repeat_customer: boolean };
export function planRepeatCustomerUpdates(_orders: RepeatOrderRow[]): { id: string; is_repeat_customer: boolean }[] {
  return [];
}
