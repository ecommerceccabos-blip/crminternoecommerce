/** Conta do pedido sem repetir a soma das taxas em bloco abaixo:
 *  Total a receber da plataforma = Bruto + Bônus - Taxas - Frete
 *  - Cupom - Estorno (devolução total ou parcial) - Frete reverso,
 *  mostrado numa caixa ao lado do campo Frete reverso.
 *  SOBRA DA VENDA = Total da plataforma - Custo total G3 (o que
 *  sobra da plataforma menos o G3; negativa = prejuízo, vermelho).
 *  Publicidade NÃO entra neste resumo nem deduz da sobra — fica só
 *  nos Dados identificados da leitura, como detalhe. Outras taxas
 *  e total do documento também não entram neste resumo. */

export type SaleFinancialSummaryInput = {
  gross?: number | null;
  bonuses?: number | null;
  platformFees?: number | null;
  shippingFees?: number | null;
  coupon?: number | null;
  /** Estorno (devolução total/parcial): desconta do total da plataforma. */
  refunds?: number | null;
  /** Frete reverso (devoluções): desconta do total da plataforma. */
  reverseShipping?: number | null;
  packageCosts: (number | null | undefined)[];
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
  /** Soma do Custo G3 de todos os pacotes. */
  g3Total: number;
  /** Pacotes sem Custo G3 conhecido (sobra ainda incompleta). */
  missingPackages: number;
  /** Total da plataforma - Custo total G3. */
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
  const known = input.packageCosts.filter((c): c is number => c != null && Number.isFinite(c));
  const g3Total = cents(known.reduce((sum, c) => sum + c, 0));
  return {
    gross, bonuses, platformFees, shippingFees, coupon, refunds, reverseShipping, netTotal, g3Total,
    missingPackages: input.packageCosts.length - known.length,
    remainder: cents(netTotal - g3Total),
  };
}
