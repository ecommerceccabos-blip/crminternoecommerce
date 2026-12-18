import * as XLSX from "xlsx";
import { cancelledCleanFields, cleanCancelledRow, dedupeOrderWrites, docType, fmtBRL, orderKeyWithVolume, saleIdentitySegment, type OrderInput } from "./finance";
import { existingLockedReason, existingLockedYearOf, isLockedSaleDate, lockedYearOf, lockedYearReason } from "./locked-years";
import { ALREADY_REGISTERED_REASON, appendNotes, estadoNote, fillOnlyEmpty, isPreserveYear, mergeNotes, sheetDateOverride } from "./import-preserve";
import { mlDaughterIdFromNotes, mlDaughterMarker } from "./ml-pack";

const CANCEL_RE = /cancelad|reembols|devolvid|devolu[cç][aã]o (conclu|finaliz|aprovad)|devolução$/i;

const UF_BY_NAME: Record<string, string> = {
  acre: "AC", alagoas: "AL", amapa: "AP", amazonas: "AM", bahia: "BA", ceara: "CE", "distrito federal": "DF",
  "espirito santo": "ES", goias: "GO", maranhao: "MA", "mato grosso": "MT", "mato grosso do sul": "MS",
  "minas gerais": "MG", para: "PA", paraiba: "PB", parana: "PR", pernambuco: "PE", piaui: "PI",
  "rio de janeiro": "RJ", "rio grande do norte": "RN", "rio grande do sul": "RS", rondonia: "RO",
  roraima: "RR", "santa catarina": "SC", "sao paulo": "SP", sergipe: "SE", tocantins: "TO",
};
export function toUF(s: string) {
  const t = String(s ?? "").trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return UF_BY_NAME[t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()] ?? t;
}

export function num(v: unknown): number {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  if (v == null) return 0;
  let s = String(v).trim().replace(/[R$\s]/g, "");
  if (!s) return 0;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = parseFloat(s);
  return isFinite(n) ? n : 0;
}
const str = (v: unknown) => (v == null ? "" : String(v).trim());
const abs = (v: unknown) => Math.abs(num(v));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Custo de envio do vendedor na planilha do Mercado Livre.
 *  A planilha traz duas colunas: "Receita por envio (BRL)" é o extra que
 *  o CLIENTE paga pelo frete (positivo) e "Tarifas de envio (BRL)" é o
 *  frete real cobrado (negativo). O custo que o vendedor paga é
 *  -(receita + tarifas) — ex.: receita 15,99 e tarifas -34,75 dão custo
 *  18,76. Cliente que não paga nada: receita 0/vazia e tarifas com o
 *  valor real pago, e a mesma fórmula dá o custo certo.
 *  Se o cliente pagou mais que o frete (receita + tarifas > 0), o custo
 *  é 0 e o excedente é receita do vendedor: vai para bonuses. A receita
 *  que só abate o frete NÃO entra em bonuses (sem dupla contagem). */
export function mercadoLivreShipping(receitaPorEnvio: unknown, tarifasDeEnvio: unknown): { shipping_fees: number; shipping_excess: number } {
  const net = round2(num(receitaPorEnvio) + num(tarifasDeEnvio));
  return { shipping_fees: net < 0 ? -net : 0, shipping_excess: net > 0 ? net : 0 };
}

/** Na planilha nova do ML o usuário grava a METRAGEM no "Título do
 *  anúncio" (só o número: 5, 10, 20, 25, 30, 50, 100…), e a metragem
 *  é POR UNIDADE — "Unidades" é a quantidade. Evidência no
 *  VENDEAS_DEZ.xlsx: com Unidades > 1 o título continua no comprimento
 *  padrão do rolo (ex.: 50 m × 5 unid.) e o preço por metro só fecha
 *  com o de vendas de 1 unidade do mesmo SKU multiplicando pelas
 *  unidades. Logo LANCE (total_meters) = título × unidades.
 *  Título puramente numérico (aceita vírgula decimal) não é título de
 *  produto: vira LANCE e o título fica vazio, para não poluir
 *  Pedidos com "50" como nome do produto. Título 0 = sem metragem
 *  (ex.: disjuntor), sem LANCE inventado. Título texto normal
 *  continua título, sem LANCE. */
export function mercadoLivreTitleMeters(title: unknown, units: unknown): { title: string; total_meters?: number } {
  const t = str(title);
  if (!/^\d+(?:[.,]\d+)?$/.test(t)) return { title: t };
  const metersPerUnit = num(t);
  if (metersPerUnit <= 0) return { title: "" };
  const quantity = num(units) || 1;
  return { title: "", total_meters: round2(metersPerUnit * quantity) };
}

export function isCancelledStatus(...texts: string[]) {
  return texts.some((t) => CANCEL_RE.test(t));
}

const PT_MONTHS: Record<string, string> = {
  janeiro: "01", fevereiro: "02", marco: "03", março: "03", abril: "04", maio: "05", junho: "06",
  julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12",
};

const MON3: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };

export function isLeapYear(y: number): boolean {
  return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
}

export function daysInMonth(year: number, month: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

const PT_MONTH_NAME: Record<string, number> = {
  janeiro: 1, jan: 1, fevereiro: 2, fev: 2, marco: 3, mar: 3, abril: 4, abr: 4,
  maio: 5, mai: 5, junho: 6, jun: 6, julho: 7, jul: 7, agosto: 8, ago: 8,
  setembro: 9, set: 9, outubro: 10, out: 10, novembro: 11, nov: 11, dezembro: 12, dez: 12,
};

/** Mês por número (1–12), nome completo ou abreviado em português. Retorna null se inválido. */
export function parseMonth(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    const n = Math.trunc(v);
    return n >= 1 && n <= 12 ? n : null;
  }
  const s = String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/[.]+$/, "");
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n <= 12 ? n : null;
  }
  return PT_MONTH_NAME[s] ?? null;
}

export type ParsedHour = { hour: number; minute: number };

/**
 * Hora em todas as formas que a planilha pode trazer. Aceita:
 * "20:58", "20:58:00", "20h58", "20h58min", "20h", "20", "2058", "20.58",
 * "20,58", "8:58 PM", "20:58 hs", número inteiro 20 (= 20:00), número 2058
 * (= 20:58) e fração de dia do Excel entre 0 e 1 (ex.: 0,87 ≈ 20:52).
 * Retorna null quando não há hora (vazio) ou o valor é inválido.
 * Sem hora, quem chama assume 00:00 e registra isso.
 */
export function parseHour(v: unknown): ParsedHour | null {
  if (v == null) return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    // Fração de dia do Excel: 0 < v < 1, ou a parte fracionária de um serial data+hora.
    if (v > 0 && v < 1) {
      const total = Math.floor(v * 24 * 60);
      return { hour: Math.floor(total / 60), minute: total % 60 };
    }
    if (!Number.isInteger(v)) {
      const frac = v - Math.floor(v);
      if (frac <= 0) return null;
      const total = Math.floor(frac * 24 * 60);
      return { hour: Math.floor(total / 60), minute: total % 60 };
    }
    if (v >= 0 && v <= 23) return { hour: v, minute: 0 };
    if (v >= 100 && v <= 2359) {
      const hh = Math.floor(v / 100), mm = v % 100;
      return mm <= 59 ? { hour: hh, minute: mm } : null;
    }
    return null;
  }
  let s = String(v).trim().toLowerCase();
  if (!s) return null;
  // Fração de dia do Excel escrita como texto: "0,87" / "0.87".
  if (/^0[.,]\d+$/.test(s)) {
    const total = Math.floor(Number(s.replace(",", ".")) * 24 * 60);
    return { hour: Math.floor(total / 60), minute: total % 60 };
  }
  // "8:58 PM" / "8 PM" / "8h58 pm"
  const ampm = s.match(/^(\d{1,2})(?:[:h.,](\d{1,2}))?\s*(am|pm)\b/);
  if (ampm) {
    let hh = Number(ampm[1]);
    const mm = ampm[2] ? Number(ampm[2]) : 0;
    if (hh < 1 || hh > 12 || mm > 59) return null;
    if (ampm[3] === "pm" && hh !== 12) hh += 12;
    if (ampm[3] === "am" && hh === 12) hh = 0;
    return { hour: hh, minute: mm };
  }
  // Remove marcadores finais: "hs", "hrs", "horas", "min", "h" — e ponto
  // final solto ("20h43.", "20:43h"). Sem isso, horas escritas como
  // "20h43" ou "20.43" com um ponto no fim caíam em "Hora inválida".
  s = s.replace(/\s*(hs|hrs|horas?|minutos?|min|h)\.?\s*$/g, "").trim();
  s = s.replace(/[.\s]+$/, "").trim();
  // "20:58" / "20:58:00"
  let m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    const hh = Number(m[1]), mm = Number(m[2]);
    return hh <= 23 && mm <= 59 ? { hour: hh, minute: mm } : null;
  }
  // "20h58", "20h58min", "20 h 58", "20h"
  m = s.match(/^(\d{1,2})\s*h\s*(\d{1,2})?$/);
  if (m) {
    const hh = Number(m[1]), mm = m[2] ? Number(m[2]) : 0;
    return hh <= 23 && mm <= 59 ? { hour: hh, minute: mm } : null;
  }
  // "20.58" / "20,58" (separador decimal usado como ":")
  m = s.match(/^(\d{1,2})[.,](\d{2})$/);
  if (m) {
    const hh = Number(m[1]), mm = Number(m[2]);
    return hh <= 23 && mm <= 59 ? { hour: hh, minute: mm } : null;
  }
  // "2058" (HHMM, 4 dígitos) ou "958" (HMM, 3 dígitos)
  m = s.match(/^(\d{2})(\d{2})$/);
  if (m) {
    const hh = Number(m[1]), mm = Number(m[2]);
    return hh <= 23 && mm <= 59 ? { hour: hh, minute: mm } : null;
  }
  m = s.match(/^(\d)(\d{2})$/);
  if (m) {
    const hh = Number(m[1]), mm = Number(m[2]);
    return mm <= 59 ? { hour: hh, minute: mm } : null;
  }
  // "20" (só a hora)
  m = s.match(/^(\d{1,2})$/);
  if (m) {
    const hh = Number(m[1]);
    return hh <= 23 ? { hour: hh, minute: 0 } : null;
  }
  return null;
}

export type DatePartsResult =
  | { ok: true; iso: string; hourAssumedMidnight: boolean }
  | { ok: false; error: string };

/**
 * Monta a data exata a partir das colunas separadas Dia, Mês, Ano e Hora.
 * A data é construída matematicamente como AAAA-MM-DDTHH:MM:00-03:00,
 * sem relógio do servidor e sem inventar ano.
 * - Dia: 1–31, validado contra o mês/ano (30/02 é rejeitado; 29/02 só vale
 *   em ano bissexto).
 * - Mês: número 1–12, nome completo ou abreviado em português.
 * - Ano: obrigatório, com 4 dígitos. Sem ano, a linha é rejeitada — nunca
 *   se usa o ano atual nem a data do servidor.
 * - Hora: qualquer forma aceita por parseHour; ausente, assume 00:00 e
 *   registra isso em `hourAssumedMidnight`. Serial inteiro de data do
 *   Excel caído na coluna Hora (ex.: 45841, sempre > 2359) também é
 *   tratado como hora ausente: a data vale pelas colunas Dia/Mês/Ano e
 *   a hora assumida é 00:00 — a venda não é rejeitada só por isso.
 */
export function buildDateFromParts(day: unknown, month: unknown, year: unknown, hour?: unknown): DatePartsResult {
  const d = typeof day === "number"
    ? Math.trunc(day)
    : /^\d{1,2}$/.test(String(day ?? "").trim()) ? Number(String(day).trim()) : NaN;
  if (!Number.isFinite(d) || d < 1 || d > 31) return { ok: false, error: `Dia inválido: ${String(day ?? "")}` };
  const mo = parseMonth(month);
  if (mo == null) return { ok: false, error: `Mês inválido: ${String(month ?? "")}` };
  const yRaw = String(year ?? "").trim();
  if (!/^\d{4}$/.test(yRaw)) return { ok: false, error: "Ano ausente ou inválido — a coluna Ano é obrigatória (4 dígitos)" };
  const y = Number(yRaw);
  if (y < 1900 || y > 2100) return { ok: false, error: `Ano fora do intervalo: ${yRaw}` };
  if (d > daysInMonth(y, mo)) return { ok: false, error: `Data inválida: ${d}/${mo}/${y} não existe` };
  const hourEmpty = hour === undefined || hour === null || (typeof hour === "string" && hour.trim() === "");
  // Serial inteiro de data do Excel na coluna Hora (45841, 45937…):
  // não é hora nenhuma — é a data da linha separadora/venda sem hora.
  // Vale Dia/Mês/Ano das colunas e assume 00:00, como hora ausente.
  const hourSerial = typeof hour === "number"
    ? hour
    : typeof hour === "string" && /^\d+$/.test(hour.trim()) ? Number(hour.trim()) : NaN;
  const hourIsDateSerial = Number.isInteger(hourSerial) && hourSerial > 2359;
  if (hourEmpty || hourIsDateSerial) return { ok: true, iso: `${y}-${p(mo)}-${p(d)}T00:00:00-03:00`, hourAssumedMidnight: true };
  const parsed = parseHour(hour);
  if (!parsed) return { ok: false, error: `Hora inválida: ${String(hour)}` };
  return { ok: true, iso: `${y}-${p(mo)}-${p(d)}T${p(parsed.hour)}:${p(parsed.minute)}:00-03:00`, hourAssumedMidnight: false };
}

const p = (n: number) => String(n).padStart(2, "0");

/** Ano de 2 dígitos (dd/mm/aa): 00–49 = 2000–2049, 50–99 = 1950–1999. */
function expandYear(y: number): number {
  return y < 100 ? (y <= 49 ? 2000 + y : 1900 + y) : y;
}

/** ISO só quando dia/mês/ano existem de verdade e a hora é válida. */
function validIso(year: number, month: number, day: number, hour = 0, minute = 0): string | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return null;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${year}-${p(month)}-${p(day)}T${p(hour)}:${p(minute)}:00-03:00`;
}

/**
 * Datas com mês por nome, com ou sem dia da semana e hora:
 * "sábado, 20 de janeiro de 2024", "30 jan 2024 20h58.", "12 de novembro de 2026 10:59 hs."
 * O dia da semana é ignorado (recalculado pela data). Ano ausente retorna
 * null — nunca usa o ano atual nem a data do servidor. Ano de 2 dígitos
 * segue a regra de expandYear (24 = 2024). Dia inexistente (30/02) e
 * hora inválida também retornam null, sem "corrigir" para outro dia.
 */
export function parsePtDate(v: unknown, year?: unknown): string | null {
  const s = String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const m = s.match(/(\d{1,2})\s*(?:de\s+)?([a-z]{3})[a-z]*\.?(?:[\s,/-]*(?:de\s+(\d{4}|\d{2})|(\d{4})))?(?:\D+?(\d{1,2})\s*[:h]\s*(\d{2})?)?/);
  const mon = m ? MON3[m[2]!] : undefined;
  if (!m || !mon) return null;
  const yText = m[3] || m[4] || String(year ?? "").match(/\d{4}/)?.[0];
  if (!yText) return null;
  return validIso(expandYear(Number(yText)), mon, Number(m[1]), Number(m[5] ?? 0), Number(m[6] ?? 0));
}

/**
 * Lê a data de uma venda. Formatos aceitos, sempre com ano explícito:
 * - serial do Excel (número; a fração é a hora) e objeto Date válido;
 * - ISO "2026-11-08", "2026-11-08 10:22", "2026-11-08T10:22:00-03:00";
 * - brasileiro "08/11/2026 10:22", "08-11-2026", "08.11.2026" e com ano
 *   de 2 dígitos "08/11/24" (= 2024; ver expandYear);
 * - mês por nome via parsePtDate ("12 de novembro de 2026 10:59 hs.").
 * Data ausente, sem ano, inexistente (30/02) ou em formato não
 * reconhecido retorna null. NUNCA devolve a data de hoje/servidor:
 * quem chama rejeita a linha com o motivo de `dateRejectionReason`.
 */
export function parseDate(v: unknown): string | null {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return validIso(v.getFullYear(), v.getMonth() + 1, v.getDate(), v.getHours(), v.getMinutes());
  }
  if (typeof v === "number") {
    // Serial do Excel: precisa ser uma data de verdade (>= 1 dia inteiro).
    // Fração sozinha é só hora, sem dia/mês/ano — rejeita.
    if (!Number.isFinite(v) || v < 1) return null;
    try {
      const d = XLSX.SSF.parse_date_code(v);
      if (!d) return null;
      return validIso(d.y, d.m, d.d, d.H, d.M);
    } catch {
      return null;
    }
  }
  const s = str(v);
  if (!s) return null;
  const pt = parsePtDate(s);
  if (pt) return pt;
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?/);
  if (m) return validIso(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  m = s.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:\s+(?:às\s+)?(\d{1,2})[:h](\d{2})?)?/i);
  if (m) return validIso(expandYear(Number(m[3])), Number(m[2]), Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  m = s.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return validIso(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  return null;
}

/** Motivo claro, em português, para a linha rejeitada por data. */
export function dateRejectionReason(v: unknown): string {
  const shown = v instanceof Date ? v.toString() : str(v);
  if (!shown) return "Data da venda ausente — linha rejeitada; nenhuma data foi inventada.";
  const hasYear = /(?:19|20)\d{2}/.test(shown) || /\d{1,2}[/.-]\d{1,2}[/.-]\d{2}\b/.test(shown) ||
    /(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?[\s,/-]*(?:de\s+)?\d{2}\b/i.test(shown) ||
    (typeof v === "number" && v >= 1);
  if (!hasYear) return `Data sem ano: "${shown}" — linha rejeitada; o ano é obrigatório e não foi assumido o ano atual.`;
  return `Data inválida ou em formato não reconhecido: "${shown}" — linha rejeitada; nenhuma data foi inventada.`;
}


/** Ano predominante das datas válidas da própria planilha (moda). */
export function predominantYear(isos: (string | null | undefined)[]): number | null {
  const counts = new Map<number, number>();
  for (const iso of isos) {
    const y = Number(String(iso ?? "").slice(0, 4));
    if (y >= 1900 && y <= 2100) counts.set(y, (counts.get(y) ?? 0) + 1);
  }
  let best: number | null = null, bestCount = 0;
  for (const [y, n] of counts) if (n > bestCount) { best = y; bestCount = n; }
  return best;
}

export function currentYearSaoPaulo(now = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(now));
}

/** Dia/mês/hora aproveitáveis de uma data sem ano ou inválida. */
export function extractDayMonth(raw: unknown): { day: number; month: number; hour: number; minute: number } | null {
  const s = String(raw ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  let day = 0, month = 0;
  let m = s.match(/(\d{1,2})\s*(?:de\s+)?(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*/);
  if (m) { day = Number(m[1]); month = MON3[m[2]!] ?? 0; }
  else if ((m = s.match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?/))) { day = Number(m[1]); month = Number(m[2]); }
  else if ((m = s.match(/\d{4}-(\d{1,2})-(\d{1,2})/))) { month = Number(m[1]); day = Number(m[2]); }
  if (!day || !month || month > 12) return null;
  const time = s.match(/(\d{1,2})[:h](\d{2})/);
  const hour = time ? Number(time[1]) : 0, minute = time ? Number(time[2]) : 0;
  return { day, month, hour: hour <= 23 ? hour : 0, minute: minute <= 59 ? minute : 0 };
}

/**
 * Data assumida para venda com nº mas sem data válida/sem ano (regra do
 * usuário: só o nº da venda é obrigatório, o resto sobe igual). Usa o ano
 * predominante da planilha; dia/mês aproveitáveis são mantidos, senão
 * 01/01 00:00 -03:00. A nota marca a linha no relatório para revisão.
 */
export function assumedSaleDate(raw: unknown, year: number): { iso: string; note: string } {
  const dm = extractDayMonth(raw);
  const iso = (dm && validIso(year, dm.month, dm.day, dm.hour, dm.minute)) || `${year}-01-01T00:00:00-03:00`;
  return { iso, note: `Data assumida do ano da planilha (${year}) — revisar` };
}

/** Normaliza cabeçalho p/ reconhecer variantes da plataforma sem o
 *  usuário mexer na planilha: sem acento, sem pontuação, espaços únicos.
 *  "N.º de venda", "Nº de venda" e "Numero de venda" viram a mesma chave. */
export function normalizeHeader(v: unknown): string {
  return str(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function indexer(header: unknown[]) {
  const h = header.map(normalizeHeader);
  return (name: string | string[], which: "first" | "last" = "first", prefix = false) => {
    const names = (Array.isArray(name) ? name : [name]).map(normalizeHeader);
    const match = (x: string) => names.some((n) => (prefix ? x.startsWith(n) : x === n));
    if (which === "first") return h.findIndex(match);
    const rev = [...h].reverse().findIndex(match);
    return rev < 0 ? -1 : h.length - 1 - rev;
  };
}
const at = (row: unknown[], i: number) => (i >= 0 && i < row.length ? row[i] : undefined);

function sheetRows(buf: ArrayBuffer, name: string): unknown[][] {
  const wb = XLSX.read(buf, { type: "array" });
  // Aba oculta nunca é lida: prefere a aba nomeada visível, senão a
  // primeira visível; só cai para oculta se não houver nenhuma visível.
  const hidden = (n: string) => {
    const i = wb.SheetNames.indexOf(n);
    return Boolean(wb.Workbook?.Sheets?.[i]?.Hidden);
  };
  const sheetName =
    wb.SheetNames.find((n) => n.toLowerCase() === name.toLowerCase() && !hidden(n)) ??
    wb.SheetNames.find((n) => !hidden(n)) ??
    wb.SheetNames.find((n) => n.toLowerCase() === name.toLowerCase()) ??
    wb.SheetNames[0] ?? "";
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
}

/** Linha de plataforma rejeitada por data: não entra na importação e
 *  aparece no relatório com o motivo, em vez de ganhar a data de hoje. */
export type RejectedPlatformRow = {
  external_id: string; channel: string; sku: string; title: string;
  buyer_name: string; gross: number; status: string; reason: string;
};

/** Preenche data assumida (ano predominante) nas linhas sem data válida. */
function fillAssumedDates(out: PlatformOrderInput[], pending: { row: PlatformOrderInput; raw: unknown }[]) {
  if (!pending.length) return;
  const year = predominantYear(out.map((r) => r.sale_date)) ?? currentYearSaoPaulo();
  for (const { row, raw } of pending) {
    const assumed = assumedSaleDate(raw, year);
    row.sale_date = assumed.iso;
    row.date_assumed_note = assumed.note;
  }
}

export type PlatformOrderInput = OrderInput & { date_assumed_note?: string };

const ML_ID_HEADERS = ["N.º de venda", "Nº de venda", "Número de venda", "N.º da venda", "ID da venda", "Pedido"];

export function parseMercadoLivreRowsDetailed(rows: unknown[][]): { rows: PlatformOrderInput[]; rejected: RejectedPlatformRow[] } {
  // Cabeçalho pode vir na 1ª linha (export novo, dez/2025) ou depois do
  // preâmbulo (export antigo); o nº da venda pode não ser a 1ª coluna.
  const idKeys = ML_ID_HEADERS.map(normalizeHeader);
  const headerIdx = rows.findIndex((r) => r.some((cell) => idKeys.includes(normalizeHeader(cell))));
  const hi = headerIdx >= 0 ? headerIdx : 5;
  const ix = indexer(rows[hi] ?? []);
  const c = {
    id: ix(ML_ID_HEADERS), date: ix(["Data de venda", "Data da venda"]),
    state: ix(["Estado", "Status"]), desc: ix("Descrição do status"),
    units: ix(["Unidades", "Quantidade"]),
    gross: ix(["Receita por produtos (BRL)", "Receita por produto (BRL)"]),
    fee: ix(["Tarifa de venda e impostos (BRL)", "Tarifas de venda e impostos (BRL)", "Tarifa de venda (BRL)"]),
    ship: ix(["Tarifas de envio (BRL)", "Tarifa de envio (BRL)"]), shipRevenue: ix("Receita por envio (BRL)"),
    // Acréscimo pago pelo comprador e a taxa de parcelamento equivalente
    // se anulam no Total do ML; entram como bônus/outras taxas p/ fechar.
    surcharge: ix("Receita por acréscimo no preço", "first", true),
    installmentFee: ix("Taxa de parcelamento", "first", true),
    diff: ix("Custo por diferenças nas medidas", "first", true),
    bonus: ix(["Descontos e bônus", "Bônus"]), cancel: ix(["Cancelamentos e reembolsos (BRL)", "Cancelamentos e reembolsos"]),
    // Cupom pode vir em coluna própria (formato 2026) ou escondido na
    // aritmética do "Total (BRL)" (export novo dez/2025, sem coluna).
    coupon: ix(["Cupom de desconto (BRL)", "Cupom de desconto", "Desconto por cupom (BRL)", "Desconto por cupom", "Cupons de desconto (BRL)", "Cupons de desconto", "Cupom (BRL)", "Cupom"]),
    total: ix(["Total (BRL)", "Total a receber (BRL)", "Total"]),
    ads: ix(["Venda por publicidade", "Publicidade"]),
    sku: ix("SKU"), title: ix(["Título do anúncio", "Título", "Produto"]),
    pack: ix(["Pacote de diversos produtos", "Pacote de vários produtos", "Pacote de varios produtos"]),
    unitPrice: ix(["Preço unitário de venda do anúncio (BRL)", "Preço unitário de venda do anúncio"], "first", true),
    warehouse: ix(["Depósito", "Deposito", "Estoque", "Origem do estoque"]),
    buyer: ix(["Comprador", "Dados pessoais ou da empresa"]), cpf: ix(["CPF", "CNPJ"]),
    doc: ix("Tipo e número do documento"), city: ix("Cidade"), uf: ix("Estado", "last"), cep: ix("CEP"),
  };
  const out: PlatformOrderInput[] = [];
  const rejected: RejectedPlatformRow[] = [];
  const pendingDate: { row: PlatformOrderInput; raw: unknown }[] = [];
  // Índice de volume: vendas com vários pacotes do mesmo SKU geram
  // chaves distintas (vol1, vol2, …) na ordem das linhas — sem isso,
  // planSync faria dedup por order_key e descartaria os demais pacotes.
  const volCounts = new Map<string, number>();
  // Venda mãe ML (pacote de diversos produtos): a linha da mãe traz
  // Estado "Pacote de N produtos", os valores da venda inteira e
  // SKU/título vazios; logo abaixo vêm as N filhas, cada uma com nº
  // próprio, "Pacote de diversos produtos = Sim", SKU/título/
  // unidades e dinheiro zerado. A mãe concentra as filhas: cada
  // filha vira um pacote da venda mãe (external_id da mãe), os
  // valores da mãe entram uma vez só (1º pacote) e o nº da filha
  // fica em notes como alias de busca. Identificação segura: mãe
  // sem SKU, filhas Sim/zeradas coladas abaixo e soma preço
  // unitário × unidades = bruto da mãe; fora disso, linhas normais.
  type MlRow = { r: unknown[]; daughterId?: string };
  const dataRows = rows.slice(hi + 1);
  const expanded: MlRow[] = [];
  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i]!;
    const motherId = str(at(r, c.id)).replace(/\D/g, "");
    const packMatch = str(at(r, c.state)).match(/^pacote de (\d+) produtos?$/i);
    const n = packMatch ? Number(packMatch[1]) : 0;
    const kids = n >= 1 ? dataRows.slice(i + 1, i + 1 + n) : [];
    const motherGross = num(at(r, c.gross));
    const kidMoneyZero = (k: unknown[]) =>
      [c.gross, c.fee, c.ship, c.shipRevenue, c.bonus, c.cancel, c.total].every((col) => num(at(k, col)) === 0);
    const unitSum = kids.reduce((sum, k) => sum + num(at(k, c.unitPrice)) * (num(at(k, c.units)) || 1), 0);
    const motherDate = parseDate(at(r, c.date));
    const kidsOk = n >= 1 && kids.length === n && motherId && !str(at(r, c.sku)) &&
      kids.every((k) => {
        const kidId = str(at(k, c.id)).replace(/\D/g, "");
        const kidDate = parseDate(at(k, c.date));
        const closeDate = !motherDate || !kidDate ||
          Math.abs(Date.parse(kidDate) - Date.parse(motherDate)) <= 24 * 60 * 60 * 1000;
        return kidId && kidId !== motherId && /^sim$/i.test(str(at(k, c.pack))) &&
          kidMoneyZero(k) && closeDate;
      }) &&
      (c.unitPrice < 0 || unitSum === 0 || Math.abs(unitSum - motherGross) <= 0.02);
    if (!kidsOk) { expanded.push({ r }); continue; }
    const kidCancelled = kids.map((k) => isCancelledStatus(str(at(k, c.state)), str(at(k, c.desc))));
    const allCancelled = kidCancelled.every(Boolean);
    const activeKid = kids.find((_, j) => !kidCancelled[j]) ?? kids[0]!;
    kids.forEach((k, j) => {
      const synth = [...r];
      const set = (col: number, v: unknown) => { if (col >= 0) synth[col] = v; };
      // Status: todas canceladas = mãe cancelada limpa; parcial não
      // cancela a mãe (valores da mãe já trazem o estorno parcial).
      const statusKid = allCancelled ? k : activeKid;
      set(c.state, at(statusKid, c.state));
      set(c.desc, at(statusKid, c.desc));
      set(c.units, at(k, c.units));
      set(c.sku, at(k, c.sku));
      set(c.title, at(k, c.title));
      if (str(at(k, c.ads))) set(c.ads, at(k, c.ads));
      if (j > 0) {
        // Dinheiro da mãe uma vez só, no 1º pacote.
        for (const col of [c.gross, c.fee, c.ship, c.shipRevenue, c.surcharge,
          c.installmentFee, c.diff, c.bonus, c.cancel, c.coupon, c.total]) set(col, "");
      }
      expanded.push({ r: synth, daughterId: str(at(k, c.id)).replace(/\D/g, "") });
    });
    i += n;
  }
  for (const { r, daughterId } of expanded) {
    const id = str(at(r, c.id)).replace(/\D/g, "");
    if (!id) continue;
    const status = str(at(r, c.state));
    const desc = str(at(r, c.desc));
    const cancelled = isCancelledStatus(status, desc);
    const gross = num(at(r, c.gross));
    // "Cancelamentos e reembolsos" tem sinal: negativo é estorno ao
    // comprador; positivo é tarifa devolvida ao vendedor (receita, soma
    // no Total do ML) e entra como bônus — nunca como estorno.
    const cancelVal = num(at(r, c.cancel));
    let refunds = cancelVal < 0 ? -cancelVal : 0;
    const cancelIncome = cancelVal > 0 ? cancelVal : 0;
    if (cancelled && refunds === 0) refunds = gross;
    const document = (str(at(r, c.cpf)) || str(at(r, c.doc))).replace(/\D/g, "");
    const sku = str(at(r, c.sku));
    const saleDate = parseDate(at(r, c.date));
    const volBase = `mercadolivre|${id}|${sku}`;
    const vol = (volCounts.get(volBase) ?? 0) + 1;
    volCounts.set(volBase, vol);
    // Frete: custo dele = -(Receita por envio + Tarifas de envio); o
    // excedente (cliente pagou mais que o frete) entra como bônus.
    const ship = mercadoLivreShipping(at(r, c.shipRevenue), at(r, c.ship));
    // Cupom escondido no Total: no export novo o cupom não tem coluna,
    // mas o "Total (BRL)" já vem descontado dele. Reconcilia o Total
    // com os componentes mapeados (sinais da planilha): diferença
    // negativa além de 2 centavos é cupom → discounts. Diferença
    // positiva é crédito não mapeado: entra como bônus para fechar
    // com o Total do ML (o dinheiro que ele de fato recebeu), nunca
    // como desconto negativo. Cupom de coluna própria já entra no
    // esperado (negativo), então o resíduo não duplica. Sem coluna
    // Total nem cupom, discounts fica fora da linha (comportamento
    // atual intacto, sem apagar cupom gravado pela planilha interna).
    // Cancelada sem valor na coluna de cancelamentos tem estorno
    // presumido (= bruto): não reconcilia, para não inventar cupom.
    const couponMapped = abs(at(r, c.coupon));
    let discounts: number | undefined = c.coupon >= 0 ? couponMapped : undefined;
    let totalBonus = 0;
    const totalRaw = at(r, c.total);
    if (c.total >= 0 && str(totalRaw) !== "" && !(cancelled && cancelVal === 0)) {
      const expected = round2(gross + num(at(r, c.surcharge)) + num(at(r, c.installmentFee)) +
        num(at(r, c.fee)) + num(at(r, c.shipRevenue)) + num(at(r, c.ship)) +
        num(at(r, c.bonus)) + cancelVal + num(at(r, c.diff)) - couponMapped);
      const diff = round2(num(totalRaw) - expected);
      if (diff < -0.02) discounts = round2(couponMapped - diff);
      else if (diff > 0.02) { discounts = couponMapped; totalBonus = diff; }
      else discounts = couponMapped;
    }
    // Título numérico = metragem por unidade → LANCE total da venda.
    const titleMeters = mercadoLivreTitleMeters(at(r, c.title), at(r, c.units));
    // Filha da venda mãe: título texto traz a metragem ("50 Metros",
    // "100m") — LANCE do pacote, bitola mm/AWG nunca é metragem.
    if (daughterId && titleMeters.total_meters === undefined) {
      const m = str(at(r, c.title)).match(/(\d+(?:[.,]\d+)?)\s*(?:metros?|mts?|mt|m)(?!m)\b/i);
      const meters = m ? num(m[1]) : 0;
      if (meters > 0) titleMeters.total_meters = round2(meters * (num(at(r, c.units)) || 1));
    }
    const row: PlatformOrderInput = {
      order_key: orderKeyWithVolume("mercadolivre", id, sku, vol), channel: "mercadolivre", external_id: id,
      sale_date: saleDate ?? "", status: status || desc, is_cancelled: cancelled,
      sku, title: titleMeters.title, quantity: num(at(r, c.units)) || 1, gross,
      ...(titleMeters.total_meters !== undefined ? { total_meters: titleMeters.total_meters } : {}),
      platform_fees: abs(at(r, c.fee)), shipping_fees: ship.shipping_fees, reverse_shipping: 0,
      other_fees: round2(abs(at(r, c.diff)) + abs(at(r, c.installmentFee))),
      bonuses: round2(num(at(r, c.bonus)) + ship.shipping_excess + cancelIncome + Math.max(0, num(at(r, c.surcharge))) + totalBonus), refunds,
      ...(discounts !== undefined ? { discounts } : {}),
      is_ad_sale: /^sim/i.test(str(at(r, c.ads))), buyer_name: "",
      // Depósito ML: preenchido = Ccabos; vazio fica vazio e a
      // interpretação central mostra Full (sem inventar na gravação).
      ...(c.warehouse >= 0 ? { stock_source: /^(-|—|–|n\/i|nao informado|não informado)$/i.test(str(at(r, c.warehouse))) || !str(at(r, c.warehouse)) ? "" : (/full/i.test(str(at(r, c.warehouse))) ? "full" : "ccabos") } : {}),
      notes: mergeNotes(estadoNote(status), daughterId ? mlDaughterMarker(daughterId) : ""),
      document: "", doc_type: docType(document), city: str(at(r, c.city)), state: toUF(str(at(r, c.uf))),
      cep: "",
    };
    if (!saleDate) pendingDate.push({ row, raw: at(r, c.date) });
    // Cancelada limpa: bruto mantido, estorno = bruto, resto zerado.
    out.push(cleanCancelledRow(row));
  }
  fillAssumedDates(out, pendingDate);
  return { rows: out, rejected };
}

export function parseMercadoLivreRows(rows: unknown[][]): OrderInput[] {
  return parseMercadoLivreRowsDetailed(rows).rows;
}

/** Metragem da variação Shopee ("10 Metros", "30 Metros" ou número
 *  puro "10"/30, como o usuário edita): metros POR UNIDADE;
 *  LANCE = metros × Quantidade. Variação sem número de metros
 *  ("Preto", "Bege", vazia) não inventa LANCE. */
export function shopeeVariationMeters(variation: unknown, quantity: unknown): number | undefined {
  const text = str(variation);
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(?:metros?|mts?|m)\b/i) ??
    text.match(/^(\d+(?:[.,]\d+)?)$/);
  if (!m) return undefined;
  const meters = num(m[1]);
  if (meters <= 0) return undefined;
  return round2(meters * (num(quantity) || 1));
}

const SHOPEE_ID_HEADERS = ["ID do pedido", "ID da venda", "Número do pedido", "Nº do pedido"];

export function parseShopeeRowsDetailed(rows: unknown[][]): { rows: PlatformOrderInput[]; rejected: RejectedPlatformRow[] } {
  // Cabeçalho em qualquer linha, como no ML: o arquivo editado pelo
  // usuário traz 2 linhas de rótulos no topo e o cabeçalho real na
  // linha 3. Sem isso, a subida retornava 0 linhas.
  const idKeys = SHOPEE_ID_HEADERS.map(normalizeHeader);
  const headerIdx = rows.findIndex((r) => r.some((cell) => idKeys.includes(normalizeHeader(cell))));
  const hi = headerIdx >= 0 ? headerIdx : 0;
  const ix = indexer(rows[hi] ?? []);
  const c = {
    id: ix(SHOPEE_ID_HEADERS), date: ix("Data de criação do pedido"), status: ix("Status do pedido"),
    ret: ix("Status da Devolução / Reembolso"),
    // SKU é o principal, limpo — não o da variação com sufixo
    // ("101131/10mts"), para casar com complemento/manual.
    skuMain: ix("Nº de referência do SKU principal"), sku: ix("Número de referência SKU"),
    title: ix("Nome do Produto"), variation: ix("Nome da variação"), qty: ix("Quantidade"),
    // Mapeamento confirmado pelo usuário (2026-12-15), exatamente como
    // a planilha interna dele chama as contas — mesmo com os nomes
    // "trocados" em relação ao senso comum:
    //   Preço original -> venda bruta cheia (antes do desconto)
    //   Desconto do vendedor -> cupons (discounts)
    //   CUSTO DE ENVIOS (shipping_fees) = Taxa de comissão líquida
    //     + Taxa de serviço líquida (só essas duas; a Taxa de
    //     transação fica fora, como ele definiu)
    //   TARIFA PLATAFORMA (platform_fees) = frete LÍQUIDO da loja:
    //     Total de frete pago pela loja − Desconto de Frete
    //     − Taxa de envio pagas pelo comprador, nunca negativo.
    //     O desconto é o subsídio da Shopee (frete grátis): na venda
    //     250203793Y44P0, frete da loja 14,48 e desconto 14,48 ->
    //     tarifa 0, fechando 45,00 − 13,50 − 10,31 = 21,19.
    originalPrice: ix("Preço original"), discount: ix("Desconto do vendedor"),
    commission: ix("Taxa de comissão líquida"), service: ix("Taxa de serviço líquida"),
    freightStore: ix("Total de frete pago pela loja"),
    freightDiscount: ix("Desconto de Frete"),
    freightBuyer: ix("Taxa de envio pagas pelo comprador"),
    reverse: ix("Taxa de Envio Reversa"),
    // Com valor, entram sem duplicar o Desconto do vendedor:
    // Cupom do vendedor/Cupom somam em cupons (discounts); incentivos
    // da plataforma (ação comercial, cupom, Pix Shopee e o ajuste de
    // participação, com sinal) somam em bônus; Compensar Moedas
    // Shopee vem em moedas (100 moedas = R$ 1) e entra em outras
    // taxas convertido para reais.
    couponSeller: ix("Cupom do vendedor"), coupon: ix("Cupom"),
    incentiveAction: ix("Incentivo Shopee para ação comercial"),
    incentiveAdjust: ix("Ajuste por participação em ação comercial"),
    incentiveCoupon: ix("Incentivo de cupom"), incentivePix: ix("Incentivo Pix Shopee"),
    coins: ix("Compensar Moedas Shopee"),
    cpf: ix("CPF do Comprador"), name: ix("Nome do destinatário"), estado: ix("Estado"),
    city: ix("Cidade", "last"), uf: ix("UF"), cep: ix("CEP"),
  };
  const seen = new Set<string>();
  const out: PlatformOrderInput[] = [];
  const rejected: RejectedPlatformRow[] = [];
  const pendingDate: { row: PlatformOrderInput; raw: unknown }[] = [];
  // Índice de volume por (pedido, SKU): pacotes repetidos do mesmo SKU
  // geram vol1, vol2, … em vez de colidir na order_key. Valores de nível
  // de pedido (gross, taxas) continuam só na primeira linha do pedido.
  const volCounts = new Map<string, number>();
  for (const r of rows.slice(hi + 1)) {
    const id = str(at(r, c.id));
    if (!id) continue;
    const first = !seen.has(id);
    seen.add(id);
    const rawStatus = str(at(r, c.status));
    const ret = str(at(r, c.ret));
    const cancelled = isCancelledStatus(rawStatus, ret) || /não pago/i.test(rawStatus);
    // Status na língua da planilha interna: Concluído vira Integrado,
    // Cancelado mantém Cancelado.
    const status = /^conclu[ií]do$/i.test(rawStatus) ? "Integrado" : rawStatus;
    const quantity = num(at(r, c.qty)) || 1;
    // Bruto cheio pelo Preço original (por unidade × quantidade),
    // inclusive na cancelada — estorno igual ao bruto e resto
    // zerado (regra da cancelada limpa). Sem Preço original, bruto 0 (só o nº da
    // venda é obrigatório; campo vazio sobe igual).
    const gross = first ? round2(num(at(r, c.originalPrice)) * quantity) : 0;
    const sku = str(at(r, c.skuMain)) || str(at(r, c.sku));
    const document = str(at(r, c.cpf)).replace(/\D/g, "");
    const saleDate = parseDate(at(r, c.date));
    const volBase = `shopee|${id}|${sku}`;
    const vol = (volCounts.get(volBase) ?? 0) + 1;
    volCounts.set(volBase, vol);
    const totalMeters = shopeeVariationMeters(at(r, c.variation), quantity);
    const row: PlatformOrderInput = {
      order_key: orderKeyWithVolume("shopee", id, sku, vol), channel: "shopee", external_id: id, sale_date: saleDate ?? "",
      status: ret && cancelled ? `${status} / ${ret}` : status, is_cancelled: cancelled, sku,
      title: str(at(r, c.title)), quantity, gross,
      ...(totalMeters !== undefined ? { total_meters: totalMeters } : {}),
      // TARIFA PLATAFORMA = frete líquido da loja (cheio menos o
      // subsídio da Shopee e o que o comprador pagou). Excedente de
      // desconto/comprador não vira tarifa negativa nem bônus.
      platform_fees: first ? round2(Math.max(0,
        abs(at(r, c.freightStore)) - abs(at(r, c.freightDiscount)) - abs(at(r, c.freightBuyer)))) : 0,
      // CUSTO DE ENVIOS = comissão líquida + serviço líquida.
      shipping_fees: first ? round2(abs(at(r, c.commission)) + abs(at(r, c.service))) : 0,
      reverse_shipping: first ? abs(at(r, c.reverse)) : 0,
      other_fees: first ? round2(abs(at(r, c.coins)) / 100) : 0,
      bonuses: first ? round2(num(at(r, c.incentiveAction)) + num(at(r, c.incentiveAdjust)) +
        num(at(r, c.incentiveCoupon)) + num(at(r, c.incentivePix))) : 0,
      refunds: cancelled ? gross : 0,
      discounts: first ? round2(abs(at(r, c.discount)) + abs(at(r, c.couponSeller)) + abs(at(r, c.coupon))) : 0,
      is_ad_sale: false, buyer_name: "", document: "", doc_type: docType(document),
      city: str(at(r, c.city)), state: toUF(str(at(r, c.uf))) || (/^[A-Za-z]{2}$/.test(str(at(r, c.estado))) ? toUF(str(at(r, c.estado))) : ""), cep: "",
      ...(c.estado >= 0 && str(at(r, c.estado)) ? { notes: estadoNote(at(r, c.estado)) } : {}),
    };
    if (!saleDate) pendingDate.push({ row, raw: at(r, c.date) });
    out.push(cleanCancelledRow(row));
  }
  fillAssumedDates(out, pendingDate);
  return { rows: out, rejected };
}

export function parseShopeeRows(rows: unknown[][]): OrderInput[] {
  return parseShopeeRowsDetailed(rows).rows;
}

export const parseMercadoLivre = (buf: ArrayBuffer) => parseMercadoLivreRows(sheetRows(buf, "Vendas BR"));
export const parseShopee = (buf: ArrayBuffer) => parseShopeeRows(sheetRows(buf, "orders"));
/** Como os parsers acima, mas devolve também as linhas rejeitadas por data. */
export const parseMercadoLivreWithRejections = (buf: ArrayBuffer) => parseMercadoLivreRowsDetailed(sheetRows(buf, "Vendas BR"));
export const parseShopeeWithRejections = (buf: ArrayBuffer) => parseShopeeRowsDetailed(sheetRows(buf, "orders"));

/** Categoria de UMA linha da planilha no relatório de importação.
 *  As categorias nova/cancelamento/atualizada/ignorada são disjuntas e
 *  somam o total de linhas dedupadas; "duplicada" é contada à parte
 *  (linha repetida dentro da planilha, mesmo order_key). */
export type SyncCategory = "nova" | "cancelamento" | "atualizada" | "ignorada" | "duplicada";

export type SyncDetail = {
  order_key: string; channel: string; external_id: string; sku: string; title: string; buyer_name: string;
  sale_date: string; gross: number; status: string; category: SyncCategory; reason: string;
  /** NF-e da venda (para ele cancelar/integrar a nota de devolução). */
  invoice_number?: string;
};

export type SyncPlan = {
  toWrite: OrderInput[]; created: number; cancelled: number; updated: number; skipped: number;
  /** Linhas já no banco identificadas como redundantes do agrupamento
   *  mãe/filhas (mãe + filhas separadas viram N pacotes, sobra 1 linha).
   *  Só identificação segura — nada é apagado na importação; limpeza
   *  exige backup e confirmação. */
  redundantExisting: { order_key: string; external_id: string; sku: string; reason: string }[];
  /** Um detalhe por linha dedupada, mais um por linha repetida na planilha. */
  details: SyncDetail[]; duplicates: number; dedupedTotal: number;
};

/** Decide what to write: new rows, rows that became cancelled, rows with changed values. Never un-cancels.
 *  O dedup é por order_key — como cada pacote tem seu volume (vol1, vol2…),
 *  pacotes distintos do mesmo pedido/SKU não colidem e nenhum é descartado.
 *  Cada linha dedupada cai em exatamente UMA categoria, com o motivo em
 *  português claro, para o relatório clicável de importação. */
/** Pré-cadastro manual de uma venda (número do pedido e pacotes,
 *  com ou sem preço/SKU), aguardando a planilha completa da
 *  plataforma. A chave do mapa é o nº da venda (a antiga
 *  `canal|nº da venda` também é aceita): o cadastro pode ter sido
 *  feito como Balcão/WhatsApp (`manual`) ou em outro canal, e a
 *  planilha da plataforma encontra pelo número mesmo assim.
 *  `awaiting` = título e cliente ainda vazios (aguardando a
 *  plataforma), tenha preço/Custo G3 preenchidos ou não. Linhas já
 *  preenchidas a partir de um pré-cadastro (order_key de outro
 *  canal) também vêm aqui, para reimportação atualizar no lugar.
 *  A tela Importar manda TODAS as linhas do nº de venda: as já
 *  preenchidas servem para a blindagem de vendas existentes (2025)
 *  barrar pacote novo/atualização de venda registrada. */
export type PlaceholderRow = {
  order_key: string; channel?: string; external_id?: string; sku?: string;
  title?: string; buyer_name?: string; awaiting?: boolean;
  is_cancelled: boolean; status: string; gross: number; refunds: number;
  discounts?: number | null;
  shipping_fees?: number | null; platform_fees?: number | null;
  bonuses?: number | null; other_fees?: number | null; reverse_shipping?: number | null;
  sale_date?: string | null;
  total_meters?: number | null; g3_cost?: number | null; g3_unit_cost?: number | null;
  invoice_number?: string | null; internal_order_id?: string | null; notes?: string | null;
  quantity?: number | null; document?: string; doc_type?: string; city?: string;
  state?: string; cep?: string; purpose?: string; stock_source?: string | null;
  is_ad_sale?: boolean | null; cancel_invoice_number?: string | null;
};

type ExistingRow = {
  is_cancelled: boolean; status: string; gross: number; refunds: number;
  discounts?: number | null;
  shipping_fees?: number | null; platform_fees?: number | null;
  bonuses?: number | null; other_fees?: number | null; reverse_shipping?: number | null;
  sale_date?: string | null; title?: string; buyer_name?: string; sku?: string;
  total_meters?: number | null; g3_cost?: number | null; g3_unit_cost?: number | null;
  invoice_number?: string | null; internal_order_id?: string | null; notes?: string | null;
  quantity?: number | null; document?: string; doc_type?: string; city?: string;
  state?: string; cep?: string; purpose?: string; stock_source?: string | null;
  is_ad_sale?: boolean | null; cancel_invoice_number?: string | null;
};

// Sem título/cliente informados (chamador antigo), não presume
// aguardando; quem busca no banco sempre informa os dois campos.
const isAwaiting = (r: { title?: string; buyer_name?: string; awaiting?: boolean }, fallback = false) =>
  r.awaiting ?? (r.title === undefined && r.buyer_name === undefined ? fallback : !r.title && !r.buyer_name);

export function planSync(
  incoming: PlatformOrderInput[],
  existing: Map<string, ExistingRow>,
  placeholders?: Map<string, PlaceholderRow[]>,
): SyncPlan {
  const plan: SyncPlan = { toWrite: [], created: 0, cancelled: 0, updated: 0, skipped: 0, details: [], duplicates: 0, dedupedTotal: 0, redundantExisting: [] };
  const seen = new Set<string>();
  // Pré-cadastros já consumidos nesta importação (por order_key): o
  // casamento é pelo SKU do pacote, não pela ordem das linhas.
  const usedPlaceholders = new Set<string>();
  // Linhas da planilha por venda: decide o fallback de SKU divergente
  // (só preenche pacote vazio quando as linhas restantes cabem nos
  // pacotes aguardando; SKU novo além disso é pacote adicional).
  const incomingBySale = new Map<string, number>();
  for (const o of incoming) incomingBySale.set(o.external_id, (incomingBySale.get(o.external_id) ?? 0) + 1);
  const seenBySale = new Map<string, number>();
  for (const o of incoming) {
    const assumedSuffix = o.date_assumed_note ? ` ${o.date_assumed_note}.` : "";
    const { date_assumed_note: _note, ...rawClean } = o;
    const clean = cleanCancelledRow(rawClean);
    const base = {
      order_key: o.order_key, channel: o.channel, external_id: o.external_id, sku: o.sku,
      title: o.title ?? "", buyer_name: "", sale_date: o.sale_date, gross: Number(o.gross) || 0,
      status: o.status ?? "", invoice_number: o.invoice_number ?? "",
    };
    if (seen.has(o.order_key)) {
      plan.duplicates++;
      plan.details.push({ ...base, category: "duplicada", reason: "Linha repetida na planilha — mesmo order_key; só a primeira linha foi considerada." });
      continue;
    }
    seen.add(o.order_key);
    plan.dedupedTotal++;
    seenBySale.set(o.external_id, (seenBySale.get(o.external_id) ?? 0) + 1);
    const e = existing.get(o.order_key);
    // Ano blindado (2024): linha de 2024 não cria, não atualiza e não
    // cancela nada — nem mesmo uma venda existente de 2024 tocada por
    // uma linha com data nova.
    const lockedYear = lockedYearOf(o.sale_date) ?? lockedYearOf(e?.sale_date);
    if (lockedYear != null) {
      plan.skipped++;
      plan.details.push({ ...base, category: "ignorada", reason: lockedYearReason(lockedYear) });
      continue;
    }
    // Linhas já no banco com o mesmo nº de venda (a tela Importar manda
    // todas, não só pré-cadastros): decidem a blindagem de existentes
    // e os candidatos a preencher no lugar.
    const saleRows: PlaceholderRow[] = [];
    for (const [key, list] of placeholders ?? []) {
      if (key !== o.external_id && !key.endsWith(`|${o.external_id}`)) continue;
      saleRows.push(...list);
    }
    // Vendas existentes blindadas (2025): venda já registrada — pacote
    // exato, pacote novo da mesma venda ou pré-cadastro manual
    // aguardando a plataforma — não atualiza, não cancela e não
    // completa; a outra planilha de 2025 entra só com vendas novas.
    // Linha de outra plataforma com o mesmo nº não conta (ID pode
    // repetir entre canais); pré-cadastro aguardando conta em
    // qualquer canal, como no casamento manual.
    const relevantRows = saleRows.filter((p) =>
      (p.channel ?? p.order_key.split("|")[0]) === o.channel || isAwaiting(p, true));
    // Pacotes já cadastrados da mesma venda vindos só do mapa de
    // existentes (sem placeholders): contam para o padrão 2026+
    // não deixar pacote cancelado novo alterar venda registrada.
    for (const [key, row] of existing) {
      if (key === o.order_key || relevantRows.some((x) => x.order_key === key)) continue;
      if ((key.split("|")[1] ?? "") !== saleIdentitySegment(o)) continue;
      if (key.split("|")[0] !== o.channel) continue;
      relevantRows.push({ ...row, order_key: key, channel: o.channel, external_id: o.external_id });
    }
    const existingBlindYear = e || relevantRows.length
      ? existingLockedYearOf(o.sale_date) ?? existingLockedYearOf(e?.sale_date) ??
        relevantRows.map((p) => existingLockedYearOf(p.sale_date)).find((y) => y != null) ?? null
      : null;
    if (existingBlindYear != null) {
      plan.skipped++;
      plan.details.push({ ...base, category: "ignorada", reason: existingLockedReason(existingBlindYear) });
      continue;
    }

    // Padrão 2026/2027+: importação só inclui informação nova.
    // Venda já cadastrada não é sobrescrita/alterada/excluída: só
    // campo vazio/zero é completado. EXCEÇÃO: cancelamento de venda
    // existente a planilha aplica (cancelada limpa, resultado R$ 0);
    // cancelada nova, de
    // venda que ainda não existe, entra normal mais abaixo. Pacote
    // novo de venda existente é informação nova e entra sem tocar
    // nos pacotes cadastrados.
    // Filha já subida separada (antes do agrupamento): identificação
    // segura pelo nº da filha no marcador + mesmo SKU + dinheiro
    // zerado — a linha dela é reaproveitada como pacote da mãe, sem
    // duplicar nem apagar (external_id vira o da mãe no write).
    const daughterId = mlDaughterIdFromNotes(o.notes);
    const aliasRows: PlaceholderRow[] = [];
    if (daughterId) {
      for (const [key, list] of placeholders ?? []) {
        if (key !== daughterId && !key.endsWith(`|${daughterId}`)) continue;
        for (const x of list) {
          if ((x.external_id ?? "") !== daughterId) continue;
          if ((x.channel ?? x.order_key.split("|")[0]) !== o.channel) continue;
          if (!o.sku || x.sku !== o.sku) continue;
          if (Number(x.gross) !== 0 || Number(x.refunds) !== 0) continue;
          if (usedPlaceholders.has(x.order_key)) continue;
          aliasRows.push(x);
        }
      }
    }
    const preserve = isPreserveYear(o.sale_date, e?.sale_date, ...relevantRows.map((x) => x.sale_date));
    if (preserve && (e || relevantRows.length || aliasRows.length)) {
      const segmentNow = saleIdentitySegment(o);
      const sameSale = relevantRows.filter((x) => !usedPlaceholders.has(x.order_key) &&
        saleIdentitySegment({ external_id: x.external_id ?? o.external_id, order_key: x.order_key }) === segmentNow &&
        ((x.channel ?? x.order_key.split("|")[0]) === o.channel || isAwaiting(x, true)));
      const target: (PlaceholderRow & { order_key: string }) | undefined = e
        ? { ...e, order_key: o.order_key, channel: o.channel, external_id: o.external_id }
        : sameSale.find((x) => o.sku && x.sku === o.sku) ??
          sameSale.find((x) => isAwaiting(x, true) && (!x.sku || x.sku === o.sku)) ??
          // Pré-cadastro único aguardando a plataforma, linha única:
          // completar ele (inclusive corrigir o SKU digitado no
          // manual) em vez de duplicar a venda.
          (sameSale.length === 1 && isAwaiting(sameSale[0]!, true) &&
            (incomingBySale.get(o.external_id) ?? 1) === 1 ? sameSale[0] : undefined) ??
          aliasRows[0];
      const saleAlreadyCancelled = !!target?.is_cancelled || sameSale.some((x) => x.is_cancelled);
      // Exceção ao preservar: data/hora da planilha sempre prevalece
      // (todos os pacotes da venda), mesmo quando o resto da linha é
      // ignorado. Data assumida não sobrescreve.
      const pushDateOnly = (rows: { order_key: string; channel?: string; sale_date?: string | null }[]) => {
        let applied = false;
        for (const x of rows) {
          const d = sheetDateOverride(x.sale_date, o.sale_date, o.date_assumed_note);
          if (!d) continue;
          plan.toWrite.push({ order_key: x.order_key, channel: x.channel ?? x.order_key.split("|")[0], external_id: o.external_id, sale_date: d } as unknown as PlatformOrderInput);
          applied = true;
        }
        return applied;
      };
      if (o.is_cancelled && !saleAlreadyCancelled && (target || sameSale.length)) {
        // EXCEÇÃO ao preservar (2026-12-17): a planilha PODE cancelar
        // venda já cadastrada. Cancelada limpa em todos os pacotes:
        // bruto mantido (sem bruto gravado, entra o da planilha),
        // estorno = bruto, taxas/frete/cupom/bônus/Custo G3 zerados
        // — resultado R$ 0. Blindados 2024/2025 já saíram acima.
        const rowsToCancel = sameSale.length ? sameSale : [target!];
        let totalGross = 0;
        for (const x of rowsToCancel) {
          const grossFinal = Number(x.gross) || (target && x.order_key === target.order_key ? Number(o.gross) || 0 : 0);
          totalGross += grossFinal;
          const d = sheetDateOverride(x.sale_date, o.sale_date, o.date_assumed_note);
          const cancelNotes = appendNotes(x.notes, o.notes);
          plan.toWrite.push({
            order_key: x.order_key,
            channel: x.channel ?? x.order_key.split("|")[0],
            external_id: o.external_id,
            ...(cancelNotes ? { notes: cancelNotes } : {}),
            status: o.status || "Cancelado", is_cancelled: true,
            gross: grossFinal, ...cancelledCleanFields(grossFinal),
            ...(d ? { sale_date: d } : {}),
          } as unknown as PlatformOrderInput);
          usedPlaceholders.add(x.order_key);
        }
        plan.cancelled++;
        plan.details.push({ ...base, order_key: target?.order_key ?? rowsToCancel[0]!.order_key, invoice_number: rowsToCancel.find((x) => x.invoice_number)?.invoice_number ?? base.invoice_number, gross: totalGross, category: "cancelamento", reason: `Cancelada na planilha, estava como venda no sistema. Cancelamento aplicado (exceção ao preservar): cancelada limpa em ${rowsToCancel.length} pacote(s), estorno ${fmtBRL(totalGross)}, resto zerado — resultado R$ 0.` });
        continue;
      }
      if (target) {
        if (target.is_cancelled && !o.is_cancelled) {
          const dateApplied = pushDateOnly(sameSale.length ? sameSale : [target]);
          const notesApplied = appendNotes(target.notes, o.notes);
          if (notesApplied) plan.toWrite.push({ order_key: target.order_key, channel: target.channel ?? target.order_key.split("|")[0], external_id: o.external_id, notes: notesApplied } as unknown as PlatformOrderInput);
          plan.skipped++;
          plan.details.push({ ...base, category: "ignorada", reason: `Já cancelada — a planilha antiga não desfaz o cancelamento.${dateApplied ? " Data/hora da planilha aplicada." : ""}` });
          continue;
        }
        // Mãe + filhas já subidas separadas: N pacotes reaproveitam N
        // das N+1 linhas; a que sobra é identificada como redundante
        // (sem apagar — limpeza só com backup/confirmação).
        if (daughterId) {
          const leftovers = [
            ...aliasRows.filter((x) => x.order_key !== target.order_key),
            ...(aliasRows.some((x) => x.order_key === target.order_key)
              ? sameSale.filter((x) => !x.sku && Number(x.gross) > 0 && x.order_key !== target.order_key)
              : []),
          ];
          for (const x of leftovers) {
            if (plan.redundantExisting.some((r) => r.order_key === x.order_key)) continue;
            plan.redundantExisting.push({
              order_key: x.order_key, external_id: x.external_id ?? "", sku: x.sku ?? "",
              reason: `Linha redundante do agrupamento da venda mãe ${o.external_id} (filha ${daughterId}): já concentrada nos pacotes da mãe; não apagar sem backup e confirmação.`,
            });
          }
        }
        const { patch, filled } = fillOnlyEmpty(
          target as unknown as Record<string, unknown>,
          clean as unknown as Record<string, unknown>,
          [["sku", "SKU"], ["title", "título"], ["quantity", "quantidade"], ["gross", "bruto"],
           ["platform_fees", "tarifa"], ["shipping_fees", "frete"], ["reverse_shipping", "envio reverso"],
           ["other_fees", "outras taxas"], ["discounts", "cupom"], ["bonuses", "bônus"], ["refunds", "estorno"],
           ["doc_type", "venda (B2B/B2C)"],
           ["city", "cidade"], ["state", "UF/região"], ["total_meters", "LANCE"],
           ["g3_cost", "Custo G3"], ["g3_unit_cost", "METRO G3"], ["invoice_number", "NF-e"],
           ["cancel_invoice_number", "NF-e de devolução"], ["internal_order_id", "Pedido G3"],
           ["notes", "observação"], ["purpose", "finalidade"], ["stock_source", "estoque"],
           ["is_ad_sale", "publicidade"], ["status", "status"]],
        );
        // Pré-cadastro manual aguardando: o canal da plataforma é
        // informação nova (manual não é plataforma exibida).
        if (isAwaiting(target, true) && o.sku && target.sku && target.sku !== o.sku &&
            sameSale.length === 1 && (incomingBySale.get(o.external_id) ?? 1) === 1) {
          patch["sku"] = o.sku;
          if (!filled.includes("SKU")) filled.push("SKU");
        }
        const appendedNotes = appendNotes(target.notes, o.notes);
        if (appendedNotes && patch["notes"] === undefined) { patch["notes"] = appendedNotes; filled.push("observação (Estado)"); }
        const dateOverride = sheetDateOverride(target.sale_date, o.sale_date, o.date_assumed_note);
        if (dateOverride) { patch["sale_date"] = dateOverride; filled.push("data/hora"); }
        const targetChannel = target.channel ?? target.order_key.split("|")[0];
        if (targetChannel !== o.channel && isAwaiting(target, true)) {
          patch["channel"] = o.channel;
          filled.push("plataforma");
        }
        if (!filled.length) {
          plan.skipped++;
          plan.details.push({ ...base, category: "ignorada", reason: `Sem campo vazio a completar: ${ALREADY_REGISTERED_REASON}.` });
          continue;
        }
        usedPlaceholders.add(target.order_key);
        plan.updated++;
        plan.toWrite.push({
          order_key: target.order_key,
          channel: (patch["channel"] as string) ?? targetChannel,
          external_id: o.external_id, ...patch,
        } as unknown as PlatformOrderInput);
        // Os outros pacotes da mesma venda acompanham a data/hora.
        pushDateOnly(sameSale.filter((x) => x.order_key !== target.order_key));
        plan.details.push({ ...base, order_key: target.order_key, category: "atualizada", reason: `${aliasRows.some((x) => x.order_key === target.order_key) ? `Filha ${daughterId} já subida reaproveitada como pacote da venda mãe, sem duplicar. ` : ""}Completou só campo vazio (${filled.join(", ")}); dado já cadastrado preservado${dateOverride ? ", exceto data/hora da planilha" : ""}.${assumedSuffix}` });
        continue;
      }
    }

    // Pacote novo de venda já cadastrada (preserve, sem target): os
    // pacotes cadastrados acompanham a data/hora da planilha.
    if (preserve && relevantRows.length && !o.date_assumed_note) {
      const segmentNow = saleIdentitySegment(o);
      for (const x of relevantRows) {
        if (saleIdentitySegment({ external_id: x.external_id ?? o.external_id, order_key: x.order_key }) !== segmentNow) continue;
        const d = sheetDateOverride(x.sale_date, o.sale_date, o.date_assumed_note);
        if (d) plan.toWrite.push({ order_key: x.order_key, channel: x.channel ?? x.order_key.split("|")[0], external_id: o.external_id, sale_date: d } as unknown as PlatformOrderInput);
      }
    }
    // Cancelamento vale para a venda inteira: os outros pacotes já
    // registrados da mesma identidade também limpam (bruto de cada
    // um mantido, estorno = bruto dele, resto zerado), mesmo que a
    // planilha traga uma linha só. Pacote com bruto 0 continua zero.
    // Writes repetidos são juntados pelo dedupeOrderWrites na tela.
    if (o.is_cancelled && !preserve) {
      const segment = saleIdentitySegment(o);
      for (const p of saleRows) {
        if (p.order_key === o.order_key) continue;
        if (saleIdentitySegment({ external_id: p.external_id ?? o.external_id, order_key: p.order_key }) !== segment) continue;
        const pChannel = p.channel ?? p.order_key.split("|")[0];
        if (pChannel !== o.channel && !isAwaiting(p, true)) continue;
        if (isLockedSaleDate(p.sale_date)) continue;
        // Update parcial: só status + limpeza financeira. Título,
        // cliente, SKU, LANCE, NF-e e Pedido G3 do pacote ficam.
        plan.toWrite.push({
          order_key: p.order_key, channel: pChannel, external_id: p.external_id ?? o.external_id,
          status: o.status || "Cancelado", is_cancelled: true, gross: Number(p.gross) || 0,
          ...cancelledCleanFields(Number(p.gross) || 0),
        } as unknown as PlatformOrderInput);
      }
    }
    // Candidatos a preencher no lugar: pré-cadastros aguardando a
    // plataforma (qualquer canal, pelo nº da venda), linhas já
    // preenchidas a partir de um pré-cadastro (order_key de outro
    // canal) e a própria linha existente quando ela ainda está vazia
    // (manual no mesmo canal e SKU, com preço igual ao da planilha,
    // caía em "sem mudança" e nunca recebia título/cliente/taxas).
    // Venda preenchida normal não é candidata: pacote novo dela
    // continua pacote novo, não atualização do vol1.
    const candidates: PlaceholderRow[] = [];
    const candKeys = new Set<string>();
    for (const ph of saleRows) {
      const filledFromManual = ph.order_key.split("|")[0] !== (ph.channel ?? ph.order_key.split("|")[0]);
      if (!isAwaiting(ph, true) && !filledFromManual) continue;
      if (candKeys.has(ph.order_key) || usedPlaceholders.has(ph.order_key)) continue;
      candKeys.add(ph.order_key);
      candidates.push(ph);
    }
    if (e && isAwaiting(e) && !candKeys.has(o.order_key)) {
      candidates.push({ ...e, order_key: o.order_key, channel: o.channel, external_id: o.external_id, sku: e.sku ?? o.sku, awaiting: true });
    }
    if (!e || isAwaiting(e)) {
      const awaiting = candidates.filter((p) => isAwaiting(p, true));
      const sameChannel = (p: PlaceholderRow) => (p.channel ?? p.order_key.split("|")[0]) === o.channel;
      const remainingLines = (incomingBySale.get(o.external_id) ?? 1) - (seenBySale.get(o.external_id) ?? 1) + 1;
      // Prioridade: mesmo canal + mesmo SKU, mesmo canal sem SKU,
      // outro canal + mesmo SKU, outro canal sem SKU. Sem casamento
      // de SKU, o fallback preenche o pacote vazio na ordem de volume
      // quando as linhas restantes da venda cabem nos pacotes
      // aguardando (SKU manual divergente não vira pacote novo nem
      // deixa o manual vazio); havendo pacote do mesmo SKU, ele
      // sempre tem prioridade, preservando o multi-SKU.
      const ph =
        awaiting.find((p) => sameChannel(p) && o.sku && p.sku === o.sku) ??
        awaiting.find((p) => sameChannel(p) && !p.sku) ??
        awaiting.find((p) => o.sku && p.sku === o.sku) ??
        awaiting.find((p) => !p.sku) ??
        // Padrão 2026+: fallback não sobrescreve SKU já cadastrado;
        // SKU novo entra como pacote novo.
        (!preserve && (!o.sku || awaiting.length <= remainingLines) ? awaiting[0] : undefined) ??
        // Reimportação de venda já preenchida a partir do manual:
        // atualiza a mesma linha (order_key de outro canal).
        candidates.find((p) => !isAwaiting(p, true) && o.sku && p.sku === o.sku);
      if (ph && isLockedSaleDate(ph.sale_date)) {
        plan.skipped++;
        plan.details.push({ ...base, category: "ignorada", reason: lockedYearReason(lockedYearOf(ph.sale_date)!) });
        continue;
      }
      if (ph) {
        usedPlaceholders.add(ph.order_key);
        // Atualiza no lugar: mantém a order_key do pré-cadastro (o
        // canal dela pode ser manual/outro) e o campo channel passa a
        // ser o da plataforma. Campos internos já preenchidos no
        // manual (LANCE, Custo G3, NF-e, Nº Pedido G3, observação)
        // nunca são apagados pela planilha da plataforma.
        const written: PlatformOrderInput = {
          ...clean,
          // Data/hora da planilha prevalece; assumida não sobrescreve
          // a data do pré-cadastro.
          ...(o.date_assumed_note && ph.sale_date ? { sale_date: ph.sale_date } : {}),
          order_key: ph.order_key,
          ...(Number(clean.gross) === 0 && Number(ph.gross) > 0 ? { gross: Number(ph.gross) } : {}),
          ...(ph.total_meters ? { total_meters: ph.total_meters } : {}),
          ...(ph.g3_cost != null ? { g3_cost: ph.g3_cost } : {}),
          ...(ph.g3_unit_cost != null ? { g3_unit_cost: ph.g3_unit_cost } : {}),
          ...(ph.invoice_number ? { invoice_number: ph.invoice_number } : {}),
          ...(ph.internal_order_id ? { internal_order_id: ph.internal_order_id } : {}),
          notes: mergeNotes(ph.notes, clean.notes),
        };
        // Cancelada não herda Custo G3/taxas do pré-cadastro: limpa
        // com o bruto final (o do manual, se a planilha veio zerada).
        const writtenClean = cleanCancelledRow(written);
        if (ph.is_cancelled && !o.is_cancelled) {
          plan.skipped++;
          plan.details.push({ ...base, category: "ignorada", reason: "Já cancelada — a planilha antiga não desfaz o cancelamento." });
        } else if (!ph.is_cancelled && o.is_cancelled) {
          plan.cancelled++;
          plan.toWrite.push(writtenClean);
          plan.details.push({ ...base, category: "cancelamento", reason: `Pré-cadastro manual atualizado — status "${ph.status || "Concluída"}" → "Cancelado"; estorno ${fmtBRL(Number(o.refunds) || 0)}.` });
        } else if (!isAwaiting(ph, true) && !sheetDateOverride(ph.sale_date, o.sale_date, o.date_assumed_note) && ph.status === o.status && Number(ph.gross) === Number(o.gross) && Number(ph.refunds) === Number(o.refunds) &&
          (o.discounts === undefined || Number(ph.discounts ?? 0) === Number(o.discounts)) &&
          (ph.shipping_fees === undefined || Number(ph.shipping_fees ?? 0) === Number(o.shipping_fees ?? 0)) &&
          (ph.platform_fees === undefined || Number(ph.platform_fees ?? 0) === Number(o.platform_fees ?? 0)) &&
          (ph.bonuses === undefined || Number(ph.bonuses ?? 0) === Number(o.bonuses ?? 0)) &&
          (ph.other_fees === undefined || Number(ph.other_fees ?? 0) === Number(o.other_fees ?? 0)) &&
          (!o.is_cancelled || ((ph.g3_cost ?? 0) === 0 && ph.g3_unit_cost == null &&
            Number(ph.discounts ?? 0) === 0 && Number(ph.bonuses ?? 0) === 0))) {
          plan.skipped++;
          plan.details.push({ ...base, category: "ignorada", reason: "Já importada, sem mudança." });
        } else {
          plan.updated++;
          plan.toWrite.push(writtenClean);
          plan.details.push({ ...base, category: "atualizada", reason: `Pré-cadastro manual atualizado com os dados completos da plataforma.${assumedSuffix}` });
        }
        continue;
      }
      if (!e) {
        plan.created++;
        plan.toWrite.push(clean);
        plan.details.push({ ...base, category: "nova", reason: `Venda nova — não existia no banco.${assumedSuffix}` });
        continue;
      }
    }
    if (e.is_cancelled && !o.is_cancelled) {
      const d = sheetDateOverride(e.sale_date, o.sale_date, o.date_assumed_note);
      const notesApplied = appendNotes(e.notes, o.notes);
      if (d || notesApplied) plan.toWrite.push({ order_key: o.order_key, channel: o.channel, external_id: o.external_id, ...(d ? { sale_date: d } : {}), ...(notesApplied ? { notes: notesApplied } : {}) } as unknown as PlatformOrderInput);
      plan.skipped++;
      plan.details.push({ ...base, category: "ignorada", reason: `Já cancelada — a planilha antiga não desfaz o cancelamento.${d ? " Data/hora da planilha aplicada." : ""}` });
      continue;
    }
    // Data assumida nunca sobrescreve a cadastrada nas escritas abaixo.
    if (o.date_assumed_note && e.sale_date) clean.sale_date = e.sale_date;
    // Observação cadastrada nunca é apagada: Estado acrescenta.
    clean.notes = mergeNotes(e.notes, clean.notes);
    if (!e.is_cancelled && o.is_cancelled) {
      plan.cancelled++;
      plan.toWrite.push(clean);
      plan.details.push({ ...base, category: "cancelamento", reason: `Status "${e.status || "Concluída"}" → "Cancelado"; estorno ${fmtBRL(Number(o.refunds) || 0)}.` });
      continue;
    }
    const changes: string[] = [];
    if (appendNotes(e.notes, o.notes)) changes.push("Observação (Estado) acrescentada");
    if (sheetDateOverride(e.sale_date, o.sale_date, o.date_assumed_note)) changes.push(`Data/hora ${e.sale_date ?? "—"} → ${o.sale_date}`);
    if (e.status !== o.status) changes.push(`Status "${e.status || "—"}" → "${o.status || "—"}"`);
    if (Number(e.gross) !== Number(o.gross)) changes.push(`Bruto ${fmtBRL(Number(e.gross))} → ${fmtBRL(Number(o.gross))}`);
    if (Number(e.refunds) !== Number(o.refunds)) changes.push(`Estorno ${fmtBRL(Number(e.refunds))} → ${fmtBRL(Number(o.refunds))}`);
    // Cupom só compara quando a planilha traz Total/cupom (discounts
    // definido); sem isso, re-subida não apaga cupom já gravado.
    if (o.discounts !== undefined && Number(e.discounts ?? 0) !== Number(o.discounts)) changes.push(`Cupom ${fmtBRL(Number(e.discounts ?? 0))} → ${fmtBRL(Number(o.discounts))}`);
    // LANCE vindo da metragem no título: re-subida completa venda já
    // importada sem metragem (só compara quando a planilha traz).
    if (o.total_meters != null && Number(e.total_meters ?? 0) !== Number(o.total_meters)) changes.push(`LANCE ${Number(e.total_meters ?? 0)} m → ${Number(o.total_meters)} m`);
    // Valores da plataforma (ex.: mapeamento Shopee corrigido):
    // re-subida atualiza venda existente em ano aberto. Só compara
    // quando quem chamou buscou o campo gravado (undefined = não
    // buscado, não presume zero).
    const valueChanges: [string, number | null | undefined, number | null | undefined][] = [
      ["Custo de envios", e.shipping_fees, o.shipping_fees],
      ["Tarifa plataforma", e.platform_fees, o.platform_fees],
      ["Bônus", e.bonuses, o.bonuses],
      ["Outras taxas", e.other_fees, o.other_fees],
      ["Envio reverso", e.reverse_shipping, o.reverse_shipping],
    ];
    if (o.is_cancelled && ((e.g3_cost ?? 0) !== 0 || e.g3_unit_cost != null)) {
      changes.push("Custo G3 zerado (cancelada limpa)");
    }
    for (const [label, before, after] of valueChanges) {
      if (before === undefined || after == null) continue;
      if (Number(before ?? 0) !== Number(after)) changes.push(`${label} ${fmtBRL(Number(before ?? 0))} → ${fmtBRL(Number(after))}`);
    }
    if (changes.length) {
      plan.updated++;
      plan.toWrite.push(clean);
      plan.details.push({ ...base, category: "atualizada", reason: `Mudou: ${changes.join("; ")}.${assumedSuffix}` });
      continue;
    }
    plan.skipped++;
    plan.details.push({ ...base, category: "ignorada", reason: "Já importada, sem mudança." });
  }
  // Writes da mesma order_key (ex.: data/hora dos outros pacotes +
  // complemento do pacote) juntam num só.
  plan.toWrite = dedupeOrderWrites(plan.toWrite);
  return plan;
}
