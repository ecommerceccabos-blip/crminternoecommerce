/**
 * Anos fechados/blindados: nenhuma venda desses anos pode ser criada,
 * atualizada, cancelada, apagada ou ter preço/custo alterado pelo app.
 * 2024 foi fechado pelo usuário ("não se mexe mais nem altera preços,
 * pois 2025 já está diferente"). Para fechar outro ano depois, basta
 * acrescentar o ano aqui — todos os caminhos de escrita consultam esta
 * lista.
 */
export const LOCKED_YEARS: readonly number[] = [2024];

export const LOCKED_TZ = "America/Sao_Paulo";

/** Ano da venda no fuso America/Sao_Paulo, ou null se a data é inválida/ausente. */
export function saleYear(iso: string | null | undefined): number | null {
  const s = String(iso ?? "").trim();
  if (!s) return null;
  // Data sem hora (AAAA-MM-DD): o ano é o da própria data, sem fuso.
  const dateOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return Number(dateOnly[1]);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    const m = s.match(/^(\d{4})-/);
    return m ? Number(m[1]) : null;
  }
  const year = new Intl.DateTimeFormat("en-CA", { timeZone: LOCKED_TZ, year: "numeric" }).format(d);
  const n = Number(year);
  return Number.isFinite(n) ? n : null;
}

/** Ano blindado da data, ou null quando a venda é de ano aberto. */
export function lockedYearOf(iso: string | null | undefined): number | null {
  const y = saleYear(iso);
  return y != null && LOCKED_YEARS.includes(y) ? y : null;
}

export function isLockedSaleDate(iso: string | null | undefined): boolean {
  return lockedYearOf(iso) != null;
}

export function lockedYearReason(year: number): string {
  return `Ano ${year} fechado/blindado — não altera preços nem vendas.`;
}

/** Motivo de bloqueio para a data, ou null quando o ano está aberto. */
export function lockedDateReason(iso: string | null | undefined): string | null {
  const y = lockedYearOf(iso);
  return y == null ? null : lockedYearReason(y);
}
