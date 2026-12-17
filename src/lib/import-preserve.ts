import { saleYear } from "./locked-years";

/**
 * Padrão 2026/2027+ (pedido do usuário em 2026-12-16): importação de
 * planilha (marketplace ou manual/interna) só INCLUI informação nova.
 * Dado já cadastrado nunca é sobrescrito, alterado ou excluído pela
 * importação: campo já preenchido fica como está; campo vazio/zero
 * pode ser completado. Venda nova entra normal (inclusive cancelada
 * nova). EXCEÇÃO (2026-12-17): cancelamento de venda que já existe a
 * planilha APLICA — cancelada limpa (bruto mantido, estorno = bruto,
 * resto zerado, resultado R$ 0), blindados 2024/2025 intocados.
 * EXCEÇÃO (2026-12-16): DATA E HORA sempre prevalecem da planilha —
 * a importação atualiza sale_date da venda já cadastrada (inclusive
 * pré-cadastro manual) mesmo já preenchida. Data assumida/inválida
 * da planilha não sobrescreve; 2024/2025 blindados não são tocados.
 */
export const PRESERVE_FROM_YEAR = 2026;
export const ALREADY_REGISTERED_REASON = "já cadastrada — importação não altera";

export function isPreserveYear(...dates: (string | null | undefined)[]): boolean {
  return dates.some((d) => {
    const y = saleYear(d);
    return y != null && y >= PRESERVE_FROM_YEAR;
  });
}

/** Vazio para fins de completar: null/undefined, texto em branco,
 *  número 0 e false (flag desligada pode ser ligada pela planilha,
 *  nunca desligada). */
export function isEmptyValue(v: unknown): boolean {
  if (v == null || v === false) return true;
  if (typeof v === "string") return v.trim() === "";
  if (typeof v === "number") return v === 0 || Number.isNaN(v);
  return false;
}

/**
 * Monta o update parcial só com os campos que estão vazios no
 * cadastro e preenchidos na linha importada. Retorna também os
 * rótulos do que foi completado, para o relatório.
 */
export function fillOnlyEmpty(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  fields: readonly (readonly [field: string, label: string])[],
): { patch: Record<string, unknown>; filled: string[] } {
  const patch: Record<string, unknown> = {};
  const filled: string[] = [];
  for (const [field, label] of fields) {
    const next = incoming[field];
    if (next === undefined || isEmptyValue(next)) continue;
    if (!isEmptyValue(existing[field])) continue;
    patch[field] = next;
    filled.push(label);
  }
  return { patch, filled };
}

/** Data/hora real da planilha (não assumida) que difere da cadastrada:
 *  retorna a data da planilha para gravar; senão null. Compara o
 *  instante, não o texto (fuso/formato diferente, mesmo momento, não
 *  gera update). */
export function sheetDateOverride(
  existingDate: string | null | undefined,
  incomingDate: string | null | undefined,
  incomingAssumed?: string | null,
): string | null {
  if (!incomingDate || incomingAssumed) return null;
  if (!existingDate) return incomingDate;
  const a = Date.parse(existingDate);
  const b = Date.parse(incomingDate);
  if (!Number.isNaN(a) && !Number.isNaN(b)) return a === b ? null : incomingDate;
  return existingDate === incomingDate ? null : incomingDate;
}
