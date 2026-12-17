/**
 * Venda mãe do Mercado Livre (pacote de diversos produtos): a mãe
 * concentra as filhas como pacotes. Sem coluna nova no banco, o nº
 * da filha fica como marcador em notes do pacote — é o alias de
 * busca: procurar a mãe ou qualquer filha abre a mesma venda mãe.
 */
const MARKER = /\[\[ml-filha:([A-Za-z0-9_-]+)\]\]/;

export function mlDaughterMarker(daughterId: string): string {
  return `[[ml-filha:${String(daughterId).trim()}]]`;
}

/** Nº da venda filha gravado em notes ("" quando não é pacote de mãe). */
export function mlDaughterIdFromNotes(notes: string | null | undefined): string {
  return String(notes ?? "").match(MARKER)?.[1] ?? "";
}

/** Observação exibida, sem o marcador da filha. */
export function notesWithoutMlDaughter(notes: string | null | undefined): string {
  return String(notes ?? "").replace(MARKER, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Observação gravada preservando o marcador da filha daquele pacote. */
export function notesWithMlDaughter(notes: string | null | undefined, daughterId: string): string {
  const base = notesWithoutMlDaughter(notes);
  if (!daughterId) return base;
  return base ? `${base}\n${mlDaughterMarker(daughterId)}` : mlDaughterMarker(daughterId);
}
