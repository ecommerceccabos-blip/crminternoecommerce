import { describe, expect, it } from "vitest";
import { errorMessage } from "./error-message";

describe("errorMessage", () => {
  it("mostra o motivo real de erro do Supabase, que não é Error", () => {
    expect(errorMessage({
      message: "ON CONFLICT DO UPDATE command cannot affect row a second time",
      details: "order_key duplicada no lote",
      code: "21000",
    }, "Erro ao importar")).toBe(
      "ON CONFLICT DO UPDATE command cannot affect row a second time — order_key duplicada no lote (21000)",
    );
  });

  it("mantém Error comum e usa fallback sem inventar motivo", () => {
    expect(errorMessage(new Error("planilha vazia"), "Erro ao importar")).toBe("planilha vazia");
    expect(errorMessage(null, "Erro ao importar")).toBe("Erro ao importar");
  });
});
