import { EXISTING_LOCKED_YEARS, LOCKED_TZ, LOCKED_YEARS, lockedYearReason } from "./locked-years";

/**
 * Limpar ano (tela Importar): apagar todos os pedidos de um ano aberto
 * direto pelo app, para subir a planilha de novo do zero. Ano blindado
 * (2024) e ano de vendas existentes blindadas (2025) nunca entram —
 * a limpeza consulta as mesmas listas da blindagem.
 *
 * O ano é o ano da venda em America/Sao_Paulo: o intervalo de
 * sale_date vai de 01/01 00:00 -03 até 01/01 do ano seguinte 00:00
 * -03 (exclusive). Em UTC isso é 03:00Z — o deslocamento é calculado
 * pelo fuso, não chutado, para valer também se o horário de verão
 * voltar um dia.
 */

/** Deslocamento do fuso (ms) no instante dado: local = UTC + offset. */
function tzOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Instante UTC da meia-noite de 01/01 do ano em America/Sao_Paulo. */
function yearStartUtc(year: number): Date {
  const guess = Date.UTC(year, 0, 1, 0, 0, 0);
  // Duas passadas: o offset perto da virada pode diferir do offset no chute.
  let start = guess - tzOffsetMs(new Date(guess), LOCKED_TZ);
  start = guess - tzOffsetMs(new Date(start), LOCKED_TZ);
  return new Date(start);
}

/** Intervalo [início, fim) de sale_date do ano, em ISO UTC para o Supabase. */
export function yearRangeUtc(year: number): { start: string; end: string } {
  return { start: yearStartUtc(year).toISOString(), end: yearStartUtc(year + 1).toISOString() };
}

/** Motivo de bloqueio da limpeza, ou null quando o ano pode ser limpo. */
export function cleanYearBlockReason(year: number): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return "Ano inválido.";
  if (LOCKED_YEARS.includes(year)) return lockedYearReason(year);
  if (EXISTING_LOCKED_YEARS.includes(year)) {
    return `Ano ${year} blindado — vendas registradas não podem ser apagadas; só entram vendas novas.`;
  }
  return null;
}

export function isCleanableYear(year: number): boolean {
  return cleanYearBlockReason(year) === null;
}

/** Anos do seletor: os presentes nos pedidos + 2025/2026 + blindados
 *  (para o aviso aparecer), do mais novo para o mais velho. */
export function cleanYearOptions(presentYears: Iterable<number>): number[] {
  const years = new Set<number>([2025, 2026, ...LOCKED_YEARS, ...EXISTING_LOCKED_YEARS]);
  for (const y of presentYears) if (Number.isInteger(y) && y >= 2000 && y <= 2100) years.add(y);
  return [...years].sort((a, b) => b - a);
}

/** Confirmação forte: só habilita apagar digitando o ano exato. */
export function cleanYearConfirmed(input: string, year: number): boolean {
  return input.trim() === String(year);
}
