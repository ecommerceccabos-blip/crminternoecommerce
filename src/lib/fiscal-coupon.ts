/** Cupom fiscal da venda É o número da NF-e (regra dele,
 *  2026-12-17): um dado só, gravado em invoice_number e exibido
 *  como "Cupom fiscal (NF-e)" com a série automática. Não existe
 *  campo separado nem segunda cópia do número.
 *
 *  As funções de marcador abaixo são só leitura/limpeza do formato
 *  transitório anterior ([[cupom-fiscal:N]] em notes): o card lê o
 *  marcador antigo como NF-e quando invoice_number está vazio e,
 *  ao salvar, grava em invoice_number e remove o marcador. */

const MARKER = /^\[\[cupom-fiscal:([^\]]*)\]\]\s*$/im;

/** Número do cupom fiscal gravado em notes ("" quando não tem). */
export function fiscalCouponFromNotes(notes: string | null | undefined): string {
  const m = String(notes ?? "").match(MARKER);
  return m ? m[1]!.trim() : "";
}

/** Observação como o usuário vê: sem a linha marcador do cupom. */
export function notesWithoutFiscalCoupon(notes: string | null | undefined): string {
  return String(notes ?? "")
    .split("\n")
    .filter((line) => !MARKER.test(line.trim()))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Cupom fiscal de vários pacotes: o primeiro preenchido. */
export function fiscalCouponFromPackages(packages: { notes?: string | null }[]): string {
  for (const p of packages) {
    const v = fiscalCouponFromNotes(p.notes);
    if (v) return v;
  }
  return "";
}

/** Extrai o nº do cupom fiscal (= NF-e) do arquivo da venda SÓ
 *  quando vem rotulado (cupom fiscal, NFC-e, CF-e/SAT, extrato
 *  SAT) — cupom de desconto da plataforma nunca vira NF-e. */
export function parseFiscalCouponText(raw: string): string | undefined {
  const flat = raw.replace(/[ \t]+/g, " ");
  const patterns = [
    /cupom\s+fiscal(?:\s+eletr[ôo]nico)?\s*(?:n[ºo°.]\s*)?[:#]?\s*#?\s*([\d][\d.\/-]*\d|\d)/i,
    /(?:n[ºo°.]\s*(?:do\s*)?cupom|cupom\s*n[ºo°.])\s*[:#]?\s*#?\s*([\d][\d.\/-]*\d|\d)/i,
    /\bnfc-?e\s*(?:n[ºo°.]\s*)?[:#]?\s*#?\s*([\d][\d.\/-]*\d|\d)/i,
    /\bcf-?e(?:\s*sat)?\s*(?:n[ºo°.]\s*)?[:#]?\s*#?\s*([\d][\d.\/-]*\d|\d)/i,
    /extrato\s+(?:do\s+)?sat\s*(?:n[ºo°.]\s*)?[:#]?\s*#?\s*([\d][\d.\/-]*\d|\d)/i,
  ];
  for (const re of patterns) {
    const m = flat.match(re);
    if (!m?.[1]) continue;
    const value = m[1].replace(/[.\/-]+$/, "").trim();
    // Número plausível de cupom: só dígitos/pontuação, 1-20 dígitos,
    // nunca valor em dinheiro (vírgula) nem a chave de 44 dígitos.
    const digits = value.replace(/\D/g, "");
    if (value.includes(",") || digits.length < 1 || digits.length > 20) continue;
    return value;
  }
  return undefined;
}
