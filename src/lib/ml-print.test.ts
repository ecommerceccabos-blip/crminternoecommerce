import { describe, expect, it } from "vitest";
import { hasMlPrintFields, looksLikePlatformPrint, mlPrintPreview, parseMlPrintText } from "./ml-print";

describe("parseMlPrintText — tela Mercado Livre", () => {
  it("extrai venda, título, SKU, qtd, cliente e dinheiro visível", () => {
    const f = parseMlPrintText([
      "Mercado Livre — Detalhe da venda",
      "Venda #2000016673922173",
      "Data da venda: 16/12/2026",
      "Cabo Flexível 2,5mm 100 Metros Preto Cobre",
      "SKU: 104095",
      "Quantidade: 2 unidades",
      "Comprador: Leandro Silva",
      "Maringá - PR, CEP 87065-610",
      "CPF: 008.649.099-00",
      "Preço do produto R$ 95,06",
      "Tarifa de venda -R$ 14,12",
      "Custo de envio -R$ 15,05",
      "Cupom -R$ 9,51",
      "Bônus R$ 2,80",
      "Você recebe R$ 59,18",
    ].join("\n"));
    expect(f).toMatchObject({
      saleNumber: "2000016673922173",
      date: "2026-12-16",
      title: "Cabo Flexível 2,5mm 100 Metros Preto Cobre",
      sku: "104095",
      quantity: 2,
      customerName: "Leandro Silva",
      city: "Maringá",
      state: "PR",
      cep: "87065-610",
      document: "00864909900",
      gross: 95.06,
      platformFees: 14.12,
      shippingFees: 15.05,
      coupon: 9.51,
      bonuses: 2.8,
      platform: "mercadolivre",
    });
    expect(mlPrintPreview(f)).toContainEqual({ label: "Bruto (total da venda)", value: "R$ 95,06" });
    expect(looksLikePlatformPrint("Mercado Livre tarifa de venda")).toBe(true);
  });

  it("Shopee: ID alfanumérico, preço original e taxas somadas", () => {
    const f = parseMlPrintText([
      "Shopee — Detalhes do pedido",
      "ID do pedido: 250203793Y44P0",
      "Preço original R$ 45,00",
      "Desconto do vendedor -R$ 13,50",
      "Taxa de comissão -R$ 6,00",
      "Taxa de serviço -R$ 4,31",
      "Frete -R$ 14,48",
      "Estorno R$ 0,00",
    ].join("\n"));
    expect(f).toMatchObject({
      saleNumber: "250203793Y44P0",
      gross: 45,
      coupon: 13.5,
      platformFees: 10.31,
      shippingFees: 14.48,
      platform: "shopee",
    });
    expect(f.refunds).toBeUndefined();
  });

  it("não inventa quando nada é reconhecido", () => {
    const f = parseMlPrintText("imagem borrada");
    expect(hasMlPrintFields(f)).toBe(false);
    expect(mlPrintPreview(f)).toEqual([]);
  });
});
