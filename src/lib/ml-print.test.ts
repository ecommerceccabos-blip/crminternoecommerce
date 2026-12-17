import { describe, expect, it } from "vitest";
import { hasMlPrintFields, looksLikePlatformPrint, mlPrintPreview, parseMlPrintText } from "./ml-print";

describe("parseMlPrintText — tela Mercado Livre", () => {
  it("extrai venda, SKU (título nunca sobe), qtd, cliente e dinheiro visível", () => {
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
      sku: "104095",
      quantity: 2,
      meters: 100,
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
    expect(f).not.toHaveProperty("title");
    expect(mlPrintPreview(f).some((r) => r.label === "Título")).toBe(false);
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

  it("do título só sai a metragem: Rolo 20mt = LANCE 20, título não grava", () => {
    const f = parseMlPrintText([
      "Mercado Livre — Detalhe da venda",
      "Venda #2000016710015735",
      "Cabo Conducab 6x22 awg Flexível Cobre Sem Blindagem Rolo 20mt Preto",
      "SKU: 104027",
      "1 unidade",
      "Preço do produto R$ 131,19",
      "Tarifa de venda -R$ 13,86",
    ].join("\n"));
    expect(f.meters).toBe(20);
    expect(f).not.toHaveProperty("title");
    expect(mlPrintPreview(f)).toContainEqual({ label: "LANCE (do título)", value: "20 m" });
    // Bitola em mm não vira metragem.
    expect(parseMlPrintText("Mercado Livre Cabo 2,5mm Preto").meters).toBeUndefined();
  });

  it("PDF ML real 2000020263620654: texto espaçado, SKU quebrado, NF-e e G3 das observações", () => {
    const f = parseMlPrintText([
      "17/12/2026, 12:23 Status da venda",
      "Mercado Livre Detalhe da venda",
      "# 2 0 0 0 0 2 0 2 6 3 6 2 0 6 5 4 | #48855892594 | 16 dez 13:16 hs",
      "Cabo Alarme Incêndio Blindado 3x1,5mm + Dreno 30 | 50 | 150m Vermelho - Rolo 30 Metros",
      "4 6.6 4 8.8 5 8 V in iciu s V a le rio D o 4 6.6 4 8.8 5 8 V in iciu s V a le rio D o",
      "SUPERFAST CLIMATIZAÇÃO | CNPJ 46648858000168 | Negócio",
      "Re ce b im e n to p o r p ro d u to R $ 3 2 8,8 0",
      "Ta rifa d e v e n d a - R $ 3 6,12",
      "Anúncio Premium (13,50%) - R$ 44,39",
      "B o n i fi ca çã o n a Ta rifa d e v e n d a (13,50%)",
      "A caminho R$ 8,27",
      "C u sto d e e n v io - R $ 2 7,0 5",
      "R$ 328,80 1 unidade",
      "Cor da cobertura: Vermelho - Rolo 30 Metros | SKU 12008",
      "3",
      "NF-e #6542/2",
      "Emissão 17/12/2026 - 12:11",
      "Observações Adicionar nota",
      "62561",
      "17 de dezembro | Adicionada de Vendas por CCABOS",
    ].join("\n"));
    expect(f).toMatchObject({
      saleNumber: "2000020263620654",
      date: "2026-12-16",
      time: "13:16",
      sku: "120083",
      quantity: 1,
      meters: 30,
      customerName: "Vinicius Valerio",
      document: "46648858000168",
      gross: 328.8,
      platformFees: 36.12,
      bonuses: 8.27,
      shippingFees: 27.05,
      invoice: "6542",
      invoiceSeries: "02",
      g3Order: "62561",
      platform: "mercadolivre",
    });
    expect(mlPrintPreview(f)).toContainEqual({ label: "Data", value: "16/12/2026 13:16" });
    expect(mlPrintPreview(f)).toContainEqual({ label: "Cupom fiscal (NF-e)", value: "6542/02" });
    expect(mlPrintPreview(f)).toContainEqual({ label: "Pedido G3", value: "62561" });
  });

  it("não inventa quando nada é reconhecido", () => {
    const f = parseMlPrintText("imagem borrada");
    expect(hasMlPrintFields(f)).toBe(false);
    expect(mlPrintPreview(f)).toEqual([]);
  });
});
