import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { BR_PATHS, BR_STATES, MAP_H, MAP_W, project } from "@/lib/br-geo";
import { normCity, type Order } from "@/lib/finance";
import { shadedStates } from "@/lib/sales-geography";

export function BrazilMap({ orders }: { orders: Order[] }) {
  const { data: cities } = useQuery({
    queryKey: ["br-cities"],
    queryFn: async () => (await fetch("/br-cities.json")).json() as Promise<Record<string, [number, number]>>,
    staleTime: Infinity,
  });
  const stateOnly = useMemo(() => shadedStates(orders, cities), [orders, cities]);
  const maxSt = Math.max(1, ...stateOnly.values());
  const pins = useMemo(() => {
    const m = new Map<string, { name: string; count: number; lat: number; lng: number }>();
    if (!cities) return [];
    for (const o of orders) {
      if (o.is_cancelled || !o.state) continue;
      const key = `${o.state}|${normCity(o.city)}`;
      const st = BR_STATES[o.state];
      const c = cities[key];
      if (!c || !st) continue;
      const e = m.get(key) ?? { name: `${o.city || "?"} - ${o.state}`, count: 0, lat: c[0], lng: c[1] };
      e.count++;
      m.set(key, e);
    }
    return [...m.values()];
  }, [orders, cities]);
  const max = Math.max(1, ...pins.map((p) => p.count));
  return (
    <svg aria-label="Mapa de cidades e regiões compradoras" viewBox={`40 20 ${MAP_W - 60} ${MAP_H - 20}`} className="h-full w-full">
      {Object.entries(BR_PATHS).map(([uf, d]) => (
        <path key={uf} data-state={uf} d={d} className={stateOnly.has(uf) ? "fill-primary stroke-border" : "fill-muted stroke-border"}
          fillOpacity={stateOnly.has(uf) ? 0.2 + 0.5 * ((stateOnly.get(uf) ?? 0) / maxSt) : undefined} strokeWidth={0.8}>
          {stateOnly.has(uf) && <title>{`${BR_STATES[uf]?.name ?? uf}: ${stateOnly.get(uf)} venda(s) sem cidade`}</title>}
        </path>
      ))}
      {pins.map((p) => {
        const [x, y] = project(p.lng, p.lat);
        return (
          <circle key={p.name} cx={x} cy={y} r={2.5 + (p.count / max) * 7} className="fill-primary/60 stroke-primary" strokeWidth={0.6}>
            <title>{`${p.name}: ${p.count} venda(s)`}</title>
          </circle>
        );
      })}
    </svg>
  );
}
