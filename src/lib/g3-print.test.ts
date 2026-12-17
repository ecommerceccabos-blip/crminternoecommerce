import { describe, expect, it } from "vitest";
import { firstClipboardImage, g3PrintPreview, hasG3PrintFields, parseG3PrintText } from "./g3-print";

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

  it("lê o Espelho do Pedido de Venda real do G3", () => {
    const f = parseG3PrintText([
      "Ccabos IND (19) 2515 3500",
      "Espelho do Pedido de Venda",
      "quinta-feira, 17 de dezembro de 2026",
      "Venda Número 062528.0 Data Entrada =16/12/26 FATU=0000 VENDA",
      "Nome do Cliente 35198 LEANDRO SILVA CEP 87065-610",
      "Endereço RUA NATHALINO CARNIEL, 185 CNPJ (MF) 008.649.099-00",
      "Bairro JARDIM HANOVER Insc. Estadual NAO CONTRIBUINTE",
      "UF / Cidade PR / MARINGA Telefones",
      "Pedido do Cliente Transporte MERCADO LIVRE - PONTO DE COLETA Cidade OSASCO",
      "Qtde Interno Fábrica UN Descrição do Produto CFOP CST Unit CA VL Total",
      "10 104095E CONDUCAB M CABO MANGA BLD MALHA DE COBRE 8X22AWG 6108 041 17,3640 173,64",
      "Total do Pedido 173,64",
      "Observações #2000020222908022 | 000.006.540/02",
    ].join("\n"));
    expect(f).toEqual({
      saleNumber: "2000020222908022",
      invoice: "000.006.540",
      invoiceSeries: "02",
      date: "2026-12-16",
      g3Order: "62528",
      sku: "104095",
      quantity: 1,
      meters: 10,
      customerName: "LEANDRO SILVA",
      address: "RUA NATHALINO CARNIEL, 185",
      neighborhood: "JARDIM HANOVER",
      city: "MARINGA",
      state: "PR",
      cep: "87065-610",
      document: "00864909900",
    });
    expect(g3PrintPreview(f)).toContainEqual({ label: "Data", value: "16/12/2026" });
    expect(g3PrintPreview(f)).toContainEqual({ label: "Cupom fiscal (NF-e)", value: "000.006.540/02" });
    expect(g3PrintPreview(f)).toContainEqual({ label: "Cliente", value: "LEANDRO SILVA" });
    expect(g3PrintPreview(f)).toContainEqual({ label: "CPF", value: "008.649.099-00" });
    expect(g3PrintPreview(f)).toContainEqual({ label: "Endereço", value: "RUA NATHALINO CARNIEL, 185" });
    expect(g3PrintPreview(f)).toContainEqual({ label: "Bairro", value: "JARDIM HANOVER" });
    expect(g3PrintPreview(f)).toContainEqual({ label: "Cidade/UF", value: "MARINGA/PR" });
    expect(g3PrintPreview(f)).toContainEqual({ label: "CEP", value: "87065-610" });
  });

  it("colar com Ctrl+V: acha imagem em files/items e ignora texto", () => {
    const img = { type: "image/png" } as File;
    expect(firstClipboardImage({ files: [img] })).toBe(img);
    expect(firstClipboardImage({ items: [{ kind: "file", type: "image/png", getAsFile: () => img }] })).toBe(img);
    expect(firstClipboardImage({ files: [], items: [{ kind: "string", type: "text/plain", getAsFile: () => null }] })).toBeNull();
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
