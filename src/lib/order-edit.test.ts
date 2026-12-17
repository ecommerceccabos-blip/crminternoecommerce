import { describe, expect, it } from "vitest";
import { buildNewPackageRow, buildSaleDate, cancelledGeneralMoney, distributeGeneralMoney, sumGeneralMoney, g3TotalFromMeter, grossTotalFromPerPackage, meterFromG3Total, perPackageGrossFromTotal, totalPackageQuantity, meterInputValue, moneyInputValue, nextPackageOrderKey, orderKeyWithSku, parseDecimalInput, parseMoneyInput, saleDateParts } from "./order-edit";

describe("parseMoneyInput", () => {
  it("aceita vírgula, ponto, milhar e R$", () => {
    expect(parseMoneyInput("123,45")).toBe(123.45);
    expect(parseMoneyInput("1.234,56")).toBe(1234.56);
    expect(parseMoneyInput("123.45")).toBe(123.45);
    expect(parseMoneyInput("R$ 89,90")).toBe(89.9);
    expect(parseMoneyInput("0")).toBe(0);
    expect(parseMoneyInput("0,00")).toBe(0);
  });
  it("vazio é null e lixo é NaN", () => {
    expect(parseMoneyInput("")).toBeNull();
    expect(parseMoneyInput("   ")).toBeNull();
    expect(parseMoneyInput("abc")).toBeNaN();
  });
});

describe("parseDecimalInput / moneyInputValue", () => {
  it("decimal com vírgula ou ponto", () => {
    expect(parseDecimalInput("12,5")).toBe(12.5);
    expect(parseDecimalInput("3")).toBe(3);
    expect(parseDecimalInput("")).toBeNull();
    expect(parseDecimalInput("x")).toBeNaN();
  });
  it("formata para o input e null vira vazio", () => {
    expect(moneyInputValue(1234.5)).toBe("1234,50");
    expect(moneyInputValue(0)).toBe("0,00");
    expect(moneyInputValue(null)).toBe("");
    expect(moneyInputValue(undefined)).toBe("");
  });
});

describe("saleDateParts / buildSaleDate", () => {
  it("quebra ISO -03:00 em data e hora de São Paulo", () => {
    expect(saleDateParts("2025-11-23T14:15:00-03:00")).toEqual({ date: "2025-11-23", time: "14:15" });
  });
  it("converte UTC para São Paulo, inclusive virando o dia", () => {
    expect(saleDateParts("2025-11-24T02:30:00Z")).toEqual({ date: "2025-11-23", time: "23:30" });
  });
  it("data sem hora e inválida", () => {
    expect(saleDateParts("2025-01-05")).toEqual({ date: "2025-01-05", time: "00:00" });
    expect(saleDateParts("")).toEqual({ date: "", time: "" });
    expect(saleDateParts("lixo")).toEqual({ date: "", time: "" });
  });
  it("monta sale_date -03:00 e hora vazia vira 00:00", () => {
    expect(buildSaleDate("2025-11-23", "14:15")).toBe("2025-11-23T14:15:00-03:00");
    expect(buildSaleDate("2025-11-23", "")).toBe("2025-11-23T00:00:00-03:00");
  });
  it("rejeita data vazia ou inexistente", () => {
    expect(buildSaleDate("", "10:00")).toBeNull();
    expect(buildSaleDate("2025-02-31", "10:00")).toBeNull();
    expect(buildSaleDate("23/11/2025", "10:00")).toBeNull();
  });
  it("ida e volta preserva data e hora", () => {
    const iso = buildSaleDate("2026-03-09", "08:05")!;
    expect(saleDateParts(iso)).toEqual({ date: "2026-03-09", time: "08:05" });
  });
});

describe("orderKeyWithSku", () => {
  it("troca só o segmento do SKU, mantendo volume", () => {
    expect(orderKeyWithSku("mercadolivre|2000001|101126|vol2", "104026")).toBe("mercadolivre|2000001|104026|vol2");
  });
  it("mantém identidade #2 de ID repetido", () => {
    expect(orderKeyWithSku("shopee|241210#2|101126|vol1", "120100")).toBe("shopee|241210#2|120100|vol1");
  });
  it("SKU vazio limpa o segmento e espaços são cortados", () => {
    expect(orderKeyWithSku("manual|123|101126|vol1", "  ")).toBe("manual|123||vol1");
    expect(orderKeyWithSku("manual|123||vol1", " 101126 ")).toBe("manual|123|101126|vol1");
  });
  it("chave fora do formato devolve null", () => {
    expect(orderKeyWithSku("sem-formato", "101126")).toBeNull();
    expect(orderKeyWithSku("", "101126")).toBeNull();
  });
});

describe("METRO G3 x LANCE x quantidade = Custo G3 do pacote (Drawer)", () => {
  it("alterar o metro recalcula o total; alterar o total recalcula o metro", () => {
    expect(g3TotalFromMeter(2.5, 30)).toBe(75);
    expect(meterFromG3Total(75, 30)).toBe(2.5);
    // quantidade 2 de lance 100 m = 200 m
    expect(g3TotalFromMeter(2.5, 100, 2)).toBe(500);
    expect(meterFromG3Total(500, 100, 2)).toBe(2.5);
    // exemplo errado: total 2,42 em 30 m mostra metro 0,0807 para corrigir
    expect(meterFromG3Total(2.42, 30)).toBe(0.0807);
    expect(g3TotalFromMeter(0.0807, 30)).toBe(2.42);
  });
  it("sem metro ou sem LANCE não há conta", () => {
    expect(g3TotalFromMeter(null, 30)).toBeNull();
    expect(g3TotalFromMeter(2.5, 0)).toBeNull();
    expect(g3TotalFromMeter(2.5, null)).toBeNull();
    expect(meterFromG3Total(75, 0)).toBeNull();
    expect(meterFromG3Total(null, 30)).toBeNull();
  });
  it("formata preço do metro com até 4 casas", () => {
    expect(meterInputValue(2.5)).toBe("2,50");
    expect(meterInputValue(0.0807)).toBe("0,0807");
    expect(meterInputValue(0.08)).toBe("0,08");
    expect(meterInputValue(null)).toBe("");
  });
});

describe("incluir pacote novo no Drawer (kit solar)", () => {
  const sale = {
    channel: "shopee", externalId: "2508293A4T10PF", identitySegment: "2508293A4T10PF",
    saleDate: "2025-08-28T10:00:00-03:00", status: "Integrado", isCancelled: false,
    buyerName: "Cliente", document: "123", docType: "CPF", city: "Cidade", state: "SP",
    cep: "01000-000", invoiceNumber: "000.001", cancelInvoiceNumber: "",
    internalOrderId: "047254", notes: "", stockSource: "", isAdSale: false,
    isRepeatCustomer: false, purpose: "",
  };
  const pkg = {
    sku: "700004", title: "", quantity: 1, totalMeters: 100,
    g3Cost: 598, g3UnitCost: 5.98, gross: 0, platformFees: 0, shippingFees: 0,
    reverseShipping: 0, otherFees: 0, discounts: 0, bonuses: 0, refunds: 0,
  };
  it("próximo volume livre preservando identidade #2", () => {
    expect(nextPackageOrderKey(
      ["shopee|241210#2|700003|vol1"], "shopee", "241210#2", "700004",
    )).toBe("shopee|241210#2|700004|vol1");
    expect(nextPackageOrderKey(
      ["shopee|2508293A4T10PF|kitsolar6|vol1", "shopee|2508293A4T10PF|700004|vol2"],
      "shopee", "2508293A4T10PF", "700004",
    )).toBe("shopee|2508293A4T10PF|700004|vol1");
    expect(nextPackageOrderKey(
      ["shopee|2508293A4T10PF|700003|vol1", "shopee|2508293A4T10PF|700004|vol1"],
      "shopee", "2508293A4T10PF", "700004",
    )).toBe("shopee|2508293A4T10PF|700004|vol2");
  });
  it("nunca colide com chave antiga sem vol, vol01 ou fora do padrão", () => {
    // Chave antiga sem sufixo de volume ocupa o vol1 do mesmo SKU.
    expect(nextPackageOrderKey(
      ["shopee|2508293A4T10PF|700004"], "shopee", "2508293A4T10PF", "700004",
    )).toBe("shopee|2508293A4T10PF|700004|vol2");
    expect(nextPackageOrderKey(
      ["shopee|2508064JDX4G90|700004|vol01", "shopee|2508064JDX4G90|700004|VOL2"],
      "shopee", "2508064JDX4G90", "700004",
    )).toBe("shopee|2508064JDX4G90|700004|vol3");
    // Mesmo SKU em identidade #2 não bloqueia a identidade principal.
    expect(nextPackageOrderKey(
      ["shopee|2508293A4T10PF#2|700004|vol1"], "shopee", "2508293A4T10PF", "700004",
    )).toBe("shopee|2508293A4T10PF|700004|vol1");
    // Pacote já gravado no banco (fora do Drawer) entra na conta.
    const row = buildNewPackageRow(sale, pkg, [
      "shopee|2508293A4T10PF|700003|vol1",
      "shopee|2508293A4T10PF|700004|vol1",
    ]);
    expect(row.order_key).toBe("shopee|2508293A4T10PF|700004|vol2");
  });
  it("linha nova herda a venda e traz valores próprios zerados", () => {
    const row = buildNewPackageRow(sale, pkg, ["shopee|2508293A4T10PF|kitsolar6|vol1"]);
    expect(row.order_key).toBe("shopee|2508293A4T10PF|700004|vol1");
    expect(row.channel).toBe("shopee");
    expect(row.external_id).toBe("2508293A4T10PF");
    expect(row.sale_date).toBe(sale.saleDate);
    expect(row.buyer_name).toBe(""); expect(row.document).toBe(""); expect(row.cep).toBe("");
    expect(row.invoice_number).toBe("000.001");
    expect(row.internal_order_id).toBe("047254");
    expect(row.status).toBe("Integrado");
    expect(row.sku).toBe("700004");
    expect(row.total_meters).toBe(100);
    expect(row.g3_cost).toBe(598);
    expect(row.gross).toBe(0);
    expect("import_position" in row).toBe(false);
    expect("id" in row).toBe(false);
  });
  it("dois pacotes novos do mesmo SKU não colidem", () => {
    const first = buildNewPackageRow(sale, pkg, ["shopee|2508293A4T10PF|kitsolar6|vol1"]);
    const second = buildNewPackageRow(sale, pkg, ["shopee|2508293A4T10PF|kitsolar6|vol1", first.order_key]);
    expect(first.order_key).not.toBe(second.order_key);
  });
  it("pacote novo de venda cancelada nasce limpo", () => {
    const row = buildNewPackageRow(
      { ...sale, status: "Cancelada", isCancelled: true },
      { ...pkg, gross: 200, platformFees: 30, shippingFees: 20, discounts: 10, bonuses: 5, refunds: 0 },
      ["shopee|2508293A4T10PF|kitsolar6|vol1"],
    );
    expect(row).toMatchObject({
      is_cancelled: true, gross: 200, refunds: 200, platform_fees: 0,
      shipping_fees: 0, reverse_shipping: 0, other_fees: 0, discounts: 0,
      bonuses: 0, g3_cost: 0, g3_unit_cost: null, total_meters: 100,
    });
  });
});

describe("valores gerais da venda (taxas únicas)", () => {
  it("soma o geral espalhado nos pacotes e grava tudo no primeiro", () => {
    const general = sumGeneralMoney([
      { gross: 900, platformFees: 100, shippingFees: 40, discounts: 20 },
      { gross: 900, shippingFees: 10.5, bonuses: 5 },
    ]);
    expect(general).toMatchObject({ gross: 1800, platformFees: 100, shippingFees: 50.5, discounts: 20, bonuses: 5, refunds: 0 });
    const dist = distributeGeneralMoney(general, 2);
    expect(dist[0]).toEqual(general);
    expect(dist[1]).toEqual({ gross: 0, platformFees: 0, shippingFees: 0, reverseShipping: 0, otherFees: 0, discounts: 0, bonuses: 0, refunds: 0 });
    expect(distributeGeneralMoney(general, 1)).toEqual([general]);
  });
});

describe("bruto de 1 pacote × quantidade total de pacotes", () => {
  it("668,85 × 2 = 1.337,70 (qtd 2 num pacote só)", () => {
    expect(totalPackageQuantity([2])).toBe(2);
    expect(grossTotalFromPerPackage(668.85, [2])).toBe(1337.7);
  });
  it("rolos do mesmo SKU com LANCE diferente: bruto multiplica pelos pacotes, independente do LANCE", () => {
    // Dois pacotes qtd 1 (lances 100 m e 50 m não entram na conta do bruto).
    expect(grossTotalFromPerPackage(668.85, [1, 1])).toBe(1337.7);
    expect(grossTotalFromPerPackage(100, [2, 3])).toBe(500);
    expect(totalPackageQuantity([0, null, undefined])).toBe(3);
  });
  it("reabrir venda manual divide o total gravado (salvar de novo não multiplica duas vezes)", () => {
    expect(perPackageGrossFromTotal(1337.7, [2])).toBe(668.85);
    expect(grossTotalFromPerPackage(perPackageGrossFromTotal(1337.7, [1, 1]), [1, 1])).toBe(1337.7);
  });
});

describe("cancelar venda (cancelada limpa)", () => {
  it("bruto mantido, estorno = bruto, resto zero, resultado R$ 0", () => {
    const clean = cancelledGeneralMoney(131.19);
    expect(clean).toEqual({ gross: 131.19, platformFees: 0, shippingFees: 0, reverseShipping: 0, otherFees: 0, discounts: 0, bonuses: 0, refunds: 131.19 });
    const resultado = clean.gross - clean.refunds - clean.platformFees - clean.shippingFees
      - clean.reverseShipping - clean.otherFees - clean.discounts + clean.bonuses;
    expect(resultado).toBe(0);
    // Distribuído: tudo no 1º pacote, demais zerados (soma não duplica).
    const dist = distributeGeneralMoney(clean, 2);
    expect(dist[0]).toEqual(clean);
    expect(dist[1]!.gross).toBe(0);
    expect(dist[1]!.refunds).toBe(0);
  });
});
