/**
 * Arquivo da venda no Novo Pedido (além de colar com Ctrl+V):
 * PDF (só a primeira página) ou imagem do print G3/plataforma.
 * A leitura é no navegador, sem chave: PDF pelo pdf.js via CDN
 * (texto da 1ª página; sem texto legível, renderiza a página e
 * cai no OCR) e imagem direto no OCR. Nada salva automaticamente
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
 * Junta os itens de texto da 1ª página do PDF em linhas legíveis:
 * agrupa por altura (y do transform, tolerância de 2pt), ordena
 * de cima para baixo e da esquerda para a direita. É esse texto
 * que os leitores G3/plataforma interpretam.
 */
export function joinPdfTextItems(items: PdfTextItem[]): string {
  const rows: { y: number; parts: { x: number; str: string }[] }[] = [];
  for (const item of items) {
    const str = String(item.str ?? "");
    if (!str.trim()) continue;
    const x = Number(item.transform?.[4]) || 0;
    const y = Number(item.transform?.[5]) || 0;
    const row = rows.find((r) => Math.abs(r.y - y) <= 2);
    if (row) row.parts.push({ x, str });
    else rows.push({ y, parts: [{ x, str }] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.str.trim()).join(" "))
    .join("\n")
    .trim();
}
