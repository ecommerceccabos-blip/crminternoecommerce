import { BR_PATHS, BR_STATES } from "@/lib/br-geo";
import type { DashboardRegion } from "@/lib/dashboard-aggregates";

/**
 * Mapa do Brasil sozinho no quadrante: preenchimento laranja por região
 * (intensidade pelo bruto da região). Com uma região selecionada, as
 * outras somem do preenchimento mas a borda do mapa inteiro fica em
 * cinza claro. Clicar numa região seleciona; clicar de novo restaura.
 */
export function BrazilMap({
  regionGross,
  selectedRegion,
  onSelectRegion,
}: {
  regionGross: Record<string, number>;
  selectedRegion: DashboardRegion | null;
  onSelectRegion: (region: DashboardRegion) => void;
}) {
  const max = Math.max(1, ...Object.values(regionGross));
  return (
    <svg aria-label="Mapa de vendas por região" viewBox="-10 0 644 606" className="h-full w-full" preserveAspectRatio="xMidYMid meet">
      {Object.entries(BR_PATHS).map(([uf, d]) => {
        const region = BR_STATES[uf]?.region as DashboardRegion | undefined;
        const hidden = !!selectedRegion && region !== selectedRegion;
        const gross = region ? (regionGross[region] ?? 0) : 0;
        return (
          <path
            key={uf}
            data-state={uf}
            data-region={region}
            d={d}
            role="button"
            aria-label={region ? `Selecionar região ${region}` : uf}
            onClick={() => region && onSelectRegion(region)}
            className="cursor-pointer"
            fill="#f97316"
            fillOpacity={hidden ? 0 : 0.18 + 0.72 * (gross / max)}
            stroke={hidden ? "#d4d4d8" : selectedRegion && region === selectedRegion ? "#9a3412" : "#ffffff"}
            strokeWidth={selectedRegion && region === selectedRegion ? 1.6 : 0.8}
          >
            <title>{`${BR_STATES[uf]?.name ?? uf}${region ? ` — ${region}` : ""}`}</title>
          </path>
        );
      })}
    </svg>
  );
}
