/** Leitura do print da tela do Mercado Livre (OCR no navegador)
 *  para o Novo Pedido — igual ao print do G3: extrai só o que
 *  estiver visível/rotulado, nunca inventa valor, mostra prévia
 *  para conferir e nunca salva sozinho.
 *
 *  Valores de dinheiro (bruto/taxas/frete/cupom) são os TOTAIS da
 *  venda como aparecem na tela do ML, gravados uma vez só (1º
 *  pacote) quando ele confirmar no Salvar. Taxas/frete/cupom
 *  entram positivos (o sinal de desconto da tela é removido),
 *  como nas planilhas. A planilha da plataforma depois só completa
 *  o que estiver vazio/zero (padrão 2026/2027). */

import { formatDocument } from "./g3-print";

export type MlPrintFields = {
  saleNumber?: string;
  date?: string;
  sku?: string;
  quantity?: number;
  title?: string;
  customerName?: string;
  city?: string;
  state?: string;
  cep?: string;
  document?: string;
  /** Bruto total da venda (receita por produtos/preço do produto). */
  gross?: number;
  /** Tarifa de venda do ML (positiva). */
  platformFees?: number;
  /** Custo de envio/frete (positivo). */
  shippingFees?: number;
  /** Cupom/desconto (positivo). */
  coupon?: number;
  bonuses?: number;
  refunds?: number;
  otherFees?: number;
  reverseShipping?: number;
  platform?: "mercadolivre" | "shopee";
};

const digits = (s: string) => s.replace(/\D/g, "");

/** "R$ 1.234,56" / "-R$ 14,12" / "95,06" -> 1234.56 / 14.12 / 95.06.
 *  Só aceita formato com centavos (vírgula) ou R$ explícito, para
 *  não confundir número de venda/SKU com dinheiro. */
export function parseMlMoney(s: string): number | null {
  const m = s.match(/-?\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2}))\b/);
  if (!m) return null;
  const n = Number(`${m[1]!.replace(/\./g, "")}.${m[2]}`);
  return Number.isFinite(n) ? Math.abs(n) : null;
}

function firstMatch(text: string, patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return undefined;
}

/** Valor em dinheiro na linha do rótulo (ou logo depois dele). */
function labeledMoney(lines: string[], label: RegExp): number | undefined {
  for (const line of lines) {
    const m = line.match(label);
    if (!m) continue;
    const rest = line.slice((m.index ?? 0) + m[0].length);
    const v = parseMlMoney(rest) ?? parseMlMoney(line);
    if (v != null) return v;
  }
  return undefined;
}

const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));

/** Parece print do Mercado Livre? (para o Ctrl+V decidir o leitor) */
export function looksLikeMlPrint(raw: string): boolean {
  return /mercado\s*livre|mercado\s*envios|tarifa\s+de\s+venda|voc[êe]\s+recebe|detalhe\s+da\s+venda|shopee|taxa\s+de\s+comiss[ãa]o|renda\s+do\s+pedido/i.test(raw);
}
export const looksLikePlatformPrint = looksLikeMlPrint;

export function parseMlPrintText(raw: string): MlPrintFields {
  const text = raw.replace(/\r/g, "\n");
  const flat = text.replace(/[ \t]+/g, " ");
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const out: MlPrintFields = {};

  // Nº da venda: "Venda #2000..." / "Nº da venda" / # longo; senão
  // a sequência de dígitos mais longa (12+).
  const labeledSale = firstMatch(flat, [
    /(?:n[ºo°.]?\s*(?:da\s*)?venda|venda|pedido)\s*[:#]?\s*#\s*(\d[\d.\s]{10,}\d)/i,
    /(?:n[ºo°.]?\s*(?:da\s*)?venda|venda)\s*[:#]\s*(\d[\d.\s]{10,}\d)/i,
    /#\s*(\d{12,})/,
  ]);
  if (labeledSale) out.saleNumber = digits(labeledSale);
  else {
    const long = flat.match(/\d{12,}/g)?.sort((a, b) => b.length - a.length)[0];
    if (long) out.saleNumber = long;
  }

  if (!out.saleNumber) {
    const shopee = firstMatch(flat, [/(?:id\s+do\s+pedido|pedido|venda)\s*[:#]?\s*#?\s*([0-9]{6}[A-Z0-9]{6,})/i]);
    if (shopee) out.saleNumber = shopee.toUpperCase();
  }
  if (/shopee/i.test(flat)) out.platform = "shopee";
  else if (/mercado\s*livre/i.test(flat)) out.platform = "mercadolivre";

  const date = flat.match(/(?:data\s+da\s+venda|vendido\s+em|data)\s*[:#]?\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/i);
  if (date) {
    const d = Number(date[1]), mo = Number(date[2]);
    let y = Number(date[3]);
    if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 2000 && y <= 2100) {
      out.date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }

  const sku = firstMatch(flat, [
    /\bsku(?:\s+do\s+vendedor)?\s*[:#]?\s*([A-Za-z0-9-]{4,12})\b/i,
    /(?:c[óo]digo\s+do\s+produto|c[óo]digo\s+do\s+vendedor)\s*[:#]\s*(\d{5,7})\b/i,
  ]);
  if (sku && sku !== out.saleNumber) out.sku = sku.replace(/-$/, "");

  const qty = firstMatch(flat, [
    /(?:quantidade|qtd\.?|unidades?)\s*[:#]?\s*(\d{1,3})\b/i,
    /\b(\d{1,3})\s*(?:unidades?|un\.?)\b/i,
  ]);
  if (qty) {
    const q = Number(qty);
    if (q >= 1 && q <= 999) out.quantity = q;
  }

  // Título: rótulo explícito, senão a linha "de produto" mais
  // longa (letras, sem rótulo de tela/dinheiro) — ele confere na
  // prévia; sem candidata clara, fica de fora.
  const labeledTitle = firstMatch(flat, [
    /(?:t[íi]tulo(?:\s+do\s+an[úu]ncio)?|produto|an[úu]ncio)\s*[:#]\s*(.{10,120}?)(?=\s+(?:sku|quantidade|pre[çc]o|venda|comprador)\b|$)/i,
  ]);
  if (labeledTitle && /[A-Za-zÀ-ÿ]{3,}/.test(labeledTitle)) {
    out.title = labeledTitle.replace(/\s+/g, " ").trim();
  } else {
    const skip = /mercado|venda|pedido|comprador|envio|entrega|tarifa|frete|cupom|desconto|total|recebe|pagamento|endere[çc]o|cep|cpf|cnpj|sku|quantidade|data|status|cancelad|conclu[íi]d|preparando|etiqueta|rastreio/i;
    const candidates = lines
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l.length >= 15 && l.length <= 160 && /[A-Za-zÀ-ÿ]{3,}/.test(l) && !skip.test(l) && !/R\$/.test(l) && !/^\d+$/.test(l));
    // Prefere linha com cara de cabo/produto; senão a mais longa.
    const productish = candidates.filter((l) => /cabo|fio|disjuntor|kit|rolo|flex[íi]vel|awg|mm\b|metros?\b/i.test(l));
    const pool = productish.length ? productish : candidates;
    if (pool.length) out.title = pool.sort((a, b) => b.length - a.length)[0];
  }

  // Cliente: rótulo comprador/cliente/destinatário/nome.
  const customer = lines
    .map((l) => l.match(/(?:comprador|cliente|destinat[áa]rio|nome)\s*[:#]\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'\-]{2,60}?)(?=\s+(?:cpf|cnpj|cep|cidade|endere[çc]o|telefone|e-?mail)\b|$)/i)?.[1])
    .find(Boolean);
  if (customer) out.customerName = customer.replace(/\s+/g, " ").trim();

  // Cidade/UF: "Cidade - UF", "Cidade, UF" ou rótulo cidade.
  const cityUf = flat.match(/cidade\s*[:#]\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?)\s*[-/,]\s*([A-Za-z]{2})\b/i)
    ?? flat.match(/\b([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{2,40}?)\s*[-–]\s*([A-Z]{2})\b(?=\s*(?:,?\s*(?:cep|\d{5}-\d{3})|\s*$))/im)
    ?? flat.match(/\b([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{2,40}?),\s*([A-Z]{2})\s*,?\s*(?:cep\s*)?\d{5}-\d{3}\b/i);
  if (cityUf && UFS.has(cityUf[2]!.toUpperCase())) {
    const city = cityUf[1]!.replace(/^.*[:#]\s*/, "").trim();
    if (city && !/mercado|envio|coleta/i.test(city)) {
      out.city = city;
      out.state = cityUf[2]!.toUpperCase();
    }
  }
  const cep = flat.match(/\bcep\s*[:#]?\s*(\d{5})-?(\d{3})\b/i) ?? flat.match(/\b(\d{5})-(\d{3})\b/);
  if (cep) out.cep = `${cep[1]}-${cep[2]}`;
  const doc = firstMatch(flat, [
    /(?:cnpj|cpf)(?:\s*\(mf\))?\s*[:#]?\s*([\d][\d.\/-]{9,}\d)/i,
    /\b(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/,
    /\b(\d{3}\.\d{3}\.\d{3}-\d{2})\b/,
  ]);
  if (doc) {
    const d = digits(doc);
    if ((d.length === 11 || d.length === 14) && d !== out.saleNumber) out.document = d;
  }

  // Dinheiro, só com rótulo na mesma linha. Bruto nunca é o
  // "você recebe"/total líquido.
  out.gross = labeledMoney(lines, /receita\s+por\s+produtos?|pre[çc]o\s+original|pre[çc]o\s+do\s+produto|valor\s+do\s+produto|subtotal|pre[çc]o\s+unit[áa]rio/i)
    ?? labeledMoney(lines, /total\s+da\s+venda|valor\s+da\s+venda|total\s+do\s+pedido/i);
  // Shopee separa comissão/serviço/transação: soma as que aparecerem.
  const feeParts = [
    labeledMoney(lines, /tarifa\s+de\s+venda|tarifa\s+do\s+mercado\s*livre/i),
    labeledMoney(lines, /taxa\s+de\s+comiss[ãa]o/i),
    labeledMoney(lines, /taxa\s+de\s+servi[çc]o/i),
    labeledMoney(lines, /taxa\s+de\s+transa[çc][ãa]o/i),
  ].filter((v): v is number => v != null);
  out.platformFees = feeParts.length ? Math.round(feeParts.reduce((a, b) => a + b, 0) * 100) / 100
    : labeledMoney(lines, /comiss[ãa]o|tarifa\s+da\s+plataforma/i);
  out.shippingFees = labeledMoney(lines, /custo\s+de\s+envio|tarifas?\s+de\s+envio|total\s+de\s+frete|frete(?!\s+gr[áa]tis)/i);
  out.reverseShipping = labeledMoney(lines, /envio\s+reverso|frete\s+de\s+devolu[çc][ãa]o|log[íi]stica\s+reversa/i);
  out.coupon = labeledMoney(lines, /cupom|desconto\s+do\s+vendedor|desconto(?!\s+de\s+frete)/i);
  out.bonuses = labeledMoney(lines, /b[ôo]nus|bonifica[çc][ãa]o|incentivo|descontos\s+e\s+b[ôo]nus/i);
  out.refunds = labeledMoney(lines, /estorno|reembolso|cancelamentos\s+e\s+reembolsos/i);
  out.otherFees = labeledMoney(lines, /outras\s+taxas|custo\s+por\s+diferen[çc]as|taxa\s+de\s+parcelamento/i);
  for (const k of ["gross", "platformFees", "shippingFees", "coupon", "bonuses", "refunds", "otherFees", "reverseShipping"] as const) {
    if (out[k] == null || out[k] === 0) delete out[k];
  }

  return out;
}

export function hasMlPrintFields(f: MlPrintFields): boolean {
  return Object.values(f).some((v) => v !== undefined && v !== "");
}

const fmtMoney = (n: number) => {
  const [int, cents] = n.toFixed(2).split(".");
  return `R$ ${int!.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${cents}`;
};

/** Rótulos da prévia, na ordem da tela. */
export function mlPrintPreview(f: MlPrintFields): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (f.saleNumber) rows.push({ label: "Nº da venda", value: f.saleNumber });
  if (f.date) {
    const [y, mo, d] = f.date.split("-");
    rows.push({ label: "Data", value: `${d}/${mo}/${y}` });
  }
  if (f.title) rows.push({ label: "Título", value: f.title });
  if (f.sku) rows.push({ label: "SKU", value: f.sku });
  if (f.quantity != null) rows.push({ label: "Quantidade", value: String(f.quantity) });
  if (f.gross != null) rows.push({ label: "Bruto (total da venda)", value: fmtMoney(f.gross) });
  if (f.platformFees != null) rows.push({ label: "Taxas plataforma", value: fmtMoney(f.platformFees) });
  if (f.shippingFees != null) rows.push({ label: "Frete", value: fmtMoney(f.shippingFees) });
  if (f.coupon != null) rows.push({ label: "Cupom/desconto", value: fmtMoney(f.coupon) });
  if (f.bonuses != null) rows.push({ label: "Bônus", value: fmtMoney(f.bonuses) });
  if (f.refunds != null) rows.push({ label: "Estorno/reembolso", value: fmtMoney(f.refunds) });
  if (f.otherFees != null) rows.push({ label: "Outras taxas", value: fmtMoney(f.otherFees) });
  if (f.reverseShipping != null) rows.push({ label: "Envio reverso", value: fmtMoney(f.reverseShipping) });
  if (f.customerName) rows.push({ label: "Cliente", value: f.customerName });
  if (f.document) rows.push({ label: f.document.length === 14 ? "CNPJ" : "CPF", value: formatDocument(f.document) });
  if (f.city || f.state) rows.push({ label: "Cidade/UF", value: [f.city, f.state].filter(Boolean).join("/") });
  if (f.cep) rows.push({ label: "CEP", value: f.cep });
  return rows;
}
