import { describe, expect, it } from "vitest";
import { g3PrintPreview, hasG3PrintFields, parseG3PrintText } from "./g3-print";

describe("parseG3PrintText", () => {
  it("lê print típico do G3 com todos os campos", () => {
    const f = parseG3PrintText([
      "Pedido G3: 62521",
      "Nº da venda: #2000016701113147",
      "SKU: 105030  Cabo flexível 2,5mm",
      "Quantidade: 2",
      "LANCE: 100 m",
      "NF-e: 000.002.925",
    ].join("\n"));
    expect(f).toEqual({
      saleNumber: "2000016701113147",
      g3Order: "62521",
      invoice: "2925",
      sku: "105030",
      quantity: 2,
      meters: 100,
    });
  });

  it("acha venda longa sem rótulo e metragem pelo título, sem confundir mm", () => {
    const f = parseG3PrintText("2000020238229740\nCabo 4mm 50 metros\n2 rolos");
    expect(f.saleNumber).toBe("2000020238229740");
    expect(f.meters).toBe(50);
    expect(f.quantity).toBe(2);
  });

  it("não inventa campo quando o OCR não reconhece nada", () => {
    const f = parseG3PrintText("imagem borrada sem números");
    expect(hasG3PrintFields(f)).toBe(false);
    expect(g3PrintPreview(f)).toEqual([]);
  });

  it("prévia lista só o reconhecido, na ordem da tela", () => {
    expect(g3PrintPreview({ g3Order: "62521", sku: "105030", meters: 100 })).toEqual([
      { label: "SKU", value: "105030" },
      { label: "LANCE", value: "100 m" },
      { label: "Pedido G3", value: "62521" },
    ]);
  });
});
