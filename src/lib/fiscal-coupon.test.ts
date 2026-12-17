import { describe, it, expect } from "vitest";
import {
  fiscalCouponFromNotes, fiscalCouponFromPackages,
  notesWithoutFiscalCoupon, parseFiscalCouponText,
} from "./fiscal-coupon";
import { buildManualOrderRows } from "./manual-order";
import { parseMlPrintText, mlPrintPreview } from "./ml-print";
import { parseG3PrintText, g3PrintPreview } from "./g3-print";
import { matchesOrderSearch } from "./order-filter";
import { saleSearchScore, saleSearchOrFilter } from "./sale-search";
import type { Order } from "./finance";

describe("cupom fiscal é o número da NF-e — um dado só", () => {
  it("Novo Pedido grava só em invoice_number, sem marcador nem cópia em notes", () => {
    const rows = buildManualOrderRows({
      externalId: "2000012345678901", saleDateIso: "2026-12-17T10:00:00-03:00",
      packages: [
        { sku: "104027", quantity: 1, totalMeters: 20, g3Cost: null },
        { sku: "105030", quantity: 1, totalMeters: 100, g3Cost: null },
      ],
      invoiceNumber: "6542", internalOrderId: "62561", notes: "obs dele",
    });
    for (const r of rows) {
      expect(r.invoice_number).toBe("6542");
      expect(r.internal_order_id).toBe("62561");
      expect(r.notes).toBe("obs dele");
      expect(r.notes).not.toContain("cupom-fiscal");
    }
  });
  it("marcador transitório antigo só é lido/limpo (migração), nunca reescrito", () => {
    const legacy = "conferir entrega\n[[cupom-fiscal:123456]]";
    expect(fiscalCouponFromNotes(legacy)).toBe("123456");
    expect(fiscalCouponFromPackages([{ notes: "" }, { notes: legacy }])).toBe("123456");
    expect(notesWithoutFiscalCoupon(legacy)).toBe("conferir entrega");
  });
});

describe("cupom fiscal rotulado no arquivo preenche a NF-e", () => {
  it("cupom fiscal / NFC-e / CF-e SAT rotulados", () => {
    expect(parseFiscalCouponText("Cupom fiscal nº 123456")).toBe("123456");
    expect(parseFiscalCouponText("NFC-e #000.123.456")).toBe("000.123.456");
    expect(parseFiscalCouponText("CF-e SAT: 98765")).toBe("98765");
    expect(parseFiscalCouponText("Nº do cupom: 555")).toBe("555");
  });
  it("cupom de desconto e dinheiro nunca viram cupom fiscal/NF-e", () => {
    expect(parseFiscalCouponText("Cupom de desconto R$ 9,51")).toBeUndefined();
    expect(parseFiscalCouponText("Cupom: -R$ 14,12")).toBeUndefined();
    expect(parseFiscalCouponText("Total a receber R$ 97,05")).toBeUndefined();
  });
  it("print ML: NF-e rotulada vence e prévia é uma linha Cupom fiscal (NF-e)", () => {
    const ml = parseMlPrintText("Mercado Livre Venda #2000016710015735 NF-e #6528/2 Cupom fiscal nº 123456 Observações\n62558");
    expect(ml.invoice).toBe("6528");
    expect(ml).not.toHaveProperty("fiscalCoupon");
    const rows = mlPrintPreview(ml);
    expect(rows).toContainEqual({ label: "Cupom fiscal (NF-e)", value: "6528/02" });
    expect(rows.filter((r) => r.label.includes("Cupom fiscal"))).toHaveLength(1);
  });
  it("print sem NF-e rotulada: cupom fiscal rotulado vira a NF-e (ML e G3)", () => {
    const ml = parseMlPrintText("Mercado Livre Venda #2000016710015735 Cupom fiscal nº 123456 Observações\n62558");
    expect(ml.invoice).toBe("123456");
    expect(mlPrintPreview(ml)).toContainEqual({ label: "Cupom fiscal (NF-e)", value: "123456" });
    const g3 = parseG3PrintText("Espelho do Pedido de Venda Venda Número 062528.0 Cupom fiscal: 777");
    expect(g3.invoice).toBe("777");
    expect(g3).not.toHaveProperty("fiscalCoupon");
    expect(g3PrintPreview(g3)).toContainEqual({ label: "Cupom fiscal (NF-e)", value: "777" });
  });
  it("busca de Pedidos e busca rápida acham pelo cupom fiscal (NF-e)", () => {
    const pkg = {
      channel: "mercadolivre", external_id: "200001", buyer_name: "", sku: "104027",
      document: "", invoice_number: "6542", internal_order_id: "62561", notes: "",
    } as Pick<Order, "channel" | "external_id" | "buyer_name" | "sku" | "document" | "invoice_number" | "internal_order_id" | "notes">;
    expect(matchesOrderSearch(pkg, "6542")).toBe(true);
    expect(matchesOrderSearch(pkg, "série 02")).toBe(true);
    expect(saleSearchScore(pkg as Order, "6542")).toBe(3);
    expect(saleSearchOrFilter("6542")).toContain("invoice_number.ilike.*6542*");
  });
});
