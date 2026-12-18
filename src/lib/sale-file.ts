/**
 * Arquivo da venda no Novo Pedido (além de colar com Ctrl+V):
 * PDF (primeiras duas páginas: venda + Observações/Pedido G3) ou imagem do print G3/plataforma.
 * A leitura é no navegador, sem chave: PDF pelo pdf.js via CDN
 * (texto das 2 primeiras páginas; sem texto legível, renderiza
 * as páginas e cai no OCR) e imagem direto no OCR. Nada salva automaticamente
 * — os dados vão para a prévia/campos para conferir.
 */

export type SaleFileKind = "pdf" | "image" | null;

/** Tipo do arquivo da venda pelo MIME ou pela extensão. */
export function saleFileKind(file: { name?: string; type?: string }): SaleFileKind {
  const type = (file.type ?? "").toLowerCase();
  const name = (file.name ?? "").toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|tiff?)$/.test(name)) return "image";
  return null;
}

export type PdfTextItem = { str: string; transform?: number[] };

/**
 * Junta os itens de texto de uma página do PDF em linhas legíveis:
 * agrupa por altura (y do transform, tolerância de 2pt), ordena
 * de cima para baixo e da esquerda para a direita. É esse texto
 * que os leitores G3/plataforma interpretam.
 */
export function joinPdfTextItems(items: PdfTextItem[]): string {
  const rows: { y: number; parts: { x: number; str: string }[] }[] = [];
  // Processa de cima para baixo: a linha do rótulo existe antes
  // da linha vizinha de baixo capturar o valor dela.
  const ordered = [...items].sort((a, b) =>
    (Number(b.transform?.[5]) || 0) - (Number(a.transform?.[5]) || 0)
    || (Number(a.transform?.[4]) || 0) - (Number(b.transform?.[4]) || 0));
  for (const item of ordered) {
    const str = String(item.str ?? "");
    if (!str.trim()) continue;
    const x = Number(item.transform?.[4]) || 0;
    const y = Number(item.transform?.[5]) || 0;
    // Linha MAIS PRÓXIMA dentro da tolerância: o valor pode vir
    // 2pt abaixo do rótulo ("Bonificação..." y508, "R$ 19,68"
    // y506) e uma linha vizinha de outra coluna não pode capturar
    // o valor só por aparecer antes na ordem dos itens.
    const row = rows
      .filter((r) => Math.abs(r.y - y) <= 2)
      .sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
    if (row) row.parts.push({ x, str });
    else rows.push({ y, parts: [{ x, str }] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.str.trim()).join(" "))
    .join("\n")
    .trim();
}

/** Páginas do PDF da venda que são lidas: a 1ª traz a venda, a 2ª
 *  as Observações/Pedido G3 (ML) ou produto/renda (Shopee, 3
 *  páginas) e a nota fiscal (DANFE) pode vir anexa depois — lê até
 *  4 páginas para a NF-e entrar junto, sem varrer PDF inteiro. */
export function salePdfPageNumbers(numPages: number): number[] {
  return Array.from({ length: Math.min(Math.max(numPages, 1), 4) }, (_, i) => i + 1);
}

/** Junta o texto das páginas lidas, na ordem, sem misturar linhas. */
export function joinSalePdfPages(pageTexts: string[]): string {
  return pageTexts.map((t) => t.trim()).filter(Boolean).join("\n");
}
