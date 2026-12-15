/**
 * Anos blindados, em dois níveis:
 *
 * 1. LOCKED_YEARS (2024) — blindagem total: nenhuma venda desses anos
 *    pode ser criada, atualizada, cancelada, apagada ou ter
 *    preço/custo alterado pelo app. 2024 foi fechado pelo usuário
 *    ("não se mexe mais nem altera preços, pois 2025 já está
 *    diferente").
 *
 * 2. EXISTING_LOCKED_YEARS (2025) — vendas já registradas são
 *    imutáveis (não atualizam, não cancelam, não ganham pacote novo,
 *    não editam no Drawer, não apagam no Limpar ano), mas vendas
 *    NOVAS de 2025 ainda entram normalmente, inclusive canceladas.
 *    Pedido do usuário em 2026-12-15: "blinda essas vendas e vamos
 *    para uma outra planilha também 2025" — a outra planilha entra
 *    só com vendas novas. Pré-cadastro manual de 2025 aguardando a
 *    plataforma conta como venda já registrada: a planilha não o
 *    completa, para não furar a trava.
 *
 * Nos dois níveis o CMV usa só o custo gravado na linha (preço de
 * SKU de outro ano nunca muda o resultado) e o recálculo de recompra
 * não escreve nas vendas do ano.
 */
export const LOCKED_YEARS: readonly number[] = [2024];
export const EXISTING_LOCKED_YEARS: readonly number[] = [2025];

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

/** Ano totalmente blindado da data, ou null quando não é um deles. */
export function lockedYearOf(iso: string | null | undefined): number | null {
  const y = saleYear(iso);
  return y != null && LOCKED_YEARS.includes(y) ? y : null;
}

export function isLockedSaleDate(iso: string | null | undefined): boolean {
  return lockedYearOf(iso) != null;
}

/** Ano de vendas existentes blindadas da data, ou null quando não é um deles. */
export function existingLockedYearOf(iso: string | null | undefined): number | null {
  const y = saleYear(iso);
  return y != null && EXISTING_LOCKED_YEARS.includes(y) ? y : null;
}

export function isExistingLockedSaleDate(iso: string | null | undefined): boolean {
  return existingLockedYearOf(iso) != null;
}

/**
 * Ano em que a venda já registrada é imutável (blindagem total ou de
 * existentes), ou null em ano aberto. É o critério do Drawer, do CMV
 * e do recálculo de recompra.
 */
export function immutableSaleYearOf(iso: string | null | undefined): number | null {
  return lockedYearOf(iso) ?? existingLockedYearOf(iso);
}

export function isImmutableSaleDate(iso: string | null | undefined): boolean {
  return immutableSaleYearOf(iso) != null;
}

export function lockedYearReason(year: number): string {
  return `Ano ${year} fechado/blindado — não altera preços nem vendas.`;
}

/** Motivo no relatório de importação para linha de venda já registrada em ano de existentes blindadas. */
export function existingLockedReason(year: number): string {
  return `Venda de ${year} blindada — já registrada, sem alteração`;
}

/** Aviso do Drawer / bloqueio de mover venda aberta para o ano de existentes blindadas. */
export function existingLockedBanner(year: number): string {
  return `${year} blindado — vendas registradas não alteram; só entram vendas novas.`;
}

/** Motivo de bloqueio total para a data, ou null quando criar venda nova nela é permitido. */
export function lockedDateReason(iso: string | null | undefined): string | null {
  const y = lockedYearOf(iso);
  return y == null ? null : lockedYearReason(y);
}
