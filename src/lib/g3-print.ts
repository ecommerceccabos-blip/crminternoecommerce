/** Leitura do print do G3 (OCR no navegador) para o Novo Pedido.
 *  O OCR devolve texto solto; aqui só extraímos os campos com
 *  heurísticas conservadoras — campo não reconhecido fica de fora
 *  (nunca inventa valor) e o usuário confere na prévia antes de
 *  salvar. Nada é salvo automaticamente. */

import { parseFiscalCouponText } from "./fiscal-coupon";

export type G3PrintFields = {
  /** Nº do cupom fiscal, só quando rotulado no arquivo. */
  fiscalCoupon?: string;
  saleNumber?: string;
  /** Data de entrada do Espelho G3, em ISO (AAAA-MM-DD). */
  date?: string;
  sku?: string;
  quantity?: number;
  meters?: number;
  invoice?: string;
  /** Série da NF-e lida no print (ex.: "02") — só prévia/conferência;
   *  a série exibida no app continua automática pela plataforma. */
  invoiceSeries?: string;
  g3Order?: string;
  /** Dados do cliente do Espelho G3 (nome sem o código interno). */
  customerName?: string;
  /** Endereço/bairro: sem campo próprio no pedido, vão na observação. */
  address?: string;
  neighborhood?: string;
  city?: string;
  /** UF (2 letras) — é o que alimenta região/mapa. */
  state?: string;
  cep?: string;
  /** CPF/CNPJ só dígitos (o Espelho rotula "CNPJ (MF)" até para CPF;
   *  o tipo sai da quantidade de dígitos). */
  document?: string;
};

/** Primeira imagem de um Ctrl+V (colar igual ao chat): aceita tanto
 *  `clipboardData.files` quanto `items`. Texto colado retorna null
 *  e segue o comportamento normal do campo. */
export function firstClipboardImage(data: {
  files?: ArrayLike<File> | null;
  items?: ArrayLike<{ kind: string; type: string; getAsFile: () => File | null }> | null;
}): File | null {
  for (const f of Array.from(data.files ?? [])) {
    if (f.type.startsWith("image/")) return f;
  }
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  return null;
}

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

  // Formato real "Espelho do Pedido de Venda" do G3 (print dele em
  // 2026-12-17): Venda Número 062528.0 = Pedido G3 62528; Data
  // Entrada =16/12/26; linha Qtde/Interno/Fábrica/UN (10 104095E
  // CONDUCAB M ...) = LANCE 10 m, SKU 104095; Observações
  // #2000020222908022 | 000.006.540/02 = venda + NF-e/série.
  const espelho = /espelho\s+do\s+pedido|venda\s+n[úu]mero|data\s+entrada/i.test(flat);
  const observacoes = flat.match(/#\s*(\d{12,})\s*[|/]\s*([\d.]{4,})\s*\/\s*(\d{2})\b/);
  if (observacoes) {
    out.saleNumber = observacoes[1];
    out.invoice = observacoes[2]!.replace(/^\.+|\.+$/g, "");
    out.invoiceSeries = observacoes[3];
  }
  const dataEntrada = flat.match(/data\s+entrada\s*=?\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/i);
  if (dataEntrada) {
    const d = Number(dataEntrada[1]), mo = Number(dataEntrada[2]);
    let y = Number(dataEntrada[3]);
    if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 2000 && y <= 2100) {
      out.date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  // Linha do item do Espelho: Qtde Interno Fábrica UN — com UN = M,
  // a Qtde é a metragem (LANCE), não a quantidade de pacotes/rolos.
  const itemRow = espelho
    ? flat.match(/\b(\d+(?:[.,]\d+)?)\s+(\d{5,7})[A-Za-z]?\s+\S+\s+(M|MT|UN|PC|RL)\b/i)
    : null;

  // Nº da venda: rótulo explícito ou # seguido de número longo;
  // senão, a sequência de dígitos mais longa (12+) do print.
  const labeledSale = firstMatch(flat, [
    /(?:n[ºo°.]?\s*(?:da\s*)?venda|venda|pedido\s*(?:mercado\s*livre|ml|shopee|marketplace))\s*[:#]?\s*#?\s*(\d[\d.\s]{10,}\d)/i,
    /#\s*(\d{12,})/,
  ]);
  if (!out.saleNumber && labeledSale) out.saleNumber = digits(labeledSale);
  else if (!out.saleNumber) {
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
    // Espelho G3: "Venda Número 062528.0" -> 62528 (sem zero à
    // esquerda nem o ".0" final).
    /venda\s+n[úu]mero\s*[:#]?\s*0*(\d{4,7})(?:[.,]0+)?\b/i,
    /pedido\s*g3\s*[:#]?\s*#?\s*(\d{4,7})\b/i,
    /\bg3\s*[:#]\s*(\d{4,7})\b/i,
    /(?:n[ºo°.]?\s*)?pedido\s*[:#]\s*(\d{5,7})\b/i,
  ]);
  if (g3 && g3 !== out.saleNumber) out.g3Order = g3;

  // NF-e: rótulo nota/NF-e seguido do número (com ou sem pontos).
  const nf = firstMatch(flat, [
    /(?:nf-?e|nota\s*fiscal|nfe)\s*(?:n[ºo°.])?\s*[:#]?\s*([\d.]{4,})/i,
  ]);
  if (nf && !out.invoice) {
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
  // Espelho G3: Interno 104095E -> SKU 104095 (sufixo de letra fora).
  if (!out.sku && itemRow) out.sku = itemRow[2];
  if (!out.sku && espelho) {
    const interno = flat.match(/\binterno\b[\s\S]{0,160}?\b(\d{5,7})[A-Za-z]\b/i);
    if (interno) out.sku = interno[1];
  }

  // Espelho G3 manda na Qtde: UN = M -> Qtde é LANCE e quantidade
  // fica 1 (senão custo contaria metro × LANCE × Qtde duas vezes);
  // outra UN -> Qtde é a quantidade mesmo.
  if (itemRow) {
    const v = Number(itemRow[1]!.replace(",", "."));
    if (v > 0 && /^(?:m|mt)$/i.test(itemRow[3]!)) {
      out.meters = v;
      out.quantity = 1;
    } else if (v >= 1) {
      out.quantity = Math.trunc(v);
    }
  }

  // Quantidade: rótulo qtd/quantidade/unidades, ou "2 un", ou "2 x".
  const qty = out.quantity != null ? undefined : firstMatch(flat, [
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
  const labeledMeters = out.meters != null ? undefined : firstMatch(flat, [
    /(?:lance|metragem|comprimento)\s*[:#]?\s*(\d+(?:[.,]\d+)?)\s*(?:m\b|metros?)?/i,
  ]);
  if (labeledMeters) {
    const m = Number(labeledMeters.replace(",", "."));
    if (m > 0) out.meters = m;
  } else if (out.meters == null) {
    const all = [...flat.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:metros?|m(?![a-z0-9]))/gi)]
      .map((m) => Number(m[1]!.replace(",", ".")))
      .filter((n) => n > 0 && n <= 100000);
    if (all.length) out.meters = Math.max(...all);
  }

  // Dados do cliente (Espelho G3, 2026-12-17): bloco Nome do
  // Cliente/Endereço/Bairro/UF-Cidade à esquerda e CEP/CNPJ à
  // direita na MESMA linha do OCR — corta o valor no rótulo da
  // coluna direita para não misturar. Só entra com rótulo explícito.
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const cutLabels = /\s+(?:cep|cnpj|cpf|insc\.?\s*estadual|telefones?|e-?mail|comprador|representante|natureza|portador|transporte)\b.*$/i;
  const labeledLine = (re: RegExp): string | undefined => {
    for (const line of lines) {
      const m = line.match(re);
      if (m?.[1]) {
        const v = m[1].replace(cutLabels, "").replace(/[\s|]+$/, "").trim();
        if (v) return v;
      }
    }
    return undefined;
  };
  // "Nome do Cliente 35198 LEANDRO SILVA" -> LEANDRO SILVA (código
  // interno do cliente fora). "Pedido do Cliente" não casa.
  const customer = labeledLine(/nome\s+do\s+cliente\s*[:#]?\s*(?:\d{3,7}\s+)?(.+)$/i)
    ?? labeledLine(/^cliente\s*[:#]\s*(?:\d{3,7}\s+)?(.+)$/i);
  if (customer && /[A-Za-zÀ-ÿ]{2,}/.test(customer)) out.customerName = customer;
  const address = labeledLine(/endere[çc]o\s*[:#]?\s*(.+)$/i);
  if (address && /[A-Za-zÀ-ÿ]{2,}/.test(address)) out.address = address;
  const neighborhood = labeledLine(/bairro\s*[:#]?\s*(.+)$/i);
  if (neighborhood && /[A-Za-zÀ-ÿ]{2,}/.test(neighborhood)) out.neighborhood = neighborhood;
  // "UF / Cidade PR / MARINGA" (a "Cidade OSASCO" da direita é do
  // transporte/ponto de coleta — nunca usar rótulo Cidade sozinho
  // no Espelho).
  const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));
  const ufCity = flat.match(/uf\s*\/\s*cidade\s*[:#]?\s*([A-Za-z]{2})\s*\/\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]*?)(?=\s+(?:telefones?|pedido\s+do\s+cliente|representante|natureza|portador|transporte|cep|cnpj|cpf)\b|\s*$)/i)
    ?? flat.match(/cidade\s*\/\s*uf\s*[:#]?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]*?)\s*\/\s*([A-Za-z]{2})\b/i);
  if (ufCity) {
    const swapped = /cidade\s*\/\s*uf/i.test(ufCity[0]);
    const uf = (swapped ? ufCity[2]! : ufCity[1]!).toUpperCase();
    const city = (swapped ? ufCity[1]! : ufCity[2]!).trim();
    if (UFS.has(uf) && city) { out.state = uf; out.city = city; }
  }
  if (!out.city) {
    const cityUf = flat.match(/cidade\s*[:#]\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]*?)\s*[-/]\s*([A-Za-z]{2})\b/i);
    if (cityUf && UFS.has(cityUf[2]!.toUpperCase())) {
      out.city = cityUf[1]!.trim();
      out.state = cityUf[2]!.toUpperCase();
    }
  }
  const cep = flat.match(/\bcep\s*[:#]?\s*(\d{5})-?(\d{3})\b/i)
    ?? (espelho ? flat.match(/\b(\d{5})-(\d{3})\b/) : null);
  if (cep) out.cep = `${cep[1]}-${cep[2]}`;
  // "CNPJ (MF) 008.649.099-00" é CPF (11 dígitos) apesar do rótulo;
  // guarda só dígitos, tipo sai do tamanho na hora de salvar.
  const doc = firstMatch(flat, [
    /(?:cnpj|cpf)(?:\s*\(mf\))?\s*[:#]?\s*([\d][\d.\/-]{9,}\d)/i,
    /\b(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/,
    /\b(\d{3}\.\d{3}\.\d{3}-\d{2})\b/,
  ]);
  if (doc) {
    const d = digits(doc);
    if ((d.length === 11 || d.length === 14) && d !== out.saleNumber) out.document = d;
  }

  const fiscalCoupon = parseFiscalCouponText(flat);
  if (fiscalCoupon && fiscalCoupon !== out.saleNumber && fiscalCoupon !== out.invoice && fiscalCoupon !== out.g3Order) out.fiscalCoupon = fiscalCoupon;

  return out;
}

/** CPF/CNPJ formatado só para a prévia (gravado vai só dígitos). */
export function formatDocument(d: string): string {
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return d;
}

export function hasG3PrintFields(f: G3PrintFields): boolean {
  return Object.values(f).some((v) => v !== undefined && v !== "");
}

/** Rótulos da prévia, na ordem da tela. */
export function g3PrintPreview(f: G3PrintFields): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (f.saleNumber) rows.push({ label: "Nº da venda", value: f.saleNumber });
  if (f.date) {
    const [y, mo, d] = f.date.split("-");
    rows.push({ label: "Data", value: `${d}/${mo}/${y}` });
  }
  if (f.sku) rows.push({ label: "SKU", value: f.sku });
  if (f.quantity != null) rows.push({ label: "Quantidade", value: String(f.quantity) });
  if (f.meters != null) rows.push({ label: "LANCE", value: `${String(f.meters).replace(".", ",")} m` });
  if (f.invoice) rows.push({ label: "NF-e", value: f.invoiceSeries ? `${f.invoice}/${f.invoiceSeries}` : f.invoice });
  if (f.g3Order) rows.push({ label: "Pedido G3", value: f.g3Order });
  if (f.fiscalCoupon) rows.push({ label: "Cupom fiscal", value: f.fiscalCoupon });
  if (f.customerName) rows.push({ label: "Cliente", value: f.customerName });
  if (f.document) rows.push({ label: f.document.length === 14 ? "CNPJ" : "CPF", value: formatDocument(f.document) });
  if (f.address) rows.push({ label: "Endereço", value: f.address });
  if (f.neighborhood) rows.push({ label: "Bairro", value: f.neighborhood });
  if (f.city || f.state) rows.push({ label: "Cidade/UF", value: [f.city, f.state].filter(Boolean).join("/") });
  if (f.cep) rows.push({ label: "CEP", value: f.cep });
  return rows;
}
