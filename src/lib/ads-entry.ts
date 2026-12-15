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
