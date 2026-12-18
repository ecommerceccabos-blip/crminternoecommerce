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

import { parseFiscalCouponText } from "./fiscal-coupon";

export type MlPrintFields = {
  saleNumber?: string;
  date?: string;
  /** Hora da venda (HH:MM), quando a tela mostra "16 dez 13:16 hs". */
  time?: string;
  /** Cupom fiscal (NF-e) lido na tela da plataforma (ex.: "6542" de "NF-e #6542/2"). */
  invoice?: string;
  /** Série da NF-e lida (ex.: "02") — só prévia; exibição é automática. */
  invoiceSeries?: string;
  /** Pedido G3 anotado nas Observações da venda no ML (ex.: 62561). */
  g3Order?: string;
  sku?: string;
  quantity?: number;
  /** LANCE (m) tirado do título do anúncio (ex.: "Rolo 20mt" = 20).
   *  Só a metragem sai do título — o título em si nunca grava. */
  meters?: number;
  /** LGPD: só tipo B2C/B2B, sem nome/número/endereço/bairro/CEP. */
  docType?: "CPF" | "CNPJ";
  city?: string;
  state?: string;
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
  /** Total a receber mostrado no documento — só para bater a
   *  conta da plataforma; nunca vira bruto nem grava na venda. */
  totalToReceive?: number;
  isAdSale?: boolean;
  /** Venda cancelada por inteiro no documento ("Cancelada pelo
   *  comprador", "a venda foi cancelada"): preencher normal e
   *  marcar cancelada — bruto mantido, estorno = bruto, resto
   *  zerado. Cancelamento parcial NÃO marca. */
  isCancelled?: boolean;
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
  // Ligaduras tipográficas do PDF ("Boniﬁcação" com ﬁ num glifo
  // só) quebram o rótulo: abre para as letras comuns antes de tudo.
  const opened = raw
    .replace(/\uFB00/g, "ff").replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl").replace(/\uFB03/g, "ffi")
    .replace(/\uFB04/g, "ffl").replace(/[\uFB05\uFB06]/g, "st");
  return opened.replace(/\r/g, "\n").split("\n").map((line) => {
    let s = line.replace(/[ \t]+/g, " ").trim();
    s = s.replace(/R\s+\$/gi, "R$").replace(/\$\s+(?=\d)/g, "$");
    // PDF espaçado pode separar os centavos ("R$ 4 3 0 , 0 0")
    // e colar rótulos inteiros ("Recebimentoporproduto").
    // pdf.js parte a ligadura em itens separados e a junção por
    // linha entrega "Boni fi cação" / "Notas fi scais" / "Bon fi m":
    // cola o fragmento fi/fl/ffi de volta na palavra.
    s = s.replace(/([A-Za-zÀ-ÿ]+) (ffi|ffl|fi|fl|ff) ([a-zà-ÿ]+)/g, "$1$2$3");
    // OCR/fragmentação também entrega "Bonifi cação",
    // "Bonifica ção" ou "Bonificacão": fecha o rótulo da
    // bonificação antes de procurar o valor.
    s = s.replace(/boni\s*fi\s*ca\s*[çc]\s*[ãa]o/gi, "Bonificação")
      .replace(/bonificac[ãa]o/gi, "Bonificação");
    s = s.replace(/(\d)\s*,\s*(\d{2})(?!\d)/g, "$1,$2")
      .replace(/recebimentoporproduto/gi, "Recebimento por produto")
      .replace(/descontooferecidoporcupom/gi, "Desconto oferecido por cupom")
      .replace(/descontooferecidoporcupom/gi, "Desconto oferecido por cupom")
      .replace(/bonifica[çc][ãa]onatarifadevenda/gi, "Bonificação na Tarifa de venda")
      .replace(/an[úu]nciopremium/gi, "Anúncio Premium")
      .replace(/an[úu]nciocl[áa]ssico/gi, "Anúncio Clássico")
      .replace(/tarifadevenda/gi, "Tarifa de venda")
      .replace(/custodeenvio/gi, "Custo de envio");
    // "R$ 1 7 1 1 u n id a d e": o último dígito solto é a
    // quantidade, não parte do preço — protege antes de juntar.
    s = s.replace(/(\d) (\d)(?=\s+(?:u\s*n\s*i\s*d\s*a\s*d\s*e|unidades?)\b)/gi, "$1\u0001$2");
    // "6 2 0 1 9 2 de dezembro": o último dígito solto é o dia da
    // data da anotação (Pedido G3 nas Observações), não parte do
    // número — protege igual à quantidade.
    s = s.replace(/(\d) (\d)(?=\s+de\s+(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b)/gi, "$1\u0001$2");
    for (let i = 0; i < 4; i++) {
      // Só junta dígito solto com dígito solto ("3 2 8,8 0" ->
      // 328,80); nunca cola número inteiro no próximo
      // ("R$ 328,80 1 unidade" continua separado).
      s = s.replace(/(?<!\d)(\d) (?=\d(?!\d))/g, "$1")
        .replace(/(?<!\d)(\d) (?=[.,\/:-]\d)/g, "$1")
        .replace(/([.,\/:-]) (?=\d)/g, "$1");
    }
    // Depois de juntar os dígitos soltos, os centavos espaçados
    // viram "430 ,00": fecha o espaço antes da vírgula também.
    s = s.replace(/(\d)\s*,\s*(\d{2})(?!\d)/g, "$1,$2");
    const tokens = s.split(" ").filter(Boolean);
    const short = tokens.filter((t) => t.replace(/[^A-Za-zÀ-ÿ]/g, "").length <= 2 && /[A-Za-zÀ-ÿ]/.test(t)).length;
    if (tokens.length < 4 || short / tokens.length <= 0.5) return s.replace(/\u0001/g, " ");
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
    return words.join(" ").replace(/\u0001/g, " ")
      .replace(/dadosdocomprador/gi, "Dados do comprador")
      .replace(/dadosdoenvio/gi, "Dados do envio")
      .replace(/nomecompleto/gi, "Nome completo")
      .replace(/vendaporpublicidade/gi, "Venda por publicidade")
      .replace(/notasfiscais/gi, "Notas fiscais")
      .replace(/recebimentoporproduto/gi, "Recebimento por produto")
      .replace(/descontooferecidoporcupom/gi, "Desconto oferecido por cupom")
      .replace(/bonificaçãonatarifadevenda/gi, "Bonificação na Tarifa de venda")
      .replace(/tarifadevenda/gi, "Tarifa de venda")
      .replace(/custodeenvio/gi, "Custo de envio")
      .replace(/totalareceber/gi, "Total a receber")
      .replace(/detalhedavenda/gi, "Detalhe da venda")
      .replace(/statusdavenda/gi, "Status da venda")
      .replace(/observa[çc][õo]esadicionar/gi, "Observações Adicionar")
      .replace(/observa[çc][õo]es/gi, "Observações");
  }).join("\n");
}

/** Dinheiro depois do rótulo: prefere valor com R$, ignora
 *  percentual do anúncio ("Bonificação ... (13,50%) R$ 8,27"). */
function moneyAfterLabel(rest: string): number | undefined {
  // OCR pode trocar a vírgula dos centavos por ponto
  // ("R$ 42.32"); com R$ explícito, ponto também é centavo.
  const candidates = [...rest.matchAll(/-?\s*(R\$\s*)?(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2})|\.(\d{2}))(\s*%)?/g)]
    .filter((m) => !m[5] && (m[3] != null || m[1]));
  const chosen = candidates.find((m) => m[1]) ?? candidates[0];
  if (!chosen) return undefined;
  const n = Number(`${chosen[2]!.replace(/\./g, "")}.${chosen[3] ?? chosen[4]}`);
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
    if (next && /R\$/.test(next) && !/tarifa|taxas|custo\s+de\s+envio|recebimento|subtotal|renda|total\s+a\s+receber/i.test(next)) {
      const nv = moneyAfterLabel(next);
      if (nv != null) return nv;
    }
  }
  return undefined;
}

/** Dinheiro de um rótulo no texto corrido, mesmo com o rótulo
 *  quebrado entre linhas ("Bonificação na Tarifa de\nvenda
 *  (13,50%) R$ 19,68") ou o valor na linha seguinte. Não atravessa
 *  o próximo rótulo de dinheiro conhecido. */
function moneyAfterPattern(text: string, label: RegExp): number | undefined {
  // O rótulo pode aparecer antes sem valor ("Anúncio Premium e
  // Envios no Mercado Livre" no cabeçalho do total): tenta todas
  // as ocorrências e fica com a primeira que traz dinheiro.
  const re = new RegExp(label.source, label.flags.includes("g") ? label.flags : `${label.flags}g`);
  for (const m of text.matchAll(re)) {
    const rest = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 160);
    const cut = rest.search(/bonifica[çc][ãa]o|custo\s+de\s+envio|recebimento\s+por\s+produto|total\s+a\s+receber|desconto\s+oferecido\s+por\s+cupom/i);
    const v = moneyAfterLabel(cut >= 0 ? rest.slice(0, cut) : rest);
    if (v != null) return v;
  }
  return undefined;
}

/** Tarifa cheia do anúncio: só o dinheiro colado no rótulo
 *  ("Anúncio Premium (13,50%) - R$ 42,32"). Sem bonificação, o
 *  detalhe traz só "Anúncio Premium (13,50%) | 4 unidades" sem
 *  valor — o próximo R$ do texto juntado é o preço unitário
 *  repetido do produto (R$ 322,35) e NÃO é tarifa; pegar ele
 *  inventava bônus de 322,35 - 174,08 = 148,27. */
function premiumFeeAttached(text: string): number | undefined {
  const re = /(?:an[úu]ncio\s+)?(?:premium|cl[áa]ssico)(?!\s+e\s+envios)/gi;
  for (const m of text.matchAll(re)) {
    const rest = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 80);
    const money = rest.match(/^\s*(?:\(\s*\d{1,2}[.,]\d{2}\s*%\s*\))?\s*(?:\|\s*\d+\s*unidades?\s*)?[:\-–—]?\s*-?\s*R\$\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2})|\.(\d{2}))/i);
    if (money) {
      const n = Number(`${money[1]!.replace(/\./g, "")}.${money[2] ?? money[3]}`);
      if (Number.isFinite(n) && n > 0) return n;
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
  // PDF ML: o nº da venda pode vir com dígitos espaçados/quebrados
  // em grupos ("#20000 16 378874533") e há outro # longo na linha
  // seguinte (pacote). O primeiro # longo do documento é a venda.
  const hashSales = [...flat.matchAll(/#\s*(\d(?:[\d.\s]*\d)?)/g)]
    .map((m) => digits(m[1]!))
    .filter((d) => d.length >= 12 && d.length <= 20);
  const labeledSale = firstMatch(flat, [
    /(?:n[ºo°.]?\s*(?:da\s*)?venda|venda|pedido)\s*[:#]?\s*#\s*(\d[\d.\s]{10,}\d)/i,
    /(?:n[ºo°.]?\s*(?:da\s*)?venda|venda)\s*[:#]\s*(\d[\d.\s]{10,}\d)/i,
    /#\s*(\d{12,})/,
  ]);
  // O 1º # longo pode ser o id do PAGAMENTO ("# 2000016710015727
  // 01:18 hs"), não a venda. A venda de verdade aparece na URL do
  // rodapé (vendas/<id>/detalhe) e na linha "#<venda> | #<pacote>".
  const urlSale = flat.match(/vendas\/(\d{12,20})\b/)?.[1];
  const pipeSale = flat.match(/#\s*(\d{12,20})\s*\|/)?.[1];
  if (urlSale) out.saleNumber = urlSale;
  else if (pipeSale) out.saleNumber = pipeSale;
  else if (hashSales[0]) out.saleNumber = hashSales[0];
  else if (labeledSale) out.saleNumber = digits(labeledSale);
  else {
    const long = flat.match(/\d{12,}/g)?.sort((a, b) => b.length - a.length)[0];
    if (long) out.saleNumber = long;
  }

  if (!out.saleNumber) {
    const shopee = firstMatch(flat, [/(?:id\s+do\s+pedido|pedido|venda)\s*[:#]?\s*#?\s*([0-9]{6}[A-Z0-9]{6,})/i]);
    if (shopee) out.saleNumber = shopee.toUpperCase();
  }
  if (/shopee/i.test(flat)) out.platform = "shopee";
  else if (/mercado\s*livre|tarifa\s+de\s+venda|recebimento\s+por\s+produto|venda\s+por\s+publicidade/i.test(flat)) out.platform = "mercadolivre";

  const date = flat.match(/(?:data\s+da\s+venda|data\s+do\s+pedido|pedido\s+criado\s+em|novo\s+pedido|vendido\s+em|data)\s*[:#]?\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2})\s*:\s*(\d{2}))?\b/i);
  if (date) {
    const d = Number(date[1]), mo = Number(date[2]);
    let y = Number(date[3]);
    if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 2000 && y <= 2100) {
      out.date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (date[4] && Number(date[4]) <= 23 && Number(date[5]) <= 59) {
        out.time = `${String(Number(date[4])).padStart(2, "0")}:${date[5]}`;
      }
    }
  }

  // Tela/PDF do ML: "#2000... | #4885... | 16 dez 13:16 hs" — dia,
  // mês abreviado e hora, sem ano. O ano sai da data completa do
  // documento (cabeçalho/emissão da NF-e); venda em mês maior que
  // o do documento é do ano anterior.
  if (!out.date) {
    const months: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12, dic: 12 };
    // "Pagamento 1 dic 09:48" vence o horário do cabeçalho da
    // venda ("1 dez 06:48 hs") quando os dois aparecem.
    const saleWhen = flat.match(/pagamento\b[^#]{0,40}?\b(\d{1,2})\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez|dic)\.?\s+(\d{1,2})\s*:\s*(\d{2})\s*(?:hs|h)?\b/i)
      ?? flat.match(/\b(\d{1,2})\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez|dic)\.?\s+(\d{1,2})\s*:\s*(\d{2})\s*(?:hs|h)?\b/i);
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

  // NF-e da tela do ML: "NF-e #6542/2" (número/série), às vezes
  // espaçado/truncado no PDF ("N F-e # 62 /2"). A chave de acesso
  // de 44 dígitos traz série (posições 23-25) e número (26-34):
  // completa/corrige o rótulo truncado sem inventar.
  const nf = flat.match(/n\s*f\s*-?\s*e\s*#?\s*([\d.]{2,})\s*\/\s*(\d{1,2})\b/i)
    ?? flat.match(/n\s*f\s*-?\s*e\s*#?\s*([\d.]{3,})\b/i);
  if (nf) {
    const n = digits(nf[1]!).replace(/^0+(?=\d)/, "");
    if (n && n !== out.saleNumber) {
      out.invoice = n;
      if (nf[2]) out.invoiceSeries = nf[2].padStart(2, "0");
    }
  }
  // DANFE anexa (nota fiscal junto/no lugar da página do Pedido
  // G3): "NF-e Nº 000.006.540 SÉRIE 4", "Nota Fiscal Eletrônica
  // Número: 6540 Série: 04" ou só "Nº 000.006.540 SÉRIE 4" no
  // cabeçalho. Número vai para o Cupom fiscal (NF-e); série é
  // prévia (exibição automática ML 02/Shopee 04).
  if (!out.invoice) {
    const danfe = flat.match(/n\s*f\s*-?\s*e\s*(?:n[ºo°.]?|n[úu]mero)?\s*[:#]?\s*([\d.]{3,})\s*(?:\/|s[ée]rie\s*[:#]?)\s*(\d{1,3})\b/i)
      ?? flat.match(/nota\s+fiscal\s+eletr[ôo]nica[^\d]{0,80}?(?:n[ºo°.]?|n[úu]mero)\s*[:#]?\s*([\d.]{3,})(?:[^\d]{0,40}?s[ée]rie\s*[:#]?\s*(\d{1,3}))?/i)
      ?? flat.match(/\bn[ºo°]\s*([\d.]{6,})\s*s[ée]rie\s*[:#]?\s*(\d{1,3})\b/i);
    if (danfe) {
      const n = digits(danfe[1]!).replace(/^0+(?=\d)/, "");
      if (n && n !== out.saleNumber) {
        out.invoice = n;
        if (danfe[2]) out.invoiceSeries = danfe[2].replace(/^0+(?=\d)/, "").padStart(2, "0");
      }
    }
  }
  const chaveLabels = [...flat.matchAll(/c\s*h\s*a\s*v\s*e\s+d\s*e\s+a\s*c\s*e\s*s\s*s\s*o/gi)].map((m) => m.index ?? -1);
  for (const chaveLabel of chaveLabels) {
    const chave = digits(flat.slice(chaveLabel, chaveLabel + 140)).slice(0, 44);
    if (chave.length === 44) {
      const chaveInvoice = chave.slice(25, 34).replace(/^0+(?=\d)/, "");
      const chaveSeries = chave.slice(22, 25).replace(/^0+(?=\d)/, "").padStart(2, "0");
      if (!out.invoice || chaveInvoice.startsWith(out.invoice) || out.invoice.length < 4) {
        out.invoice = chaveInvoice;
        out.invoiceSeries = chaveSeries;
      }
    }
  }

  // Pedido G3 anotado nas Observações da venda no ML: número curto
  // sozinho logo depois do título "Observações" (ex.: 62019 na 2ª
  // página do PDF). Pode haver "Observações" vazia na 1ª página e
  // a anotação de verdade na 2ª: procura em todas, na ordem. No
  // navegador o pdf.js/OCR pode colar o título ("Observações
  // Adicionar nota" sem quebra, "ObservaçõesAdicionar"), pôr data/
  // autor na mesma linha ou espaçar os dígitos ("6 2 0 1 9") —
  // por isso a busca é no texto corrido depois de cada
  // "Observações", não só linha começando com o título.
  const explicitG3 = flat.match(/pedido\s+g3\s*[:#]?\s*(\d{5,7})\b/i);
  if (explicitG3 && explicitG3[1] !== out.saleNumber && explicitG3[1] !== out.invoice) {
    out.g3Order = explicitG3[1];
  }
  for (const obs of flat.matchAll(/observa[çc][õo]es|informa[çc][õo]es\s+complementares|dados\s+adicionais/gi)) {
    if (out.g3Order) break;
    const after = flat.slice((obs.index ?? 0) + obs[0].length, (obs.index ?? 0) + obs[0].length + 260)
      .replace(/^\s*adicionar\s+nota\b/i, " ");
    for (const m of after.matchAll(/(?<!\d)(\d{5,7}|\d(?: \d){4,6})(?!\d)/g)) {
      const candidate = digits(m[1]!);
      if (candidate.length < 5 || candidate.length > 7) continue;
      if (candidate === out.saleNumber || candidate === out.invoice) continue;
      // Só aceita com cara de anotação: número logo no começo do
      // bloco ou seguido da data/autor da nota ("2 de dezembro |
      // 08:52 Adicionada de Vendas por..."). CEP/telefone soltos
      // mais adiante no rodapé não viram Pedido G3.
      const before = after.slice(0, m.index ?? 0);
      const around = after.slice(m.index ?? 0, (m.index ?? 0) + 120);
      if (before.trim().length <= 2 || /adicionada|de\s+(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/i.test(around)) {
        out.g3Order = candidate;
        break;
      }
    }
  }

  const sku = firstMatch(flat, [
    /\bsku(?:\s+(?:do\s+vendedor|da\s+varia[çc][ãa]o|do\s+produto))?\s*[:#]?\s*([A-Za-z0-9-]{4,12})\b/i,
    /(?:c[óo]digo\s+do\s+produto|c[óo]digo\s+do\s+vendedor)\s*[:#]\s*(\d{5,7})\b/i,
  ]);
  // SKU espaçado/quebrado em grupos no PDF: "SKU 10 4095".
  const spacedSku = flat.match(/\bsku\s*[:#]?\s*(\d(?:[\d\s]*\d)?)(?=\s+(?:venda|quantidade|cor|unidades?)\b|\s*$)/im);
  const spacedSkuDigits = spacedSku ? digits(spacedSku[1]!) : "";
  if (spacedSkuDigits.length >= 5 && spacedSkuDigits.length <= 8 && spacedSkuDigits !== out.saleNumber) {
    out.sku = spacedSkuDigits;
  } else if (sku && sku !== out.saleNumber) {
    out.sku = sku.replace(/-$/, "");
    // PDF do ML quebra o SKU na coluna: "SKU 12008" e o "3" sozinho
    // na linha seguinte = SKU 120083.
    const skuLine = lines.findIndex((l) => new RegExp(`\\bsku\\s*[:#]?\\s*${out.sku}\\s*$`, "i").test(l));
    const nextLine = skuLine >= 0 ? lines[skuLine + 1] : undefined;
    if (/^\d$/.test(nextLine ?? "")) out.sku = `${out.sku}${nextLine}`;
  }

  const qty = firstMatch(flat, [
    /(?:quantidade|qtd\.?|unidades?)\s*[:#]?\s*(\d{1,3})\b/i,
    /total\s+de\s+(\d{1,3})\s+produtos?\b/i,
    /\b(\d{1,3})\s*(?:unidades?|un\.?)\b/i,
  ]);
  if (qty) {
    const q = Number(qty);
    if (q >= 1 && q <= 999) out.quantity = q;
  }

  // Título NUNCA sobe pelo print: o nome do cabo é o cadastrado
  // no sistema por SKU (sku_costs.description). Do título só sai
  // a metragem da venda: "Rolo 20mt"/"20 m"/"100mts"/"100 Metros"
  // = LANCE. Bitola (mm/AWG) não é metragem; rótulo vence.
  const labeledMeters = firstMatch(flat, [
    /(?:lance|metragem|comprimento)\s*[:#]?\s*(\d+(?:[.,]\d+)?)\s*(?:mts?|metros?|m)?\b/i,
  ]);
  const titleMeters = labeledMeters ?? firstMatch(flat, [
    /\brolo\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*[-/]?\s*(?:m\s*t\s*s?|m\s*e\s*t\s*r\s*o\s*s?|m)?\b/i,
    /\b(\d+(?:[.,]\d+)?)\s*[-/]?\s*(?:m\s*t\s*s?|m\s*e\s*t\s*r\s*o\s*s?)\b/i,
    /\b(\d+(?:[.,]\d+)?)\s*m\b(?!m)/i,
  ]);
  if (titleMeters) {
    const m = Number(titleMeters.replace(",", "."));
    if (m > 0 && m <= 10000) out.meters = m;
  }

  // LGPD: nome/endereço/bairro não são coletados; do bloco de
  // envio só cidade/UF saem (dashboard). Bairro é descartado.
  // Endereço/bairro do bloco "Dados do envio": rua + número numa
  // linha, complemento (Apt) e "- CEP ... - Bairro, Cidade, Estado"
  // na seguinte. O endereço do depósito (Ccabos) nunca entra.
  const STATE_NAMES: Record<string, string> = {
    acre: "AC", alagoas: "AL", amapa: "AP", amazonas: "AM", bahia: "BA", ceara: "CE",
    "distrito federal": "DF", "espirito santo": "ES", goias: "GO", maranhao: "MA",
    "mato grosso": "MT", "mato grosso do sul": "MS", "minas gerais": "MG", para: "PA",
    paraiba: "PB", parana: "PR", pernambuco: "PE", piaui: "PI", "rio de janeiro": "RJ",
    "rio grande do norte": "RN", "rio grande do sul": "RS", rondonia: "RO", roraima: "RR",
    "santa catarina": "SC", "sao paulo": "SP", sergipe: "SE", tocantins: "TO",
  };
  const stateAltNames = [
    "Mato Grosso do Sul", "Rio Grande do Norte", "Rio Grande do Sul", "Distrito Federal",
    "Espírito Santo", "Minas Gerais", "Santa Catarina", "Rio de Janeiro", "Mato Grosso",
    "São Paulo", "Acre", "Alagoas", "Amapá", "Amazonas", "Bahia", "Ceará", "Goiás",
    "Maranhão", "Pará", "Paraíba", "Paraná", "Pernambuco", "Piauí", "Rondônia",
    "Roraima", "Sergipe", "Tocantins",
  ].map((n) => n.replace(/ /g, "\\s+")).join("|");
  const noAccent = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const shippingIndex = lines.findIndex((l) => /dados\s+do\s+envio/i.test(l));
  const shippingLines = shippingIndex >= 0 ? lines.slice(shippingIndex, shippingIndex + 6) : [];
  const shippingTail = shippingLines.join(" ").match(/cep\s*[:#]?\s*\d{5}-?\d{3}\s*[-–]\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?),\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?),\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?)(?=\s+(?:quem\s+recebe|dados\s+do)\b|$)/i);
  if (shippingTail) {
    out.city = shippingTail[2]!.trim();
    const uf = STATE_NAMES[noAccent(shippingTail[3]!)];
    if (uf) out.state = uf;
  }
  if (!out.city || !out.state) {
    // LGPD: dos blocos "Dados para a NF-e"/"Dados do comprador"
    // só cidade/UF saem — nome, documento, rua/número, bairro e
    // CEP do endereço nunca são coletados nem exibidos.
    // Formato real: "Endereço Rua X, 123 - Cidade - Estado - CP: ..."
    const buyerStart = flat.search(/dados\s+para\s+a\s+nf-?e|dados\s+do\s+comprador/i);
    const buyerBlock = buyerStart >= 0
      ? flat.slice(buyerStart, buyerStart + 700).split(/notas\s+fiscais|tipo\s+de\s+contribuinte/i)[0]!
      : flat;
    const stateAlt = [
      "Mato Grosso do Sul", "Rio Grande do Norte", "Rio Grande do Sul", "Distrito Federal",
      "Espírito Santo", "Minas Gerais", "Santa Catarina", "Rio de Janeiro", "Mato Grosso",
      "São Paulo", "Acre", "Alagoas", "Amapá", "Amazonas", "Bahia", "Ceará", "Goiás",
      "Maranhão", "Pará", "Paraíba", "Paraná", "Pernambuco", "Piauí", "Rondônia",
      "Roraima", "Sergipe", "Tocantins",
    ].map((n) => n.replace(/ /g, "\\s+")).join("|");
    const buyerCityState = buyerBlock.match(new RegExp(
      `endere[çc]o\\s*:?\\s*.+?[-–,]\\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .']*?)\\s*(?:[-–]\\s*(${stateAlt})(?=\\s|[-–,:]|$)|\\/\\s*(?!(?:CP|CEP)\\b)([A-Z]{2})\\b|[-–]\\s*(?!(?:CP|CEP)\\b)([A-Z]{2})\\b)`,
      "i",
    )) ?? buyerBlock.match(/(?:cidade|munic[íi]pio)\s*:?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?)\s+(?:estado|uf)\s*:?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?)(?=\s+(?:cep|cp|notas|tipo)\b|$)/i);
    if (buyerCityState) {
      const city = buyerCityState[1]!.replace(/\s+/g, " ").trim();
      const stateRaw = (buyerCityState[2] ?? buyerCityState[3] ?? buyerCityState[4] ?? "").trim();
      const uf = STATE_NAMES[noAccent(stateRaw)] ?? (UFS.has(stateRaw.toUpperCase()) ? stateRaw.toUpperCase() : undefined);
      if (city && uf && !/mercado|envio|coleta|dep[óo]sito/i.test(city)) {
        out.city ??= city;
        out.state ??= uf;
      }
    }
  }

  // Cidade/UF: "Cidade - UF", "Cidade, UF" ou rótulo cidade.
  if (!out.city || !out.state) {
    const cityUf = flat.match(/cidade\s*[:#]\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?)\s*[-/,]\s*([A-Za-z]{2})\b/i)
      ?? flat.match(/\b([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{2,40}?)\s*[-–]\s*([A-Z]{2})\b(?=\s*(?:,?\s*(?:cep|\d{5}-\d{3})|\s*$))/im)
      ?? flat.match(/\b([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{2,40}?),\s*([A-Z]{2})\s*,?\s*(?:cep\s*)?\d{5}-\d{3}\b/i);
    if (cityUf && UFS.has(cityUf[2]!.toUpperCase())) {
      const city = cityUf[1]!.replace(/^.*[:#]\s*/, "").trim();
      if (city && !/mercado|envio|coleta/i.test(city)) {
        out.city ??= city;
        out.state ??= cityUf[2]!.toUpperCase();
      }
    }
  }
  if (!out.city || !out.state) {
    // Shopee/DANFE: "..., Bairro, Madre de Deus, Bahia, 42600-000"
    // ou "Município Madre de Deus UF BA". Só cidade/UF saem; rua,
    // número, bairro e CEP nunca são coletados.
    const municipio = flat.match(/munic[íi]pio\s*:?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?)\s+uf\s*:?\s*([A-Z]{2})\b/i);
    const cityStateName = flat.match(new RegExp(
      `,\\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .']*?),\\s*(${stateAltNames})\\s*,\\s*\\d{5}-?\\d{3}`,
      "i",
    ));
    const found = municipio && UFS.has(municipio[2]!.toUpperCase())
      ? { city: municipio[1]!.trim(), uf: municipio[2]!.toUpperCase() }
      : cityStateName
        ? { city: cityStateName[1]!.trim(), uf: STATE_NAMES[noAccent(cityStateName[2]!)] }
        : null;
    if (found?.city && found.uf && !/mercado|envio|coleta|dep[óo]sito/i.test(found.city)) {
      out.city ??= found.city;
      out.state ??= found.uf;
    }
  }
  if (/venda\s+por\s+publicidade|publicidade\s*[:#]?\s*sim\b/i.test(flat)) out.isAdSale = true;
  // DANFE: emitente tem CNPJ e destinatário pode ser CPF — o tipo
  // da venda é o do destinatário, nunca o do emitente.
  const destinatarioAt = flat.search(/destinat[áa]rio/i);
  const docScope = destinatarioAt >= 0 ? flat.slice(destinatarioAt, destinatarioAt + 900) : flat;
  const doc = firstMatch(docScope, [
    /(?:cnpj|cpf)(?:\s*\(mf\))?\s*[:#]?\s*([\d][\d.\/-]{9,}\d)/i,
    /\b(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/,
    /\b(\d{3}\.\d{3}\.\d{3}-\d{2})\b/,
  ]);
  if (doc) {
    const d = digits(doc);
    if ((d.length === 11 || d.length === 14) && d !== out.saleNumber) out.docType = d.length === 14 ? "CNPJ" : "CPF";
  }
  if (!out.docType) {
    // Só o tipo, sem número: Shopee mostra "CPF"/"CNPJ" no bloco do
    // comprador; DANFE traz emitente e destinatário — vale o do
    // destinatário. Com os dois rótulos e sem destinatário claro,
    // não chuta.
    const scope = docScope;
    const hasCpf = /\bcpf\b/i.test(scope);
    const hasCnpj = /\bcnpj\b/i.test(scope);
    if (hasCpf !== hasCnpj) out.docType = hasCnpj ? "CNPJ" : "CPF";
  }

  // Dinheiro, só com rótulo na mesma linha. Bruto nunca é o
  // "você recebe"/total líquido.
  // Rótulo pode quebrar com o valor no meio ("Recebimento por\n
  // R$430,00\nproduto", PDF real 2000019921980240): sem isso o
  // bruto vinha vazio e o financeiro não preenchia.
  const splitRecebimento = flat.match(/recebimento\s+por\s+-?\s*R\$\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2})|\.(\d{2}))\s+produtos?\b/i);
  const recebimentoProduto = labeledMoney(lines, /recebimento\s+por\s+produtos?|receita\s+por\s+produtos?/i)
    ?? (splitRecebimento ? Number(`${splitRecebimento[1]!.replace(/\./g, "")}.${splitRecebimento[2] ?? splitRecebimento[3]}`) : undefined);
  out.gross = recebimentoProduto
    ?? labeledMoney(lines, /pre[çc]o\s+original|pre[çc]o\s+do\s+produto|valor\s+do\s+produto|subtotal|pre[çc]o\s+unit[áa]rio/i)
    ?? labeledMoney(lines, /total\s+da\s+venda|valor\s+da\s+venda|total\s+do\s+pedido/i);
  // Detalhe da tarifa ML: "Tarifa de venda -R$ 22,64" já vem
  // líquida da bonificação ("Anúncio Premium -R$ 42,32" +
  // "Bonificação na Tarifa de venda R$ 19,68"). Grava separado:
  // taxas = tarifa cheia 42,32 e bônus = 19,68 (nunca 22,64 com
  // bônus por cima, que dobraria a bonificação na conta).
  const tariffNet = labeledMoney(
    lines.filter((l) => !/bonifica[çc][ãa]o|an[úu]ncio\s+(?:premium|cl[áa]ssico)/i.test(l)),
    /tarifa\s+de\s+venda|tarifa\s+do\s+mercado\s*livre/i,
  );
  let premiumFee = premiumFeeAttached(flat);
  let tariffBonus = moneyAfterPattern(flat, /bonifica[çc][ãa]o(?:\s+na\s+tarifa\s+de\s+venda)?/i)
    // Detalhe expandido do ML explica a bonificação em frase:
    // "Aplicamos uma redução de R$ 19,68 na sua tarifa de venda
    // porque você participou de uma campanha comercial."
    ?? moneyAfterPattern(flat, /redu[çc][ãa]o\s+de/i);
  // Conferência pelo percentual do anúncio: tarifa cheia tem
  // que bater com % × recebimento (13,50% × 313,49 = 42,32;
  // 13,50% × 1.289,40 = 174,08, que já é a líquida). Candidata
  // longe disso é outro valor do documento (preço unitário) —
  // descarta para a reserva não inventar bônus da diferença.
  const tariffPercent = flat.match(/(?:premium|cl[áa]ssico)\s*\(\s*(\d{1,2})[.,](\d{2})\s*%/i);
  const tariffBase = recebimentoProduto ?? out.gross;
  const expectedFullFee = tariffPercent && tariffBase
    ? (Number(`${tariffPercent[1]}.${tariffPercent[2]}`) / 100) * tariffBase
    : undefined;
  const fullFeePlausible = (v: number) => expectedFullFee == null
    || Math.abs(v - expectedFullFee) <= Math.max(0.05, expectedFullFee * 0.001);
  if (tariffBonus == null && premiumFee != null && !fullFeePlausible(premiumFee)) {
    premiumFee = undefined;
  }
  // Rótulo da bonificação ilegível no PDF (espaçado/ligadura),
  // mas tarifa cheia e líquida legíveis: a diferença é a
  // bonificação (42,32 - 22,64 = 19,68), nunca bônus inventado
  // sem os dois valores do documento.
  if (tariffBonus == null && premiumFee != null && tariffNet != null && premiumFee > tariffNet) {
    tariffBonus = Math.round((premiumFee - tariffNet) * 100) / 100;
  }
  // Reserva aritmética do detalhe da tarifa: mesmo com os
  // rótulos do anúncio/bonificação ilegíveis no navegador
  // (fragmento de ligadura, OCR, valor duplicado), o bloco
  // entre "Tarifa de venda" e "Custo de envio" traz líquida,
  // cheia e bonificação — se cheia - bonificação = líquida
  // com valores do próprio documento, grava separado.
  if ((premiumFee == null || tariffBonus == null) && tariffNet != null) {
    const tariffAt = flat.search(/tarifa\s+de\s+venda/i);
    if (tariffAt >= 0) {
      const region = flat.slice(tariffAt, tariffAt + 900);
      const shipAt = region.search(/custo\s+de\s+envio/i);
      const block = shipAt > 0 ? region.slice(0, shipAt) : region;
      const values = [...block.matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2})|\.(\d{2}))/g)]
        .map((m) => Number(`${m[1]!.replace(/\./g, "")}.${m[2] ?? m[3]}`))
        .filter((v, i, all) => v > 0 && v !== all[i - 1]);
      outer: for (const full of values) {
        // Sem bonificação, o bloco pode trazer o preço unitário
        // repetido: só aceita cheia que bate com o % do anúncio.
        if (full <= tariffNet || !fullFeePlausible(full)) continue;
        for (const bonus of values) {
          if (bonus > 0 && Math.abs(full - bonus - tariffNet) < 0.005) {
            premiumFee ??= full;
            tariffBonus ??= bonus;
            break outer;
          }
        }
      }
    }
  }
  const tariffFull = tariffBonus != null
    ? premiumFee ?? (tariffNet != null ? Math.round((tariffNet + tariffBonus) * 100) / 100 : undefined)
    : tariffNet;
  // Shopee separa comissão/serviço/transação: soma as que aparecerem.
  const feeParts = [
    tariffFull,
    labeledMoney(lines, /taxa\s+de\s+comiss[ãa]o/i),
    labeledMoney(lines, /taxa\s+de\s+servi[çc]o/i),
    labeledMoney(lines, /taxa\s+de\s+transa[çc][ãa]o/i),
  ].filter((v): v is number => v != null);
  out.platformFees = feeParts.length ? Math.round(feeParts.reduce((a, b) => a + b, 0) * 100) / 100
    : labeledMoney(lines, /comiss[ãa]o|tarifa\s+da\s+plataforma/i);
  out.shippingFees = labeledMoney(lines, /custo\s+de\s+envio|tarifas?\s+de\s+envio|total\s+de\s+frete|frete(?!\s+gr[áa]tis)/i);
  out.reverseShipping = labeledMoney(lines, /envio\s+reverso|frete\s+de\s+devolu[çc][ãa]o|log[íi]stica\s+reversa/i);
  out.coupon = labeledMoney(lines, /cupom|desconto\s+do\s+vendedor|desconto(?!\s+de\s+frete)/i);
  // "Recebimento por produto" já vem líquido do cupom (preço
  // cheio 440 - cupom 22 = recebimento 418): bruto é o preço
  // cheio e o cupom desconta uma vez só na conta.
  if (recebimentoProduto != null && out.coupon) {
    out.gross = Math.round((recebimentoProduto + out.coupon) * 100) / 100;
  }
  out.bonuses = tariffBonus
    ?? labeledMoney(lines, /b[ôo]nus|bonifica[çc][ãa]o|incentivo|descontos\s+e\s+b[ôo]nus/i);
  out.refunds = labeledMoney(lines, /estorno|reembolso|cancelamentos\s+e\s+reembolsos/i);
  out.otherFees = labeledMoney(lines, /outras\s+taxas|custo\s+por\s+diferen[çc]as|taxa\s+de\s+parcelamento/i);
  out.totalToReceive = labeledMoney(lines, /total\s+a\s+receber|voc[êe]\s+recebe|este\s+dinheiro\s+j[áa]\s+est[áa]\s+dispon[íi]vel|dinheiro\s+dispon[íi]vel\s+na\s+sua\s+conta/i);
  // Cupom fiscal rotulado É o número da NF-e: preenche invoice
  // quando o arquivo não trouxe NF-e rotulada; nunca duplica.
  const fiscalCoupon = parseFiscalCouponText(flat);
  if (!out.invoice && fiscalCoupon && fiscalCoupon !== out.saleNumber && fiscalCoupon !== out.g3Order) out.invoice = fiscalCoupon;

  // Central do Vendedor Shopee (PDF real 26121876X5C8GT): linha do
  // produto traz preço cheio × quantidade; "Subtotal dos Produtos"
  // já vem com desconto (404,00 -> 383,80), então bruto é o cheio
  // e a diferença é cupom/desconto uma vez só. "Taxas e Encargos"
  // é a taxa da plataforma; "Renda estimada" é o total a receber
  // do documento, nunca bruto. Frete estimado R$ 0,00 fica vazio.
  if (out.platform === "shopee") {
    const subtotalProdutos = labeledMoney(lines, /subtotal\s+dos\s+produtos/i);
    const productLine = lines
      .map((l) => [...l.matchAll(/(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})/g)]
        .map((m) => Number(`${m[1]!.replace(/\./g, "")}.${m[2]}`)))
      .find((values, i) => values.length >= 2 && /varia[çc][ãa]o|sku/i.test(lines[i]!));
    const lineGross = productLine ? Math.max(...productLine) : undefined;
    if (lineGross != null && lineGross > 0) out.gross = lineGross;
    if (out.gross != null && subtotalProdutos != null && out.gross > subtotalProdutos) {
      out.coupon = Math.round((out.gross - subtotalProdutos) * 100) / 100;
    }
    const taxasEncargos = labeledMoney(lines, /taxas\s+e\s+encargos/i);
    if (taxasEncargos != null) out.platformFees = taxasEncargos;
    const freteShopee = labeledMoney(lines, /subtotal\s+estimado\s+do\s+frete|frete\s+estimado/i);
    if (freteShopee != null) out.shippingFees = freteShopee;
    else if (/subtotal\s+estimado\s+do\s+frete\s*-?\s*r\$\s*0,00/i.test(flat)) delete out.shippingFees;
    const renda = labeledMoney(lines, /renda\s+estimada\s+do\s+pedido|valor\s+final/i);
    if (renda != null) out.totalToReceive = renda;
  }

  // Venda cancelada por inteiro (PDF real 2000013311109793):
  // "Cancelada pelo comprador", Recebimento por produto R$ 0,00,
  // preço do produto R$ 114,62 e "Cancelamento de <produto>
  // -R$ 114,62", tarifa/envio cancelados um a um, Total a
  // receber R$ 0,00. O leitor antigo não marcava cancelada e o
  // financeiro vinha todo zerado sem bruto. Regra dele: preencher
  // a venda normalmente (número, data, SKU, LANCE, quantidade,
  // bruto, publicidade, cidade/UF, NF-e/Pedido G3 quando houver)
  // e marcar cancelada — o cancelamento zera taxas/frete/cupom/
  // bônus/G3, estorno = bruto, resultado R$ 0, informações salvam.
  // Cancelamento/devolução PARCIAL não marca: a venda continua
  // ativa com o estorno parcial.
  const partialCancel = /cancelamento\s+parcial|devolu[çc][ãa]o\s+parcial|estorno\s+parcial|reembolso\s+parcial|parcialmente\s+(?:cancelad|devolvid)/i.test(flat);
  const cancelProduct = [...flat.matchAll(/cancelamento\s+de\s+(?!(?:an[úu]ncio|envios?|tarifa|frete)\b)[^\n]{0,90}?-\s*R\$\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2})|\.(\d{2}))/gi)]
    .map((m) => Number(`${m[1]!.replace(/\./g, "")}.${m[2] ?? m[3]}`))
    .find((v) => v > 0);
  const priceBeforeUnits = [...flat.matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2})|\.(\d{2}))\s+\d+\s*unidades?\b/gi)]
    .map((m) => Number(`${m[1]!.replace(/\./g, "")}.${m[2] ?? m[3]}`))
    .find((v) => v > 0);
  const zeroRecebimento = /recebimento\s+por\s+produtos?\s*-?\s*R\$\s*0,00/i.test(flat)
    || /recebimento\s+por\s+-?\s*R\$\s*0,00\s+produtos?/i.test(flat);
  const totalCancelled = !partialCancel && (
    /cancelad[ao]\s+pelo\s+(?:comprador|vendedor|mercado\s*livre)/i.test(flat)
    || /\bvenda\s+(?:foi\s+)?cancelad[ao]\b/i.test(flat)
    || /cancelad[ao]\s+antes\s+de\b/i.test(flat)
    || /\bpedido\s+cancelado\b/i.test(flat)
    || /status\s*[:#]?\s*cancelad[ao]\b/i.test(flat)
    || /pagamento\b[^\n]{0,60}?\bdevolvid[ao]\b/i.test(flat)
    || (zeroRecebimento && cancelProduct != null)
  );
  if (totalCancelled) {
    out.isCancelled = true;
    // Bruto é o preço cheio do produto, nunca o recebimento
    // zerado do cancelamento.
    const fullGross = cancelProduct ?? priceBeforeUnits ?? out.gross;
    if (fullGross != null && fullGross > 0) out.gross = fullGross;
    out.refunds = out.gross;
    delete out.platformFees;
    delete out.shippingFees;
    delete out.coupon;
    delete out.bonuses;
    delete out.otherFees;
    delete out.reverseShipping;
    delete out.totalToReceive;
  }

  for (const k of ["gross", "platformFees", "shippingFees", "coupon", "bonuses", "refunds", "otherFees", "reverseShipping", "totalToReceive"] as const) {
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
  if (f.invoice) rows.push({ label: "Cupom fiscal (NF-e)", value: f.invoiceSeries ? `${f.invoice}/${f.invoiceSeries}` : f.invoice });
  if (f.g3Order) rows.push({ label: "Pedido G3", value: f.g3Order });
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
  if (f.totalToReceive != null) rows.push({ label: "Total a receber (documento)", value: fmtMoney(f.totalToReceive) });
  if (f.city || f.state) rows.push({ label: "Cidade/UF", value: [f.city, f.state].filter(Boolean).join("/") });
  if (f.docType) rows.push({ label: "Venda", value: f.docType === "CNPJ" ? "B2B" : "B2C" });
  if (f.isAdSale) rows.push({ label: "Publicidade", value: "Sim" });
  if (f.isCancelled) rows.push({ label: "Venda cancelada", value: "Sim — estorno = bruto, resultado R$ 0,00" });
  return rows;
}
