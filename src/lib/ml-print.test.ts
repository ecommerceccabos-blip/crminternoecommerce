import { describe, expect, it } from "vitest";
import { hasMlPrintFields, looksLikePlatformPrint, mlPrintPreview, parseMlPrintText } from "./ml-print";

describe("parseMlPrintText — tela Mercado Livre", () => {
  it("extrai venda, SKU (título nunca sobe), qtd, tipo B2C e dinheiro visível", () => {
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
      docType: "CPF",
      city: "Maringá",
      state: "PR",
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

  it("título 100mts com 4 unidades: LANCE 100 e quantidade 4", () => {
    for (const title of [
      "Cabo 3 Vias Instrumentação 1,00mm Nbr-10300 Shieldado 100mts | 4 unidades",
      "Cabo 3 Vias Instrumentação 1,00mm Nbr-10300 Shieldado 100 mts | 4 unidades",
      "Cabo 100-metros | 4 unidades",
      "Cabo 1 0 0 m t s | 4 unidades",
    ]) {
      expect(parseMlPrintText(`Mercado Livre\n${title}`)).toMatchObject({ meters: 100, quantity: 4 });
    }
    // Formas gerais do título em todas as vendas.
    for (const [title, meters] of [
      ["Cabo Rolo 20mt Preto", 20],
      ["Cabo 50m Vermelho", 50],
      ["Cabo 10 Metros", 10],
      ["C a bo M a n g a 10 M e tro s", 10],
    ] as const) {
      expect(parseMlPrintText(`Mercado Livre\n${title}`).meters).toBe(meters);
    }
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
      docType: "CNPJ",
      gross: 328.8,
      // Tarifa cheia do detalhe (36,12 líquida + 8,27 de
      // bonificação), bônus separado — sem dobrar na conta.
      platformFees: 44.39,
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

  it("PDF ML real 2000016378874541 (id da venda/URL; 4533 é pagamento): bruto, tipo/cidade, cupom pela chave, data do pagamento", () => {
    const f = parseMlPrintText([
      "17/12/2026, 12:43 Status da venda",
      "V e n d a D e ta lh e d a ve n d a Im p rim ir d a d o s I n fo rm a çõ es d a v en d a P a g a m e n to 1 d ic 0 9 :4 8 AP R O V AD #2 0 0 0 0 16 3 7 8 8 7 4 5 3 3 hs",
      "C a bo M a n g a 2 x2 2 a w g B lin d a do E m M a lh a D e C o b re N u 10 M e tro s",
      "#2000016378874541 | #48691505523 | 1 dez 06:48 hs",
      "F e lip e M a pu ru n ga R e ze n de D e S a le s F MR D S In icia r co n v e rsa FEL_MAPURUNGA | CPF 04329744317",
      "R e ce b im e n to p o r p ro d u to R $ 1 7 1,0 0",
      "To ta l a re ce b e r R $ 1 2 7,4 7",
      "Ta rifa d e v e n d a -R $ 2 3,0 8",
      "C u sto d e e n v io -R $ 2 0,4 5",
      "R $ 1 7 1 1 u n id a d e",
      "S K U 10 4 0 9 5 V e n d a p o r p u b licid a d e",
      "D a d o s d o e n v io E n vio p rio rita rio",
      "R u a G o ve rn a d o r Jo ca P ire s 2 0 7 0",
      "A p t 5 0 3 R e fe re n cia : A p t 5 0 3 -C E P 6 4 0 4 9 5 2 2 -F á tim a, Te re sin a, P ia u í",
      "D a d o s d o co m p ra d o r N o m e co m p le to F e lip e M a p u ru n ga R e ze n d e d e S a le s CPF 04329744317",
      "E n d e re ço R u a G o ve rn a d o r Jo ca P ire s, 2 0 7 0 -Te re sin a -P ia u í -C P : 6 4 0 4 9 5 2 2",
      "N o ta s fi sca is N F-e # 6 2 /2 E m issã o 0 2 /12 /2 0 2 6 -0 8 :5 2",
      "C h a ve d e a ce sso 3 5 2 6 12 3 6 19 9 3 3 2 0 0 0 19 4 5 5 0 0 2 0 0 0 0 0 6 2 2 2 15 3 7 14 6 8 6 7",
    ].join("\n"));
    expect(f).toMatchObject({
      saleNumber: "2000016378874541",
      date: "2026-12-01",
      time: "09:48",
      sku: "104095",
      quantity: 1,
      meters: 10,
      docType: "CPF",
      city: "Teresina",
      state: "PI",
      gross: 171,
      totalToReceive: 127.47,
      platformFees: 23.08,
      shippingFees: 20.45,
      invoice: "6222",
      invoiceSeries: "02",
      isAdSale: true,
      platform: "mercadolivre",
    });
    expect(mlPrintPreview(f)).toContainEqual({ label: "Cidade/UF", value: "Teresina/PI" });
    expect(mlPrintPreview(f).some((r) => /Cliente|CPF|Endereço|Bairro|CEP/.test(r.label))).toBe(false);
    expect(mlPrintPreview(f)).toContainEqual({ label: "Publicidade", value: "Sim" });
    expect(mlPrintPreview(f)).toContainEqual({ label: "Total a receber (documento)", value: "R$ 127,47" });
  });

  it("PDF ML com cupom: bruto é preço cheio 440, cupom 22 desconta uma vez só", () => {
    const f = parseMlPrintText([
      "Mercado Livre Detalhe da venda",
      "Recebimento por produto R$ 418,00",
      "Cabo Alarme Incêndio Shieldado Vermelho 2x1,5mm2 + Dreno 50m Vermelho R$ 440,00",
      "Desconto oferecido por cupom - R$ 22,00",
      "Tarifa de venda - R$ 56,43",
      "Custo de envio - R$ 32,45",
    ].join("\n"));
    expect(f).toMatchObject({ gross: 440, coupon: 22, platformFees: 56.43, shippingFees: 32.45 });
  });

  it("PDF ML 2000019921980240: recebimento espaçado 430 + cupom 10 = bruto 440", () => {
    for (const text of [
      [
        "Mercado Livre Detalhe da venda #2000019921980240",
        "R e c e b i m e n t o p o r p r o d u t o R $ 4 3 0 , 0 0",
        "D e s c o n t o o f e r e c i d o p o r c u p o m - R $ 1 0 , 0 0",
        "Ta rifa d e v e n d a - R $ 5 8,0 5",
        "C u sto d e e n v io - R $ 3 2,4 5",
      ].join("\n"),
      "Recebimentoporproduto R$ 430,00 Descontooferecidoporcupom -R$ 10,00 Tarifadevenda -R$ 58,05 Custodeenvio -R$ 32,45",
    ]) {
      expect(parseMlPrintText(text)).toMatchObject({
        gross: 440,
        coupon: 10,
        platformFees: 58.05,
        shippingFees: 32.45,
      });
    }
  });

  it("bonificação na tarifa entra separada: taxas 42,32 e bônus 19,68", () => {
    for (const text of [
      [
        "Mercado Livre Detalhe da venda",
        "Recebimento por produto R$ 313,49",
        "Desconto oferecido por cupom - R$ 16,50",
        "Tarifa de venda - R$ 22,64",
        "Anúncio Premium (13,50%) - R$ 42,32",
        "Bonificação na Tarifa de venda (13,50%) R$ 19,68",
        "Custo de envio - R$ 40,85",
      ].join("\n"),
      // Rótulo quebrado entre linhas / colado, como o PDF entrega.
      "Tarifa de venda -R$ 22,64\nAnúncio Premium (13,50%) -R$ 42,32\nBonificação na Tarifa de\nvenda (13,50%) R$ 19,68\nCusto de envio -R$ 40,85",
      "Tarifadevenda -R$ 22,64 AnúncioPremium (13,50%) -R$ 42,32 BonificaçãonaTarifadevenda (13,50%) R$ 19,68 Custodeenvio -R$ 40,85",
      // Sem a linha do anúncio, a tarifa cheia sai da líquida + bônus.
      "Tarifa de venda -R$ 22,64\nBonificação na Tarifa de venda (13,50%) R$ 19,68\nCusto de envio -R$ 40,85",
      // PDF real 2000019923655818: "B o n i fi cação" espaçado e
      // valores colados no R$ ("-R$42,32" / "R$19,68").
      "Tarifa de venda -R$22,64\nAnúncio Premium (13,50%) -R$42,32\nB o n i fi cação na Tarifa de venda (13,50%) R$19,68\nCusto de envio -R$40,85",
      // Ligadura tipográfica ﬁ num glifo só ("Boniﬁcação").
      "Tarifa de venda -R$22,64\nAnúncio Premium (13,50%) -R$42,32\nB o n i \uFB01 cação na Tarifa de venda (13,50%) R$19,68\nCusto de envio -R$40,85",
      "Tarifa de venda -R$22,64\nAnúncio Premium (13,50%) -R$42,32\nBoni\uFB01cação na Tarifa de venda (13,50%) R$19,68\nCusto de envio -R$40,85",
      // Rótulo da bonificação ilegível: bônus sai da tarifa cheia
      // do anúncio menos a líquida (42,32 - 22,64 = 19,68).
      "Tarifa de venda -R$22,64\nAnúncio Premium (13,50%) -R$42,32\nCusto de envio -R$40,85",
      // pdf.js real parte a ligadura em itens: "Boni fi cação",
      // valor na linha seguinte, e o cabeçalho "Anúncio Premium e
      // Envios..." aparece ANTES do detalhe da tarifa.
      [
        "Total a receber",
        "R$ 250,00 79,75%",
        "Anúncio Premium e Envios no Mercado Livre",
        "Recebimento por produto R$ 313,49",
        "Desconto oferecido por cupom - R$ 16,50",
        "Tarifa de venda - R$ 22,64",
        "Anúncio Premium (13,50%) - R$ 42,32",
        "Boni fi cação na Tarifa de venda (13,50%)",
        "R$ 19,68",
        "Custo de envio - R$ 40,85",
      ].join("\n"),
      // Detalhe expandido/duplicado como ele colou da tela:
      // valores repetidos e a frase da campanha entre o rótulo
      // da bonificação e o valor.
      [
        "Recebimento por produto R$ 313,49",
        "Desconto oferecido por cupom - R$ 16,50",
        "Tarifa de venda - R$ 22,64",
        "- R$ 22,64",
        "Anúncio Premium (13,50%) - R$ 42,32",
        "- R$ 42,32",
        "Bonificação na Tarifa de venda (13,50%)",
        "Aplicamos uma redução de R$ 19,68 na sua tarifa de venda porque você participou de uma campanha comercial.",
        "R$ 19,68",
        "Custo de envio - R$ 40,85",
      ].join("\n"),
      // OCR: rótulo fragmentado e centavos com ponto.
      "Tarifa de venda - R$ 22,64\nAnuncio Premium (13.50%) - R$ 42.32\nBonifi cação na Tarifa de venda R$ 19.68\nCusto de envio - R$ 40,85",
      // Rótulos do detalhe ilegíveis: reserva aritmética do
      // bloco da tarifa (42,32 - 19,68 = 22,64 líquida).
      "Tarifa de venda - R$ 22,64\nDetalhe - R$ 42,32\nDetalhe R$ 19,68\nCusto de envio - R$ 40,85",
    ]) {
      const f = parseMlPrintText(text);
      expect(f).toMatchObject({ platformFees: 42.32, bonuses: 19.68, shippingFees: 40.85 });
    }
    // Conta dele fecha: 329,99 - 42,32 + 19,68 - 40,85 - 16,50.
    const f = parseMlPrintText([
      "Recebimento por produto R$ 313,49",
      "Desconto oferecido por cupom - R$ 16,50",
      "Tarifa de venda - R$ 22,64",
      "Anúncio Premium (13,50%) - R$ 42,32",
      "Bonificação na Tarifa de venda (13,50%) R$ 19,68",
      "Custo de envio - R$ 40,85",
    ].join("\n"));
    expect(f.gross).toBe(329.99);
    expect(f.gross! - f.platformFees! + f.bonuses! - f.shippingFees! - f.coupon!).toBeCloseTo(250, 2);
  });

  it("sem bonificação no documento: tarifa é a líquida e bônus não é inventado", () => {
    // Print dele 2026-12-18: bruto 1.289,40, tarifa 174,08
    // (13,50%), frete 70,95, total 1.044,37 — sem linha de
    // bonificação. O app gravava taxas 322,35 (preço unitário
    // repetido depois do "Anúncio Premium (13,50%) | 4
    // unidades") e bônus inventado de 148,27 (322,35 - 174,08).
    const f = parseMlPrintText([
      "Total a receber",
      "R$ 1.044,37 81%",
      "Anúncio Premium e Envios no Mercado Livre",
      "Recebimento por produto R$ 1.289,40",
      "Cabo Manga 2x20awg Blindado | Rede Dados",
      "Informática - 50m | 4 unidades",
      "Tarifa de venda - R$ 174,08",
      "Anúncio Premium (13,50%) | 4 unidades",
      "Cabo Manga 2x20awg Blindado | Rede Dados Informática - 50m R$ 322,35 4 unidades",
      "Custo de envio - R$ 70,95",
      "Envios no Mercado Livre por sua conta",
    ].join("\n"));
    expect(f).toMatchObject({ gross: 1289.4, platformFees: 174.08, shippingFees: 70.95 });
    expect(f.bonuses).toBeUndefined();
    expect(f.gross! - f.platformFees! - f.shippingFees!).toBeCloseTo(1044.37, 2);
  });

  it("PDF real completo 2000019923655818 (texto pdf.js juntado): bônus entra", () => {
    const f = parseMlPrintText([
      "17/12/2026, 16:39 (3) Status da venda",
      "Central de vendedores Buscar seus produtos ou vendas Anunciar Monitor ao vivo",
      "Anúncios Vendas Promoções Ir para comprar no Mercado Livre",
      "Vendas Detalhe da venda Informações da venda",
      "Imprimir dados",
      "Pagamento 1 dic 20:21",
      "# 2000019923655818 hs",
      "Cabo Alarme Incêndio Blindado 2viasx0,75mm2 100m. Com N. F.",
      "Vermelho",
      "Total a receber",
      "#2000019923655818 | #48697763707 | 1 dez 17:21 hs | Reputação não afetada. | Ver histórico da venda",
      "R$ 250,00 79,75%",
      "Anúncio Premium e Envios no Mercado Livre",
      "Recebimento por produto R$ 313,49",
      "Cabo Alarme Incêndio Blindado",
      "R$ 329,99",
      "2viasx0,75mm2 100m. Com N. F.",
      "Vermelho",
      "Entregue",
      "Desconto oferecido por cupom - R$ 16,50",
      "Chegou em 5 de dezembro",
      "A caminho",
      "Tarifa de venda - R$ 22,64",
      "Entregue",
      "Anúncio Premium (13,50%) - R$ 42,32",
      "Ver mais",
      "Boni fi cação na Tarifa de venda (13,50%)",
      "R$ 19,68",
      "Cabo Alarme Incêndio Blindado 2viasx0,75mm2 100m.",
      "Com N. F. Vermelho R$ 329,99 1 unidade",
      "Custo de envio - R$ 40,85",
      "Cor da cobertura: Vermelho | SKU 120002",
      "Envios no Mercado Livre por sua conta",
      "Conferir atividade no Mercado Pago",
      "Dados do envio",
      "Envio normal",
      "Conferir detalhe de custos em Faturamento",
      "sala 308 Referencia: Prime O ffi ces (portaria) - CEP 36492332 - Pioneiros, Ouro Branco, Minas Gerais",
      "Quem recebe: cliente",
      "Dados do depósito",
      "Notas fi scais",
      "NF-e #6228/2",
      "Emissão 02/12/2026 - 10:05",
      "Chave de acesso 35261236199332000194550020000062281605780396",
      "Observações Adicionar nota",
      "62031",
      "2 de dezembro | Adicionada de Vendas por CCABOS COMERCIO DE FIOS E CABO",
    ].join("\n"));
    expect(f).toMatchObject({
      saleNumber: "2000019923655818",
      invoice: "6228",
      g3Order: "62031",
      sku: "120002",
      quantity: 1,
      meters: 100,
      gross: 329.99,
      platformFees: 42.32,
      bonuses: 19.68,
      shippingFees: 40.85,
      coupon: 16.5,
      city: "Ouro Branco",
      state: "MG",
    });
    expect(f.gross! - f.platformFees! + f.bonuses! - f.shippingFees! - f.coupon!).toBeCloseTo(250, 2);
  });

  it("Pedido G3 das Observações da 2ª página mesmo com título colado/espaçado (62019)", () => {
    // Como o pdf.js/OCR entrega no navegador: título colado no
    // botão, cabeçalho na mesma linha e dígitos espaçados.
    for (const page2 of [
      "17/12/2026, 12:43 Status da venda\nObservaçõesAdicionar nota\n62019\n2 de dezembro | 08:52 Adicionada de Vendas por CCABOS",
      "O b se rv a çõ e s Adicionar nota 6 2 0 1 9 2 de dezembro Adicionada de Vendas por CCABOS",
      "Observações Adicionar nota 62019 2 de dezembro | 08:52 Adicionada de Vendas por CCABOS COMERCIO DE FIOS",
    ]) {
      const f = parseMlPrintText(`Mercado Livre\nNF-e #6222/2\n${page2}`);
      expect(f.g3Order).toBe("62019");
      expect(f.invoice).toBe("6222");
    }
    // Observações vazia não pega número do rodapé.
    const empty = parseMlPrintText("Mercado Livre\nObservações Adicionar nota\nTrabalhe conosco CEP 06233-903 Copyright 1999-2026");
    expect(empty.g3Order).toBeUndefined();
  });

  it("check-up: id do pagamento não vira nº da venda; venda sai da URL/linha com pacote", () => {
    const f = parseMlPrintText([
      "Pagamento 17 dic APROVAD # 2000016710015727 01:18 hs",
      "Total a receber #2000016710015735 | #48861452241 | 16 dez 22:18 hs R$99,00",
      "Recebimento por produto R$131,91 Tarifa de venda - R$13,86",
      "https://vendedores.mercadolivre.com.br/vendas/2000016710015735/detalhe",
    ].join("\n"));
    expect(f.saleNumber).toBe("2000016710015735");
    const g = parseMlPrintText("Pagamento # 2000020263620654 16:16 hs\n#2000020263620654 | #48855892594 | 16 dez 13:16 hs\nRecebimento por produto R$328,80");
    expect(g.saleNumber).toBe("2000020263620654");
  });

  it("check-up: recebimento com valor no meio do rótulo preenche o bruto cheio", () => {
    const f = parseMlPrintText([
      "Total a receber #2000019921980240 | #48696919363 R$339,50",
      "Recebimento por", "R$430,00", "produto",
      "Desconto oferecido por cupom - R$10,00",
      "Tarifa de venda - R$58,05", "Custo de envio - R$32,45",
    ].join("\n"));
    expect(f.gross).toBe(440);
    expect(f.coupon).toBe(10);
    expect(f.platformFees).toBe(58.05);
    expect(f.shippingFees).toBe(32.45);
  });

  it("cidade/UF dos Dados para a NF-e/comprador, sem dados pessoais (LGPD)", () => {
    for (const [block, city, state] of [
      ["Dados para a NF-e\nDados do comprador\nNome completo Cliente Exemplo\nCPF 123.456.789-00\nEndereço Rua Exemplo, 123 - Teresina - Piauí - CP: 64000000", "Teresina", "PI"],
      ["Dados do comprador Endereço Avenida Exemplo, 777 - Ouro Branco - Minas Gerais - CP: 36492000 Tipo de contribuinte Não contribuinte", "Ouro Branco", "MG"],
      ["Dados para a NF-e Endereço Rua Exemplo, 10, Curitiba/PR - CEP 80000000", "Curitiba", "PR"],
    ] as const) {
      const f = parseMlPrintText(`Mercado Livre\nRecebimento por produto R$100,00\n${block}`);
      expect(f.city).toBe(city);
      expect(f.state).toBe(state);
      expect(JSON.stringify(f)).not.toMatch(/Cliente Exemplo|Rua Exemplo|64000000|36492000|80000000/);
    }
  });

  it("não inventa quando nada é reconhecido", () => {
    const f = parseMlPrintText("imagem borrada");
    expect(hasMlPrintFields(f)).toBe(false);
    expect(mlPrintPreview(f)).toEqual([]);
  });
});

describe("parseMlPrintText — venda cancelada preenche normal e marca cancelada", () => {
  // Caso real sanitizado 2026-12-18 (sem nome/documento — LGPD):
  // cancelada pelo comprador, recebimento zerado, preço cheio no
  // cancelamento do produto. Cancelada entra na comissão/meta e
  // no dashboard pelo bruto, então nada pode vir vazio.
  const cancelledPdf = [
    "18/12/2026, 11:20 Status da venda",
    "Vendas Detalhe da venda Informações da venda",
    "Pagamento 2 jun DEVOLVIDO 22:17 h",
    "Cabo Manga 3x26awg Preto Sem Blindagem 50 Metros - 3 Vias",
    "#2000013311109793 | #47209384962 | 2 jun 19:17 hs | Reputação não afetada.",
    "Total a receber R$ 0,00",
    "Anúncio Premium e Envios no Mercado Livre",
    "Recebimento por produto R$ 0,00",
    "Cabo Manga 3x26awg Preto Sem Blindagem 50 Metros - 3 Vias R$ 114,62",
    "Cancelamento de Cabo Manga 3x26awg Preto Sem Blindagem 50 Metros - 3 Vias - R$ 114,62",
    "Cancelada pelo comprador",
    "Cancelou porque se arrependeu da compra.",
    "R$ 114,62 1 unidade",
    "Cor: Preto | SKU 104002",
    "Venda por publicidade",
    "Tarifa de venda R$ 0,00",
    "Anúncio Premium (18%) - R$ 20,63",
    "Cancelamento de Anúncio Premium (18%) R$ 20,63",
    "Custo de envio R$ 0,00",
    "Envios no Mercado Livre por sua conta - R$ 16,85",
    "Cancelamento de Envios no Mercado Livre por sua conta R$ 16,85",
    "Dados para a NF-e",
    "Os dados para a NF-e só estarão disponíveis quando o pagamento for aprovado.",
    "Documento fiscal não emitido",
    "A venda foi cancelada antes de emitir o documento.",
    "Observações Adicionar nota",
    "Planilhado | Documento fiscal não emitido.",
  ].join("\n");

  it("bruto cheio, estorno = bruto, resto zerado, informações preservadas", () => {
    const f = parseMlPrintText(cancelledPdf);
    expect(f.saleNumber).toBe("2000013311109793");
    expect(f.date).toBe("2026-06-02");
    expect(f.time).toBe("19:17");
    expect(f.sku).toBe("104002");
    expect(f.meters).toBe(50);
    expect(f.quantity).toBe(1);
    expect(f.isAdSale).toBe(true);
    expect(f.platform).toBe("mercadolivre");
    expect(f.isCancelled).toBe(true);
    expect(f.gross).toBe(114.62);
    expect(f.refunds).toBe(114.62);
    expect(f.platformFees).toBeUndefined();
    expect(f.shippingFees).toBeUndefined();
    expect(f.coupon).toBeUndefined();
    expect(f.bonuses).toBeUndefined();
    expect(f.otherFees).toBeUndefined();
    expect(f.reverseShipping).toBeUndefined();
    expect(f.totalToReceive).toBeUndefined();
    expect(f.invoice).toBeUndefined();
    expect(f.g3Order).toBeUndefined();
    expect(f.city).toBeUndefined();
    expect(f.state).toBeUndefined();
  });

  it("cancelamento parcial NÃO marca venda cancelada", () => {
    const f = parseMlPrintText([
      "Mercado Livre Detalhe da venda",
      "#2000019921980240 | #48696919363 | 1 dez 19:08 hs",
      "18/12/2026 Status da venda",
      "Cabo 50 Metros SKU 120004 1 unidade",
      "Recebimento por produto R$ 430,00",
      "Cancelamento parcial de Cabo - R$ 100,00",
      "Estorno parcial R$ 100,00",
      "Tarifa de venda - R$ 58,05",
      "Custo de envio - R$ 32,45",
      "Total a receber R$ 239,50",
    ].join("\n"));
    expect(f.isCancelled).toBeUndefined();
    expect(f.gross).toBe(430);
  });
});

describe("PDF Shopee Central do Vendedor + nota fiscal anexa", () => {
  const shopee = [
    "Central do Vendedor da Shopee",
    "A Enviar",
    "Novo pedido",
    "17/12/2026 20:06",
    "ID do Pedido",
    "26121876X5C8GT",
    "Endereço Rua X, 20, Bairro Y, Madre de Deus, Bahia, 42600-000",
    "CPF",
    "Total de 1 produtos",
    "1 Variação: 50 Metros 404,00 1 404,00",
    "SKU da Variação: 111130",
    "Subtotal dos Produtos R$383,80",
    "Subtotal estimado do frete R$0,00",
    "Taxas e Encargos -R$92,66",
    "Renda estimada do pedido R$291,14",
  ].join("\n");

  it("lê pedido, data/hora, SKU, LANCE, bruto cheio, desconto, taxas, cidade/UF e B2C", () => {
    const f = parseMlPrintText(shopee);
    expect(f.platform).toBe("shopee");
    expect(f.saleNumber).toBe("26121876X5C8GT");
    expect(f.date).toBe("2026-12-17");
    expect(f.time).toBe("20:06");
    expect(f.sku).toBe("111130");
    expect(f.meters).toBe(50);
    expect(f.quantity).toBe(1);
    expect(f.gross).toBe(404);
    expect(f.coupon).toBe(20.2);
    expect(f.platformFees).toBe(92.66);
    expect(f.shippingFees).toBeUndefined();
    expect(f.totalToReceive).toBe(291.14);
    expect(f.city).toBe("Madre de Deus");
    expect(f.state).toBe("BA");
    expect(f.docType).toBe("CPF");
    // Conta fecha: 404,00 - 20,20 - 92,66 = 291,14.
    expect(Math.round((f.gross! - f.coupon! - f.platformFees!) * 100) / 100).toBe(f.totalToReceive);
  });

  it("nota fiscal anexa lê número/série da NF-e e Pedido G3 das informações complementares", () => {
    const danfe = [
      "DANFE Documento Auxiliar da Nota Fiscal Eletrônica",
      "NF-e Nº 000.006.540 SÉRIE 4",
      "Emitente CCABOS CNPJ 00.000.000/0001-00",
      "Destinatário CPF Município Madre de Deus UF BA",
      "Informações Complementares Pedido G3: 62584 Pedido Shopee 26121876X5C8GT",
    ].join("\n");
    const f = parseMlPrintText(`${shopee}\n${danfe}`);
    expect(f.invoice).toBe("6540");
    expect(f.invoiceSeries).toBe("04");
    expect(f.g3Order).toBe("62584");
    expect(f.docType).toBe("CPF");
    expect(f.saleNumber).toBe("26121876X5C8GT");
  });

  it("DANFE sozinha com chave de acesso e série no cabeçalho", () => {
    const f = parseMlPrintText([
      "Nota Fiscal Eletrônica Número: 12345 Série: 04",
      "Destinatário CNPJ Município São Paulo UF SP",
      "Dados Adicionais 62585",
    ].join("\n"));
    expect(f.invoice).toBe("12345");
    expect(f.invoiceSeries).toBe("04");
    expect(f.docType).toBe("CNPJ");
    expect(f.city).toBe("São Paulo");
    expect(f.state).toBe("SP");
  });
});
