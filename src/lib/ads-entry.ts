import { parseMoneyInput } from "./order-edit";

/**
 * Validação do lançamento manual de ADS (aba ADS): mês no formato do
 * input type=month (AAAA-MM) e valor monetário brasileiro
 * ("1.234,56", "R$ 123,45", "123.45"). Antes o parse era
 * Number(valor sem pontos, vírgula->ponto): "R$ 1.234,56" virava NaN
 * e a tela só dizia "Informe o valor", sem explicar; e erro do banco
 * virava "Erro ao salvar" genérico, escondendo o motivo real.
 */
export type AdsEntry = { month: string; amount: number };
export type AdsEntryResult = { ok: true; entry: AdsEntry } | { ok: false; message: string };

export function parseAdsEntry(month: string, amountRaw: string): AdsEntryResult {
  const m = String(month ?? "").trim();
  const match = m.match(/^(\d{4})-(\d{2})$/);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
    return { ok: false, message: "Informe o mês do lançamento (ex.: dezembro de 2026)." };
  }
  const amount = parseMoneyInput(String(amountRaw ?? ""));
  if (amount == null) return { ok: false, message: "Informe o valor do ADS (ex.: 1.234,56)." };
  if (Number.isNaN(amount)) return { ok: false, message: `Valor inválido: "${amountRaw}". Use o formato 1.234,56.` };
  if (amount <= 0) return { ok: false, message: "O valor do ADS precisa ser maior que zero." };
  return { ok: true, entry: { month: `${m}-01`, amount: Math.round(amount * 100) / 100 } };
}

/** Seletores claros de mês/ano (o input type=month ficava preso e o
 * usuário não conseguia alterar a data). */
export const ADS_MONTH_NAMES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
] as const;

export function adsMonthLabel(month: string): string {
  const match = String(month ?? "").match(/^(\d{4})-(\d{2})/);
  if (!match) return month;
  const name = ADS_MONTH_NAMES[Number(match[2]) - 1];
  return name ? `${name} de ${match[1]}` : month;
}

/** Mês/ano atuais em America/Sao_Paulo para o padrão dos seletores. */
export function defaultAdsPeriod(now = new Date()): { month: string; year: string } {
  const ym = now.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
  const [year, month] = ym.split("-");
  return { month, year };
}

/** Anos do seletor: de 2025 até o ano que vem (derivado da data). */
export function adsYearOptions(now = new Date()): string[] {
  const current = Number(defaultAdsPeriod(now).year);
  const years: string[] = [];
  for (let y = 2025; y <= current + 1; y++) years.push(String(y));
  return years;
}

export function buildAdsMonth(year: string, month: string): string {
  return `${year}-${month}`;
}
