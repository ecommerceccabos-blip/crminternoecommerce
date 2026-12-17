/** Conta da plataforma para conferir antes de finalizar:
 *  bruto - taxas - frete - cupom + bônus - outras taxas
 *  - envio reverso - estorno = total a receber.
 *  O total do documento (quando lido) só confere a conta;
 *  nunca substitui o bruto nem é gravado como valor da venda. */

export type PlatformAccountInput = {
  gross?: number | null;
  platformFees?: number | null;
  shippingFees?: number | null;
  coupon?: number | null;
  bonuses?: number | null;
  otherFees?: number | null;
  reverseShipping?: number | null;
  refunds?: number | null;
  documentTotal?: number | null;
};

export type PlatformAccount = {
  /** Soma de tudo que a plataforma desconta (antes do bônus). */
  totalDiscounts: number;
  /** Descontos menos bônus: quanto saiu do bruto no líquido. */
  netDiscounts: number;
  /** Resultado da conta: total a receber calculado. */
  totalToReceive: number;
  /** Calculado - documento; null sem total do documento. */
  difference: number | null;
  /** true/false quando há total do documento; null sem ele. */
  matchesDocument: boolean | null;
};

const cents = (n: number) => Math.round(n * 100) / 100;
const value = (n?: number | null) => (n != null && Number.isFinite(n) ? n : 0);

export function platformAccount(input: PlatformAccountInput): PlatformAccount {
  const totalDiscounts = cents(
    value(input.platformFees) + value(input.shippingFees) + value(input.coupon)
    + value(input.otherFees) + value(input.reverseShipping) + value(input.refunds),
  );
  const netDiscounts = cents(totalDiscounts - value(input.bonuses));
  const totalToReceive = cents(value(input.gross) - netDiscounts);
  const documentTotal = input.documentTotal != null && Number.isFinite(input.documentTotal)
    ? cents(input.documentTotal)
    : null;
  const difference = documentTotal == null ? null : cents(totalToReceive - documentTotal);
  return {
    totalDiscounts,
    netDiscounts,
    totalToReceive,
    difference,
    matchesDocument: difference == null ? null : Math.abs(difference) <= 0.01,
  };
}
