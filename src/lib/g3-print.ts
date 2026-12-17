/** Leitura do print do G3 (OCR no navegador) para o Novo Pedido.
 *  O OCR devolve texto solto; aqui só extraímos os campos com
 *  heurísticas conservadoras — campo não reconhecido fica de fora
 *  (nunca inventa valor) e o usuário confere na prévia antes de
 *  salvar. Nada é salvo automaticamente. */

export type G3PrintFields = {
  saleNumber?: string;
  sku?: string;
  quantity?: number;
  meters?: number;
  invoice?: string;
  g3Order?: string;
};

const digits = (s: string) => s.replace(/\D/g, "");

/** Primeiro grupo capturado de qualquer padrão, na ordem. */
function firstMatch(text: string, patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return undefined;
}

export function parseG3PrintText(raw: string): G3PrintFields {
  const text = raw.replace(/\r/g, "\n");
  const flat = text.replace(/[ \t]+/g, " ");
  const out: G3PrintFields = {};

  // Nº da venda: rótulo explícito ou # seguido de número longo;
  // senão, a sequência de dígitos mais longa (12+) do print.
  const labeledSale = firstMatch(flat, [
    /(?:n[ºo°.]?\s*(?:da\s*)?venda|venda|pedido\s*(?:mercado\s*livre|ml|shopee|marketplace))\s*[:#]?\s*#?\s*(\d[\d.\s]{10,}\d)/i,
    /#\s*(\d{12,})/,
  ]);
  if (labeledSale) out.saleNumber = digits(labeledSale);
  else {
    const long = flat.match(/\d{12,}/g)?.sort((a, b) => b.length - a.length)[0];
    if (long) out.saleNumber = long;
  }
  // ID Shopee alfanumérico (ex.: 250203793Y44P0) com rótulo.
  if (!out.saleNumber) {
    const shopee = firstMatch(flat, [/(?:venda|pedido\s*shopee|id\s*do\s*pedido)\s*[:#]?\s*#?\s*([0-9]{6}[A-Z0-9]{6,})/i]);
    if (shopee) out.saleNumber = shopee.toUpperCase();
  }

  // Pedido G3: rótulo com G3, ou "Pedido: 62521" curto (5-7 dígitos)
  // que não seja o número da venda.
  const g3 = firstMatch(flat, [
    /pedido\s*g3\s*[:#]?\s*#?\s*(\d{4,7})\b/i,
    /\bg3\s*[:#]\s*(\d{4,7})\b/i,
    /(?:n[ºo°.]?\s*)?pedido\s*[:#]\s*(\d{5,7})\b/i,
  ]);
  if (g3 && g3 !== out.saleNumber) out.g3Order = g3;

  // NF-e: rótulo nota/NF-e seguido do número (com ou sem pontos).
  const nf = firstMatch(flat, [
    /(?:nf-?e|nota\s*fiscal|nfe)\s*(?:n[ºo°.])?\s*[:#]?\s*([\d.]{4,})/i,
  ]);
  if (nf) {
    const n = digits(nf).replace(/^0+(?=\d)/, "");
    if (n && n !== out.saleNumber && n !== out.g3Order) out.invoice = n;
  }

  // SKU: rótulo SKU/código; 5-7 dígitos (ou alfanumérico curto).
  const sku = firstMatch(flat, [
    /\bsku\s*[:#]?\s*([A-Za-z0-9-]{4,10})\b/i,
    /(?:c[óo]digo(?:\s*do\s*produto)?|produto)\s*[:#]\s*(\d{5,7})\b/i,
  ]);
  if (sku) {
    const s = sku.replace(/-$/, "");
    if (s !== out.saleNumber && s !== out.g3Order && s !== out.invoice) out.sku = s;
  }

  // Quantidade: rótulo qtd/quantidade/unidades, ou "2 un", ou "2 x".
  const qty = firstMatch(flat, [
    /(?:qtd\.?|quantidade|unidades?|qtde\.?)\s*[:#]?\s*(\d{1,3})\b/i,
    /\b(\d{1,3})\s*(?:un\.?|unidades?|rolos?|pacotes?)\b/i,
    /\b(\d{1,3})\s*[x×]\s*\d/i,
  ]);
  if (qty) {
    const q = Number(qty);
    if (q >= 1 && q <= 999) out.quantity = q;
  }

  // LANCE/metragem: rótulo, ou número seguido de m/metros — nunca
  // "mm" (bitola do cabo, ex.: 2,5mm). Prefere o maior valor com
  // unidade quando há vários (o lance é o rolo, não um corte).
  const labeledMeters = firstMatch(flat, [
    /(?:lance|metragem|comprimento)\s*[:#]?\s*(\d+(?:[.,]\d+)?)\s*(?:m\b|metros?)?/i,
  ]);
  if (labeledMeters) {
    const m = Number(labeledMeters.replace(",", "."));
    if (m > 0) out.meters = m;
  } else {
    const all = [...flat.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:metros?|m(?![a-z0-9]))/gi)]
      .map((m) => Number(m[1]!.replace(",", ".")))
      .filter((n) => n > 0 && n <= 100000);
    if (all.length) out.meters = Math.max(...all);
  }

  return out;
}

export function hasG3PrintFields(f: G3PrintFields): boolean {
  return Object.values(f).some((v) => v !== undefined && v !== "");
}

/** Rótulos da prévia, na ordem da tela. */
export function g3PrintPreview(f: G3PrintFields): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (f.saleNumber) rows.push({ label: "Nº da venda", value: f.saleNumber });
  if (f.sku) rows.push({ label: "SKU", value: f.sku });
  if (f.quantity != null) rows.push({ label: "Quantidade", value: String(f.quantity) });
  if (f.meters != null) rows.push({ label: "LANCE", value: `${String(f.meters).replace(".", ",")} m` });
  if (f.invoice) rows.push({ label: "NF-e", value: f.invoice });
  if (f.g3Order) rows.push({ label: "Pedido G3", value: f.g3Order });
  return rows;
}
