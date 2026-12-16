import { describe, it, expect } from "vitest";
import { pickSaleToOpen, saleSearchTerm } from "./sale-search";
import type { Order } from "./finance";

const o = (p: Partial<Order>): Order => ({
  id: "x", order_key: "mercadolivre|200001|104015|vol1", channel: "mercadolivre", external_id: "200001",
  sale_date: "2026-12-10T10:00:00-03:00", status: "Integrado", is_cancelled: false, sku: "104015", title: "",
  quantity: 1, gross: 100, platform_fees: 0, shipping_fees: 0, reverse_shipping: 0, other_fees: 0, bonuses: 0,
  refunds: 0, is_ad_sale: false, buyer_name: "Maria", document: "", doc_type: "", city: "", state: "", cep: "",
  notes: "", created_at: "", updated_at: "", invoice_number: "", cancel_invoice_number: "", internal_order_id: "",
  import_position: 1, total_meters: 0, g3_unit_cost: null, g3_cost: null, stock_source: "",
  is_repeat_customer: false, discounts: 0, purpose: "", ...p,
});

describe("busca rápida da Prévia do Mês", () => {
  it("aceita número com ou sem #", () => {
    expect(saleSearchTerm("#200001")).toBe("200001");
    expect(saleSearchTerm(" 200001 ")).toBe("200001");
    expect(saleSearchTerm("# 200001")).toBe("200001");
  });
  it("sem linha, não abre nada", () => {
    expect(pickSaleToOpen([], {})).toBeNull();
  });
  it("pacotes da mesma venda abrem consolidados", () => {
    const picked = pickSaleToOpen([
      o({ id: "1", order_key: "mercadolivre|200001|104015|vol1", import_position: 1 }),
      o({ id: "2", order_key: "mercadolivre|200001|104016|vol2", sku: "104016", import_position: 2 }),
    ], {});
    expect(picked?.distinct).toBe(1);
    expect(picked?.sale.packageCount).toBe(2);
  });
  it("mesmo número em vendas distintas abre a mais recente e conta as distintas", () => {
    const picked = pickSaleToOpen([
      o({ id: "1", order_key: "mercadolivre|200001|104015|vol1", sale_date: "2026-01-10T10:00:00-03:00" }),
      o({ id: "2", order_key: "mercadolivre|200001#2|104015|vol1", sale_date: "2026-12-10T10:00:00-03:00", buyer_name: "João" }),
    ], {});
    expect(picked?.distinct).toBe(2);
    expect(picked?.sale.representative.buyer_name).toBe("João");
  });
});
