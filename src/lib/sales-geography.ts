import { BR_STATES } from "./br-geo";
import { normCity, saleIdentityKey } from "./finance";

export const REGION_STATES: Record<string, readonly string[]> = {
  norte: ["AC", "AP", "AM", "PA", "RO", "RR", "TO"],
  nordeste: ["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"],
  "centro-oeste": ["DF", "GO", "MT", "MS"],
  sudeste: ["ES", "MG", "RJ", "SP"],
  sul: ["PR", "RS", "SC"],
};

export function regionStates(value: string): readonly string[] | undefined {
  return REGION_STATES[normCity(value).replace(/\s*-\s*|\s+/g, "-")];
}

export const REGION_LABELS = ["Norte", "Nordeste", "Centro-Oeste", "Sudeste", "Sul"] as const;
const REGION_BY_KEY: Record<string, string> = {
  norte: "Norte",
  nordeste: "Nordeste",
  "centro-oeste": "Centro-Oeste",
  sudeste: "Sudeste",
  sul: "Sul",
};

export function regionForState(state: string): string {
  return BR_STATES[state.trim().toUpperCase()]?.region ?? "N/I";
}

/** Região da venda para o filtro do Dashboard, inclusive destino só regional. */
export function orderRegion(order: { state: string; city: string }): string {
  const byState = BR_STATES[order.state.trim().toUpperCase()]?.region;
  if (byState) return byState;
  for (const value of [order.state, order.city]) {
    const region = REGION_BY_KEY[normCity(value).replace(/\s*-\s*|\s+/g, "-")];
    if (region) return region;
  }
  return "N/I";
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
    const states = region ?? (/^[A-Z]{2}$/.test(state) ? [state] : []);
    for (const uf of states) {
      const ids = sales.get(uf) ?? new Set<string>();
      ids.add(saleIdentityKey(order));
      sales.set(uf, ids);
    }
  }
  return new Map([...sales].map(([uf, ids]) => [uf, ids.size]));
}