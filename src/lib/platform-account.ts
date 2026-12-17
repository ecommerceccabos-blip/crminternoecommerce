/** Resumo financeiro simplificado do pedido — somente dois blocos:
 *  1) TOTAL LÍQUIDO DA VENDA = Bruto + Bônus - Taxas - Frete - Cupom
 *     (- Estorno e - Frete reverso só quando têm valor: algumas
 *     devoluções têm, não é regra).
 *  2) SOBRA DA VENDA = Total líquido - Custo total G3.
 *  Venda com publicidade deduz ainda a Taxa de publicidade (10% do
 *  bruto), em linha separada dentro da sobra e só aqui dentro do
 *  pedido: dashboard/DRE 2026+ usa o total lançado na aba ADS, sem
 *  misturar nem contar duas vezes. Outras taxas e total do
 *  documento não entram neste resumo. */

export type SaleFinancialSummaryInput = {
  gross?: number | null;
  bonuses?: number | null;
  platformFees?: number | null;
  shippingFees?: number | null;
  coupon?: number | null;
  /** Estorno: só entra no resumo quando tem valor. */
  refunds?: number | null;
  /** Frete reverso (devoluções): só entra quando tem valor. */
  reverseShipping?: number | null;
  packageCosts: (number | null | undefined)[];
  isAdSale?: boolean;
};

export type SaleFinancialSummary = {
  gross: number;
  bonuses: number;
  platformFees: number;
  shippingFees: number;
  coupon: number;
  refunds: number;
  reverseShipping: number;
  /** Bruto + Bônus - Taxas - Frete - Cupom (- Estorno - Frete reverso). */
  netTotal: number;
  /** 10% do bruto, só venda com publicidade e só dentro do pedido. */
  adFee: number;
  /** Soma do Custo G3 de todos os pacotes. */
  g3Total: number;
  /** Pacotes sem Custo G3 conhecido (sobra ainda incompleta). */
  missingPackages: number;
  /** Total líquido - Taxa de publicidade - Custo total G3. */
  remainder: number;
};

const cents = (n: number) => Math.round(n * 100) / 100;
const value = (n?: number | null) => (n != null && Number.isFinite(n) ? cents(n) : 0);

export function saleFinancialSummary(input: SaleFinancialSummaryInput): SaleFinancialSummary {
  const gross = value(input.gross);
  const bonuses = value(input.bonuses);
  const platformFees = value(input.platformFees);
  const shippingFees = value(input.shippingFees);
  const coupon = value(input.coupon);
  const refunds = value(input.refunds);
  const reverseShipping = value(input.reverseShipping);
  const netTotal = cents(gross + bonuses - platformFees - shippingFees - coupon - refunds - reverseShipping);
  const adFee = input.isAdSale ? cents(Math.max(0, gross) * 0.1) : 0;
  const known = input.packageCosts.filter((c): c is number => c != null && Number.isFinite(c));
  const g3Total = cents(known.reduce((sum, c) => sum + c, 0));
  return {
    gross, bonuses, platformFees, shippingFees, coupon, refunds, reverseShipping, netTotal, adFee, g3Total,
    missingPackages: input.packageCosts.length - known.length,
    remainder: cents(netTotal - adFee - g3Total),
  };
}
