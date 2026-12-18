import { normCity, saleIdentityKey } from "./finance";

export const REGION_STATES: Record<string, readonly string[]> = {
  norte: ["AC", "AP", "AM", "PA", "RO", "RR", "TO"],
  nordeste: ["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"],
  "centro-oeste": ["DF", "GO", "MT", "MS"],
  sudeste: ["ES", "MG", "RJ", "SP"],
  sul: ["PR", "RS", "SC"],
};

export function regionStates(value: string): readonly string[] | undefined {
  // Caixa variante da planilha ("centro-Oeste", "SuL", "SUL") e formas
  // com espaço/prefixo caem na mesma região — nunca viram N/I.
  const key = normCity(value)
    .replace(/^regiao\s+/, "")
    .replace(/\s*-\s*|\s+/g, "-")
    .replace(/^centrooeste$/, "centro-oeste");
  return REGION_STATES[key];
}

type LocationOrder = { channel: string; external_id: string; order_key?: string; state: string; city: string; is_cancelled: boolean };

/** City pins win over state shading; region-only sales illuminate every member state. */
export function shadedStates(orders: LocationOrder[], cities?: Record<string, [number, number]>) {
  const sales = new Map<string, Set<string>>();
  for (const order of orders) {
    if (order.is_cancelled) continue;
    const state = order.state.trim().toUpperCase();
    if (cities?.[`${state}|${normCity(order.city)}`]) continue;
    const region = regionStates(order.state) ?? regionStates(order.city);
    // Sem região identificável (antigo N/I) pinta o Sudeste — regra do Kah (2026-12-18).
    const knownUf = Object.values(REGION_STATES).some((ufs) => ufs.includes(state));
    const states = region ?? (knownUf ? [state] : REGION_STATES.sudeste!);
    for (const uf of states) {
      const ids = sales.get(uf) ?? new Set<string>();
      ids.add(saleIdentityKey(order));
      sales.set(uf, ids);
    }
  }
  return new Map([...sales].map(([uf, ids]) => [uf, ids.size]));
}