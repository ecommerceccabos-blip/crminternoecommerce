import * as XLSX from "xlsx";
import { canonicalSku, DESOVA_TITLE, isDesovaSku, isSkuAlias } from "./sku-costs";

export type CostRow = { sku: string; description: string; unit_cost: number };

const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export function parseCostNumber(v: unknown): number | null {
  if (typeof v === "number") return isFinite(v) && v >= 0 ? v : null;
  let s = String(v ?? "").replace(/R\$|\s/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return isFinite(n) && n >= 0 ? n : null;
}

/** Reads rows (first row = header) with columns SKU, Descrição (optional) and Preço do metro (R$/m) — the value is the meter price, base of Custo G3 total = metro × LANCE. Old "Custo" header still accepted. Skips rows without SKU or valid price. */
export function parseCostRows(rows: unknown[][]): { items: CostRow[]; skipped: number } {
  const header = (rows[0] ?? []).map(norm);
  const iSku = header.findIndex((h) => h === "sku" || h.includes("sku"));
  const iDesc = header.findIndex((h) => h.startsWith("descri") || h === "produto");
  const iCost = header.findIndex((h) => h.includes("metro") || h.includes("custo") || h === "g3" || h.includes("total g3"));
  if (iSku < 0 || iCost < 0) throw new Error("A planilha precisa ter as colunas SKU e Preço do metro (R$/m).");
  const map = new Map<string, CostRow>();
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const rawSku = String(r[iSku] ?? "").trim();
    const cost = parseCostNumber(r[iCost]);
    if (!rawSku || cost === null) { if (rawSku || r.some((c) => String(c).trim())) skipped++; continue; }
    // Todo alias de desova junta no cadastro único Desova R$ 0.
    const sku = canonicalSku(rawSku);
    // Linha do alias eliminado não sobrescreve a do SKU certo.
    if (isSkuAlias(rawSku) && map.has(sku)) continue;
    map.set(sku, isDesovaSku(rawSku)
      ? { sku, description: DESOVA_TITLE, unit_cost: 0 }
      : { sku, description: iDesc >= 0 ? String(r[iDesc] ?? "").trim() : "", unit_cost: cost });
  }
  return { items: [...map.values()], skipped };
}

export async function readCostFile(file: File) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]!]!;
  return parseCostRows(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" }));
}

export function downloadCostSheet(rows: { sku: string; description: string; unit_cost: number | null }[]) {
  const data = [["SKU", "Descrição", "Preço do metro (R$/m)"], ...rows.map((r) => [r.sku, r.description, r.unit_cost ?? ""])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), "Preço do metro G3");
  XLSX.writeFile(wb, "preco-metro-g3.xlsx");
}
