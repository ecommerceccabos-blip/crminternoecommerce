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

export type SaleProfit = {
  /** Soma do Custo G3 de todos os pacotes. */
  g3Total: number;
  /** Total a receber da plataforma - Custo G3 total. */
  profit: number;
  /** Pacotes sem Custo G3 conhecido (conta ainda incompleta). */
  missingPackages: number;
};

/** Gordura/prejuízo da venda no Novo Pedido: total a receber da
 *  plataforma menos o Custo G3 total dos pacotes. Pacote sem
 *  custo conhecido entra como faltante (não inventa zero). */
export function saleProfit(totalToReceive: number, packageCosts: (number | null | undefined)[]): SaleProfit {
  const known = packageCosts.filter((c): c is number => c != null && Number.isFinite(c));
  const g3Total = cents(known.reduce((sum, c) => sum + c, 0));
  return {
    g3Total,
    profit: cents(totalToReceive - g3Total),
    missingPackages: packageCosts.length - known.length,
  };
}

export type MlSaleSummary = SaleProfit & { adFee: number; remainder: number };
/** Quadro TOTAL DA VENDA – MERCADO LIVRE (só dentro do pedido):
 *  sobra = total ML após descontos - Taxa de publicidade (10% do
 *  bruto, só venda com publicidade) - Total G3. Os 10% são só
 *  desta conferência do pedido: dashboard/DRE 2026+ usa o total
 *  lançado na aba ADS, sem misturar nem contar duas vezes. */
export function mlSaleSummary(gross: number, totalMl: number, packageCosts: (number|null|undefined)[], isAdSale?: boolean): MlSaleSummary {
  const base = saleProfit(totalMl, packageCosts);
  const adFee = isAdSale ? cents(Math.max(0, gross) * 0.1) : 0;
  return { ...base, adFee, remainder: cents(totalMl - adFee - base.g3Total) };
}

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
