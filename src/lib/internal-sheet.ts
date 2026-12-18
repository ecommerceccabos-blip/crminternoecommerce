import * as XLSX from "xlsx";
import { cancelledCleanFields, cleanCancelledRow, dedupeOrderWrites, docType, fmtBRL, orderKeyWithVolume, saleIdentitySegment, volumeOfOrderKey, type OrderInput } from "./finance";
import { assumedSaleDate, buildDateFromParts, currentYearSaoPaulo, isCancelledStatus, num, parseDate, parseMonth, parsePtDate, predominantYear, toUF } from "./parsers";
import { regionStates } from "./sales-geography";
import { existingLockedReason, existingLockedYearOf, lockedYearOf, lockedYearReason } from "./locked-years";
import { ALREADY_REGISTERED_REASON, appendNotes, estadoNote, fillOnlyEmpty, isPreserveYear, sheetDateOverride } from "./import-preserve";

/** One line of the Ccabos internal control sheet (complemento). */
export type InternalRow = {
  external_id: string; sku: string; channel: "mercadolivre" | "shopee" | "amazon" | "manual" | null;
  invoice_number: string; cancel_invoice_number: string; internal_order_id: string;
  status: string; is_cancelled: boolean; refunds: number; sale_date: string | null;
  purpose: string; state: string; quantity: number; gross: number; discounts: number;
  platform_fees: number; shipping_fees: number; bonuses: number; total_meters: number;
  g3_cost: number | null; g3_unit_cost: number | null;
  /** Origem do estoque como veio na planilha: "full"/"ccabos"/outra,
   *  "" quando a coluna existe mas a célula está vazia (sem dado, não
   *  assume Ccabos) e null quando a planilha nem tem a coluna (não
   *  toca no valor já gravado). */
  stock_source: string | null; is_repeat_customer: boolean;
  buyer_name: string; document: string; doc_type: string; city: string; is_ad_sale: boolean | null;
  /** Coluna Estado integral, para as Observações da venda (nunca UF). */
  notes?: string;
  /** Planilha de complemento (N.º de venda + METRAGEM + N° Pedido G3): só localiza e acrescenta. */
  compact?: boolean;
  /** Verdadeiro quando a data veio das colunas Dia/Mês/Ano sem coluna Hora (assume 00:00). */
  hour_assumed_midnight?: boolean;
  /** Data assumida do ano predominante da planilha (sem data válida na
   *  linha): nota para o relatório, para revisar/marcar pendência. */
  date_assumed_note?: string;
  /** Linha separadora/cabeçalho de data da planilha: sem SKU, sem valor,
   *  sem produto/cliente — não é venda. Entra no relatório como ignorada
   *  (para as somas fecharem), nunca é gravada nem oferece salvar como venda. */
  separator?: boolean;
};

/** Linha rejeitada pelo leitor de data por colunas separadas, com o motivo claro. */
export type RejectedInternalRow = { external_id: string; reason: string };

const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
const str = (v: unknown) => (v == null ? "" : String(v).trim());
const abs = (v: unknown) => Math.abs(num(v));

/** ID Shopee alfanumérico (6 dígitos + 8 letras/dígitos) nunca trunca
 *  nos 6 primeiros dígitos: "ID do Pedido 260103CE1UJQ42 03/01/2026". */
const shopeeIdOf = (s: string) => s.match(/\b\d{6}[A-Za-z0-9]{8}\b/)?.[0]?.toUpperCase();

/** ID Amazon com hífens nunca trunca no bloco do meio:
 *  "# 702-1130624-6849808  5 de abr. de 2026, 12:21 BRT". */
const amazonIdOf = (s: string) => s.match(/\b\d{3}-\d{7}-\d{7}\b/)?.[0];

/** "#2000015826576379 #48410047384 2 nov 18:13 hs" + ano -> id limpo e data ISO. */
export function splitSaleCell(v: unknown, year?: unknown): { id: string; date: string | null } {
  const s = str(v);
  const id = (amazonIdOf(s) ?? shopeeIdOf(s) ?? s.match(/\d{6,}/)?.[0] ?? s.replace(/\.0+$/, "")).trim();
  const rest = s.replace(/#?\s*\d{3}-\d{7}-\d{7}/g, " ").replace(/#?\d{6,}/g, " ");
  return { id, date: parsePtDate(rest, year) ?? parseDate(s.match(/\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:\d{2})?/)?.[0]) };
}

/** Texto de ausência na planilha trabalhada ("Não Possui", "Documento
 *  fiscal não emitido", "Não Gerou", "Orçamento") não é número de
 *  NF-e/Pedido G3 — vira vazio, senão toda venda parece cancelada. */
const cleanDocNumber = (v: unknown): string => {
  const s = str(v);
  const n = norm(s);
  if (!s || /nao possui|nao emitido|nao gerou|orcamento|documento fiscal/.test(n)) return "";
  // Número gravado como texto decimal ("052646.0") vira só dígitos,
  // preservando o zero à esquerda que a célula trazia.
  return /^\d+\.0+$/.test(s) ? s.replace(/\.0+$/, "") : s;
};

export function channelOf(v: unknown): InternalRow["channel"] {
  const s = norm(v);
  if (!s) return null;
  if (/amazon/.test(s)) return "amazon";
  if (/mercado|^ml\b|meli/.test(s)) return "mercadolivre";
  if (/shopee/.test(s)) return "shopee";
  return "manual";
}
/** Origem do estoque sem assumir: célula vazia = "" (sem dado); só
 *  "Full"/"Ccabos" explícitos (ou outro texto) viram valor gravado. */
export const stockOf = (v: unknown): string => {
  const s = norm(v);
  if (!s || /^(-|—|–|n\/i|nao informado)$/.test(s)) return "";
  if (/full/.test(s)) return "full";
  if (/ccabos|proprio/.test(s)) return "ccabos";
  return s;
};
export const yes = (v: unknown) => v === true || /^(sim|s|x|yes|1|true|recompra)$/.test(norm(v));

/** Só o ID da célula da venda, sem tentar interpretar a data embutida nela. */
const saleIdOf = (v: unknown): string => {
  const s = str(v);
  return (amazonIdOf(s) ?? shopeeIdOf(s) ?? s.match(/\d{6,}/)?.[0] ?? s.replace(/\.0+$/, "")).trim();
};

export function parseInternalRows(rows: unknown[][]): InternalRow[] {
  return parseInternalRowsDetailed(rows).rows;
}

/**
 * Leitor da planilha interna/manual.
 *
 * Data por colunas separadas (fonte da verdade): quando a planilha tem as
 * colunas Dia e Mês, a data é montada por buildDateFromParts a partir de
 * Dia, Mês, Ano e Hora — com precedência sobre qualquer data embutida na
 * célula da venda ou na coluna Data. A correspondência é exata após
 * normalizar (sem acento, minúsculas): "dia" não confunde com
 * "dia da semana". Ano é obrigatório com 4 dígitos: sem ano, ou com
 * dia/mês/hora inválidos, a linha é rejeitada com o motivo em `rejected`
 * e não entra na importação — nunca se usa o ano atual nem a data do
 * servidor. Sem hora, assume 00:00 e marca `hour_assumed_midnight`.
 *
 * Planilhas sem as colunas Dia/Mês usam o parser antigo (data embutida
 * na célula da venda + coluna Ano) como fallback.
 *
 * Linha sem cara de venda (sem SKU, bruto zero/ausente, sem
 * produto/cliente) é separador/cabeçalho de data: não é rejeitada por
 * data/hora, volta marcada `separator` e planInternal a conta como
 * ignorada com motivo, mantendo as somas do relatório fechando.
 */
export function parseInternalRowsDetailed(rows: unknown[][], defaultYear?: number): { rows: InternalRow[]; rejected: RejectedInternalRow[] } {
  const isId = (x: string) => x === "venda" || x === "id da venda" || /^n\S*\s*(de )?venda$/.test(x);
  const isExtra = (x: string) => x === "sku" || x.startsWith("metragem") || x.includes("pedido g3");
  const hi = rows.findIndex((r) => r.map(norm).some(isId) && r.map(norm).some(isExtra));
  if (hi < 0) return { rows: [], rejected: [] };
  const h = (rows[hi] ?? []).map(norm);
  const compact = !h.includes("sku");
  const first = (...is: number[]) => is.find((i) => i >= 0) ?? -1;
  const ix = (...names: string[]) => h.findIndex((x) => names.some((n) => x === n || x.startsWith(n)));
  // Colunas separadas de data: correspondência exata (h já está normalizado).
  const dayCol = h.indexOf("dia");
  const monthCol = h.indexOf("mes");
  const yearCol = first(h.indexOf("ano"), h.indexOf("year"), h.indexOf("exercicio"));
  const hourCol = h.indexOf("hora");
  const hasSeparateDate = dayCol >= 0 && monthCol >= 0;
  const c = {
    nf: first(ix("nf-e saida", "nfe saida"), h.findIndex((x) => x === "nf-e" || x === "nfe")), nfd: ix("nf-e devolucao", "nfe devolucao"),
    g3: first(h.findIndex((x) => x.includes("pedido g3")), h.indexOf("pedido")),
    status: ix("status"), refund: ix("valor estornado", "estorno"),
    client: ix("cliente"), doc: ix("documento"), city: ix("cidade"), id: h.findIndex(isId), date: ix("data"), month: ix("mes"), year: ix("ano", "year", "exercicio"),
    plat: ix("plataforma"), origin: ix("origem"), unitG3: h.findIndex((x) => x === "metro g3" || x === "metro real"), purpose: ix("finalidade"), dest: first(ix("uf", "estado", "destino"), ix("regiao")), sku: h.indexOf("sku"), lance: ix("lance"), qty: ix("unidades", "quantidade", "qtd"), product: ix("produto", "titulo", "descricao"),
    gross: ix("venda bruta"), disc: ix("descontos", "cupons"), fee: ix("tarifa"), ship: ix("envio", "custos envio"), bonus: ix("bonificacao", "bonus"),
    meters: ix("metragem"), totalG3: ix("total g3"), stock: h.findIndex((x) => x === "full" || x.endsWith(" full")), rep: ix("recompra"),
  };
  const at = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
  // Ano da planilha trabalhada sem coluna Ano: nome da aba ("Base De
  // Dados 2026") ou ano explícito predominante nas células de venda
  // (Shopee traz dd/mm/aaaa; ML traz só "2 jul 14:32 hs").
  const cellYears = new Map<number, number>();
  for (const r of rows.slice(hi + 1)) {
    const m = str(at(r, c.id)).match(/\b(20\d{2})\b/);
    if (m) cellYears.set(Number(m[1]), (cellYears.get(Number(m[1])) ?? 0) + 1);
  }
  const sheetYear = defaultYear ?? [...cellYears.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const out: InternalRow[] = [];
  const rejected: RejectedInternalRow[] = [];
  const pendingDate: { row: InternalRow; raw: unknown }[] = [];
  for (const r of rows.slice(hi + 1)) {
    const id = hasSeparateDate ? saleIdOf(at(r, c.id)) : splitSaleCell(at(r, c.id), at(r, c.year) ?? sheetYear).id;
    if (!id) continue;
    // Linha separadora/cabeçalho de data (ex.: FECHAMENTO 2025, IDs
    // 2507036/251008 com serial do Excel na Hora): sem SKU, bruto
    // zero/ausente e sem produto/cliente não é venda — não é rejeitada
    // por data/hora; planInternal a conta como ignorada com motivo.
    // Regra do usuário: linha com nº de venda de verdade NUNCA é
    // separador — só o nº da venda é obrigatório. Complemento manual
    // (só ID + LANCE/metragem, Custo G3, NF-e ou Pedido G3, sem SKU/
    // produto/data/bruto) completa a venda existente; ID longo de
    // plataforma (12+ dígitos) também não é separador. Separador fica
    // só para a linha sem dado nenhum e ID curto de cabeçalho de data.
    const hasComplementData = num(at(r, c.meters)) > 0 || num(at(r, c.lance)) > 0
      || abs(at(r, c.totalG3)) > 0 || abs(at(r, c.unitG3)) > 0
      || !!cleanDocNumber(at(r, c.nf)) || !!cleanDocNumber(at(r, c.g3)) || !!str(at(r, c.status))
      || abs(at(r, c.fee)) > 0 || abs(at(r, c.ship)) > 0 || abs(at(r, c.disc)) > 0
      || num(at(r, c.bonus)) !== 0 || !!str(at(r, c.doc)) || !!str(at(r, c.city)) || !!str(at(r, c.dest));
    const separator = !str(at(r, c.sku)) && !(num(at(r, c.gross)) > 0)
      && !str(at(r, c.client)) && !str(at(r, c.product)) && !(abs(at(r, c.refund)) > 0)
      && !hasComplementData && !/^\d{12,}$/.test(id);
    let saleDate: string | null = null;
    let hourAssumedMidnight = false;
    let assumedRaw: unknown = null;
    let needsAssumedDate = false;
    if (separator) {
      // Sem data: separador não entra no banco, só no relatório.
    } else if (hasSeparateDate) {
      const yearRaw = yearCol >= 0 ? str(at(r, yearCol)) : "";
      // Ano de 2 dígitos na coluna Ano é ano explícito (25 = 2025).
      const yearValue = /^\d{2}$/.test(yearRaw) ? String(Number(yearRaw) <= 49 ? 2000 + Number(yearRaw) : 1900 + Number(yearRaw)) : at(r, yearCol);
      const built = yearCol >= 0
        ? buildDateFromParts(at(r, dayCol), at(r, monthCol), yearValue, hourCol >= 0 ? at(r, hourCol) : undefined)
        : { ok: false as const, error: "sem coluna Ano" };
      if (built.ok) {
        saleDate = built.iso;
        hourAssumedMidnight = built.hourAssumedMidnight;
      } else if (!compact) {
        // Só o nº da venda é obrigatório: sem data válida/sem ano a
        // linha sobe igual, com data assumida do ano predominante da
        // planilha (preenchida no fim, marcada para revisão). Dia/mês
        // aproveitáveis das colunas são mantidos.
        needsAssumedDate = true;
        const mo = parseMonth(at(r, monthCol));
        assumedRaw = mo ? `${str(at(r, dayCol))}/${mo}` : null;
      }
    } else {
      const cell = splitSaleCell(at(r, c.id), at(r, c.year) ?? sheetYear);
      const dateRaw = at(r, c.date) ?? at(r, c.month);
      saleDate = cell.date ?? (dateRaw !== undefined && str(dateRaw) ? parseDate(dateRaw) : null);
      // Sem data válida: sobe igual com data assumida do ano da
      // planilha. Exceção: complemento compacto, que só atualiza venda
      // existente (usa a data dela) e nunca cria venda nova.
      if (!saleDate && !compact) {
        needsAssumedDate = true;
        // Dia/mês da célula da venda ("2 jul 14:32 hs") vencem a
        // coluna Mês sozinha, que assumiria 01/01.
        assumedRaw = dateRaw !== undefined && /\d/.test(str(dateRaw)) ? dateRaw : str(at(r, c.id)) || (dateRaw !== undefined && str(dateRaw) ? dateRaw : null);
      }
    }
    const status = str(at(r, c.status));
    const nfd = cleanDocNumber(at(r, c.nfd));
    // LANCE/METRAGEM = metragem vendida; METRO G3/METRO REAL = preço
    // do metro daquela venda (TOTAL G3 = metro x LANCE, conferido na
    // trabalhada 2026: 2.504 linhas batem). UNIDADES = quantidade.
    const lance = num(at(r, c.lance));
    const meters = c.meters >= 0 && num(at(r, c.meters)) > 0 ? num(at(r, c.meters)) : lance;
    const quantity = c.qty >= 0 && num(at(r, c.qty)) > 0 ? num(at(r, c.qty)) : 1;
    const unit = abs(at(r, c.unitG3));
    const g3Raw = str(at(r, c.totalG3));
    const g3 = g3Raw ? abs(g3Raw) : unit && meters ? Math.round(unit * meters * quantity * 100) / 100 : null;
    const origin = norm(at(r, c.origin));
    const city = str(at(r, c.city));
    const destination = str(at(r, c.dest)) || (regionStates(city) ? city : "");
    const estadoCol = h.indexOf("estado");
    const estadoText = estadoCol >= 0 ? str(at(r, estadoCol)) : "";
    // Estado não é UF: só completa `state` quando é UF/região válida.
    const destUF = toUF(destination);
    const validState = /^[A-Z]{2}$/.test(destUF) || regionStates(destination) ? destUF : "";
    const purpose = str(at(r, c.purpose));
    const row: InternalRow = {
      external_id: id, sku: str(at(r, c.sku)), channel: /amazon/.test(norm(at(r, c.plat))) || /amazon/.test(origin) ? "amazon" : channelOf(at(r, c.plat)),
      invoice_number: cleanDocNumber(at(r, c.nf)), cancel_invoice_number: nfd, internal_order_id: cleanDocNumber(at(r, c.g3)),
      // Cancelamento só com status explícito: NF-e de devolução ou
      // "Não Possui" na coluna não cancela a venda.
      status, is_cancelled: isCancelledStatus(status), refunds: abs(at(r, c.refund)),
      sale_date: saleDate,
      purpose, state: validState, quantity,
      gross: num(at(r, c.gross)), discounts: abs(at(r, c.disc)), platform_fees: abs(at(r, c.fee)),
      shipping_fees: abs(at(r, c.ship)), bonuses: num(at(r, c.bonus)), total_meters: meters,
      g3_cost: g3, g3_unit_cost: c.unitG3 >= 0 && str(at(r, c.unitG3)) ? unit : null, is_ad_sale: c.origin >= 0 ? /public|ads|anunc|patroc/.test(origin) : null, stock_source: c.stock >= 0 ? stockOf(at(r, c.stock)) : null, is_repeat_customer: yes(at(r, c.rep)), compact,
      buyer_name: "", document: "", doc_type: docType(str(at(r, c.doc))) || (norm(purpose) === "cpf" ? "CPF" : norm(purpose) === "cnpj" ? "CNPJ" : ""), city: regionStates(city) ? "" : city,
      hour_assumed_midnight: hourAssumedMidnight,
      ...(estadoText ? { notes: estadoNote(estadoText) } : {}),
      ...(separator ? { separator: true } : {}),
    };
    if (needsAssumedDate) pendingDate.push({ row, raw: assumedRaw });
    out.push(row);
  }
  if (pendingDate.length) {
    const year = predominantYear(out.map((r) => r.sale_date)) ?? sheetYear ?? currentYearSaoPaulo();
    for (const { row, raw } of pendingDate) {
      const assumed = assumedSaleDate(raw, year);
      row.sale_date = assumed.iso;
      row.date_assumed_note = assumed.note;
    }
  }
  return { rows: out, rejected };
}

/**
 * Abas candidatas da planilha interna: abas ocultas são ignoradas
 * (arquivo real tinha Planilha1/Cancelamentos ocultas antes da aba
 * visível 2025, e o leitor pegava a oculta de 84 linhas). Se todas
 * estiverem ocultas, mantém o comportamento antigo (ordem do arquivo).
 */
export function internalSheetNames(wb: XLSX.WorkBook): string[] {
  const meta = new Map((wb.Workbook?.Sheets ?? []).map((s) => [s.name, s.Hidden ?? 0]));
  const visible = wb.SheetNames.filter((n) => !meta.get(n));
  return visible.length ? visible : [...wb.SheetNames];
}

export function parseInternal(buf: ArrayBuffer) {
  const wb = XLSX.read(buf, { type: "array" });
  for (const n of internalSheetNames(wb)) {
    const ws = wb.Sheets[n];
    if (!ws) continue;
    const rows = parseInternalRowsDetailed(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" }), Number(n.match(/\b(20\d{2})\b/)?.[1]) || undefined).rows;
    if (rows.length) return rows;
  }
  return [];
}

/** Como parseInternal, mas devolve também as linhas rejeitadas pelo leitor de data, com o motivo. */
export function parseInternalWithRejections(buf: ArrayBuffer): { rows: InternalRow[]; rejected: RejectedInternalRow[] } {
  const wb = XLSX.read(buf, { type: "array" });
  for (const n of internalSheetNames(wb)) {
    const ws = wb.Sheets[n];
    if (!ws) continue;
    const detailed = parseInternalRowsDetailed(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" }), Number(n.match(/\b(20\d{2})\b/)?.[1]) || undefined);
    if (detailed.rows.length || detailed.rejected.length) return detailed;
  }
  return { rows: [], rejected: [] };
}

export type Existing = { order_key: string; external_id: string; sku: string; channel: string; is_cancelled: boolean; status: string; refunds: number; gross: number; buyer_name?: string; document?: string; sale_date?: string | null;
  title?: string; quantity?: number | null; city?: string; state?: string; cep?: string;
  platform_fees?: number | null; shipping_fees?: number | null; reverse_shipping?: number | null;
  other_fees?: number | null; discounts?: number | null; bonuses?: number | null;
  total_meters?: number | null; g3_cost?: number | null; g3_unit_cost?: number | null;
  invoice_number?: string | null; cancel_invoice_number?: string | null;
  internal_order_id?: string | null; notes?: string | null; purpose?: string;
  stock_source?: string | null; is_ad_sale?: boolean | null; doc_type?: string };

/** Categoria de UMA linha da planilha interna no relatório de importação.
 *  As categorias são disjuntas e somam o total de linhas da planilha:
 *  inserida + complementada + cancelada + ignorada = rows.length. */
export type InternalCategory = "inserida" | "complementada" | "cancelada" | "ignorada";

export type InternalDetail = {
  order_key: string; channel: string; external_id: string; sku: string; title: string; buyer_name: string;
  sale_date: string | null; gross: number; status: string; category: InternalCategory; reason: string;
  invoice_number?: string;
  /** Linha original da planilha (só nas ignoradas): permite abrir, corrigir
   *  e salvar a linha como venda no relatório de importação. */
  row?: InternalRow;
  date_assumed_note?: string;
};

/** Complement existing platform sales; create the ones that are not in the system yet. Never un-cancels.
 *  Cada linha cai em exatamente UMA categoria de `details`, com o motivo
 *  em português claro, para o relatório clicável de importação. */
export function planInternal(rows: InternalRow[], existing: Existing[]) {
  const updates: (Record<string, unknown> & { order_key: string })[] = [];
  const inserts: OrderInput[] = [];
  const details: InternalDetail[] = [];
  let cancelled = 0;
  const seen = new Set<string>();
  // Volume dos inserts manuais nesta leva: o mesmo (canal, venda, SKU)
  // repetido gera vol1, vol2, … em vez de ser descartado pelo `seen`.
  const insertVol = new Map<string, number>();
  // Linhas já processadas por (canal, venda, SKU) quando a venda já
  // existe no banco — decide se a linha complementa um pacote que já
  // existe ou se é um pacote adicional que ainda não está no banco.
  const processedByBase = new Map<string, number>();
  // Vendas já canceladas nesta leva (o cancelamento vale para todos os
  // pacotes da venda, não só para o primeiro).
  const cancelledSales = new Set<string>();
  const base = (r: InternalRow, order_key: string, channel?: string) => ({
    order_key, channel: channel ?? r.channel ?? "manual", external_id: r.external_id, sku: r.sku,
    title: "", buyer_name: "", sale_date: r.sale_date, gross: Number(r.gross) || 0,
    status: r.status ?? "", invoice_number: r.invoice_number ?? "", ...(r.date_assumed_note ? { date_assumed_note: r.date_assumed_note } : {}),
  });
  // Regra da venda: duas linhas da mesma venda são o mesmo pacote só
  // quando TODOS os campos batem. Basta 1 campo diferente (bruto,
  // LANCE, NF-e, Pedido G3, data, cliente…) para ser outro pacote —
  // que entra em vez de ser descartado como "linha repetida".
  const ROW_FIELDS = ["sku", "gross", "quantity", "total_meters", "g3_cost", "g3_unit_cost", "invoice_number", "internal_order_id", "sale_date", "doc_type", "city", "state", "platform_fees", "shipping_fees", "discounts", "bonuses", "refunds", "purpose"] as const;
  const differingFields = (a: InternalRow, b: InternalRow): string[] =>
    ROW_FIELDS.filter((f) => String(a[f] ?? "") !== String(b[f] ?? ""));
  // Linha que tocou cada pacote pela primeira vez nesta leva.
  const touchedRow = new Map<string, InternalRow>();
  // Pacotes criados nesta leva, por venda — a linha de cancelamento
  // cancela o que acabou de ser criado, em vez de virar outro pacote.
  const insertedBySale = new Map<string, OrderInput[]>();
  // Identidade da venda: o ID da planilha pode vir repetido para vendas
  // diferentes. Cliente/documento diferentes, junto com SKU e valor
  // diferentes, indicam outra venda — ela recebe o segmento
  // `external_id#2` na order_key (o external_id exibido continua o da
  // planilha) e nunca cancela/complementa a venda do outro cliente.
  // Sem essa separação, o cancelamento de uma venda caía na outra só
  // porque o ID era igual.
  type SaleIdentity = {
    key: string; segment: string; channel: string; external_id: string;
    skus: Set<string>; grosses: number[]; existing: Existing[]; cancelled: boolean;
  };
  const identities: SaleIdentity[] = [];
  const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  const addIdentityMeta = (identity: SaleIdentity, sku: string, gross: number, cancelled = false) => {
    if (cancelled) identity.cancelled = true;
    if (sku) identity.skus.add(sku);
    if (Number(gross) > 0 && !identity.grosses.some((g) => Math.abs(g - Number(gross)) < 0.005)) identity.grosses.push(Number(gross));
  };
  for (const e of existing) {
    const segment = saleIdentitySegment(e);
    const key = `${e.channel}|${segment}`;
    let identity = identities.find((x) => x.key === key);
    if (!identity) {
      identity = { key, segment, channel: e.channel, external_id: e.external_id, skus: new Set(), grosses: [], existing: [], cancelled: false };
      identities.push(identity);
    }
    identity.existing.push(e);
    addIdentityMeta(identity, e.sku, Number(e.gross), e.is_cancelled);
  }
  const identityMatches = (r: InternalRow, identity: SaleIdentity): boolean => {
    // LGPD: sem nome/documento. ID repetido só separa quando a linha
    // cancelada tem SKU e bruto diferentes da venda ativa (outra
    // venda); pacotes ativos de SKUs diferentes seguem a mesma venda.
    const skuDiff = !!r.sku && identity.skus.size > 0 && !identity.skus.has(r.sku);
    const grossDiff = Number(r.gross) > 0 && identity.grosses.length > 0 &&
      !identity.grosses.some((g) => Math.abs(g - Number(r.gross)) < 0.005);
    if (skuDiff && grossDiff && r.is_cancelled !== identity.cancelled) return false;
    if (skuDiff && grossDiff && identity.existing.length > 0 && r.is_cancelled && !identity.cancelled) return false;
    return true;
  };
  const resolveIdentity = (r: InternalRow): { identity: SaleIdentity; distinct: boolean } => {
    const sameId = identities.filter((x) => x.external_id === r.external_id);
    // Pré-cadastro manual (canal manual) é candidato em qualquer canal
    // da planilha: sem isso a linha interna com plataforma preenchida
    // criava uma venda duplicada em vez de complementar o manual — e,
    // em 2025, furaria a blindagem das vendas registradas.
    const candidates = sameId.filter((x) => !r.channel || x.channel === r.channel || x.channel === "manual");
    const matching = candidates.find((x) => identityMatches(r, x));
    if (matching) return { identity: matching, distinct: false };
    // Cancelamento com canal em branco/diferente ainda encontra a venda
    // criada nesta leva em outro canal, desde que cliente/SKU/valor batam.
    if (r.is_cancelled) {
      const otherChannel = sameId.find((x) => x.channel !== r.channel && identityMatches(r, x));
      if (otherChannel) return { identity: otherChannel, distinct: false };
    }
    const channel = r.channel ?? candidates[0]?.channel ?? "manual";
    let segment = r.external_id;
    if (candidates.length) {
      const suffixes = candidates.filter((x) => x.channel === channel).map((x) => {
        const m = x.segment.match(/#(\d+)$/);
        return m ? Number(m[1]) : 1;
      });
      segment = `${r.external_id}#${Math.max(1, ...suffixes) + 1}`;
    }
    const identity: SaleIdentity = {
      key: `${channel}|${segment}`, segment, channel, external_id: r.external_id,
      skus: new Set(), grosses: [], existing: [], cancelled: false,
    };
    identities.push(identity);
    return { identity, distinct: candidates.length > 0 };
  };
  // Próximo volume extra para (canal, identidade da venda, SKU): maior
  // volume que já existe no banco para esse SKU + os extras já criados
  // nesta leva + 1.
  const extraVol = (channel: string, segment: string, sku: string): number => {
    const volBase = `${channel}|${segment}|${sku}`;
    const dbMax = Math.max(0, ...existing.filter((x) => x.channel === channel && saleIdentitySegment(x) === segment && x.sku === sku).map((x) => volumeOfOrderKey(x.order_key)));
    const extra = insertVol.get(volBase) ?? 0;
    insertVol.set(volBase, extra + 1);
    return dbMax + extra + 1;
  };
  for (const r of rows) {
    // Separador/cabeçalho de data: ignorada com motivo, sem `row`
    // (não oferece "Salvar como venda") e sem tocar em nenhuma venda.
    if (r.separator) {
      details.push({ ...base(r, ""), category: "ignorada", reason: "Linha sem venda (separador/cabeçalho) — ignorada" });
      continue;
    }
    const { identity, distinct: distinctIdentity } = resolveIdentity(r);
    addIdentityMeta(identity, r.sku, r.gross, r.is_cancelled);
    // Candidatos em ordem de volume, só da identidade resolvida: o
    // complemento (sem volume na planilha) atualiza o primeiro pacote
    // (vol1) quando há vários pacotes do mesmo SKU; pacotes seguintes
    // só são tocados por uma linha que os identifique individualmente.
    const cands = [...identity.existing]
      .sort((a, b) => volumeOfOrderKey(a.order_key) - volumeOfOrderKey(b.order_key));
    // Complemento sem SKU (só ID + LANCE/G3/NF-e) casa com a venda
    // existente pelo nº, mesmo com vários pacotes — completa em ordem
    // de volume, nunca cria venda duplicada.
    let e = cands.find((x) => x.sku === r.sku) ?? (cands.length === 1 || r.compact || !r.sku ? cands[0] : undefined);
    // Ano blindado (2024): linha com data de 2024 não cria, não
    // complementa, não cancela e não altera preço — e complemento
    // compacto (sem data) mirando venda existente de 2024 também não
    // altera nada. Sem `row` no detalhe: não oferece "Salvar como venda".
    const lockedYear = lockedYearOf(r.sale_date) ?? cands.map((x) => lockedYearOf(x.sale_date)).find((y) => y != null) ?? null;
    if (lockedYear != null) {
      details.push({ ...base(r, e?.order_key ?? ""), category: "ignorada", reason: lockedYearReason(lockedYear) });
      continue;
    }
    // Vendas existentes blindadas (2025): se a venda já está no banco
    // (inclusive pré-cadastro manual aguardando a plataforma), a linha
    // não complementa, não cancela e não vira pacote novo — a outra
    // planilha de 2025 entra só com vendas novas. Venda criada nesta
    // mesma importação não está em identity.existing, então os
    // pacotes e o cancelamento dela seguem normais. Sem `row`: não
    // oferece "Salvar como venda".
    const existingBlindYear = identity.existing.length
      ? existingLockedYearOf(r.sale_date) ?? cands.map((x) => existingLockedYearOf(x.sale_date)).find((y) => y != null) ?? null
      : null;
    if (existingBlindYear != null) {
      details.push({ ...base(r, e?.order_key ?? cands[0]?.order_key ?? ""), category: "ignorada", reason: existingLockedReason(existingBlindYear) });
      continue;
    }
    const extra = {
      invoice_number: r.invoice_number, cancel_invoice_number: r.cancel_invoice_number, internal_order_id: r.internal_order_id,
      total_meters: r.total_meters, g3_cost: r.g3_cost, ...(r.g3_unit_cost != null ? { g3_unit_cost: r.g3_unit_cost } : {}), is_repeat_customer: r.is_repeat_customer, purpose: r.purpose,
      ...(r.is_ad_sale !== null ? { is_ad_sale: r.is_ad_sale } : {}),
    };
    // Origem do estoque sem assumir Ccabos: venda nova grava "" quando
    // a planilha não preenche; atualização só toca no campo quando a
    // planilha tem a coluna (null = sem coluna, preserva o gravado).
    const insertExtra = { ...extra, stock_source: r.stock_source ?? "", ...(r.notes ? { notes: r.notes } : {}) };
    const updateExtra = { ...extra, ...(r.stock_source !== null ? { stock_source: r.stock_source } : {}) };
    // Cancelada limpa (regra 2026-12-15): bruto mantido, estorno =
    // bruto, taxas/frete/cupons/bônus/Custo G3 zerados. Do complemento
    // só entram NF-e, NF-e de devolução e Pedido G3 quando preenchidos
    // (campo vazio não apaga o gravado); LANCE/SKU/cliente ficam.
    const cancelExtra = Object.fromEntries(
      Object.entries({
        invoice_number: r.invoice_number, cancel_invoice_number: r.cancel_invoice_number,
        internal_order_id: r.internal_order_id,
      }).filter(([, v]) => v !== "" && v != null),
    );
    // Pacote adicional desta venda: registra em insertedBySale para a
    // linha de cancelamento cancelar o que foi criado nesta leva.
    const pushExtraPackage = (channel: string, vol: number, fallbackDate?: string | null): string | null => {
      const saleDate = (r.date_assumed_note ? fallbackDate ?? r.sale_date : r.sale_date ?? fallbackDate) ?? null;
      if (!saleDate) return null;
      const key = orderKeyWithVolume(channel, identity.segment, r.sku, vol);
      const pkgCancelled = r.is_cancelled || cancelledSales.has(identity.key) || cands.some((x) => x.is_cancelled);
      const ins: OrderInput = cleanCancelledRow({
        order_key: key, channel, external_id: r.external_id, sale_date: saleDate,
        status: pkgCancelled ? (r.status || "Cancelado") : (r.status || "Concluída"), is_cancelled: pkgCancelled, sku: r.sku, title: "", quantity: r.quantity,
        gross: r.gross, platform_fees: r.platform_fees, shipping_fees: r.shipping_fees, reverse_shipping: 0, other_fees: 0,
        bonuses: r.bonuses, refunds: r.refunds, discounts: r.discounts,
        buyer_name: "", document: "", doc_type: r.doc_type, city: r.city, state: r.state, cep: "", ...insertExtra, is_ad_sale: !!r.is_ad_sale,
      });
      inserts.push(ins);
      insertedBySale.set(identity.key, [...(insertedBySale.get(identity.key) ?? []), ins]);
      return key;
    };

    // Padrão 2026/2027+: importação só inclui informação nova.
    // Venda já cadastrada: só campo vazio/zero é completado, nada é
    // sobrescrito/alterado/excluído. EXCEÇÃO: cancelamento de venda
    // existente a planilha aplica (cancelada limpa); nova entra normal.
    // Pacote adicional (linha além dos pacotes cadastrados) é
    // informação nova e entra sem tocar nos cadastrados.
    const preserve = isPreserveYear(r.sale_date, ...cands.map((x) => x.sale_date));
    if (preserve && identity.existing.length && r.is_cancelled && cands.some((x) => !x.is_cancelled)) {
      // EXCEÇÃO ao preservar (2026-12-17): a planilha PODE cancelar
      // venda já cadastrada. Cancelada limpa em todos os pacotes:
      // bruto mantido (sem bruto gravado, entra o da planilha no
      // pacote casado), estorno = bruto, resto zerado — R$ 0.
      // Blindados 2024/2025 já saíram acima.
      cancelledSales.add(identity.key);
      let totalGross = 0;
      for (const cand of cands) {
        const grossFinal = Number(cand.gross) || (cand === e ? Number(r.gross) || 0 : 0);
        totalGross += grossFinal;
        const d = sheetDateOverride(cand.sale_date, r.sale_date, r.date_assumed_note);
        const cancelNotes = appendNotes(cand.notes, r.notes);
        updates.push({
          order_key: cand.order_key, channel: cand.channel, external_id: cand.external_id, ...cancelExtra,
          ...(cancelNotes ? { notes: cancelNotes } : {}),
          is_cancelled: true, status: r.status || "Cancelado", gross: grossFinal,
          ...cancelledCleanFields(grossFinal),
          ...(d ? { sale_date: d } : {}),
        });
        if (!cand.is_cancelled) cancelled++;
        seen.add(cand.order_key);
      }
      details.push({ ...base(r, e?.order_key ?? cands[0]?.order_key ?? ""), invoice_number: cands.find((x) => x.invoice_number)?.invoice_number ?? r.invoice_number ?? "", gross: totalGross, category: "cancelada", reason: `Cancelada na planilha, estava como venda no sistema. Cancelamento aplicado (exceção ao preservar): cancelada limpa em ${cands.length} pacote(s), estorno ${fmtBRL(totalGross)}, resto zerado — resultado R$ 0.`, row: r });
      continue;
    }
    if (preserve && identity.existing.length && e) {
      // Linha repetida do mesmo pacote nesta leva com dado diferente
      // é pacote adicional: cai no fluxo normal de pacote extra.
      if (!seen.has(e.order_key)) {
        seen.add(e.order_key);
        touchedRow.set(e.order_key, r);
        const baseKey = `${identity.key}|${r.sku}`;
        processedByBase.set(baseKey, (processedByBase.get(baseKey) ?? 0) + 1);
        if (e.is_cancelled && !r.is_cancelled) {
          let dateApplied = false;
          for (const cand of cands) {
            const d = sheetDateOverride(cand.sale_date, r.sale_date, r.date_assumed_note);
            const n = cand === e ? appendNotes(cand.notes, r.notes) : null;
            if (d || n) { updates.push({ order_key: cand.order_key, channel: cand.channel, external_id: cand.external_id, ...(d ? { sale_date: d } : {}), ...(n ? { notes: n } : {}) }); dateApplied = true; }
          }
          details.push({ ...base(r, e.order_key), category: "ignorada", reason: `Já cancelada — a planilha antiga não desfaz o cancelamento.${dateApplied ? " Data/hora da planilha aplicada." : ""}`, row: r });
          continue;
        }
        const incoming: Record<string, unknown> = {
          sku: r.sku, quantity: r.quantity, gross: r.gross,
          platform_fees: r.platform_fees, shipping_fees: r.shipping_fees,
          discounts: r.discounts, bonuses: r.bonuses, refunds: r.refunds,
          buyer_name: "", document: "", doc_type: r.doc_type, city: r.city, state: r.state,
          total_meters: r.total_meters, g3_cost: r.g3_cost, g3_unit_cost: r.g3_unit_cost,
          invoice_number: r.invoice_number, cancel_invoice_number: r.cancel_invoice_number,
          internal_order_id: r.internal_order_id, purpose: r.purpose, notes: r.notes,
          stock_source: r.stock_source ?? undefined,
          is_ad_sale: r.is_ad_sale ?? undefined, status: r.status,
        };
        // Cancelada já cadastrada não recebe custo/taxa de volta.
        if (e.is_cancelled) { delete incoming["g3_cost"]; delete incoming["g3_unit_cost"]; }
        const { patch, filled } = fillOnlyEmpty(e as unknown as Record<string, unknown>, incoming,
          [["sku", "SKU"], ["quantity", "quantidade"], ["gross", "bruto"], ["platform_fees", "tarifa"],
           ["shipping_fees", "frete"], ["discounts", "cupom"], ["bonuses", "bônus"], ["refunds", "estorno"],
           ["doc_type", "venda (B2B/B2C)"], ["city", "cidade"], ["state", "UF/região"],
           ["total_meters", "LANCE"], ["g3_cost", "Custo G3"], ["g3_unit_cost", "METRO G3"],
           ["invoice_number", "NF-e"], ["cancel_invoice_number", "NF-e de devolução"],
           ["internal_order_id", "Pedido G3"], ["purpose", "finalidade"], ["stock_source", "estoque"],
           ["is_ad_sale", "publicidade"], ["status", "status"]]);
        const appendedNotes = appendNotes(e.notes, r.notes);
        if (appendedNotes && patch["notes"] === undefined) { patch["notes"] = appendedNotes; filled.push("observação (Estado)"); }
        const dateOverride = sheetDateOverride(e.sale_date, r.sale_date, r.date_assumed_note);
        if (dateOverride) { patch["sale_date"] = dateOverride; filled.push("data/hora"); }
        if (!filled.length) {
          details.push({ ...base(r, e.order_key), category: "ignorada", reason: `Sem campo vazio a completar: ${ALREADY_REGISTERED_REASON}.`, row: r });
          continue;
        }
        updates.push({ order_key: e.order_key, channel: e.channel, external_id: e.external_id, ...patch });
        for (const cand of cands) {
          if (cand.order_key === e.order_key) continue;
          const d = sheetDateOverride(cand.sale_date, r.sale_date, r.date_assumed_note);
          if (d) updates.push({ order_key: cand.order_key, channel: cand.channel, external_id: cand.external_id, sale_date: d });
        }
        details.push({ ...base(r, e.order_key), category: "complementada", reason: `Completou só campo vazio (${filled.join(", ")}); dado já cadastrado preservado${dateOverride ? ", exceto data/hora da planilha" : ""}.` });
        continue;
      }
    }

    // Sem linha extra de cancelamento: na regra da cancelada limpa o
    // bruto conta uma vez só, com estorno igual — a 2ª linha da
    // planilha não vira pacote novo (inflaria o bruto).
    // Cancelamento: vale para a venda inteira — todos os pacotes dela
    // são cancelados juntos, com o estorno de cada um. Uma linha de
    // cancelamento não cria pacote novo nem complementa só o vol1.
    // Fica ANTES do complemento compacto: a 2ª linha da venda, que
    // sinaliza o cancelamento (custos zerados, estorno), cancelava a
    // venda — mas caía no "linha repetida" do complemento e era descartada.
    if (e && r.is_cancelled && !cancelledSales.has(identity.key)) {
      cancelledSales.add(identity.key);
      // Todos os pacotes limpam, inclusive os já cancelados de antes
      // da regra (taxas/G3 antigos zeram na re-subida).
      for (const cand of cands) {
        // Pré-cadastro sem bruto: o bruto da linha de cancelamento
        // entra no pacote casado (senão a venda some do fechamento).
        const grossFinal = Number(cand.gross) || (cand === e ? Number(r.gross) || 0 : 0);
        const candNotes = appendNotes(cand.notes, r.notes);
        updates.push({
          order_key: cand.order_key, channel: cand.channel, external_id: cand.external_id, ...cancelExtra, is_cancelled: true,
          ...(candNotes ? { notes: candNotes } : {}),
          ...(r.sale_date && !r.date_assumed_note ? { sale_date: r.sale_date } : {}),
          ...(r.state ? { state: r.state } : {}),
          ...(r.city ? { city: r.city } : {}),
          status: r.status || "Cancelado", gross: grossFinal,
          ...cancelledCleanFields(grossFinal),
        });
        if (!cand.is_cancelled) cancelled++;
      }
      details.push({ ...base(r, e.order_key), category: "cancelada", reason: `Cancelada limpa em ${cands.length} pacote(s): bruto mantido, estorno ${fmtBRL(cands.reduce((s, x) => s + (Number(x.gross) || 0), 0))}, taxas/frete/cupons/bônus/Custo G3 zerados — resultado R$ 0.`, row: r });
      continue;
    }
    if (r.compact) {
      if (!e) {
        details.push({ ...base(r, ""), category: "ignorada", reason: "Venda não encontrada no sistema — o complemento só atualiza vendas existentes.", row: r });
        continue;
      }
      if (seen.has(e.order_key)) {
        const prev = touchedRow.get(e.order_key);
        const diffs = prev ? differingFields(r, prev) : [];
        // Linha com 1 campo diferente já é outro pacote — inclui em vez
        // de descartar. Só vale quando a linha traz dados de venda
        // (bruto, cliente…); o complemento puro (só metragem/Pedido G3)
        // continua complementando.
        if (diffs.length > 0 && (r.gross > 0 || r.buyer_name || r.status)) {
          const vol = extraVol(e.channel, identity.segment, r.sku);
          const key = pushExtraPackage(e.channel, vol, e.sale_date);
          if (!key) {
            details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Data da venda ausente ou inválida — pacote não criado e nenhuma data foi inventada.", row: r });
            continue;
          }
          details.push({ ...base(r, key), category: "inserida", reason: `Pacote ${vol} adicional da mesma venda — difere em: ${diffs.join(", ")}.` });
          continue;
        }
        details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Linha repetida para a mesma venda na planilha — só a primeira foi considerada.", row: r });
        continue;
      }
      seen.add(e.order_key);
      touchedRow.set(e.order_key, r);
      const add: Record<string, unknown> = { order_key: e.order_key, channel: e.channel, external_id: e.external_id };
      const received: string[] = [];
      const compactDate = sheetDateOverride(e.sale_date, r.sale_date, r.date_assumed_note);
      if (compactDate) { add["sale_date"] = compactDate; received.push(`data/hora ${compactDate.slice(0, 16).replace("T", " ")}`); }
      if (r.internal_order_id) { add["internal_order_id"] = r.internal_order_id; received.push(`Pedido G3 ${r.internal_order_id}`); }
      if (r.total_meters) { add["total_meters"] = r.total_meters; received.push(`metragem ${r.total_meters} m`); }
      if (r.invoice_number) { add["invoice_number"] = r.invoice_number; received.push(`NF-e ${r.invoice_number}`); }
      const compactNotes = appendNotes(e.notes, r.notes);
      if (compactNotes) { add["notes"] = compactNotes; received.push("observação (Estado)"); }
      // Venda já cancelada: complemento não reintroduz custo — só
      // LANCE, NF-e e Pedido G3 entram; a limpeza é reaplicada.
      if (!e.is_cancelled && r.g3_cost != null) { add["g3_cost"] = r.g3_cost; received.push(`Total G3 ${fmtBRL(r.g3_cost)}`); }
      if (!e.is_cancelled && r.g3_unit_cost != null) { add["g3_unit_cost"] = r.g3_unit_cost; received.push(`METRO G3 ${fmtBRL(r.g3_unit_cost)}`); }
      if (e.is_cancelled) Object.assign(add, { is_cancelled: true, gross: Number(e.gross) || 0, ...cancelledCleanFields(Number(e.gross) || 0) });
      if (!received.length) {
        details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Nada a complementar — sem Pedido G3, metragem, NF-e, Custo G3 nem data/hora nova.", row: r });
        continue;
      }
      updates.push(add);
      details.push({ ...base(r, e.order_key), category: "complementada", reason: `Recebeu: ${received.join("; ")}.` });
      continue;
    }
    if (e) {
      // Segunda linha de cancelamento da mesma venda nesta leva: os
      // pacotes já foram todos cancelados acima — não duplica o estorno.
      if (r.is_cancelled && cancelledSales.has(identity.key)) {
        details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Cancelamento já aplicado a todos os pacotes desta venda nesta importação.", row: r });
        continue;
      }
      // Bater todos os dados da venda: a planilha pode trazer N linhas
      // para a mesma venda e o banco só ter M pacotes (M < N).
      // As linhas excedentes são pacotes adicionais da mesma venda
      // (mesma NF-e e Pedido G3) — criadas como vol M+1, M+2…, nunca
      // descartadas como "linha repetida". As linhas até M complementam
      // os pacotes existentes, na ordem (vol1, vol2, …), não sempre o vol1.
      // Atenção: o SKU da planilha interna nem sempre é igual ao SKU
      // que veio da plataforma (ex.: "Desova/Cabo" na planilha) — por
      // isso, quando nenhum pacote do banco tem o SKU da linha, a
      // comparação usa todos os pacotes da venda (o mesmo critério que
      // já localizava a venda para complementar). Sem isso, a 2ª e a 3ª
      // linhas caíam de novo no "linha repetida".
      const sameSku = cands.filter((x) => x.sku === r.sku);
      const pkgList = sameSku.length > 0 ? sameSku : cands;
      {
        const baseKey = `${identity.key}|${r.sku}`;
        const idx = processedByBase.get(baseKey) ?? 0;
        processedByBase.set(baseKey, idx + 1);
        if (idx >= pkgList.length) {
          const vol = idx + 1;
          const key = pushExtraPackage(r.channel ?? e.channel, vol, e.sale_date);
          if (!key) {
            details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Data da venda ausente ou inválida — pacote não criado e nenhuma data foi inventada.", row: r });
            continue;
          }
          details.push({ ...base(r, key), category: "inserida", reason: `Pacote ${vol} adicional da mesma venda — mesma NF-e e Pedido G3, criado em vez de descartado.` });
          continue;
        }
        e = pkgList[idx]!;
        if (preserve) {
          // Linha com SKU diferente do pacote cadastrado é pacote
          // adicional (informação nova), não complemento dele.
          if (r.sku && e.sku && r.sku !== e.sku) {
            const vol = extraVol(r.channel ?? e.channel, identity.segment, r.sku);
            const key = pushExtraPackage(r.channel ?? e.channel, vol, e.sale_date);
            if (key) {
              details.push({ ...base(r, key), category: "inserida", reason: `Pacote ${vol} adicional da mesma venda — SKU ${r.sku} não estava cadastrado.` });
              continue;
            }
          }
          const d = sheetDateOverride(e.sale_date, r.sale_date, r.date_assumed_note);
          if (d) updates.push({ order_key: e.order_key, channel: e.channel, external_id: e.external_id, sale_date: d });
          details.push({ ...base(r, e.order_key), category: "ignorada", reason: `Sem campo vazio a completar: ${ALREADY_REGISTERED_REASON}.${d ? " Data/hora da planilha aplicada." : ""}`, row: r });
          continue;
        }
      }
      if (seen.has(e.order_key)) {
        const prev = touchedRow.get(e.order_key);
        const diffs = prev ? differingFields(r, prev) : [];
        // A linha caiu no mesmo pacote, mas tem 1 campo diferente:
        // é outro pacote — inclui em vez de descartar como repetida.
        if (diffs.length > 0) {
          const channel = r.channel ?? e.channel;
          const vol = extraVol(channel, identity.segment, r.sku);
          const key = pushExtraPackage(channel, vol, e.sale_date);
          if (!key) {
            details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Data da venda ausente ou inválida — pacote não criado e nenhuma data foi inventada.", row: r });
            continue;
          }
          details.push({ ...base(r, key), category: "inserida", reason: `Pacote ${vol} adicional da mesma venda — difere em: ${diffs.join(", ")}.` });
          continue;
        }
        details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Linha repetida para a mesma venda na planilha — só a primeira foi considerada.", row: r });
        continue;
      }
      seen.add(e.order_key);
      touchedRow.set(e.order_key, r);
      const becomesCancelled = r.is_cancelled && !e.is_cancelled;
      if (becomesCancelled) {
        cancelled++;
        const singleCancelNotes = appendNotes(e.notes, r.notes);
        updates.push({
          order_key: e.order_key, channel: e.channel, external_id: e.external_id, ...cancelExtra, is_cancelled: true,
          ...(singleCancelNotes ? { notes: singleCancelNotes } : {}),
          ...(r.sale_date && !r.date_assumed_note ? { sale_date: r.sale_date } : {}),
          ...(r.state ? { state: r.state } : {}),
          ...(r.city ? { city: r.city } : {}),
          status: r.status || "Cancelado", gross: Number(e.gross) || Number(r.gross) || 0,
          ...cancelledCleanFields(Number(e.gross) || Number(r.gross) || 0),
        });
        details.push({ ...base(r, e.order_key), category: "cancelada", reason: `Cancelada limpa: bruto mantido, estorno ${fmtBRL(Number(e.gross) || 0)}, resto zerado — resultado R$ 0.`, row: r });
        continue;
      }
      const isC = e.is_cancelled || r.is_cancelled;
      // O que a linha realmente traz de novo para a venda existente.
      const received: string[] = [];
      if (r.invoice_number) received.push(`NF-e ${r.invoice_number}`);
      if (r.cancel_invoice_number) received.push(`NF-e de devolução ${r.cancel_invoice_number}`);
      if (r.internal_order_id) received.push(`Pedido G3 ${r.internal_order_id}`);
      if (r.total_meters) received.push(`metragem ${r.total_meters} m`);
      if (!isC && r.g3_cost != null) received.push(`Total G3 ${fmtBRL(r.g3_cost)}`);
      if (!isC && r.g3_unit_cost != null) received.push(`METRO G3 ${fmtBRL(r.g3_unit_cost)}`);
      // Data assumida (linha de complemento sem data) não sobrescreve a
      // data real da venda existente.
      if (r.sale_date && !r.date_assumed_note) received.push(`data ${r.sale_date.slice(0, 10)}`);
      if (r.state) received.push(`região/UF ${r.state}`);
      if (r.city) received.push(`cidade ${r.city}`);
      if (r.purpose) received.push(`finalidade ${r.purpose}`);
      const mergedNotes = appendNotes(e.notes, r.notes);
      if (mergedNotes) received.push("observação (Estado)");
      if (!received.length) {
        details.push({ ...base(r, e.order_key), category: "ignorada", reason: "Já complementada, sem mudança.", row: r });
        continue;
      }
      // Complemento só grava o que a linha traz: campo vazio/zero da
      // planilha de complemento não apaga NF-e, Pedido G3, LANCE ou
      // Custo G3 já gravados na venda existente.
      const sparseExtra = Object.fromEntries(Object.entries(updateExtra).filter(([, v]) => v !== "" && v !== null && v !== undefined && v !== 0));
      updates.push({
        order_key: e.order_key, channel: e.channel, external_id: e.external_id, ...sparseExtra, is_cancelled: isC,
        ...(mergedNotes ? { notes: mergedNotes } : {}),
        ...(r.sale_date && !r.date_assumed_note ? { sale_date: r.sale_date } : {}),
        ...(r.state ? { state: r.state } : {}),
        ...(r.city ? { city: r.city } : {}),
        status: e.status,
        refunds: Number(e.refunds),
        // Já cancelada: complemento preserva LANCE/NF-e/Pedido G3 e
        // reaplica a limpeza (sem reintroduzir custo/taxas).
        ...(isC ? cancelledCleanFields(Number(e.gross) || 0) : {}),
      });
      details.push({ ...base(r, e.order_key), category: "complementada", reason: `Recebeu: ${received.join("; ")}.` });
    } else {
      // Linha de cancelamento de uma venda criada nesta mesma importação
      // (a 1ª linha, integrada, acabou de entrar): cancela e limpa os
      // pacotes que acabaram de ser criados, sem linha extra.
      if (r.is_cancelled) {
        if (cancelledSales.has(identity.key)) {
          details.push({ ...base(r, ""), category: "ignorada", reason: "Já cancelada — a planilha antiga não desfaz o cancelamento.", row: r });
          continue;
        }
        // Só cancela pacotes da mesma identidade. Se o ID veio repetido
        // para outro cliente/SKU/valor, a identidade é outra e esta
        // linha cria a venda cancelada dela, sem tocar na primeira.
        const created = (insertedBySale.get(identity.key) ?? []).filter((x) => !x.is_cancelled);
        if (created.length > 0) {
          cancelledSales.add(identity.key);
          for (const ins of created) {
            ins.is_cancelled = true;
            ins.status = r.status || "Cancelado";
            Object.assign(ins, cancelledCleanFields(Number(ins.gross) || 0));
            if (r.invoice_number) ins.invoice_number = r.invoice_number;
            if (r.cancel_invoice_number) ins.cancel_invoice_number = r.cancel_invoice_number;
            if (r.internal_order_id) ins.internal_order_id = r.internal_order_id;
          }
          cancelled += created.length;
          details.push({ ...base(r, created[0]!.order_key), category: "cancelada", reason: `Cancelada limpa em ${created.length} pacote(s): estorno ${fmtBRL(created.reduce((s, x) => s + (Number(x.gross) || 0), 0))}, resto zerado — resultado R$ 0.`, row: r });
          continue;
        }
      }
      if (!r.sale_date) {
        details.push({ ...base(r, ""), category: "ignorada", reason: "Data da venda ausente ou inválida — venda não criada e nenhuma data foi inventada.", row: r });
        continue;
      }
      const channel = identity.channel;
      const volBase = `${identity.key}|${r.sku}`;
      const vol = (insertVol.get(volBase) ?? 0) + 1;
      insertVol.set(volBase, vol);
      const key = orderKeyWithVolume(channel, identity.segment, r.sku, vol);
      seen.add(key);
      touchedRow.set(key, r);
      if (r.is_cancelled) cancelled++;
      const ins: OrderInput = cleanCancelledRow({
        order_key: key, channel, external_id: r.external_id, sale_date: r.sale_date,
        status: r.is_cancelled ? (r.status || "Cancelado") : (r.status || "Concluída"), is_cancelled: r.is_cancelled, sku: r.sku, title: "", quantity: r.quantity,
        gross: r.gross, platform_fees: r.platform_fees, shipping_fees: r.shipping_fees, reverse_shipping: 0, other_fees: 0,
        bonuses: r.bonuses, refunds: r.refunds, discounts: r.discounts,
        buyer_name: "", document: "", doc_type: r.doc_type, city: r.city, state: r.state, cep: "", ...insertExtra, is_ad_sale: !!r.is_ad_sale,
      });
      inserts.push(ins);
      insertedBySale.set(identity.key, [...(insertedBySale.get(identity.key) ?? []), ins]);
      details.push({
        ...base(r, key, channel),
        category: r.is_cancelled ? "cancelada" : "inserida",
        reason: distinctIdentity
          ? `ID repetido de outra venda — separado pelo cliente, SKU e valor; ${r.is_cancelled ? `cancelamento registrado com estorno ${fmtBRL(r.gross)}` : "venda nova criada"} sem tocar na venda do outro cliente.`
          : r.is_cancelled
            ? `Cancelamento sem linha integrada — venda cancelada registrada com bruto e estorno de ${fmtBRL(r.gross)} (resto zerado).`
            : identity.existing.length > 0
              ? `Pacote adicional da mesma venda — SKU ${r.sku || "(sem SKU)"} não estava nos pacotes cadastrados; criado sem apagar os demais.`
              : "Venda nova criada a partir da planilha interna.",
        ...(r.is_cancelled ? { row: r } : {}),
      });
    }
  }
  // Garantia: toda venda marcada "cancelada" no relatório tem que
  // existir no banco como venda cancelada — o dinheiro entrou (bruto)
  // e saiu (estorno), então precisa constar no fechamento. Se o detalhe
  // não tem um write correspondente (update/insert), cria a venda
  // cancelada a partir da linha original, em vez de deixar o
  // cancelamento só no relatório.
  const writtenKeys = new Set<string>([
    ...updates.map((u) => String((u as { order_key?: unknown }).order_key ?? "")),
    ...inserts.map((i) => i.order_key),
  ]);
  for (const d of details) {
    if (d.category !== "cancelada" || !d.row) continue;
    if (writtenKeys.has(d.order_key)) continue;
    const r = d.row;
    if (!r.sale_date) {
      d.category = "ignorada";
      d.reason = "Data da venda ausente ou inválida — cancelamento não registrado e nenhuma data foi inventada.";
      continue;
    }
    const channel = r.channel ?? "manual";
    const key = d.order_key || orderKeyWithVolume(channel, r.external_id, r.sku, 1);
    if (writtenKeys.has(key)) continue;
    inserts.push(cleanCancelledRow({
      order_key: key, channel, external_id: r.external_id,
      sale_date: r.sale_date,
      status: r.status || "Cancelado", is_cancelled: true, sku: r.sku, title: "",
      quantity: r.quantity, gross: r.gross, platform_fees: r.platform_fees,
      shipping_fees: r.shipping_fees, reverse_shipping: 0, other_fees: 0,
      bonuses: r.bonuses, refunds: r.refunds, discounts: r.discounts,
      buyer_name: "", document: "", doc_type: r.doc_type,
      city: r.city, state: r.state, cep: "", invoice_number: r.invoice_number,
      cancel_invoice_number: r.cancel_invoice_number, internal_order_id: r.internal_order_id,
      total_meters: r.total_meters, g3_cost: r.g3_cost,
      ...(r.g3_unit_cost != null ? { g3_unit_cost: r.g3_unit_cost } : {}),
      stock_source: r.stock_source ?? "", is_repeat_customer: r.is_repeat_customer,
      purpose: r.purpose, is_ad_sale: !!r.is_ad_sale, ...(r.notes ? { notes: r.notes } : {}),
    }));
    writtenKeys.add(key);
  }
  for (const d of details) {
    const note = d.date_assumed_note ?? d.row?.date_assumed_note;
    if (note && !d.reason.includes(note)) d.reason = `${d.reason} ${note}.`;
  }
  return { updates: dedupeOrderWrites(updates), inserts: dedupeOrderWrites(inserts), cancelled, details };
}
