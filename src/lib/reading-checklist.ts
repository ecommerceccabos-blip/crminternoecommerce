/** Conferência de qualquer leitura de arquivo da venda (G3 ou
 *  plataforma): mostra campo a campo o que foi identificado e o
 *  que está FALTANDO antes de finalizar, para não cadastrar com
 *  erro. Campo preenchido/editado na tela sai dos faltantes. */

export type ReadingChecklistKey =
  | "saleNumber" | "date" | "sku" | "quantity" | "meters" | "g3Order"
  | "invoice" | "customerName" | "document" | "address" | "neighborhood"
  | "city" | "state" | "cep" | "gross" | "platformFees" | "shippingFees"
  | "coupon" | "bonuses";

export type ReadingChecklistValues = Partial<Record<ReadingChecklistKey, string | number | boolean | null | undefined>>;

export const READING_CHECKLIST_FIELDS: { key: ReadingChecklistKey; label: string }[] = [
  { key: "saleNumber", label: "Venda" },
  { key: "date", label: "Data" },
  { key: "sku", label: "SKU" },
  { key: "quantity", label: "Quantidade" },
  { key: "meters", label: "LANCE" },
  { key: "g3Order", label: "Pedido G3" },
  { key: "invoice", label: "Cupom fiscal (NF-e)" },
  { key: "customerName", label: "Cliente" },
  { key: "document", label: "Documento" },
  { key: "address", label: "Endereço" },
  { key: "neighborhood", label: "Bairro" },
  { key: "city", label: "Cidade" },
  { key: "state", label: "UF" },
  { key: "cep", label: "CEP" },
  { key: "gross", label: "Bruto" },
  { key: "platformFees", label: "Taxas" },
  { key: "shippingFees", label: "Frete" },
  { key: "coupon", label: "Cupom desconto" },
  { key: "bonuses", label: "Bônus" },
];

function present(key: ReadingChecklistKey, value: ReadingChecklistValues[ReadingChecklistKey]): boolean {
  if (value == null || value === false) return false;
  if (value === true) return true;
  const s = String(value).trim();
  if (!s) return false;
  // Quantidade/LANCE zerados não contam como preenchidos; dinheiro
  // "0,00" digitado/lido conta (foi conferido, é zero mesmo).
  if ((key === "quantity" || key === "meters") && Number(s.replace(",", ".")) <= 0) return false;
  return true;
}

// Cupom desconto e Bônus são opcionais: zero/ausente não é
// faltante; só aparecem na conferência quando há valor lido.
const OPTIONAL_KEYS = new Set<ReadingChecklistKey>(["coupon", "bonuses"]);

export function readingChecklist(values: ReadingChecklistValues) {
  return READING_CHECKLIST_FIELDS
    .filter(({ key }) => !OPTIONAL_KEYS.has(key) || present(key, values[key]))
    .map(({ key, label }) => ({
      key,
      label,
      present: present(key, values[key]),
    }));
}

export function missingReadingFields(values: ReadingChecklistValues) {
  return readingChecklist(values).filter((f) => !f.present);
}
