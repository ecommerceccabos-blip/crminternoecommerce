import { describe, expect, it } from "vitest";
import { joinPdfTextItems, joinSalePdfPages, saleFileKind, salePdfPageNumbers } from "./sale-file";
import { parseMlPrintText } from "./ml-print";

describe("arquivo da venda (PDF 1ª+2ª páginas ou imagem)", () => {
  it("reconhece PDF e imagem por MIME ou extensão, resto não", () => {
    expect(saleFileKind({ name: "Status_da_venda.pdf", type: "application/pdf" })).toBe("pdf");
    expect(saleFileKind({ name: "venda.PDF", type: "" })).toBe("pdf");
    expect(saleFileKind({ name: "print.png", type: "image/png" })).toBe("image");
    expect(saleFileKind({ name: "foto.jpg", type: "" })).toBe("image");
    expect(saleFileKind({ name: "planilha.xlsx", type: "" })).toBeNull();
  });

  it("junta o texto de uma página em linhas (cima→baixo, esquerda→direita)", () => {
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
    // Valor 2pt abaixo do rótulo fica na linha mais próxima,
    // não numa linha vizinha que apareceu antes nos itens.
    const bonusText = joinPdfTextItems([
      { str: "Linha vizinha", transform: [1, 0, 0, 1, 40, 504.5] },
      { str: "Boni", transform: [1, 0, 0, 1, 424, 508] },
      { str: "fi", transform: [1, 0, 0, 1, 437, 508] },
      { str: "cação na Tarifa de venda (13,50%)", transform: [1, 0, 0, 1, 440, 508] },
      { str: "R$ 19,68", transform: [1, 0, 0, 1, 538, 506] },
    ]);
    expect(bonusText).toContain("R$ 19,68");
    expect(bonusText.split("\n")[0]).toContain("R$ 19,68");
  });

  it("lê a 2ª página para pegar o Pedido G3 das Observações", () => {
    expect(salePdfPageNumbers(2)).toEqual([1, 2]);
    expect(salePdfPageNumbers(5)).toEqual([1, 2, 3, 4]);
    expect(salePdfPageNumbers(3)).toEqual([1, 2, 3]);
    expect(salePdfPageNumbers(1)).toEqual([1]);
    const text = joinSalePdfPages([
      "Mercado Livre\nVenda #2000016378874541\nNF-e #6222/2",
      "17/12/2026, 13:06 Status da venda\nObservações Adicionar nota\n62019\n2 de dezembro 08:52 Adicionada de Vendas por CCABOS",
    ]);
    const fields = parseMlPrintText(text);
    expect(fields.saleNumber).toBe("2000016378874541");
    expect(fields.invoice).toBe("6222");
    expect(fields.invoiceSeries).toBe("02");
    expect(fields.g3Order).toBe("62019");
  });
});
