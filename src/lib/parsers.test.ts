import { describe, it, expect } from "vitest";
import { parseHour, planSync } from "./parsers";
import type { OrderInput } from "./finance";

describe("parseHour — formatos da coluna Hora", () => {
  it.each([
    ["20h43", 20, 43],
    ["20H43", 20, 43],
    ["20h 43", 20, 43],
    ["20h43.", 20, 43],
    ["20h43min", 20, 43],
    ["20h43 hs", 20, 43],
    ["20.43", 20, 43],
    ["20,43", 20, 43],
    ["20:43", 20, 43],
    ["20:43h", 20, 43],
    ["2043", 20, 43],
  ])("lê %s como %i:%i", (value, hh, mm) => {
    expect(parseHour(value)).toEqual({ hour: hh, minute: mm });
  });
});

function incomingRow(order_key: string, external_id: string, gross = 25.71, sku = "A"): OrderInput {
  return {
    order_key, channel: "mercadolivre", external_id, sku, title: "Cabo",
    buyer_name: "Flavio", sale_date: "2026-10-10T23:45:00-03:00", gross,
    status: "Concluída", is_cancelled: false, quantity: 1,
    platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0,
    discounts: 0, bonuses: 0, refunds: 0,
  } as unknown as OrderInput;
}

describe("planSync — pré-cadastro manual", () => {
  it("planilha da plataforma atualiza o pré-cadastro no lugar, sem duplicar a venda", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|2000006446316969|A|vol1", "2000006446316969")],
      new Map(),
      new Map([["mercadolivre|2000006446316969", [
        { order_key: "mercadolivre|2000006446316969||vol1", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(1);
    expect(plan.toWrite).toHaveLength(1);
    // O upsert usa a order_key do pré-cadastro, então a linha é
    // atualizada em vez de virar uma segunda venda.
    expect(plan.toWrite[0]!.order_key).toBe("mercadolivre|2000006446316969||vol1");
    expect(plan.toWrite[0]!.gross).toBe(25.71);
    expect(plan.details[0]!.category).toBe("atualizada");
  });

  it("pré-cadastro com 2 pacotes: cada linha da planilha preenche um pacote, na ordem", () => {
    const plan = planSync(
      [
        incomingRow("mercadolivre|2000006446316969|A|vol1", "2000006446316969"),
        incomingRow("mercadolivre|2000006446316969|A|vol2", "2000006446316969"),
      ],
      new Map(),
      new Map([["mercadolivre|2000006446316969", [
        { order_key: "mercadolivre|2000006446316969||vol1", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
        { order_key: "mercadolivre|2000006446316969||vol2", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(2);
    expect(plan.toWrite.map((r) => r.order_key)).toEqual([
      "mercadolivre|2000006446316969||vol1",
      "mercadolivre|2000006446316969||vol2",
    ]);
  });

  it("manual com 2 SKUs: planilha da plataforma atualiza cada pacote pelo SKU, sem duplicar", () => {
    // Manual: Pacote 1 = SKU A (vol1), Pacote 2 = SKU B (vol2).
    // A planilha traz as linhas na ordem inversa (B primeiro).
    const plan = planSync(
      [
        incomingRow("mercadolivre|900|B|vol1", "900", 80, "B"),
        incomingRow("mercadolivre|900|A|vol1", "900", 50, "A"),
      ],
      new Map(),
      new Map([["mercadolivre|900", [
        { order_key: "mercadolivre|900|A|vol1", sku: "A", sale_date: "2026-10-10T23:45:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
        { order_key: "mercadolivre|900|B|vol2", sku: "B", sale_date: "2026-10-10T23:45:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(2);
    // Cada linha gravou no pacote manual do seu SKU, não na ordem.
    // Update parcial: SKU já cadastrado não é reescrito, só o vazio completa.
    expect(plan.toWrite.map((r) => [r.order_key, r.gross])).toEqual([
      ["mercadolivre|900|B|vol2", 80],
      ["mercadolivre|900|A|vol1", 50],
    ]);
  });

  it("SKU da planilha que não existe nos pacotes manuais entra como pacote novo, sem consumir os manuais", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|900|C|vol1", "900", 70, "C")],
      new Map(),
      new Map([["mercadolivre|900", [
        { order_key: "mercadolivre|900|A|vol1", sku: "A", sale_date: "2026-10-10T23:45:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
        { order_key: "mercadolivre|900|B|vol2", sku: "B", sale_date: "2026-10-10T23:45:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(1);
    expect(plan.updated).toBe(0);
    expect(plan.toWrite.map((r) => r.order_key)).toEqual(["mercadolivre|900|C|vol1"]);
  });

  it("manual em Balcão/WhatsApp (canal manual): planilha ML encontra pelo nº e preenche no lugar", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|900|A|vol1", "900", 120, "A")],
      new Map(),
      new Map([["900", [
        { order_key: "manual|900|A|vol1", channel: "manual", external_id: "900", sku: "A", title: "", buyer_name: "", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(1);
    // Mesma order_key do manual (atualiza no lugar, sem duplicar);
    // o campo channel passa a ser o da plataforma.
    expect(plan.toWrite[0]).toMatchObject({ order_key: "manual|900|A|vol1", channel: "mercadolivre", gross: 120, title: "Cabo" });
  });

  it("manual com preço preenchido e mesmo status/bruto da planilha ainda recebe os campos vazios", () => {
    // Causa do relato: número + pacote + preço no manual; a planilha
    // ML tem o mesmo bruto e status, e caía em "sem mudança".
    const plan = planSync(
      [incomingRow("mercadolivre|900|A|vol1", "900", 120, "A")],
      new Map([["mercadolivre|900|A|vol1", { is_cancelled: false, status: "Concluída", gross: 120, refunds: 0, title: "", buyer_name: "", sku: "A" }]]),
    );
    expect(plan.skipped).toBe(0);
    expect(plan.updated).toBe(1);
    expect(plan.toWrite[0]).toMatchObject({ order_key: "mercadolivre|900|A|vol1", title: "Cabo" });
    expect(plan.toWrite[0]).not.toHaveProperty("gross");
  });

  it("SKU manual divergente do SKU da planilha preenche o pacote vazio, sem criar pacote novo", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|900|B|vol1", "900", 120, "B")],
      new Map(),
      new Map([["900", [
        { order_key: "mercadolivre|900|X|vol1", channel: "mercadolivre", external_id: "900", sku: "X", title: "", buyer_name: "", is_cancelled: false, status: "Concluída", gross: 120, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(0);
    expect(plan.updated).toBe(1);
    expect(plan.toWrite[0]).toMatchObject({ order_key: "mercadolivre|900|X|vol1", sku: "B", title: "Cabo" });
  });

  it("padrão 2026+: SKU novo entra como pacote novo, sem sobrescrever o SKU cadastrado", () => {
    const plan = planSync(
      [
        incomingRow("mercadolivre|900|B|vol1", "900", 80, "B"),
        incomingRow("mercadolivre|900|C|vol1", "900", 70, "C"),
      ],
      new Map(),
      new Map([["900", [
        { order_key: "mercadolivre|900|A|vol1", channel: "mercadolivre", external_id: "900", sku: "A", title: "", buyer_name: "", sale_date: "2026-10-10T23:45:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
        { order_key: "mercadolivre|900|B|vol2", channel: "mercadolivre", external_id: "900", sku: "B", title: "", buyer_name: "", sale_date: "2026-10-10T23:45:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      ]]]),
    );
    expect(plan.created).toBe(1);
    expect(plan.updated).toBe(1);
    expect(plan.toWrite.map((r) => r.order_key)).toEqual([
      "mercadolivre|900|B|vol2",
      "mercadolivre|900|C|vol1",
    ]);
  });

  it("campos internos do manual (LANCE, Custo G3, NF-e, Pedido G3, observação) não são apagados", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|900|A|vol1", "900", 120, "A")],
      new Map(),
      new Map([["900", [
        { order_key: "manual|900|A|vol1", channel: "manual", external_id: "900", sku: "A", title: "", buyer_name: "", is_cancelled: false, status: "Concluída", gross: 120, refunds: 0, total_meters: 50, g3_cost: 65, invoice_number: "123", internal_order_id: "G3-9", notes: "conferir" },
      ]]]),
    );
    expect(plan.updated).toBe(1);
    // Update parcial só com campo vazio: LANCE/G3/NF-e/Pedido G3/
    // observação cadastrados não são reescritos nem apagados.
    expect(plan.toWrite[0]).toMatchObject({
      order_key: "manual|900|A|vol1", title: "Cabo",
    });
    for (const f of ["total_meters", "g3_cost", "invoice_number", "internal_order_id", "notes", "gross"]) {
      expect(plan.toWrite[0]).not.toHaveProperty(f);
    }
  });

  it("sem pré-cadastro, a venda é criada normalmente", () => {
    const plan = planSync(
      [incomingRow("mercadolivre|2000006446316969|A|vol1", "2000006446316969")],
      new Map(),
    );
    expect(plan.created).toBe(1);
    expect(plan.updated).toBe(0);
    expect(plan.toWrite[0]!.order_key).toBe("mercadolivre|2000006446316969|A|vol1");
  });
});

import { dateRejectionReason, parseDate, parseMercadoLivreRowsDetailed, parseShopeeRowsDetailed } from "./parsers";
import { parseInternalRowsDetailed } from "./internal-sheet";

describe("parseDate — só o nº da venda é obrigatório", () => {
  it("data inválida, ausente ou sem ano retorna null, nunca a data de hoje", () => {
    const hoje = new Date().toISOString().slice(0, 10);
    for (const v of ["", null, undefined, "abc", "02/11", "2 nov 18:13 hs", "30/02/2024", "29/02/2025", "2024-02-30", "31/04/2024 10:00", "02/11/2024 25:00", 0, 0.87]) {
      expect(parseDate(v)).toBeNull();
      expect(parseDate(v)?.slice(0, 10)).not.toBe(hoje);
    }
    expect(dateRejectionReason("02/11")).toContain("sem ano");
    expect(dateRejectionReason("")).toContain("ausente");
    expect(dateRejectionReason("30/02/2024")).toContain("inválida");
  });
  it("aceita ISO, dd/mm/aaaa, dd/mm/aa, mês por nome e serial do Excel com ano explícito", () => {
    expect(parseDate("2024-11-02 18:13")).toBe("2024-11-02T18:13:00-03:00");
    expect(parseDate("2024-11-02T18:13:00-03:00")).toBe("2024-11-02T18:13:00-03:00");
    expect(parseDate("02/11/2024 18:13")).toBe("2024-11-02T18:13:00-03:00");
    expect(parseDate("02/11/24")).toBe("2024-11-02T00:00:00-03:00");
    expect(parseDate("12 de novembro de 2026 10:59 hs.")).toBe("2026-11-12T10:59:00-03:00");
    expect(parseDate(45598.75902777778)).toBe("2024-11-02T18:13:00-03:00");
  });
  it("Mercado Livre e Shopee: sem data válida sobe com data assumida do ano da planilha", () => {
    const ml = parseMercadoLivreRowsDetailed([[], [], [], [], [],
      ["N.º de venda", "Data de venda", "Estado", "Unidades", "Receita por produtos (BRL)", "SKU"],
      ["100", "02/11", "Concluída", 1, 100, "A"],
      ["200", "30/02/2025", "Concluída", 1, 100, "A"],
      ["300", "02/11/2025 18:13", "Concluída", 1, 100, "A"],
      ["400", "", "Concluída", 1, 100, "A"]]);
    expect(ml.rejected).toEqual([]);
    expect(ml.rows.map((r) => r.external_id)).toEqual(["100", "200", "300", "400"]);
    // Dia/mês aproveitáveis mantidos, ano predominante (2025).
    expect(ml.rows[0]).toMatchObject({ sale_date: "2025-11-02T00:00:00-03:00" });
    expect(ml.rows[0]!.date_assumed_note).toContain("Data assumida do ano da planilha (2025)");
    // 30/02 não existe: cai para 01/01 do ano da planilha, marcado.
    expect(ml.rows[1]!.sale_date).toBe("2025-01-01T00:00:00-03:00");
    expect(ml.rows[2]!.date_assumed_note).toBeUndefined();
    expect(ml.rows[3]!.sale_date).toBe("2025-01-01T00:00:00-03:00");

    const sh = parseShopeeRowsDetailed([
      ["ID do pedido", "Data de criação do pedido", "Status do pedido", "Número de referência SKU", "Valor Total"],
      ["S1", "", "Concluído", "A", 10],
      ["S2", "2025-11-02 18:13", "Concluído", "A", 10]]);
    expect(sh.rejected).toEqual([]);
    expect(sh.rows.map((r) => r.external_id)).toEqual(["S1", "S2"]);
    expect(sh.rows[0]!.sale_date).toBe("2025-01-01T00:00:00-03:00");
    expect(sh.rows[0]!.date_assumed_note).toContain("revisar");
  });
  it("planilha interna sem colunas separadas: sem data sobe assumida, marcada", () => {
    const detailed = parseInternalRowsDetailed([["ID DA VENDA", "SKU", "DATA"],
      ["1", "A", ""], ["2", "A", "02/11"], ["3", "A", "30/02/2025"], ["4", "A", "02/11/25"]]);
    expect(detailed.rejected).toEqual([]);
    expect(detailed.rows.map((r) => r.external_id)).toEqual(["1", "2", "3", "4"]);
    expect(detailed.rows[3]!.sale_date).toBe("2025-11-02T00:00:00-03:00");
    expect(detailed.rows[1]!.sale_date).toBe("2025-11-02T00:00:00-03:00");
    expect(detailed.rows[0]!.sale_date).toBe("2025-01-01T00:00:00-03:00");
    expect(detailed.rows[0]!.date_assumed_note).toContain("Data assumida do ano da planilha (2025)");
  });
});

import { mercadoLivreShipping, parseMercadoLivreRows } from "./parsers";

describe("frete Mercado Livre — Receita por envio abate Tarifas de envio", () => {
  it("exemplo real venda 2000010797153337: receita 15,99 e tarifas -34,75 dão custo 18,76", () => {
    expect(mercadoLivreShipping(15.99, -34.75)).toEqual({ shipping_fees: 18.76, shipping_excess: 0 });
  });
  it("cliente não paga nada: receita 0/vazia e tarifas com o valor real pago", () => {
    expect(mercadoLivreShipping(0, -18.76)).toEqual({ shipping_fees: 18.76, shipping_excess: 0 });
    expect(mercadoLivreShipping("", -18.76)).toEqual({ shipping_fees: 18.76, shipping_excess: 0 });
    expect(mercadoLivreShipping(undefined, -18.76)).toEqual({ shipping_fees: 18.76, shipping_excess: 0 });
  });
  it("cliente pagou mais que o frete: custo 0 e excedente vira receita (bônus)", () => {
    expect(mercadoLivreShipping(40, -34.75)).toEqual({ shipping_fees: 0, shipping_excess: 5.25 });
    expect(mercadoLivreShipping(34.75, -34.75)).toEqual({ shipping_fees: 0, shipping_excess: 0 });
  });
  it("planilha ML: shipping_fees é o custo dele, sem dupla contagem em bonuses", () => {
    const header = ["N.º de venda", "Data de venda", "Estado", "Unidades", "Receita por produtos (BRL)",
      "Receita por envio (BRL)", "Tarifa de venda e impostos (BRL)", "Tarifas de envio (BRL)",
      "Descontos e bônus", "SKU"];
    const rows = parseMercadoLivreRows([[], [], [], [], [], header,
      // Exemplo real: produto 139,00, tarifa -25,02, envio receita 15,99 / tarifas -34,75.
      ["2000010797153337", "02/11/2026 18:13", "Concluída", 1, 139, 15.99, -25.02, -34.75, 0, "A"],
      // Cliente não pagou frete: receita vazia, tarifas = valor real pago.
      ["2000010797153338", "02/11/2026 18:13", "Concluída", 1, 139, "", -25.02, -18.76, 0, "A"],
      // Excedente de frete soma ao bônus da planilha.
      ["2000010797153339", "02/11/2026 18:13", "Concluída", 1, 139, 40, -25.02, -34.75, 2, "A"]]);
    expect(rows[0]).toMatchObject({ gross: 139, platform_fees: 25.02, shipping_fees: 18.76, bonuses: 0 });
    // Total a receber confere com o ML: 139,00 - 25,02 - 18,76 = 95,22.
    expect(rows[0]!.gross - rows[0]!.platform_fees - rows[0]!.shipping_fees + rows[0]!.bonuses).toBeCloseTo(95.22, 2);
    expect(rows[1]).toMatchObject({ shipping_fees: 18.76, bonuses: 0 });
    expect(rows[2]).toMatchObject({ shipping_fees: 0, bonuses: 7.25 });
  });
});

describe("cabeçalho novo do Mercado Livre (dez/2025, VENDEAS_DEZ.xlsx)", () => {
  // Export novo: cabeçalho na 1ª linha, colunas extras (Depósito,
  // acréscimo/parcelamento, Loja oficial…) e "Estado" duplicado
  // (status no início, UF por extenso no fim). Mesmos campos de sempre.
  const header = ["N.º de venda", "Data de venda", "Depósito", "Estado", "Descrição do status",
    "Unidades", "Receita por produtos (BRL)", "Receita por acréscimo no preço (pago pelo comprador)",
    "Taxa de parcelamento equivalente ao acréscimo", "Tarifa de venda e impostos (BRL)",
    "Receita por envio (BRL)", "Tarifas de envio (BRL)", "Descontos e bônus",
    "Cancelamentos e reembolsos (BRL)", "Total (BRL)", "Venda por publicidade", "SKU",
    "Loja oficial", "Título do anúncio", "Comprador", "CPF", "Cidade", "Estado", "CEP"];
  const base = ["29 de dezembro de 2025 15:52 hs.", "Loja Ccabos", "Entregue", "Chegou em 9 de janeiro", 1];
  it("lê os exemplos reais de frete e os demais campos", () => {
    const rows = parseMercadoLivreRows([header,
      ["2000010797153337", ...base, 139, "", "", -25.02, 15.99, -34.75, "", "", 95.22, "não", "104095",
        "Ccabos", 30, "RAFAEL COSTA CARDOSO", "72996625234", "São Miguel do Guamá", "Pará", "68660000"],
      ["2000010796576393", "29 de dezembro de 2025 14:58 hs.", "Loja Ccabos", "Entregue", "", 1, 289, "", "",
        -49.42, "", -28.45, "", "", 196.68, "Sim", "104004", "Ccabos", 100, "Sandro", "59930675434",
        "Arcoverde", "Pernambuco", "56504130"]]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ external_id: "2000010797153337", sale_date: "2025-12-29T15:52:00-03:00",
      gross: 139, platform_fees: 25.02, shipping_fees: 18.76, bonuses: 0, refunds: 0,
      is_ad_sale: false, sku: "104095", city: "São Miguel do Guamá", state: "PA", cep: "", buyer_name: "", document: "", doc_type: "CPF" });
    expect(rows[1]).toMatchObject({ external_id: "2000010796576393", shipping_fees: 28.45, is_ad_sale: true, state: "PE" });
    // Depósito preenchido ("Loja Ccabos") = Ccabos; vazio fica vazio
    // na gravação e a interpretação central mostra Full.
    expect(rows[0]!.stock_source).toBe("ccabos");
    const semDeposito = parseMercadoLivreRows([header,
      ["2000010797153399", "29 de dezembro de 2025 15:52 hs.", "", "Entregue", "", 1, 139, "", "", -25.02, 15.99, -34.75, "", "", 95.22, "não", "104095",
        "Ccabos", 30, "Cliente", "12345678901", "Cidade", "Pará", "68660000"]]);
    expect(semDeposito[0]!.stock_source).toBe("");
  });
  it("cancelamentos com sinal: positivo é tarifa devolvida (bônus), negativo é estorno", () => {
    const rows = parseMercadoLivreRows([header,
      ["2000010636469199", ...base, 1513.2, "", "", -249.7, "", -124.75, 48.65, 249.5, 1436.9, "não", "104095",
        "Ccabos", 50, "Cliente", "12345678901", "Cidade", "São Paulo", "01001000"],
      ["2000014119903610", "3 de dezembro de 2025 11:09 hs.", "Loja Ccabos", "Cancelada pelo comprador", "", 1,
        519.92, "", "", -85.79, "", -44.45, 28, -417.68, 0, "não", "104095", "Ccabos", 50,
        "Cliente", "12345678901", "Cidade", "São Paulo", "01001000"]]);
    expect(rows[0]).toMatchObject({ refunds: 0, bonuses: 298.15, is_cancelled: false });
    expect(rows[1]).toMatchObject({ gross: 519.92, refunds: 519.92, bonuses: 0, platform_fees: 0, shipping_fees: 0, discounts: 0, g3_cost: 0, is_cancelled: true }); // cancelada limpa
  });
  it("acréscimo e taxa de parcelamento se anulam (bônus x outras taxas)", () => {
    const rows = parseMercadoLivreRows([header,
      ["2000010628676575", ...base, 90.63, 4.56, -4.56, -14.95, "", -14.07, 0.93, 28.14, 90.68, "não",
        "104095", "Ccabos", 10, "Cliente", "12345678901", "Cidade", "São Paulo", "01001000"]]);
    expect(rows[0]).toMatchObject({ bonuses: 33.63, other_fees: 4.56, refunds: 0 });
  });
});

describe("cupom escondido no Total do Mercado Livre", () => {
  // Export novo sem coluna de cupom: o Total já vem descontado dele.
  // Diferença negativa entre Total e componentes = cupom (discounts);
  // positiva = crédito não mapeado, entra como bônus p/ fechar com o ML.
  const header = ["N.º de venda", "Data de venda", "Estado", "Unidades", "Receita por produtos (BRL)",
    "Receita por acréscimo no preço (pago pelo comprador)", "Taxa de parcelamento equivalente ao acréscimo",
    "Tarifa de venda e impostos (BRL)", "Receita por envio (BRL)", "Tarifas de envio (BRL)",
    "Descontos e bônus", "Cancelamentos e reembolsos (BRL)", "Total (BRL)", "SKU"];
  // Bruto 227,46, tarifa -38,67, frete -20,00: sem cupom o Total seria
  // 168,79. Cupom de 5% = 11,37 escondido → Total 157,42.
  const row = (id: string, total: number) =>
    [id, "02/01/2026 10:00", "Entregue", 1, 227.46, "", "", -38.67, "", -20, "", "", total, "104095"];
  it("cupom de 5% escondido no Total vira discounts", () => {
    const rows = parseMercadoLivreRows([header, row("2000010000000001", 157.42)]);
    expect(rows[0]).toMatchObject({ gross: 227.46, discounts: 11.37, bonuses: 0 });
  });
  it("linha que fecha exata e tolerância de centavos: discounts 0", () => {
    const rows = parseMercadoLivreRows([header,
      row("2000010000000002", 168.79), row("2000010000000003", 168.78), row("2000010000000004", 168.77)]);
    expect(rows.map((r) => r.discounts)).toEqual([0, 0, 0]);
    expect(rows.map((r) => r.bonuses)).toEqual([0, 0, 0]);
  });
  it("diferença positiva fecha com o Total como bônus, sem desconto negativo", () => {
    const rows = parseMercadoLivreRows([header, row("2000010000000005", 173.79)]);
    expect(rows[0]).toMatchObject({ discounts: 0, bonuses: 5 });
  });
  it("cupom em coluna própria não duplica; resíduo soma ao da coluna", () => {
    const h = [...header.slice(0, 12), "Cupom de desconto", ...header.slice(12)];
    const withCoupon = (id: string, coupon: number, total: number) =>
      [id, "02/01/2026 10:00", "Entregue", 1, 227.46, "", "", -38.67, "", -20, "", "", coupon, total, "104095"];
    const rows = parseMercadoLivreRows([h,
      withCoupon("2000010000000006", -11.37, 157.42),
      withCoupon("2000010000000007", -5, 157.42)]);
    expect(rows.map((r) => r.discounts)).toEqual([11.37, 11.37]);
  });
  it("sem coluna Total nem cupom: discounts fora da linha (não apaga gravado)", () => {
    const h = header.filter((x) => x !== "Total (BRL)");
    const rows = parseMercadoLivreRows([h,
      ["2000010000000008", "02/01/2026 10:00", "Entregue", 1, 227.46, "", "", -38.67, "", -20, "", "", "104095"]]);
    expect(rows[0]!.discounts).toBeUndefined();
  });
});

describe("metragem no Título do anúncio (planilha nova do ML)", () => {
  // O usuário grava a metragem por unidade no título (só o número) e
  // "Unidades" é a quantidade: LANCE = título × unidades. Título
  // numérico não é nome de produto: fica em branco até ele subir os
  // SKUs com preço e nome padrão.
  const header = ["N.º de venda", "Data de venda", "Estado", "Unidades",
    "Receita por produtos (BRL)", "Tarifa de venda e impostos (BRL)",
    "Tarifas de envio (BRL)", "SKU", "Título do anúncio"];
  const row = (id: string, units: unknown, title: unknown) =>
    [id, "02/01/2026 10:00", "Entregue", units, 500, -80, -20, "104095", title];
  it("título numérico vira LANCE por unidade × unidades, título vazio", () => {
    const rows = parseMercadoLivreRows([header,
      row("2000010000000011", 1, 50),
      row("2000010000000012", 5, 50),
      row("2000010000000013", 2, "25,5"),
      row("2000010000000014", 3, 0)]);
    expect(rows.map((r) => r.total_meters)).toEqual([50, 250, 51, undefined]);
    expect(rows.map((r) => r.title)).toEqual(["", "", "", ""]);
    expect(rows.map((r) => r.quantity)).toEqual([1, 5, 2, 3]);
  });
  it("título texto normal continua título, sem LANCE inventado", () => {
    const rows = parseMercadoLivreRows([header,
      row("2000010000000015", 2, "Cabo Manga 2x22awg Blindado 30m")]);
    expect(rows[0]).toMatchObject({ title: "Cabo Manga 2x22awg Blindado 30m", quantity: 2 });
    expect(rows[0]!.total_meters).toBeUndefined();
  });
  it("re-subida completa LANCE de venda existente sem metragem (ano aberto)", () => {
    const incoming = parseMercadoLivreRows([header, row("2000010000000016", 2, 50)]);
    const plan = planSync(incoming, new Map([[incoming[0]!.order_key, {
      is_cancelled: false, status: "Entregue", gross: 500, refunds: 0,
      title: "50", buyer_name: "Cliente", sku: "104095", total_meters: null,
    }]]));
    expect(plan.updated).toBe(1);
    // Padrão 2026+: completa o LANCE vazio; título já cadastrado fica.
    expect(plan.toWrite[0]).toMatchObject({ total_meters: 100 });
    expect(plan.toWrite[0]).not.toHaveProperty("title");
    expect(plan.details[0]!.reason).toContain("LANCE");
  });
});

describe("mapeamento Shopee confirmado pelo usuário (2026-12-15)", () => {
  // Exatamente como a planilha interna dele chama as contas:
  // Preço original = venda bruta cheia; Desconto do vendedor = cupons;
  // CUSTO DE ENVIOS (shipping_fees) = comissão líquida + serviço
  // líquida; TARIFA PLATAFORMA (platform_fees) = frete líquido da
  // loja (Total de frete pago pela loja − Desconto de Frete − Taxa
  // de envio pagas pelo comprador, nunca negativo). Concluído vira
  // Integrado; Cancelado mantém.
  const header = ["ID do pedido", "Status do pedido", "Status da Devolução / Reembolso",
    "Data de criação do pedido", "Nº de referência do SKU principal", "Nome do Produto",
    "Número de referência SKU", "Nome da variação", "Preço original", "Preço acordado",
    "Quantidade", "Subtotal do produto", "Desconto do vendedor", "Desconto do vendedor",
    "Incentivo Shopee para ação comercial", "Cupom do vendedor", "Cupom",
    "Incentivo de cupom", "Incentivo Pix Shopee", "Compensar Moedas Shopee",
    "Valor Total", "Desconto de Frete", "Taxa de envio pagas pelo comprador",
    "Taxa de Envio Reversa", "Total de frete pago pela loja",
    "Taxa de transação", "Taxa de comissão líquida", "Taxa de serviço líquida",
    "Nome do destinatário", "CPF do Comprador", "Cidade", "Cidade", "UF", "CEP"];
  const row = (id: string, status: string, variation: string, qty: number, original: number,
    discount: number, commission: number, service: number, freightStore: number, extra: Record<string, number> = {}) => {
    const r: unknown[] = [id, status, "", "2026-02-02 23:51", "101131", "Cabo", "\n101131/10mts\n",
      variation, original, original - discount, qty, (original - discount) * qty, discount, discount,
      extra.incentiveAction ?? 0, extra.couponSeller ?? 0, extra.coupon ?? 0,
      extra.incentiveCoupon ?? 0, extra.incentivePix ?? 0, extra.coins ?? 0,
      (original - discount) * qty, extra.freightDiscount ?? 0, extra.freightBuyer ?? 0,
      extra.reverse ?? 0, freightStore,
      extra.transaction ?? 0, commission, service,
      "Cliente", "12345678901", "", "São Paulo", "São Paulo", "01001000"];
    return r;
  };
  it("bruto cheio, cupom separado, custo de envios e tarifa plataforma como ele definiu", () => {
    const rows = parseShopeeRowsDetailed([header,
      row("S1", "Concluído", "10 Metros", 2, 45, 13.5, 5.99, 4.32, 14.48, { transaction: 9.99 }),
    ]).rows;
    expect(rows[0]).toMatchObject({
      external_id: "S1", status: "Integrado", is_cancelled: false, sku: "101131",
      quantity: 2, gross: 90, discounts: 13.5, other_fees: 0,
      shipping_fees: 10.31, platform_fees: 14.48, total_meters: 20,
      city: "São Paulo", state: "SP",
    });
    expect(rows[0]!.order_key).toBe("shopee|S1|101131|vol1");
  });
  it("tarifa plataforma pelo frete líquido fecha a renda da venda do print (21,19)", () => {
    // Venda real 250203793Y44P0: frete da loja 14,48 subsidiado por
    // inteiro pela Shopee (Desconto de Frete 14,48, comprador 0).
    const rows = parseShopeeRowsDetailed([header,
      row("250203793Y44P0", "Concluído", "10 Metros", 1, 45, 13.5, 5.99, 4.32, 14.48,
        { freightDiscount: 14.48, freightBuyer: 0 }),
    ]).rows;
    expect(rows[0]).toMatchObject({
      gross: 45, discounts: 13.5, shipping_fees: 10.31, platform_fees: 0, bonuses: 0,
    });
    const renda = rows[0]!.gross - rows[0]!.discounts! - rows[0]!.shipping_fees! - rows[0]!.platform_fees!;
    expect(renda).toBeCloseTo(21.19, 2);
  });
  it("frete líquido parcial entra; excedente de desconto/comprador não vira tarifa negativa nem bônus", () => {
    const rows = parseShopeeRowsDetailed([header,
      row("S5", "Concluído", "10 Metros", 1, 45, 13.5, 5.99, 4.32, 20,
        { freightDiscount: 10, freightBuyer: 3.5 }),
      row("S6", "Concluído", "10 Metros", 1, 45, 13.5, 5.99, 4.32, 14.48,
        { freightDiscount: 14.48, freightBuyer: 5 }),
    ]).rows;
    expect(rows[0]!.platform_fees).toBe(6.5);
    expect(rows[1]).toMatchObject({ platform_fees: 0, bonuses: 0 });
  });
  it("cancelada: bruto pelo preço original, estorno igual, status Cancelado", () => {
    const rows = parseShopeeRowsDetailed([header,
      row("S2", "Cancelado", "30 Metros", 1, 120, 30, 0, 0, 0),
    ]).rows;
    expect(rows[0]).toMatchObject({ status: "Cancelado", is_cancelled: true, gross: 120, refunds: 120, discounts: 0, total_meters: 30 });
  });
  it("variação sem metros não inventa LANCE; cupom/incentivo/moedas com valor entram sem duplicar", () => {
    const rows = parseShopeeRowsDetailed([header,
      row("S3", "Concluído", "Preto", 1, 80, 12, 12.92, 4.68, 31.16,
        { couponSeller: 5, coupon: 2, incentiveAction: 3, incentiveCoupon: 1.5, incentivePix: 0.5, coins: 73, reverse: 6 }),
    ]).rows;
    expect(rows[0]!.total_meters).toBeUndefined();
    expect(rows[0]).toMatchObject({ discounts: 19, bonuses: 5, other_fees: 0.73, reverse_shipping: 6 });
  });
  it("cabeçalho na linha 3 (rótulos no topo) e variação numérica pura é metragem", () => {
    const rows = parseShopeeRowsDetailed([
      ["", "NF-e", "PEDIDO", "NF-e Devolução", "Status Venda", "Valor Estornado"],
      [],
      header,
      row("S7", "Concluído", "30", 2, 80, 12, 12.92, 4.68, 0),
      row("S8", "Concluído", 50 as unknown as string, 1, 120, 30, 17.1, 6.3, 0),
    ]).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ external_id: "S7", total_meters: 60 });
    expect(rows[1]).toMatchObject({ external_id: "S8", total_meters: 50 });
  });
  it("padrão 2026+: re-subida só completa valor vazio, não corrige o cadastrado", () => {
    const incoming = parseShopeeRowsDetailed([header,
      row("S4", "Concluído", "20 Metros", 1, 70, 21, 9.31, 4.49, 14.48),
    ]).rows;
    const plan = planSync(incoming, new Map([[incoming[0]!.order_key, {
      is_cancelled: false, status: "Concluído", gross: 49, refunds: 0, discounts: 0,
      shipping_fees: 0, platform_fees: 13.8, bonuses: 0, other_fees: 21, reverse_shipping: 0,
      title: "Cabo", buyer_name: "Cliente", sku: "101131", total_meters: null,
    }]]));
    expect(plan.updated).toBe(1);
    expect(plan.toWrite[0]).toMatchObject({ discounts: 21, shipping_fees: 13.8, total_meters: 20 });
    for (const f of ["gross", "platform_fees", "other_fees"]) expect(plan.toWrite[0]).not.toHaveProperty(f);
    expect(plan.details[0]!.reason).toContain("campo vazio");
  });
  it("padrão 2026+: planilha cancela venda cadastrada (exceção) — cancelada limpa nos pacotes", () => {
    const incoming = [{ ...incomingRow("mercadolivre|900|A|vol1", "900", 100, "A"),
      status: "Cancelada", is_cancelled: true, platform_fees: 20, shipping_fees: 10, refunds: 80 }];
    const existing = new Map([["mercadolivre|900|A|vol1",
      { is_cancelled: false, status: "Concluída", gross: 100, refunds: 0, title: "Cabo", sku: "A", sale_date: "2026-10-01T08:00:00-03:00" }]]);
    const saleRows = new Map([["900", [
      { order_key: "mercadolivre|900|A|vol1", channel: "mercadolivre", external_id: "900", sku: "A", title: "Cabo", sale_date: "2026-10-01T08:00:00-03:00", is_cancelled: false, status: "Concluída", gross: 100, refunds: 0 },
      { order_key: "mercadolivre|900|B|vol2", channel: "mercadolivre", external_id: "900", sku: "B", title: "Cabo", sale_date: "2026-10-01T08:00:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 },
      { order_key: "mercadolivre|900#2|C|vol1", channel: "mercadolivre", external_id: "900", sku: "C", title: "Outro", buyer_name: "Outra", is_cancelled: false, status: "Concluída", gross: 50, refunds: 0 },
    ]]]);
    const plan = planSync(incoming as never, existing as never, saleRows as never);
    expect(plan.cancelled).toBe(1);
    // Cancela os 2 pacotes da venda (a #2 de outro cliente não):
    // bruto mantido, estorno = bruto, resto zerado, data da planilha.
    expect(plan.toWrite).toHaveLength(2);
    expect(plan.toWrite[0]).toMatchObject({
      order_key: "mercadolivre|900|A|vol1", is_cancelled: true, gross: 100, refunds: 100,
      platform_fees: 0, shipping_fees: 0, discounts: 0, bonuses: 0, g3_cost: 0,
      sale_date: "2026-10-10T23:45:00-03:00",
    });
    expect(plan.toWrite[1]).toMatchObject({ order_key: "mercadolivre|900|B|vol2", is_cancelled: true, gross: 0, refunds: 0 });
    expect(plan.details[0]).toMatchObject({ category: "cancelamento" });
    expect(plan.details[0]!.reason).toContain("exceção ao preservar");
  });
});

describe("data/hora da planilha prevalece (exceção ao preservar)", () => {
  it("venda cadastrada: data/hora sobrescreve, resto preservado", () => {
    const plan = planSync([incomingRow("mercadolivre|900|A|vol1", "900", 999, "A")],
      new Map([["mercadolivre|900|A|vol1", { is_cancelled: false, status: "Concluída", gross: 100, refunds: 0, title: "Cabo", sku: "A", sale_date: "2026-10-01T08:00:00-03:00" }]]));
    expect(plan.updated).toBe(1);
    expect(plan.toWrite[0]).toMatchObject({ sale_date: "2026-10-10T23:45:00-03:00" });
    expect(plan.toWrite[0]).not.toHaveProperty("gross");
    expect(plan.details[0]!.reason).toContain("data/hora");
  });
  it("data assumida não sobrescreve a cadastrada", () => {
    const row = { ...incomingRow("mercadolivre|900|A|vol1", "900", 100, "A"), date_assumed_note: "data assumida" };
    const plan = planSync([row as never],
      new Map([["mercadolivre|900|A|vol1", { is_cancelled: false, status: "Concluída", gross: 100, refunds: 0, title: "Cabo", sku: "A", sale_date: "2026-10-01T08:00:00-03:00" }]]));
    for (const w of plan.toWrite) expect(w).not.toHaveProperty("sale_date");
  });
  it("pré-cadastro manual recebe a data/hora da planilha", () => {
    const plan = planSync([incomingRow("mercadolivre|900|A|vol1", "900", 120, "A")], new Map(),
      new Map([["900", [{ order_key: "manual|900|A|vol1", channel: "manual", external_id: "900", sku: "A", title: "", buyer_name: "", sale_date: "2026-12-16T09:00:00-03:00", is_cancelled: false, status: "Concluída", gross: 0, refunds: 0 }]]]));
    expect(plan.toWrite[0]).toMatchObject({ order_key: "manual|900|A|vol1", sale_date: "2026-10-10T23:45:00-03:00" });
  });
});

describe("Estado da bruta ML vai para as Observações (2026-12-18)", () => {
  const header = ["N.º de venda", "Data de venda", "Estado", "Descrição do status", "Unidades",
    "Receita por produtos (BRL)", "Tarifa de venda e impostos (BRL)", "Tarifas de envio (BRL)",
    "Cancelamentos e reembolsos (BRL)", "SKU", "Cidade", "Estado", "CEP"];
  const row = ["2000010000000009", "02/01/2026 10:00", "Entregue", "Chegou", 1, 100, -10, -5, "", "104095", "Campinas", "São Paulo", "13000000"];
  it("primeira coluna Estado (status) vai pra observação; última é UF", () => {
    const rows = parseMercadoLivreRows([header, row]);
    expect(rows[0]).toMatchObject({ notes: "Estado: Entregue", state: "SP", city: "Campinas", status: "Entregue" });
  });
  it("re-subida acrescenta sem sobrescrever observação nem UF cadastradas", () => {
    const incoming = parseMercadoLivreRows([header, row]);
    const existing = new Map([[incoming[0]!.order_key, {
      is_cancelled: false, status: "Entregue", gross: 100, refunds: 0, title: "Cabo", sku: "104095",
      sale_date: incoming[0]!.sale_date, notes: "obs dele", city: "Campinas", state: "SP",
      platform_fees: 10, shipping_fees: 5, discounts: 0, bonuses: 0, other_fees: 0, reverse_shipping: 0,
      quantity: 1, doc_type: "CPF",
    }]]);
    const plan = planSync(incoming, existing as never);
    expect(plan.updated).toBe(1);
    expect(plan.toWrite[0]).toMatchObject({ notes: "obs dele\nEstado: Entregue" });
    expect(plan.toWrite[0]).not.toHaveProperty("state");
    // Segunda re-subida, já com a linha: nada muda, sem duplicar.
    const again = planSync(incoming, new Map([[incoming[0]!.order_key, {
      ...(existing.get(incoming[0]!.order_key) as object), notes: "obs dele\nEstado: Entregue",
    }]]) as never);
    expect(again.toWrite.filter((w) => "notes" in w)).toHaveLength(0);
  });
});
