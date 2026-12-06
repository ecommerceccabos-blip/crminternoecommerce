import * as XLSX from "xlsx";
import { docType, type OrderInput } from "./finance";
import { isCancelledStatus, num, parseDate, parsePtDate, toUF } from "./parsers";
import { regionStates } from "./sales-geography";

/** One line of the Ccabos internal control sheet (complemento). */
export type InternalRow = {
  external_id: string; sku: string; channel: "mercadolivre" | "shopee" | "manual" | null;
  invoice_number: string; cancel_invoice_number: string; internal_order_id: string;
  status: string; is_cancelled: boolean; refunds: number; sale_date: string | null;
  purpose: string; state: string; quantity: number; gross: number; discounts: number;
  platform_fees: number; shipping_fees: number; bonuses: number; total_meters: number;
  g3_cost: number | null; g3_unit_cost: number | null; stock_source: "full" | "ccabos"; is_repeat_customer: boolean;
  buyer_name: string; document: string; city: string; is_ad_sale: boolean | null;
  /** Planilha de complemento (N.º de venda + METRAGEM + N° Pedido G3): só localiza e acrescenta. */
  compact?: boolean;
};

const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
const str = (v: unknown) => (v == null ? "" : String(v).trim());
const abs = (v: unknown) => Math.abs(num(v));

/** "#2000015826576379 #48410047384 2 nov 18:13 hs" + ano -> id limpo e data ISO. */
export function splitSaleCell(v: unknown, year?: unknown): { id: string; date: string | null } {
  const s = str(v);
  const id = (s.match(/\d{6,}/)?.[0] ?? s.replace(/\.0+$/, "")).trim();
  const rest = s.replace(/#?\d{6,}/g, " ");
  return { id, date: parsePtDate(rest, year) };
}

export function channelOf(v: unknown): InternalRow["channel"] {
  const s = norm(v);
  if (!s) return null;
  if (/mercado|^ml\b|meli/.test(s)) return "mercadolivre";
  if (/shopee/.test(s)) return "shopee";
  return "manual";
}
export const stockOf = (v: unknown): "full" | "ccabos" => (/full/.test(norm(v)) ? "full" : "ccabos");
export const yes = (v: unknown) => v === true || /^(sim|s|x|yes|1|true|recompra)$/.test(norm(v));

export function parseInternalRows(rows: unknown[][]): InternalRow[] {
  const isId = (x: string) => x === "venda" || x === "id da venda" || /^n\S*\s*(de )?venda$/.test(x);
  const isExtra = (x: string) => x === "sku" || x.startsWith("metragem") || x.includes("pedido g3");
  const hi = rows.findIndex((r) => r.map(norm).some(isId) && r.map(norm).some(isExtra));
  if (hi < 0) return [];
  const h = (rows[hi] ?? []).map(norm);
  const compact = !h.includes("sku");
  const first = (...is: number[]) => is.find((i) => i >= 0) ?? -1;
  const ix = (...names: string[]) => h.findIndex((x) => names.some((n) => x === n || x.startsWith(n)));
  const c = {
    nf: first(ix("nf-e saida", "nfe saida"), h.findIndex((x) => x === "nf-e" || x === "nfe")), nfd: ix("nf-e devolucao", "nfe devolucao"),
    g3: first(h.findIndex((x) => x.includes("pedido g3")), h.indexOf("pedido")),
    status: ix("status"), refund: ix("valor estornado", "estorno"),
    client: ix("cliente"), doc: ix("documento"), city: ix("cidade"), id: h.findIndex(isId), date: ix("data"), month: ix("mes"), year: ix("ano", "year", "exercicio"),
    plat: ix("plataforma"), origin: ix("origem"), unitG3: h.findIndex((x) => x === "metro g3"), purpose: ix("finalidade"), dest: first(ix("uf", "estado", "destino"), ix("regiao")), sku: h.indexOf("sku"), qty: ix("lance"),
    gross: ix("venda bruta"), disc: ix("descontos", "cupons"), fee: ix("tarifa"), ship: ix("envio", "custos envio"), bonus: ix("bonificacao", "bonus"),
    meters: ix("metro real", "metragem"), totalG3: ix("total g3"), stock: h.findIndex((x) => x === "full" || x.endsWith(" full")), rep: ix("recompra"),
  };
  const at = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
  const out: InternalRow[] = [];
  for (const r of rows.slice(hi + 1)) {
    const cell = splitSaleCell(at(r, c.id), at(r, c.year));
    const id = cell.id;
    if (!id) continue;
    const status = str(at(r, c.status));
    const nfd = str(at(r, c.nfd));
    const dateRaw = at(r, c.date) ?? at(r, c.month);
    // LANCE = metragem vendida; METRO G3 = custo por metro (TOTAL G3 = METRO G3 x LANCE).
    const lance = num(at(r, c.qty));
    const meters = c.meters >= 0 ? num(at(r, c.meters)) : lance;
    const unit = abs(at(r, c.unitG3));
    const g3Raw = str(at(r, c.totalG3));
    const g3 = g3Raw ? abs(g3Raw) : unit && meters ? Math.round(unit * meters * 100) / 100 : null;
    const origin = norm(at(r, c.origin));
    const city = str(at(r, c.city));
    const destination = str(at(r, c.dest)) || (regionStates(city) ? city : "");
    out.push({
      external_id: id, sku: str(at(r, c.sku)), channel: channelOf(at(r, c.plat)),
      invoice_number: str(at(r, c.nf)), cancel_invoice_number: nfd, internal_order_id: str(at(r, c.g3)),
      status, is_cancelled: isCancelledStatus(status) || !!nfd, refunds: abs(at(r, c.refund)),
      sale_date: cell.date ?? (dateRaw !== undefined && str(dateRaw) ? parseDate(dateRaw) : null),
      purpose: str(at(r, c.purpose)), state: toUF(destination), quantity: c.meters >= 0 ? lance || 1 : 1,
      gross: num(at(r, c.gross)), discounts: abs(at(r, c.disc)), platform_fees: abs(at(r, c.fee)),
      shipping_fees: abs(at(r, c.ship)), bonuses: num(at(r, c.bonus)), total_meters: meters,
      g3_cost: g3, g3_unit_cost: c.unitG3 >= 0 && str(at(r, c.unitG3)) ? unit : null, is_ad_sale: c.origin >= 0 ? /public|ads|anunc|patroc/.test(origin) : null, stock_source: stockOf(at(r, c.stock)), is_repeat_customer: yes(at(r, c.rep)), compact,
      buyer_name: str(at(r, c.client)), document: str(at(r, c.doc)), city: regionStates(city) ? "" : city,
    });
  }
  return out;
}

export function parseInternal(buf: ArrayBuffer) {
  const wb = XLSX.read(buf, { type: "array" });
  for (const n of wb.SheetNames) {
    const ws = wb.Sheets[n];
    if (!ws) continue;
    const rows = parseInternalRows(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" }));
    if (rows.length) return rows;
  }
  return [];
}

export type Existing = { order_key: string; external_id: string; sku: string; channel: string; is_cancelled: boolean; status: string; refunds: number; gross: number };

/** Complement existing platform sales; create the ones that are not in the system yet. Never un-cancels. */
export function planInternal(rows: InternalRow[], existing: Existing[]) {
  const byId = new Map<string, Existing[]>();
  for (const e of existing) byId.set(e.external_id, [...(byId.get(e.external_id) ?? []), e]);
  const updates: Record<string, unknown>[] = [];
  const inserts: OrderInput[] = [];
  let cancelled = 0;
  const seen = new Set<string>();
  for (const r of rows) {
    const cands = (byId.get(r.external_id) ?? []).filter((e) => !r.channel || e.channel === r.channel);
    const e = cands.find((x) => x.sku === r.sku) ?? (cands.length === 1 || r.compact ? cands[0] : undefined);
    const extra = {
      invoice_number: r.invoice_number, cancel_invoice_number: r.cancel_invoice_number, internal_order_id: r.internal_order_id,
      total_meters: r.total_meters, g3_cost: r.g3_cost, ...(r.g3_unit_cost != null ? { g3_unit_cost: r.g3_unit_cost } : {}), stock_source: r.stock_source, is_repeat_customer: r.is_repeat_customer, purpose: r.purpose,
      ...(r.is_ad_sale !== null ? { is_ad_sale: r.is_ad_sale } : {}),
    };
    if (r.compact) {
      if (!e || seen.has(e.order_key)) continue;
      seen.add(e.order_key);
      const add: Record<string, unknown> = { order_key: e.order_key, channel: e.channel, external_id: e.external_id };
      if (r.internal_order_id) add["internal_order_id"] = r.internal_order_id;
      if (r.total_meters) add["total_meters"] = r.total_meters;
      updates.push(add);
      continue;
    }
    if (e) {
      if (seen.has(e.order_key)) continue;
      seen.add(e.order_key);
      const becomesCancelled = r.is_cancelled && !e.is_cancelled;
      if (becomesCancelled) cancelled++;
      const isC = e.is_cancelled || r.is_cancelled;
      updates.push({
        order_key: e.order_key, channel: e.channel, external_id: e.external_id, ...extra, is_cancelled: isC,
        ...(r.sale_date ? { sale_date: r.sale_date } : {}),
        ...(r.state ? { state: r.state } : {}),
        ...(r.city ? { city: r.city } : {}),
        status: becomesCancelled ? r.status || "Cancelado" : e.status,
        refunds: becomesCancelled ? r.refunds || Number(e.gross) : Number(e.refunds),
      });
    } else {
      const channel = r.channel ?? "manual";
      const key = `${channel}|${r.external_id}|${r.sku}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (r.is_cancelled) cancelled++;
      inserts.push({
        order_key: key, channel, external_id: r.external_id, sale_date: r.sale_date ?? new Date().toISOString(),
        status: r.status || "Concluída", is_cancelled: r.is_cancelled, sku: r.sku, title: "", quantity: r.quantity,
        gross: r.gross, platform_fees: r.platform_fees, shipping_fees: r.shipping_fees, reverse_shipping: 0, other_fees: 0,
        bonuses: r.bonuses, refunds: r.is_cancelled ? r.refunds || r.gross : r.refunds, discounts: r.discounts,
        buyer_name: r.buyer_name, document: r.document, doc_type: docType(r.document), city: r.city, state: r.state, cep: "", ...extra, is_ad_sale: !!r.is_ad_sale,
      });
    }
  }
  return { updates, inserts, cancelled };
}
