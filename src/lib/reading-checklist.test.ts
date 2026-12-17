import { describe, expect, it } from "vitest";
import { missingReadingFields, readingChecklist } from "./reading-checklist";

describe("conferência da leitura — faltantes campo a campo", () => {
  it("lista todos os campos e destaca os que faltam", () => {
    const values = {
      saleNumber: "2000016378874533", date: true, sku: "104095", quantity: "1",
      meters: "10", invoice: "6222", customerName: "Felipe Mapurunga Rezende de Sales",
      document: "04329744317", address: "Rua Governador Joca Pires 2070 Apt 503",
      neighborhood: "Fátima", city: "Teresina", state: "PI", cep: "64049-522",
      gross: "171,00", platformFees: "23,08", shippingFees: "20,45",
    };
    expect(readingChecklist(values)).toHaveLength(19);
    expect(missingReadingFields(values).map((f) => f.label)).toEqual([
      "Pedido G3", "Cupom desconto", "Bônus",
    ]);
  });

  it("preencher/editar tira dos faltantes; zero de dinheiro conta, qtd/LANCE zero não", () => {
    const values = { quantity: "0", meters: "0", coupon: "0,00", bonuses: "0,00", g3Order: "62561" };
    const missing = missingReadingFields(values).map((f) => f.key);
    expect(missing).toContain("quantity");
    expect(missing).toContain("meters");
    expect(missing).not.toContain("coupon");
    expect(missing).not.toContain("bonuses");
    expect(missing).not.toContain("g3Order");
  });
});
