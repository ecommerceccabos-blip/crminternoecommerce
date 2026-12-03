import * as XLSX from "xlsx";
import { docType, type OrderInput } from "./finance";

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

export function isCancelledStatus(...texts: string[]) {
  return texts.some((t) => CANCEL_RE.test(t));
}

const PT_MONTHS: Record<string, string> = {
  janeiro: "01", fevereiro: "02", marco: "03", março: "03", abril: "04", maio: "05", junho: "06",
  julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12",
};

const MON3: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };

/**
 * Datas com mês por nome, com ou sem dia da semana e hora:
 * "sábado, 20 de janeiro de 2024", "30 jan 2024 20h58.", "2 nov 18:13 hs", "12 de novembro de 2026 10:59 hs."
 * O dia da semana é ignorado (recalculado pela data). Ano ausente usa `year` ou o ano atual.
 */
export function parsePtDate(v: unknown, year?: unknown): string | null {
  const s = String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const m = s.match(/(\d{1,2})\s*(?:de\s+)?([a-z]{3})[a-z]*\.?(?:[\s,/-]*(?:de\s+)?(\d{4}))?(?:\D+?(\d{1,2})\s*[:h]\s*(\d{2})?)?/);
  const mon = m ? MON3[m[2]!] : undefined;
  if (!m || !mon) return null;
  const y = Number(m[3] || String(year ?? "").match(/\d{4}/)?.[0] || new Date().getFullYear());
  const hh = Math.min(23, +(m[4] ?? 0)), mm = Math.min(59, +(m[5] ?? 0));
  return `${y}-${p(mon)}-${p(+m[1]!)}T${p(hh)}:${p(mm)}:00-03:00`;
}

/** Accepts "12 de novembro de 2026 10:59 hs.", "2026-11-08 10:22", "08/11/2026 10:22" or an Excel serial. */
export function parseDate(v: unknown): string {
  if (typeof v === "number") {
    const d = XLSX.SSF.parse_date_code(v);
    return `${d.y}-${p(d.m)}-${p(d.d)}T${p(d.H)}:${p(d.M)}:00-03:00`;
  }
  const s = str(v);
  const pt = parsePtDate(s);
  if (pt) return pt;
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}:00-03:00`;
  m = s.match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}T${m[4] ?? "00"}:${m[5] ?? "00"}:00-03:00`;
  return new Date().toISOString();
}
const p = (n: number) => String(n).padStart(2, "0");

function indexer(header: unknown[]) {
  const h = header.map((x) => str(x).toLowerCase());
  return (name: string, which: "first" | "last" = "first", prefix = false) => {
    const n = name.toLowerCase();
    const match = (x: string) => (prefix ? x.startsWith(n) : x === n);
    return which === "first" ? h.findIndex(match) : h.length - 1 - [...h].reverse().findIndex(match);
  };
}
const at = (row: unknown[], i: number) => (i >= 0 && i < row.length ? row[i] : undefined);

function sheetRows(buf: ArrayBuffer, name: string): unknown[][] {
  const wb = XLSX.read(buf, { type: "array" });
  const sheetName = wb.SheetNames.find((n) => n.toLowerCase() === name.toLowerCase()) ?? wb.SheetNames[0] ?? "";
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
}

export function parseMercadoLivreRows(rows: unknown[][]): OrderInput[] {
  const headerIdx = rows.findIndex((r) => str(r[0]) === "N.º de venda");
  const hi = headerIdx >= 0 ? headerIdx : 5;
  const ix = indexer(rows[hi] ?? []);
  const c = {
    id: ix("N.º de venda"), date: ix("Data de venda"), state: ix("Estado"), desc: ix("Descrição do status"),
    units: ix("Unidades"), gross: ix("Receita por produtos (BRL)"), fee: ix("Tarifa de venda e impostos (BRL)"),
    ship: ix("Tarifas de envio (BRL)"), diff: ix("Custo por diferenças nas medidas", "first", true),
    bonus: ix("Descontos e bônus"), cancel: ix("Cancelamentos e reembolsos (BRL)"), ads: ix("Venda por publicidade"),
    sku: ix("SKU"), title: ix("Título do anúncio"), buyer: ix("Comprador"), cpf: ix("CPF"),
    doc: ix("Tipo e número do documento"), city: ix("Cidade"), uf: ix("Estado", "last"), cep: ix("CEP"),
  };
  const out: OrderInput[] = [];
  for (const r of rows.slice(hi + 1)) {
    const id = str(at(r, c.id)).replace(/\D/g, "");
    if (!id) continue;
    const status = str(at(r, c.state));
    const desc = str(at(r, c.desc));
    const cancelled = isCancelledStatus(status, desc);
    const gross = num(at(r, c.gross));
    let refunds = abs(at(r, c.cancel));
    if (cancelled && refunds === 0) refunds = gross;
    const document = (str(at(r, c.cpf)) || str(at(r, c.doc))).replace(/\D/g, "");
    const sku = str(at(r, c.sku));
    out.push({
      order_key: `mercadolivre|${id}|${sku}`, channel: "mercadolivre", external_id: id,
      sale_date: parseDate(at(r, c.date)), status: status || desc, is_cancelled: cancelled,
      sku, title: str(at(r, c.title)), quantity: num(at(r, c.units)) || 1, gross,
      platform_fees: abs(at(r, c.fee)), shipping_fees: abs(at(r, c.ship)), reverse_shipping: 0,
      other_fees: abs(at(r, c.diff)), bonuses: num(at(r, c.bonus)), refunds,
      is_ad_sale: /^sim/i.test(str(at(r, c.ads))), buyer_name: str(at(r, c.buyer)),
      document, doc_type: docType(document), city: str(at(r, c.city)), state: toUF(str(at(r, c.uf))),
      cep: str(at(r, c.cep)).replace(/\D/g, ""),
    });
  }
  return out;
}

export function parseShopeeRows(rows: unknown[][]): OrderInput[] {
  const ix = indexer(rows[0] ?? []);
  const c = {
    id: ix("ID do pedido"), date: ix("Data de criação do pedido"), status: ix("Status do pedido"),
    ret: ix("Status da Devolução / Reembolso"), sku: ix("Número de referência SKU"), skuMain: ix("Nº de referência do SKU principal"),
    title: ix("Nome do Produto"), qty: ix("Quantidade"), total: ix("Valor Total"), commission: ix("Taxa de comissão líquida"),
    service: ix("Taxa de serviço líquida"), trans: ix("Taxa de transação"), reverse: ix("Taxa de Envio Reversa"),
    discount: ix("Desconto do vendedor"), cpf: ix("CPF do Comprador"), name: ix("Nome do destinatário"),
    city: ix("Cidade", "last"), uf: ix("UF"), cep: ix("CEP"),
  };
  const seen = new Set<string>();
  const out: OrderInput[] = [];
  for (const r of rows.slice(1)) {
    const id = str(at(r, c.id));
    if (!id) continue;
    const first = !seen.has(id);
    seen.add(id);
    const status = str(at(r, c.status));
    const ret = str(at(r, c.ret));
    const cancelled = isCancelledStatus(status, ret) || /não pago/i.test(status);
    const gross = first ? num(at(r, c.total)) : 0; // order-level values only on the first line
    const sku = str(at(r, c.sku)) || str(at(r, c.skuMain));
    const document = str(at(r, c.cpf)).replace(/\D/g, "");
    out.push({
      order_key: `shopee|${id}|${sku}`, channel: "shopee", external_id: id, sale_date: parseDate(at(r, c.date)),
      status: ret && cancelled ? `${status} / ${ret}` : status, is_cancelled: cancelled, sku,
      title: str(at(r, c.title)), quantity: num(at(r, c.qty)) || 1, gross,
      platform_fees: first ? abs(at(r, c.commission)) + abs(at(r, c.service)) + abs(at(r, c.trans)) : 0,
      shipping_fees: 0, reverse_shipping: first ? abs(at(r, c.reverse)) : 0,
      other_fees: first ? abs(at(r, c.discount)) : 0, bonuses: 0, refunds: cancelled ? gross : 0,
      is_ad_sale: false, buyer_name: str(at(r, c.name)), document, doc_type: docType(document),
      city: str(at(r, c.city)), state: toUF(str(at(r, c.uf))), cep: str(at(r, c.cep)).replace(/\D/g, ""),
    });
  }
  return out;
}

export const parseMercadoLivre = (buf: ArrayBuffer) => parseMercadoLivreRows(sheetRows(buf, "Vendas BR"));
export const parseShopee = (buf: ArrayBuffer) => parseShopeeRows(sheetRows(buf, "orders"));

export type SyncPlan = { toWrite: OrderInput[]; created: number; cancelled: number; updated: number; skipped: number };

/** Decide what to write: new rows, rows that became cancelled, rows with changed values. Never un-cancels. */
export function planSync(incoming: OrderInput[], existing: Map<string, { is_cancelled: boolean; status: string; gross: number; refunds: number }>): SyncPlan {
  const dedup = new Map<string, OrderInput>();
  for (const o of incoming) dedup.set(o.order_key, o);
  const plan: SyncPlan = { toWrite: [], created: 0, cancelled: 0, updated: 0, skipped: incoming.length - dedup.size };
  for (const o of dedup.values()) {
    const e = existing.get(o.order_key);
    if (!e) { plan.created++; plan.toWrite.push(o); continue; }
    if (e.is_cancelled && !o.is_cancelled) { plan.skipped++; continue; }
    if (!e.is_cancelled && o.is_cancelled) { plan.cancelled++; plan.toWrite.push(o); continue; }
    if (e.status !== o.status || Number(e.gross) !== o.gross || Number(e.refunds) !== o.refunds) { plan.updated++; plan.toWrite.push(o); continue; }
    plan.skipped++;
  }
  return plan;
}
