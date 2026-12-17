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
import { parseFiscalCouponText } from "./fiscal-coupon";

export type MlPrintFields = {
  saleNumber?: string;
  date?: string;
  /** Hora da venda (HH:MM), quando a tela mostra "16 dez 13:16 hs". */
  time?: string;
  /** NF-e lida na tela da plataforma (ex.: "6542" de "NF-e #6542/2"). */
  invoice?: string;
  /** Série da NF-e lida (ex.: "02") — só prévia; exibição é automática. */
  invoiceSeries?: string;
  /** Pedido G3 anotado nas Observações da venda no ML (ex.: 62561). */
  g3Order?: string;
  /** Nº do cupom fiscal, só quando rotulado no arquivo (cupom de
   *  desconto nunca entra aqui). */
  fiscalCoupon?: string;
  sku?: string;
  quantity?: number;
  /** LANCE (m) tirado do título do anúncio (ex.: "Rolo 20mt" = 20).
   *  Só a metragem sai do título — o título em si nunca grava. */
  meters?: number;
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

/** PDF do ML às vezes entrega letras/dígitos espaçados
 *  ("Ta rifa d e v e n d a-R $ 3 6,12", "SKU 12 0 0 8 3").
 *  Junta dígitos vizinhos sempre e, em linha com cara de texto
 *  espaçado (maioria de tokens curtos), junta os fragmentos de
 *  palavra. Linha normal não é mexida. */
export function normalizeMlPdfText(raw: string): string {
  return raw.replace(/\r/g, "\n").split("\n").map((line) => {
    let s = line.replace(/[ \t]+/g, " ").trim();
    s = s.replace(/R\s+\$/gi, "R$").replace(/\$\s+(?=\d)/g, "$");
    for (let i = 0; i < 4; i++) {
      // Só junta dígito solto com dígito solto ("3 2 8,8 0" ->
      // 328,80); nunca cola número inteiro no próximo
      // ("R$ 328,80 1 unidade" continua separado).
      s = s.replace(/(?<!\d)(\d) (?=\d(?!\d))/g, "$1")
        .replace(/(?<!\d)(\d) (?=[.,\/:-]\d)/g, "$1")
        .replace(/([.,\/:-]) (?=\d)/g, "$1");
    }
    const tokens = s.split(" ").filter(Boolean);
    const short = tokens.filter((t) => t.replace(/[^A-Za-zÀ-ÿ]/g, "").length <= 2 && /[A-Za-zÀ-ÿ]/.test(t)).length;
    if (tokens.length < 4 || short / tokens.length <= 0.5) return s;
    const words: string[] = [];
    let current = "";
    let lastToken = "";
    for (const token of tokens) {
      if (!current) { current = token; lastToken = token; continue; }
      const lastLen = lastToken.replace(/[^A-Za-zÀ-ÿ]/g, "").length;
      const tokenLen = token.replace(/[^A-Za-zÀ-ÿ]/g, "").length;
      // Fragmento minúsculo continua a palavra ("v e n d a",
      // "Ta rifa"); maiúscula nova só junta no começo da palavra
      // ("V in iciu s" não cola o "V" de Valerio em Vinicius).
      const join = /^[a-zà-ÿ]/.test(token)
        ? lastLen <= 2 || tokenLen <= 2
        : current.replace(/[^A-Za-zÀ-ÿ]/g, "").length <= 2;
      if (join && /[A-Za-zÀ-ÿ]/.test(current) && /[A-Za-zÀ-ÿ]/.test(token)) {
        current += token;
      } else {
        words.push(current);
        current = token;
      }
      lastToken = token;
    }
    if (current) words.push(current);
    // Palavra curta inteira pode colar no rótulo ao juntar os
    // fragmentos ("Recebimentoporproduto"); separa os rótulos
    // conhecidos da tela do ML.
    return words.join(" ")
      .replace(/recebimentoporproduto/gi, "Recebimento por produto")
      .replace(/bonificaçãonatarifadevenda/gi, "Bonificação na Tarifa de venda")
      .replace(/tarifadevenda/gi, "Tarifa de venda")
      .replace(/custodeenvio/gi, "Custo de envio")
      .replace(/totalareceber/gi, "Total a receber")
      .replace(/detalhedavenda/gi, "Detalhe da venda")
      .replace(/statusdavenda/gi, "Status da venda");
  }).join("\n");
}

/** Dinheiro depois do rótulo: prefere valor com R$, ignora
 *  percentual do anúncio ("Bonificação ... (13,50%) R$ 8,27"). */
function moneyAfterLabel(rest: string): number | undefined {
  const candidates = [...rest.matchAll(/-?\s*(R\$\s*)?(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})(\s*%)?/g)]
    .filter((m) => !m[4]);
  const chosen = candidates.find((m) => m[1]) ?? candidates[0];
  if (!chosen) return undefined;
  const n = Number(`${chosen[2]!.replace(/\./g, "")}.${chosen[3]}`);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Valor em dinheiro na linha do rótulo; no PDF do ML o valor da
 *  bonificação pode cair na linha seguinte ("A caminho R$ 8,27"),
 *  então olha também a próxima linha quando a do rótulo não tem
 *  valor válido. */
function labeledMoney(lines: string[], label: RegExp): number | undefined {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const m = line.match(label);
    if (!m) continue;
    const rest = line.slice((m.index ?? 0) + m[0].length);
    const v = moneyAfterLabel(rest);
    if (v != null) return v;
    const next = lines[i + 1];
    if (next && /R\$/.test(next) && !/tarifa|custo\s+de\s+envio|recebimento|total\s+a\s+receber/i.test(next)) {
      const nv = moneyAfterLabel(next);
      if (nv != null) return nv;
    }
  }
  return undefined;
}

const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));

/** Parece print do Mercado Livre? (para o Ctrl+V decidir o leitor) */
export function looksLikeMlPrint(raw: string): boolean {
  return /mercado\s*livre|mercado\s*envios|tarifa\s+de\s+venda|voc[êe]\s+recebe|detalhe\s+da\s+venda|shopee|taxa\s+de\s+comiss[ãa]o|renda\s+do\s+pedido/i.test(normalizeMlPdfText(raw));
}
export const looksLikePlatformPrint = looksLikeMlPrint;

export function parseMlPrintText(raw: string): MlPrintFields {
  const text = normalizeMlPdfText(raw);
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

  // Tela/PDF do ML: "#2000... | #4885... | 16 dez 13:16 hs" — dia,
  // mês abreviado e hora, sem ano. O ano sai da data completa do
  // documento (cabeçalho/emissão da NF-e); venda em mês maior que
  // o do documento é do ano anterior.
  if (!out.date) {
    const months: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
    const saleWhen = flat.match(/\b(\d{1,2})\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\.?\s+(\d{1,2}):(\d{2})\s*(?:hs|h)?\b/i);
    const docDate = flat.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
    if (saleWhen && docDate) {
      const d = Number(saleWhen[1]);
      const mo = months[saleWhen[2]!.toLowerCase()]!;
      const hh = Number(saleWhen[3]);
      const mm = Number(saleWhen[4]);
      let y = Number(docDate[3]);
      if (mo > Number(docDate[2])) y -= 1;
      if (d >= 1 && d <= 31 && hh <= 23 && mm <= 59) {
        out.date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        out.time = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      }
    }
  }

  // NF-e da tela do ML: "NF-e #6542/2" (número/série).
  const nf = flat.match(/nf-?e\s*#?\s*([\d.]{3,})\s*\/\s*(\d{1,2})\b/i)
    ?? flat.match(/nf-?e\s*#?\s*([\d.]{3,})\b/i);
  if (nf) {
    const n = digits(nf[1]!).replace(/^0+(?=\d)/, "");
    if (n && n !== out.saleNumber) {
      out.invoice = n;
      if (nf[2]) out.invoiceSeries = nf[2].padStart(2, "0");
    }
  }

  // Pedido G3 anotado nas Observações da venda no ML: número curto
  // sozinho logo depois do título "Observações" (ex.: 62561).
  const obsIndex = lines.findIndex((l) => /^observa[çc][õo]es\b/i.test(l));
  if (obsIndex >= 0) {
    for (const line of lines.slice(obsIndex, obsIndex + 4)) {
      const m = line.match(/^(?:observa[çc][õo]es(?:\s+adicionar\s+nota)?\s*)?(\d{5,7})$/i);
      if (m && m[1] !== out.saleNumber && m[1] !== out.invoice) { out.g3Order = m[1]; break; }
    }
  }

  const sku = firstMatch(flat, [
    /\bsku(?:\s+do\s+vendedor)?\s*[:#]?\s*([A-Za-z0-9-]{4,12})\b/i,
    /(?:c[óo]digo\s+do\s+produto|c[óo]digo\s+do\s+vendedor)\s*[:#]\s*(\d{5,7})\b/i,
  ]);
  if (sku && sku !== out.saleNumber) {
    out.sku = sku.replace(/-$/, "");
    // PDF do ML quebra o SKU na coluna: "SKU 12008" e o "3" sozinho
    // na linha seguinte = SKU 120083.
    const skuLine = lines.findIndex((l) => new RegExp(`\\bsku\\s*[:#]?\\s*${out.sku}\\s*$`, "i").test(l));
    const nextLine = skuLine >= 0 ? lines[skuLine + 1] : undefined;
    if (/^\d$/.test(nextLine ?? "")) out.sku = `${out.sku}${nextLine}`;
  }

  const qty = firstMatch(flat, [
    /(?:quantidade|qtd\.?|unidades?)\s*[:#]?\s*(\d{1,3})\b/i,
    /\b(\d{1,3})\s*(?:unidades?|un\.?)\b/i,
  ]);
  if (qty) {
    const q = Number(qty);
    if (q >= 1 && q <= 999) out.quantity = q;
  }

  // Título NUNCA sobe pelo print: o nome do cabo é o cadastrado
  // no sistema por SKU (sku_costs.description). Do título só sai
  // a metragem da venda: "Rolo 20mt"/"20 m"/"100 Metros" = LANCE.
  // Bitola (mm/AWG) não é metragem; rótulo LANCE/metragem vence.
  const labeledMeters = firstMatch(flat, [
    /(?:lance|metragem|comprimento)\s*[:#]?\s*(\d+(?:[.,]\d+)?)\s*(?:m\b|mt\b|metros?\b)?/i,
  ]);
  const titleMeters = labeledMeters ?? firstMatch(flat, [
    /\brolo\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:mt|m|metros?)\b/i,
    /\b(\d+(?:[.,]\d+)?)\s*(?:mt|metros?)\b/i,
    /\b(\d+(?:[.,]\d+)?)\s*m\b(?!m)/i,
  ]);
  if (titleMeters) {
    const m = Number(titleMeters.replace(",", "."));
    if (m > 0 && m <= 10000) out.meters = m;
  }

  // Cliente: rótulo comprador/cliente/destinatário/nome.
  const customer = lines
    .map((l) => l.match(/(?:comprador|cliente|destinat[áa]rio|nome)\s*[:#]\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'\-]{2,60}?)(?=\s+(?:cpf|cnpj|cep|cidade|endere[çc]o|telefone|e-?mail)\b|$)/i)?.[1])
    .find(Boolean);
  if (customer) out.customerName = customer.replace(/\s+/g, " ").trim();
  if (!out.customerName) {
    // Bloco do comprador no PDF do ML (empresa): "46.648.858
    // Vinicius Valerio Do 46.648.858 Vinicius Valerio Do" — o nome
    // fica entre o prefixo do CNPJ e o "Do" repetido.
    const buyer = flat.match(/\b\d{2}\.\d{3}\.\d{3}\s+([A-ZÀ-Þ][A-Za-zÀ-ÿ]+(?:\s+[A-ZÀ-Þ][A-Za-zÀ-ÿ]+){1,4}?)\s+Do\b/);
    if (buyer) out.customerName = buyer[1]!.replace(/\s+/g, " ").trim();
  }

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
  out.gross = labeledMoney(lines, /recebimento\s+por\s+produtos?|receita\s+por\s+produtos?|pre[çc]o\s+original|pre[çc]o\s+do\s+produto|valor\s+do\s+produto|subtotal|pre[çc]o\s+unit[áa]rio/i)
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
  const fiscalCoupon = parseFiscalCouponText(flat);
  if (fiscalCoupon && fiscalCoupon !== out.saleNumber && fiscalCoupon !== out.invoice && fiscalCoupon !== out.g3Order) out.fiscalCoupon = fiscalCoupon;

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
    rows.push({ label: "Data", value: `${d}/${mo}/${y}${f.time ? ` ${f.time}` : ""}` });
  }
  if (f.invoice) rows.push({ label: "NF-e", value: f.invoiceSeries ? `${f.invoice}/${f.invoiceSeries}` : f.invoice });
  if (f.g3Order) rows.push({ label: "Pedido G3", value: f.g3Order });
  if (f.fiscalCoupon) rows.push({ label: "Cupom fiscal", value: f.fiscalCoupon });
  if (f.sku) rows.push({ label: "SKU", value: f.sku });
  if (f.quantity != null) rows.push({ label: "Quantidade", value: String(f.quantity) });
  if (f.meters != null) rows.push({ label: "LANCE (do título)", value: `${String(f.meters).replace(".", ",")} m` });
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
