/**
 * Lógica pura da edição manual da venda no Drawer (OrderDrawer):
 * leitura de valores digitados, data/hora em America/Sao_Paulo e
 * troca do segmento de SKU da order_key. Separada do componente
 * para poder ser testada sem montar a tela.
 */

/**
 * Valor monetário no formato brasileiro: "123,45", "1.234,56",
 * "123.45" ou "R$ 123,45". Vazio retorna null (quem salva decide:
 * numérico vira 0, Custo G3 vira null), inválido retorna NaN.
 */
export function parseMoneyInput(v: string): number | null {
  const s = v.trim().replace(/[R$\s]/g, "");
  if (!s) return null;
  const norm = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}

/** Decimal simples (LANCE, quantidade): aceita vírgula. Vazio = null, inválido = NaN. */
export function parseDecimalInput(v: string): number | null {
  const s = v.trim().replace(/\s/g, "");
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

/** Número gravado para o input: 1234.5 -> "1234,50"; null/undefined -> "". */
export function moneyInputValue(n: number | null | undefined): string {
  return n == null ? "" : Number(n).toFixed(2).replace(".", ",");
}

/** Preço do metro para o input: até 4 casas (R$/m pode ser 0,0813),
 *  sem zeros à direita: 2.5 -> "2,50", 0.0813 -> "0,0813". */
export function meterInputValue(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return "";
  const s = Number(n).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  const [int, frac = ""] = s.split(".");
  return `${int},${frac.padEnd(2, "0")}`;
}

/** Conta do Drawer/Novo Pedido: Custo G3 total = METRO G3 × LANCE.
 *  Sem metro ou sem LANCE não há conta (null). */
export function g3TotalFromMeter(meter: number | null, meters: number | null): number | null {
  if (meter == null || meters == null || Number.isNaN(meter) || Number.isNaN(meters) || meters <= 0) return null;
  return Math.round(meter * meters * 100) / 100;
}

/** Inverso: METRO G3 = Custo G3 total / LANCE (4 casas). */
export function meterFromG3Total(total: number | null, meters: number | null): number | null {
  if (total == null || meters == null || Number.isNaN(total) || Number.isNaN(meters) || meters <= 0) return null;
  return Math.round((total / meters) * 10000) / 10000;
}

export const EDIT_TZ = "America/Sao_Paulo";

/**
 * Quebra um sale_date ISO em data (AAAA-MM-DD) e hora (HH:MM) no fuso
 * America/Sao_Paulo, para preencher os inputs date/time do Drawer.
 * Data inválida/ausente devolve strings vazias.
 */
export function saleDateParts(iso: string | null | undefined): { date: string; time: string } {
  const s = String(iso ?? "").trim();
  if (!s) return { date: "", time: "" };
  // Data sem hora: é a própria data, meia-noite.
  const dateOnly = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dateOnly) return { date: dateOnly[1]!, time: "00:00" };
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return { date: "", time: "" };
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: EDIT_TZ,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

/**
 * Monta o sale_date a gravar a partir dos inputs date/time, sempre
 * America/Sao_Paulo (-03:00, sem horário de verão desde 2019).
 * Hora vazia vira 00:00. Data vazia ou inválida retorna null.
 */
export function buildSaleDate(date: string, time: string): string | null {
  const dm = date.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dm) return null;
  const [, y, mo, da] = dm;
  const year = Number(y), month = Number(mo), day = Number(da);
  // Rejeita data inexistente (31/02 etc.) comparando a volta do Date UTC.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  const tm = time.trim().match(/^(\d{2}):(\d{2})(?::\d{2})?$/);
  const hh = tm ? tm[1]! : "00";
  const mm = tm ? tm[2]! : "00";
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  return `${y}-${mo}-${da}T${hh}:${mm}:00-03:00`;
}

/**
 * Troca o segmento de SKU da order_key (canal|id|sku|volN) pelo SKU
 * novo, mantendo canal, identidade da venda (inclusive o sufixo #2 de
 * ID repetido) e o volume. Assim o casamento futuro com a planilha
 * continua achando o pacote. Chave fora do formato devolve null
 * (não mexe na chave).
 */
export function orderKeyWithSku(orderKey: string, newSku: string): string | null {
  const parts = String(orderKey ?? "").split("|");
  if (parts.length < 4) return null;
  // SKU é o terceiro segmento; se o SKU antigo tinha "|" (raro), tudo
  // entre a identidade e o volN final é substituído de uma vez.
  const volume = parts[parts.length - 1]!;
  return [parts[0], parts[1], newSku.trim(), volume].join("|");
}
