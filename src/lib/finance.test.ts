import { describe, it, expect } from "vitest";
import { channelLabel, computeDre, formatInvoiceNumber, invoiceSeries, consolidateSales, dedupeOrderWrites, groupOrderWritesByShape, isMissingG3Cost, lineCmv, lineMeterCost, meterPriceTotal, monthlyGoalProgress, presentChannelOptions, sanitizeOrderWrite, stockSourceLabel, type Order } from "./finance";
import { parseDate, parseMercadoLivreRows, parseShopeeRows, planSync } from "./parsers";

const o = (p: Partial<Order>): Order => ({
  id: "x", order_key: "k", channel: "mercadolivre", external_id: "1", sale_date: "", status: "", is_cancelled: false,
  sku: "A", title: "", quantity: 1, gross: 0, platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0,
  bonuses: 0, refunds: 0, is_ad_sale: false, buyer_name: "", document: "", doc_type: "", city: "", state: "", cep: "",
  notes: "", created_at: "", updated_at: "", invoice_number: "", cancel_invoice_number: "", internal_order_id: "",
  import_position: 1, total_meters: 0, g3_unit_cost: null, g3_cost: null, stock_source: "ccabos", is_repeat_customer: false, discounts: 0, purpose: "", ...p,
});

describe("origem do estoque (depósito ML)", () => {
  it("ML vazio = Full, ML com depósito = Ccabos, outra plataforma vazia fica em branco", () => {
    expect(stockSourceLabel("", "mercadolivre")).toBe("Full");
    expect(stockSourceLabel(null, "mercadolivre")).toBe("Full");
    expect(stockSourceLabel("Loja Ccabos", "mercadolivre")).toBe("Ccabos");
    expect(stockSourceLabel("full", "mercadolivre")).toBe("Full");
    expect(stockSourceLabel("", "shopee")).toBe("");
    expect(stockSourceLabel("", "amazon")).toBe("");
  });
});

describe("canais exibíveis", () => {
  it("manual/balcão/WhatsApp nunca viram rótulo; canal novo com dado entra sozinho", () => {
    expect(channelLabel("manual")).toBeNull();
    expect(channelLabel("balcao")).toBeNull();
    expect(channelLabel("whatsapp")).toBeNull();
    expect(channelLabel("")).toBeNull();
    expect(channelLabel("mercadolivre")).toBe("Mercado Livre");
    expect(channelLabel("magalu-marketplace")).toBe("Magalu Marketplace");
  });
  it("opções de canal derivam dos pedidos presentes, sem plataforma sem dado", () => {
    const orders = [
      o({ channel: "shopee" }), o({ channel: "manual" }), o({ channel: "whatsapp" }),
      o({ channel: "mercadolivre" }), o({ channel: "shopee" }),
    ];
    expect(presentChannelOptions(orders)).toEqual([
      { value: "mercadolivre", label: "Mercado Livre" },
      { value: "shopee", label: "Shopee" },
    ]);
    expect(presentChannelOptions([])).toEqual([]);
  });
});

describe("DRE", () => {
  it("lucro = líquido - deduções + bônus - Custo G3 - ADS das vendas", () => {
    const d = computeDre(
      [o({ external_id: "1", gross: 100, platform_fees: 15, shipping_fees: 10, bonuses: 5, quantity: 2, total_meters: 2, sale_date: "2026-12-10T10:00:00-03:00" }),
       o({ external_id: "2", gross: 50, refunds: 50, is_cancelled: true, reverse_shipping: 8 })],
      { A: 20 },
    );
    expect(d.gross).toBe(150);
    expect(d.net).toBe(100);
    expect(d.deductions).toBe(25); // cancelada limpa: envio reverso zerado
    expect(d.cmv).toBe(80); // qtd 2 x lance 2 m x R$ 20/m; cancelada sem custo gravado não tem CMV
    expect(d.profit).toBe(100 - 25 + 5 - 80);
    expect(d.salesCount).toBe(2);
    expect(d.ticket).toBe(75);
  });
  it("cancelada limpa: bruto e estorno se anulam, resto zerado, resultado R$ 0", () => {
    const d = computeDre(
      [o({ external_id: "1", gross: 450, refunds: 100, is_cancelled: true, g3_cost: 345, platform_fees: 40, shipping_fees: 30, discounts: 10, bonuses: 5, sale_date: "2026-01-10T10:00:00-03:00" }),
       o({ external_id: "2", gross: 50, refunds: 50, is_cancelled: true, sale_date: "2026-01-10T10:00:00-03:00" })],
      { A: 20 },
    );
    expect(d.gross).toBe(500);
    expect(d.refunds).toBe(500); // estorno = bruto, mesmo com estorno parcial gravado
    expect(d.deductions).toBe(0);
    expect(d.bonuses).toBe(0);
    expect(d.cmv).toBe(0); // G3 gravado de antes da regra não conta
    expect(d.profit).toBe(0);
    expect(d.salesCount).toBe(2);
  });
  it("canceladas de 2024 + ID repetido: Jamerson ativo e Rodrigo cancelado são vendas distintas", () => {
    const cancelled = (id: string, gross: number, cost: number) => [
      o({ external_id: id, gross, refunds: gross, is_cancelled: true, g3_cost: cost, sale_date: "2024-11-02T10:00:00-03:00" }),
      o({ external_id: id, gross, refunds: 0, is_cancelled: true, g3_cost: 0, sale_date: "2024-11-02T10:00:00-03:00" }),
    ];
    const id = "2000009931041900";
    const d = computeDre([
      ...cancelled("2000009992274496", 450, 345),
      ...cancelled("2000006673513003", 408.5, 305),
      o({ external_id: id, order_key: `mercadolivre|${id}|120100|vol1`, buyer_name: "Jamerson Fernandes", gross: 6990, refunds: 0, is_cancelled: false, g3_cost: 6590, sale_date: "2024-11-02T10:00:00-03:00" }),
      o({ external_id: id, order_key: `mercadolivre|${id}#2|101126|vol1`, buyer_name: "Rodrigo Teles Da Silva", gross: 186, refunds: 186, is_cancelled: true, g3_cost: 0, sale_date: "2024-11-02T10:00:00-03:00" }),
    ], {});
    // 2024 blindado intocado: regra da cancelada limpa não recalcula.
    expect(d.gross).toBe(8893);
    expect(d.refunds).toBe(1044.5);
    expect(d.cmv).toBe(7240);
    expect(d.profit).toBe(608.5);
    expect(d.salesCount).toBe(4);
  });
});

describe("meta mensal", () => {
  it("conta toda venda bruta, inclusive cancelada", () => {
    const d = computeDre([
      o({ external_id: "1", gross: 1000, sale_date: "2026-12-01T10:00:00-03:00" }),
      o({ external_id: "2", gross: 500, refunds: 500, is_cancelled: true, sale_date: "2026-12-02T10:00:00-03:00" }),
    ], {}, [{ month: "2026-12-01", amount: 2000 }]);
    expect(d.gross).toBe(1500);
    expect(d.profit).toBeLessThan(0);
    expect(monthlyGoalProgress(d.gross, d.profit, 10000)).toEqual({ pct: 0.15, left: 8500 });
  });
  it("sem bruto e gordura negativa, % continua negativo", () => {
    expect(monthlyGoalProgress(0, -11000, 100000).pct).toBeCloseTo(-0.11);
  });
});

describe("ADS por ano", () => {
  const adSale = (date: string) => o({ sale_date: date, gross: 1000, is_ad_sale: true, g3_cost: 200 });
  it("2025: desconta 10% da venda publicidade e ignora ad_expenses", () => {
    const d = computeDre([adSale("2025-06-10T10:00:00-03:00")], {}, [{ month: "2025-06-01", amount: 900 }]);
    expect(d.ads).toBe(100);
    expect(d.profit).toBe(1000 - 200 - 100);
  });
  it("2026: desconta o lançado na aba ADS e ignora os 10% por venda", () => {
    const d = computeDre(
      [adSale("2026-06-10T10:00:00-03:00")],
      {},
      [{ month: "2026-06-01", amount: 250 }, { month: "2026-07-01", amount: 50 }],
    );
    expect(d.ads).toBe(300);
    expect(d.profit).toBe(1000 - 200 - 300);
  });
  it("2026 sem lançamento na aba ADS: ADS zero, sem cair nos 10%", () => {
    const d = computeDre([adSale("2026-06-10T10:00:00-03:00")], {}, []);
    expect(d.ads).toBe(0);
    expect(d.profit).toBe(800);
  });
  it("2024 mantém os 10% e ignora ad_expenses", () => {
    const d = computeDre([adSale("2024-06-10T10:00:00-03:00")], {}, [{ month: "2024-06-01", amount: 900 }]);
    expect(d.ads).toBe(100);
  });
  it("margem negativa: bruto 0 e gordura negativa (só ADS) mostra -100%, nunca 0,0%", () => {
    const d = computeDre([], {}, [{ month: "2026-12-01", amount: 16451.61 }]);
    expect(d.gross).toBe(0);
    expect(d.profit).toBeCloseTo(-16451.61);
    expect(d.margin).toBe(-1);
  });
  it("margem negativa com venda: gordura negativa sobre o líquido", () => {
    const d = computeDre([o({ sale_date: "2026-12-10T10:00:00-03:00", gross: 100, g3_cost: 150 })], {}, []);
    expect(d.profit).toBe(-50);
    expect(d.margin).toBe(-0.5);
  });
});

describe("parsers", () => {
  it("parses Mercado Livre Portuguese dates", () => {
    expect(parseDate("12 de novembro de 2026 10:59 hs.")).toBe("2026-11-12T10:59:00-03:00");
  });
  it("maps ML row, header on line 6", () => {
    const header = ["N.º de venda","Data de venda","Estado","Descrição do status","Unidades","Receita por produtos (BRL)","Tarifa de venda e impostos (BRL)","Tarifas de envio (BRL)","Cancelamentos e reembolsos (BRL)","SKU","CPF","Cidade","Estado","CEP"];
    const rows = [[],[],[],[],[], header, ["2000","12 de novembro de 2026 08:21 hs.","Cancelada","",1,839.99,-138.6,-65.85,-839.99,"120100","08009235000156","Açu","Rio Grande do Norte","59650000"]];
    const r = parseMercadoLivreRows(rows)[0]!;
    expect(r.is_cancelled).toBe(true);
    expect(r.refunds).toBe(839.99);
    expect(r.platform_fees).toBe(0); // cancelada limpa
    expect(r.shipping_fees).toBe(0);
    expect(r.g3_cost).toBe(0);
    expect(r.doc_type).toBe("CNPJ");
    expect(r.state).toBe("RN");
  });
  it("Shopee order-level values counted once per order", () => {
    const rows = [["ID do pedido","Data de criação do pedido","Status do pedido","Número de referência SKU","Quantidade","Preço original","Taxa de comissão líquida"],
      ["S1","2025-11-02 18:13","Concluído","A",1,200,20],["S1","2025-11-02 18:13","Concluído","B",2,200,20]];
    const r = parseShopeeRows(rows);
    expect(r.reduce((s, x) => s + x.gross, 0)).toBe(200);
    expect(r.reduce((s, x) => s + x.shipping_fees, 0)).toBe(20); // CUSTO DE ENVIOS = comissão + serviço
  });
  it("padrão 2026+: sync cancela venda cadastrada (exceção), nunca descancela", () => {
    // As duas linhas S1/A são pacotes distintos (vol1 e vol2), não
    // duplicatas: vol1 vira cancelamento, vol2 é criado.
    const base = parseShopeeRows([["ID do pedido","Data de criação do pedido","Status do pedido","Número de referência SKU","Preço original"],["S1","2026-11-02 18:13","Cancelado","A",10],["S1","2026-11-02 18:13","Cancelado","A",10],["S2","2026-11-02 18:13","Concluído","A",5],["S3","2026-11-02 18:13","Concluído","A",5]]);
    const existing = new Map([
      ["shopee|S1|A|vol1", { is_cancelled: false, status: "Concluído", gross: 10, refunds: 0, sale_date: "2026-11-02T18:13:00-03:00" }],
      ["shopee|S2|A|vol1", { is_cancelled: true, status: "Cancelado", gross: 5, refunds: 5, sale_date: "2026-11-02T18:13:00-03:00" }],
    ]);
    const p = planSync(base, existing);
    expect(p.cancelled).toBe(1);
    expect(p.created).toBe(2); // vol2 cancelado novo da S1 + S3
    expect(p.toWrite.some((x) => x.external_id === "S1" && x.is_cancelled)).toBe(true);
    expect(p.toWrite.some((x) => x.external_id === "S2" && x.is_cancelled === false)).toBe(false); // não descancela
    expect(p.toWrite.some((x) => x.external_id === "S3")).toBe(true);
  });
});

describe("relatório de importação: motivo por linha e categorias disjuntas", () => {
  const mlHeader = ["N.º de venda","Data de venda","Estado","Descrição do status","Unidades","Receita por produtos (BRL)","Tarifa de venda e impostos (BRL)","Tarifas de envio (BRL)","Cancelamentos e reembolsos (BRL)","SKU","CPF","Cidade","Estado","CEP"];
  const mlRow = (id: string, status: string, gross: number, cancel: number): unknown[] =>
    [id, "12 de novembro de 2026 08:21 hs.", status, "", 1, gross, 10, 5, cancel, "A", "", "", "Rio Grande do Norte", ""];
  it("ML padrão 2026+: nova, cancelamento de cadastrada (exceção) e atualizada somam o total", () => {
    const rows = parseMercadoLivreRows([[], [], [], [], [], mlHeader,
      mlRow("100", "Concluída", 100, 0),
      mlRow("200", "Cancelada", 100, -100),
      mlRow("300", "Concluída", 50, 0)]);
    const existing = new Map([
      ["mercadolivre|200|A|vol1", { is_cancelled: false, status: "Concluída", gross: 100, refunds: 0 }],
      ["mercadolivre|300|A|vol1", { is_cancelled: false, status: "Concluída", gross: 50, refunds: 0 }],
    ]);
    const p = planSync(rows, existing);
    expect(p.created).toBe(1);
    expect(p.cancelled).toBe(1);
    expect(p.skipped).toBe(0);
    expect(p.updated).toBe(1); // 300 só completa campo vazio
    expect(p.dedupedTotal).toBe(3);
    expect(p.duplicates).toBe(0);
    expect(p.created + p.cancelled + p.updated + p.skipped).toBe(p.dedupedTotal);
    expect(p.details.map((d) => d.category)).toEqual(["nova", "cancelamento", "atualizada"]);
    expect(p.details[0]!.reason).toContain("Venda nova");
    expect(p.details[1]!.reason).toContain("exceção ao preservar");
    expect(p.details[2]!.reason).toContain("campo vazio");
  });
  it("ML padrão 2026+: valor cadastrado não muda; só campo vazio completa", () => {
    const rows = parseMercadoLivreRows([[], [], [], [], [], mlHeader, mlRow("300", "Concluída", 60, 0)]);
    const existing = new Map([
      ["mercadolivre|300|A|vol1", { is_cancelled: false, status: "Concluída", gross: 50, refunds: 0 }],
    ]);
    const p = planSync(rows, existing);
    expect(p.updated).toBe(1);
    expect(p.details[0]!.category).toBe("atualizada");
    expect(p.details[0]!.reason).toContain("campo vazio");
    expect(p.toWrite[0]).not.toHaveProperty("gross");
  });
  it("linha repetida com o mesmo order_key conta como duplicada, fora das categorias disjuntas", () => {
    const rows = parseShopeeRows([["ID do pedido", "Data de criação do pedido", "Status do pedido", "Número de referência SKU", "Preço original"],
      ["S1", "2025-11-02 18:13", "Concluído", "A", 10], ["S2", "2025-11-02 18:13", "Concluído", "A", 5]]);
    const p = planSync([...rows, rows[0]!], new Map());
    expect(p.dedupedTotal).toBe(2);
    expect(p.duplicates).toBe(1);
    expect(p.created).toBe(2);
    expect(p.details.filter((d) => d.category === "duplicada")).toHaveLength(1);
    expect(p.details.find((d) => d.category === "duplicada")!.reason).toContain("repetida na planilha");
    expect(p.created + p.cancelled + p.updated + p.skipped).toBe(p.dedupedTotal);
  });
});

import { computeDre as dre2 } from "./finance";
describe("ADS de vendas de publicidade", () => {
  it("desconta 10% da venda bruta como ADS, sem contar canceladas", () => {
    const base = { channel: "mercadolivre", sku: "", quantity: 1, refunds: 0, platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0, discounts: 0, bonuses: 0, g3_cost: 0 };
    const d = dre2([
      { ...base, external_id: "1", gross: 1000, is_ad_sale: true, is_cancelled: false },
      { ...base, external_id: "2", gross: 500, is_ad_sale: false, is_cancelled: false },
      { ...base, external_id: "3", gross: 300, is_ad_sale: true, is_cancelled: true, refunds: 300 },
    ] as never, {});
    expect(d.ads).toBe(100);
  });
});

 describe("custo por metro", () => {
  it("separa 500 metros de LANCE do custo METRO G3 de 1,94", () => {
    expect(lineMeterCost(o({total_meters: 500, g3_cost: 970, g3_unit_cost: 1.94}))).toBe(1.94);
    expect(lineMeterCost(o({total_meters: 500, g3_cost: 970}))).toBe(1.94);
    expect(lineMeterCost(o({total_meters: 0, g3_cost: 970}))).toBeNull();
  });
});

describe("pacotes múltiplos do mesmo SKU (índice de volume na order_key)", () => {
  const mlHeader = ["N.º de venda","Data de venda","Estado","Descrição do status","Unidades","Receita por produtos (BRL)","Tarifa de venda e impostos (BRL)","Tarifas de envio (BRL)","Cancelamentos e reembolsos (BRL)","SKU","CPF","Cidade","Estado","CEP"];
  const mlRow = (gross: number): unknown[] => ["2000","12 de novembro de 2026 08:21 hs.","Concluída","",1,gross,10,5,0,"A","","","Rio Grande do Norte",""];
  it("Mercado Livre: 3 linhas com mesmo ID e SKU geram vol1/vol2/vol3 e o sync cria as 3", () => {
    const rows = parseMercadoLivreRows([[],[],[],[],[], mlHeader, mlRow(100), mlRow(100), mlRow(100)]);
    expect(rows.map((r) => r.order_key)).toEqual(["mercadolivre|2000|A|vol1", "mercadolivre|2000|A|vol2", "mercadolivre|2000|A|vol3"]);
    const p = planSync(rows, new Map());
    expect(p.created).toBe(3);
    expect(p.skipped).toBe(0);
    expect(p.toWrite).toHaveLength(3);
  });
  it("Shopee: 2 pacotes do mesmo SKU geram vol1/vol2 e os valores do pedido contam uma só vez", () => {
    const rows = parseShopeeRows([["ID do pedido","Data de criação do pedido","Status do pedido","Número de referência SKU","Quantidade","Preço original","Taxa de comissão líquida"],
      ["S1","2025-11-02 18:13","Concluído","A",1,200,20],["S1","2025-11-02 18:13","Concluído","A",1,200,20]]);
    expect(rows.map((r) => r.order_key)).toEqual(["shopee|S1|A|vol1", "shopee|S1|A|vol2"]);
    expect(rows.reduce((s, x) => s + x.gross, 0)).toBe(200);
    expect(rows.reduce((s, x) => s + x.shipping_fees, 0)).toBe(20);
  });
  it("Shopee: SKUs diferentes do mesmo pedido começam cada um no vol1", () => {
    const rows = parseShopeeRows([["ID do pedido","Data de criação do pedido","Status do pedido","Número de referência SKU","Quantidade","Preço original","Taxa de comissão líquida"],
      ["S1","2025-11-02 18:13","Concluído","A",1,200,20],["S1","2025-11-02 18:13","Concluído","B",2,200,20]]);
    expect(rows.map((r) => r.order_key)).toEqual(["shopee|S1|A|vol1", "shopee|S1|B|vol1"]);
  });
  it("venda consolidada: 1 linha por venda, valores somados e METRO G3 ponderado", () => {
    const pkgs = [
      o({ external_id: "10", order_key: "mercadolivre|10|A|vol1", import_position: 1, gross: 100, platform_fees: 10, quantity: 1, total_meters: 100, g3_cost: 60 }),
      o({ external_id: "10", order_key: "mercadolivre|10|A|vol2", import_position: 2, gross: 50, platform_fees: 5, quantity: 2, total_meters: 50, g3_cost: 30 }),
    ];
    const [sale] = consolidateSales(pkgs, {});
    expect(sale!.packageCount).toBe(2);
    expect(sale!.gross).toBe(150);
    expect(sale!.platformFees).toBe(15);
    expect(sale!.otherFees).toBe(0);
    expect(sale!.reverseShipping).toBe(0);
    expect(sale!.quantity).toBe(3);
    expect(sale!.totalMeters).toBe(200); // 100x1 + 50x2
    expect(sale!.totalG3).toBe(90); // totais gravados somam, sem recalcular
    expect(sale!.meterCost).toBeCloseTo(0.45);
    expect(sale!.skuLabel).toBe("A");
    expect(sale!.representative.order_key).toBe("mercadolivre|10|A|vol1");
  });
  it("venda consolidada soma outras taxas e envio reverso (união ML/Shopee)", () => {
    const pkgs = [
      o({ external_id: "13", order_key: "shopee|13|A|vol1", channel: "shopee", import_position: 1, gross: 200, other_fees: 5, reverse_shipping: 12 }),
      o({ external_id: "13", order_key: "shopee|13|B|vol1", channel: "shopee", import_position: 2, sku: "B", gross: 0, other_fees: 0, reverse_shipping: 0 }),
    ];
    const [sale] = consolidateSales(pkgs, {});
    expect(sale!.otherFees).toBe(5);
    expect(sale!.reverseShipping).toBe(12);
  });
  it("venda consolidada com SKUs diferentes resume como 'primeiro +N'", () => {
    const pkgs = [
      o({ external_id: "11", order_key: "shopee|11|A|vol1", import_position: 1, sku: "A", title: "Cabo A" }),
      o({ external_id: "11", order_key: "shopee|11|B|vol1", import_position: 2, sku: "B", title: "Cabo B" }),
    ];
    const [sale] = consolidateSales(pkgs, {});
    expect(sale!.packageCount).toBe(2);
    expect(sale!.skuLabel).toBe("A +1");
    expect(sale!.titleLabel).toBe("Cabo A +1");
  });
  it("nome exibido é o cadastrado por SKU; título da venda só sem cadastro", () => {
    const pkgs = [o({ external_id: "14", order_key: "manual|14|104027|vol1", sku: "104027", title: "Título do anúncio" })];
    expect(consolidateSales(pkgs, {}, { "104027": "Cabo manga 6x22" })[0]!.titleLabel).toBe("Cabo manga 6x22");
    expect(consolidateSales(pkgs, {})[0]!.titleLabel).toBe("Título do anúncio");
  });
  it("venda consolidada reflete cancelamento de qualquer pacote", () => {
    const pkgs = [
      o({ external_id: "12", order_key: "mercadolivre|12|A|vol1", import_position: 1, status: "Entregue", gross: 100 }),
      o({ external_id: "12", order_key: "mercadolivre|12|A|vol2", import_position: 2, status: "Cancelado", is_cancelled: true, gross: 50, refunds: 50 }),
    ];
    const [sale] = consolidateSales(pkgs, {});
    expect(sale!.isCancelled).toBe(true);
    expect(sale!.status).toBe("Cancelado");
  });
});

describe("ID repetido e writes duplicados", () => {
  it("mesmo external_id com segmento #2 consolida como duas vendas", () => {
    const id = "2000009931041900";
    const sales = consolidateSales([
      o({ external_id: id, order_key: `mercadolivre|${id}|120100|vol1`, buyer_name: "Jamerson Fernandes", gross: 6990, g3_cost: 6590 }),
      o({ external_id: id, order_key: `mercadolivre|${id}#2|101126|vol1`, buyer_name: "Rodrigo Teles Da Silva", gross: 186, refunds: 186, is_cancelled: true, g3_cost: 0 }),
    ], {});
    expect(sales).toHaveLength(2);
    expect(sales.map((s) => s.representative.buyer_name)).toEqual(["Jamerson Fernandes", "Rodrigo Teles Da Silva"]);
    expect(sales.map((s) => s.isCancelled)).toEqual([false, true]);
  });

  it("dedupeOrderWrites junta a mesma order_key sem desfazer cancelamento", () => {
    const rows = dedupeOrderWrites([
      { order_key: "mercadolivre|1|A|vol1", internal_order_id: "G1", total_meters: 100, is_cancelled: false, status: "Integrado", gross: 186, refunds: 0, platform_fees: 20, g3_cost: 90 },
      { order_key: "mercadolivre|1|A|vol1", is_cancelled: true, status: "Cancelado", refunds: 10 },
      { order_key: "mercadolivre|2|A|vol1", is_cancelled: false, status: "Integrado", refunds: 0 },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ internal_order_id: "G1", total_meters: 100, is_cancelled: true, status: "Cancelado", refunds: 186, platform_fees: 0, g3_cost: 0 });
  });

  it("state null/ausente nunca vai ao banco: sanitiza e agrupa por formato (23502)", () => {
    // Update parcial sem state + insert completo com state no mesmo
    // lote fazia o PostgREST mandar state=NULL no parcial.
    const groups = groupOrderWritesByShape([
      { order_key: "mercadolivre|1|A|vol1", channel: "mercadolivre", external_id: "1", state: "SP", gross: 10 },
      { order_key: "mercadolivre|2|A|vol1", internal_order_id: "G2", total_meters: 5 },
      { order_key: "mercadolivre|3|A|vol1", channel: "mercadolivre", external_id: "3", state: null, gross: 0 },
    ] as Record<string, unknown>[]);
    expect(groups).toHaveLength(3);
    for (const g of groups) for (const r of g) expect(r.state).not.toBeNull();
    expect(sanitizeOrderWrite({ order_key: "x", state: null, city: undefined, g3_cost: null }))
      .toEqual({ order_key: "x", g3_cost: null });
  });

  it("dedupe: campo posterior null não apaga state anterior", () => {
    const rows = dedupeOrderWrites([
      { order_key: "mercadolivre|1|A|vol1", state: "SP", is_cancelled: false, status: "Integrado", refunds: 0 },
      { order_key: "mercadolivre|1|A|vol1", state: null, is_cancelled: true, status: "Cancelado", refunds: 10 },
    ] as { order_key: string; state: string | null; is_cancelled: boolean; status: string; refunds: number }[]);
    expect(rows[0]!.state).toBe("SP");
  });
});

describe("preço do metro (base do Custo G3)", () => {
  it("sem total gravado: custo do pacote = preço do metro × LANCE × quantidade", () => {
    const venda = o({ sku: "104095", quantity: 1, total_meters: 30, sale_date: "2026-01-02T09:40:00-03:00" });
    expect(meterPriceTotal(venda, { "104095": 2.5 })).toBe(75);
    expect(lineCmv(venda, { "104095": 2.5 })).toBe(0); // jan/2026: preço atual não é fallback
    // quantidade 2 de lance 100 m = 200 m (teste dele 2026-12-16)
    const dois = o({ sku: "105030", quantity: 2, total_meters: 100, sale_date: "2026-12-16T16:41:00-03:00" });
    expect(meterPriceTotal(dois, { "105030": 2.5 })).toBe(500);
    expect(lineCmv(dois, { "105030": 2.5 })).toBe(500);
    // 2 pacotes do mesmo SKU somam o custo de cada pacote, sem duplicar
    const pacotes = consolidateSales([
      o({ order_key: "mercadolivre|9|105030|vol1", external_id: "9", sku: "105030", quantity: 1, total_meters: 100, sale_date: "2026-12-16T16:41:00-03:00" }),
      o({ order_key: "mercadolivre|9|105030|vol2", external_id: "9", sku: "105030", quantity: 1, total_meters: 100, sale_date: "2026-12-16T16:41:00-03:00" }),
    ], { "105030": 2.5 });
    expect(pacotes[0]!.totalG3).toBe(500);
    expect(pacotes[0]!.totalMeters).toBe(200);
    // total gravado continua vencendo, mesmo com quantidade > 1
    expect(lineCmv(o({ ...dois, g3_cost: 123 }), { "105030": 2.5 })).toBe(123);
    // blindado 2025 sem total gravado não ganha fallback novo
    expect(lineCmv(o({ ...dois, sale_date: "2025-06-01T10:00:00-03:00" }), { "105030": 2.5 })).toBe(0);
    // venda real dele 2000016701113147: qtd 2 × lance 100 m × R$ 3,45
    // = 200 m e R$ 690,00 — no consolidado, no DRE e pelo metro
    // gravado no pacote mesmo sem o cadastro de preços carregado
    const real = o({ external_id: "2000016701113147", sku: "105030", quantity: 2, total_meters: 100, gross: 668.85, sale_date: "2026-12-16T16:41:00-03:00" });
    const consolidada = consolidateSales([real], { "105030": 3.45 })[0]!;
    expect(consolidada.totalMeters).toBe(200);
    expect(consolidada.totalG3).toBe(690);
    const dreReal = computeDre([real], { "105030": 3.45 });
    expect(dreReal.totalMeters).toBe(200);
    expect(dreReal.cmv).toBe(690);
    expect(lineCmv(o({ ...real, g3_unit_cost: 3.45 }), {})).toBe(690);
    expect(isMissingG3Cost(o({ ...real, g3_unit_cost: 3.45 }), {})).toBe(false);
  });
  it("total gravado vence o preço do metro (exemplo 2,42 em 30 m continua 2,42 até corrigir)", () => {
    const venda = o({ sku: "104095", total_meters: 30, g3_cost: 2.42, sale_date: "2025-12-02T09:40:00-03:00" });
    expect(lineCmv(venda, { "104095": 2.5 })).toBe(2.42);
    expect(isMissingG3Cost(venda, {})).toBe(false);
  });
  it("sem preço do metro ou sem LANCE: custo 0 e continua sem custo", () => {
    const semPreco = o({ sku: "104095", total_meters: 30, sale_date: "2026-01-10T10:00:00-03:00" });
    const semLance = o({ sku: "104095", total_meters: 0, sale_date: "2026-01-10T10:00:00-03:00" });
    expect(lineCmv(semPreco, {})).toBe(0);
    expect(isMissingG3Cost(semPreco, {})).toBe(true);
    expect(lineCmv(semLance, { "104095": 2.5 })).toBe(0);
    expect(isMissingG3Cost(semLance, { "104095": 2.5 })).toBe(true);
    // jan/2026 com preço atual + LANCE continua sem custo: preço é dez/2026+
    expect(isMissingG3Cost(semPreco, { "104095": 2.5 })).toBe(true);
    // zero gravado (desova) nunca é sem custo
    expect(isMissingG3Cost(o({ sku: "104095", g3_cost: 0, total_meters: 30 }), {})).toBe(false);
  });
  it("cancelada sem total gravado continua 0, mesmo com preço do metro", () => {
    const cancelada = o({ sku: "104095", total_meters: 30, is_cancelled: true, sale_date: "2026-01-10T10:00:00-03:00" });
    expect(lineCmv(cancelada, { "104095": 2.5 })).toBe(0);
  });
  it("aviso do DRE: SKU com preço do metro e LANCE sai; sem LANCE fica", () => {
    const comLance = o({ external_id: "1", sku: "104095", total_meters: 30, gross: 139, sale_date: "2026-01-10T10:00:00-03:00" });
    const semLance = o({ external_id: "2", sku: "104004", total_meters: 0, gross: 100, sale_date: "2026-01-10T10:00:00-03:00" });
    const d = computeDre([comLance, semLance], { "104095": 2.5, "104004": 1.8 });
    expect(d.cmv).toBe(0); // jan/2026 sem custo gravado não usa preço atual
    expect(d.missingCostSkus).toEqual(["104095", "104004"]);
  });
});

describe("série da NF-e por plataforma", () => {
  it("Mercado Livre série 02, Shopee série 04, manual/amazon sem série", () => {
    expect(invoiceSeries("mercadolivre")).toBe("02");
    expect(invoiceSeries("shopee")).toBe("04");
    expect(invoiceSeries("manual")).toBeNull();
    expect(invoiceSeries("amazon")).toBeNull();
    expect(invoiceSeries("")).toBeNull();
    expect(invoiceSeries(null)).toBeNull();
  });
  it("exibe número · Série sem alterar o número gravado", () => {
    expect(formatInvoiceNumber("123456", "mercadolivre")).toBe("123456 · Série 02");
    expect(formatInvoiceNumber("123456", "shopee")).toBe("123456 · Série 04");
    expect(formatInvoiceNumber("123456", "manual")).toBe("123456");
    expect(formatInvoiceNumber("", "mercadolivre")).toBe("");
    expect(formatInvoiceNumber(null, "shopee")).toBe("");
    expect(formatInvoiceNumber("123456 Série 02", "mercadolivre")).toBe("123456 Série 02");
  });
});

describe("preço por período: cadastro atual é dez/2026 em diante", () => {
  const costs = { "104095": 2.5 };
  it("nov/2026 sem custo gravado não usa preço atual e cai em Sem Custo G3", () => {
    const nov = o({ sku: "104095", quantity: 1, total_meters: 30, sale_date: "2026-11-30T23:59:00-03:00" });
    expect(lineCmv(nov, costs)).toBe(0);
    expect(isMissingG3Cost(nov, costs)).toBe(true);
  });
  it("dez/2026 sem custo gravado usa o preço cadastrado", () => {
    const dez = o({ sku: "104095", quantity: 1, total_meters: 30, sale_date: "2026-12-01T00:00:00-03:00" });
    expect(lineCmv(dez, costs)).toBe(75);
    expect(isMissingG3Cost(dez, costs)).toBe(false);
  });
  it("venda antiga com custo/metro gravado mantém o preço do mês", () => {
    const antiga = o({ sku: "104095", quantity: 1, total_meters: 30, g3_cost: 60, sale_date: "2026-06-10T10:00:00-03:00" });
    expect(lineCmv(antiga, costs)).toBe(60);
    expect(isMissingG3Cost(antiga, costs)).toBe(false);
    const metroGravado = o({ sku: "104095", quantity: 1, total_meters: 30, g3_unit_cost: 2, sale_date: "2026-06-10T10:00:00-03:00" });
    expect(lineCmv(metroGravado, costs)).toBe(60);
  });
  it("nome atual do cadastro atualiza a exibição da venda antiga, sem tocar em número", () => {
    const antiga = o({ sku: "104095", title: "nome velho", total_meters: 30, g3_cost: 60, sale_date: "2026-06-10T10:00:00-03:00" });
    const [c] = consolidateSales([antiga], costs, { "104095": "CABO NOVO 104095" });
    expect(c!.titleLabel).toBe("CABO NOVO 104095");
    expect(c!.totalG3).toBe(60);
  });
});
