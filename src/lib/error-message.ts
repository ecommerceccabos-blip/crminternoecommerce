/**
 * Mensagem legível de um erro qualquer. Erros do Supabase/PostgREST
 * não são instâncias de Error — são objetos com message/details/hint/
 * code. Sem isto, a tela mostrava só "Erro ao importar" e escondia o
 * motivo real, obrigando a adivinhar o que quebrou na planilha.
 */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object") {
    const e = error as Record<string, unknown>;
    const parts = [e.message, e.details, e.hint]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
    const code = typeof e.code === "string" && e.code.trim() ? ` (${e.code.trim()})` : "";
    if (parts.length) return `${[...new Set(parts)].join(" — ")}${code}`;
  }
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}
