import { describe, expect, it } from "vitest";
import { joinPdfTextItems, saleFileKind } from "./sale-file";
import { parseMlPrintText } from "./ml-print";

describe("arquivo da venda (PDF 1ª página ou imagem)", () => {
  it("reconhece PDF e imagem por MIME ou extensão, resto não", () => {
    expect(saleFileKind({ name: "Status_da_venda.pdf", type: "application/pdf" })).toBe("pdf");
    expect(saleFileKind({ name: "venda.PDF", type: "" })).toBe("pdf");
    expect(saleFileKind({ name: "print.png", type: "image/png" })).toBe("image");
    expect(saleFileKind({ name: "foto.jpg", type: "" })).toBe("image");
    expect(saleFileKind({ name: "planilha.xlsx", type: "" })).toBeNull();
  });

  it("junta o texto da 1ª página em linhas (cima→baixo, esquerda→direita)", () => {
    const text = joinPdfTextItems([
      { str: "R$ 131,19", transform: [1, 0, 0, 1, 300, 700] },
      { str: "Recebimento por produto", transform: [1, 0, 0, 1, 40, 700] },
      { str: "Venda #2000016710015735", transform: [1, 0, 0, 1, 40, 740] },
      { str: "Tarifa de venda", transform: [1, 0, 0, 1, 40, 680] },
      { str: "-R$ 13,86", transform: [1, 0, 0, 1, 300, 681] },
      { str: "  ", transform: [1, 0, 0, 1, 40, 660] },
    ]);
    expect(text).toBe([
      "Venda #2000016710015735",
      "Recebimento por produto R$ 131,19",
      "Tarifa de venda -R$ 13,86",
    ].join("\n"));
    // O texto juntado alimenta o leitor da plataforma.
    const fields = parseMlPrintText(`Mercado Livre\n${text}`);
    expect(fields.saleNumber).toBe("2000016710015735");
  });
});
