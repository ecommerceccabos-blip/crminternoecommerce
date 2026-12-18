import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { DreStrip } from "@/components/app/DreStrip";
import { NewManualOrder } from "@/components/app/NewManualOrder";
import { OrderDrawer } from "@/components/app/OrderDrawer";
import { pickSaleToOpen, saleSearchOrFilter, saleSearchTerm } from "@/lib/sale-search";
import type { ConsolidatedSale } from "@/lib/finance";
import { BrazilMap } from "@/components/app/BrazilMap";
import { usePeriod } from "@/lib/hooks";
import { currentMonth, dayKey, fmtBRL, fmtNum, fmtPct, monthRange } from "@/lib/finance";
import {
  customerSplit,
  dailyGross,
  dayTypeRows,
  filterOrdersByRegion,
  monthlyGross,
  organicSplit,
  platformSplit,
  regionTotals,
  repeatSplit,
  showCustomerCard,
  stockSplit,
  topClients,
  topSkus,
  weekdayFlow,
  type DashboardRegion,
  type SplitSide,
} from "@/lib/dashboard-aggregates";

/**
 * Dashboard aprovado por etapas (2026-12-14), igual nas duas telas
 * separadas: Prévia do Mês filtra tudo pelo mês escolhido (fluxo por
 * dia do mês) e Fechamento Anual pelo ano (fluxo por mês do ano).
 * DRE do topo fixo e geral; abaixo, mapa/regiões fixos e os demais
 * painéis acompanhando a região selecionada.
 */

const ORANGE = "#f97316";
const BLACK = "#27272a";
const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const WEEK = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

async function fetchYears(): Promise<string[]> {
  const first = await supabase.from("orders").select("sale_date").order("sale_date", { ascending: true }).limit(1);
  const last = await supabase.from("orders").select("sale_date").order("sale_date", { ascending: false }).limit(1);
  const a = first.data?.[0]?.sale_date, b = last.data?.[0]?.sale_date;
  if (!a || !b) return [];
  const y0 = Number(dayKey(a).slice(0, 4)), y1 = Number(dayKey(b).slice(0, 4));
  const out: string[] = [];
  for (let y = y1; y >= y0; y--) out.push(String(y));
  return out;
}

function Panel({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border bg-card p-3.5 ${className}`}>
      <h2 className="mb-2.5 text-sm font-medium">{title}</h2>
      {children}
    </section>
  );
}

const pctOf = (value: number, total: number) => (total > 0 ? value / total : 0);

/** Grade de cards que encolhe quando um indicador sem dado some da linha. */
const gridColsClass = (count: number) =>
  count >= 3 ? "lg:grid-cols-3" : count === 2 ? "lg:grid-cols-2" : "lg:grid-cols-1";

/** Linha região/%/valor: barra laranja com % preto dentro, clicável. */
function RegionRows({
  rows,
  selectedRegion,
  onSelectRegion,
  compact = false,
}: {
  rows: { region: string; value: number }[];
  selectedRegion: DashboardRegion | null;
  onSelectRegion: (region: DashboardRegion) => void;
  compact?: boolean;
}) {
  const total = rows.reduce((s, r) => s + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const visible = selectedRegion ? rows.filter((r) => r.region === selectedRegion) : rows;
  return (
    <div className="flex h-[calc(100%-2rem)] flex-col justify-evenly">
      {visible.map((r) => {
        const pct = pctOf(r.value, total);
        const clickable = true; // sem região identificável soma no Sudeste; toda barra filtra
        return (
          <button
            key={r.region}
            type="button"
            disabled={!clickable}
            onClick={() => clickable && onSelectRegion(r.region as DashboardRegion)}
            className={`grid w-full items-center gap-2 rounded-md px-1 py-1.5 text-left ${compact ? "grid-cols-[62px_1fr_76px] text-[11px]" : "grid-cols-[82px_1fr_96px] text-xs"} ${clickable ? "cursor-pointer hover:bg-muted/60" : "cursor-default"} ${selectedRegion === r.region ? "bg-orange-50" : ""}`}
          >
            <span className={selectedRegion === r.region ? "font-bold text-orange-600" : ""}>{r.region}</span>
            <span className={`relative overflow-hidden rounded-sm bg-muted ${compact ? "h-[18px]" : "h-6"}`}>
              <span className="block h-full" style={{ width: `${(r.value / max) * 100}%`, background: ORANGE }} />
              <span className="absolute left-2 top-1/2 -translate-y-1/2 font-extrabold text-zinc-900">{fmtPct(pct)}</span>
            </span>
            <span className="tabular whitespace-nowrap text-right">{fmtBRL(r.value)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Pizza (rosca) com legenda de resultados sempre visíveis; fatia sem dado já vem fora de `sides`. */
const DONUT_COLORS = [ORANGE, BLACK, "#fdba74", "#a1a1aa"];
function DonutCard({ sides, countLabel }: { sides: SplitSide[]; countLabel: (side: SplitSide) => string }) {
  const total = sides.reduce((sum, side) => sum + side.value, 0);
  const circ = 2 * Math.PI * 54;
  let offset = 0;
  const segments = sides.map((side, i) => {
    const pct = pctOf(side.value, total);
    const seg = { side, i, pct, dashOffset: -offset * circ };
    offset += pct;
    return seg;
  });
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 140 140" className="h-[150px] w-[150px] shrink-0 -rotate-90" aria-label={sides.map((s) => `${s.label} ${fmtPct(pctOf(s.value, total))}`).join(", ")}>
        {segments.map(({ side, i, pct, dashOffset }) => (
          <circle key={side.label} cx="70" cy="70" r="54" fill="none" stroke={DONUT_COLORS[i] ?? ORANGE} strokeWidth="26" strokeDasharray={`${circ * pct} ${circ}`} strokeDashoffset={dashOffset} />
        ))}
      </svg>
      <div className="min-w-0 text-xs leading-relaxed">
        {sides.map((side, i) => (
          <div key={side.label} className={i ? "mt-3" : ""}>
            <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: DONUT_COLORS[i] ?? ORANGE }} />
            {side.label}
            <b className="tabular block text-[13px]">{fmtPct(pctOf(side.value, total))} · {fmtBRL(side.value)}</b>
            {countLabel(side)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Barra única dividida nas porcentagens (2 ou 3 fatias), com linhas de resultado sempre visíveis. */
const STACK_COLORS = [ORANGE, BLACK, "#fdba74", "#a1a1aa", "#fb923c", "#52525b"];
function StackedCard({ sides, countLabel }: { sides: SplitSide[]; countLabel?: (side: SplitSide) => string }) {
  const total = sides.reduce((s, side) => s + side.value, 0);
  return (
    <div>
      <div className="my-7 flex h-11 overflow-hidden rounded-md bg-muted text-xs font-extrabold">
        {sides.map((side, i) => {
          const pct = pctOf(side.value, total) * 100;
          return (
            <div key={side.label} className={`flex items-center justify-center overflow-hidden whitespace-nowrap ${i === 1 ? "text-white" : "text-zinc-900"}`} style={{ width: `${pct}%`, background: STACK_COLORS[i] ?? ORANGE }}>
              {pct >= 8 ? fmtPct(pct / 100) : ""}
            </div>
          );
        })}
      </div>
      {sides.map((side, i) => (
        <div key={side.label} className="my-2.5 flex items-center justify-between gap-2 text-xs">
          <span>
            <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: STACK_COLORS[i] ?? ORANGE }} />
            {side.label}
          </span>
          <b className="tabular whitespace-nowrap">
            {fmtPct(pctOf(side.value, total))} · {fmtBRL(side.value)}{countLabel ? ` · ${countLabel(side)}` : ""}
          </b>
        </div>
      ))}
    </div>
  );
}

/** Barras horizontais com % preto dentro e valor sempre visível. */
function HorizontalBars({ sides, countLabel }: { sides: SplitSide[]; countLabel: (side: SplitSide) => string }) {
  const total = sides.reduce((sum, side) => sum + side.value, 0);
  return (
    <div>
      {sides.map((side, i) => {
        const pct = pctOf(side.value, total);
        return (
          <div key={side.label} className="my-[18px]">
            <div className="mb-1.5 flex justify-between gap-2 text-xs">
              <span>{side.label} · {countLabel(side)}</span>
              <b className="tabular whitespace-nowrap">{fmtBRL(side.value)}</b>
            </div>
            <div className="relative h-[22px] overflow-hidden rounded-sm bg-muted">
              <div className="h-full" style={{ width: `${pct * 100}%`, background: i ? BLACK : ORANGE }} />
              <span className={`absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-extrabold ${i ? "text-white" : "text-zinc-900"}`}>{fmtPct(pct)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FlowChart({
  title,
  labels,
  values,
  totalLabel,
}: {
  title: string;
  labels: string[];
  values: number[];
  totalLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <Panel title={title}>
      <div className="tabular mb-1.5 min-h-[22px] text-[13px] text-zinc-700">
        {active == null ? (
          <>{totalLabel}: <b>{fmtBRL(total)}</b> · passe o mouse ou clique numa barra</>
        ) : (
          <><b className="text-orange-600">{labels[active]}</b> · Faturamento {fmtBRL(values[active] ?? 0)}</>
        )}
      </div>
      <div className="flex h-[300px] items-end gap-1 border-b border-zinc-300 px-1 pt-9 sm:gap-3 sm:px-2.5">
        {values.map((value, i) => {
          const height = value > 0 ? Math.max(1, (value / max) * 100) : 0;
          return (
            <button
              key={labels[i]}
              type="button"
              aria-label={`${labels[i]}: ${fmtBRL(value)}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onClick={() => setActive(i)}
              className={`relative flex h-full flex-1 cursor-pointer items-end justify-center rounded-md outline-none ${active === i ? "bg-orange-50" : "hover:bg-orange-50"}`}
            >
              <span
                className={`tabular absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-bold text-zinc-900 ${labels.length > 12 ? "[writing-mode:vertical-rl] rotate-180" : ""}`}
                style={{ bottom: `calc(${height}% + 6px)` }}
              >
                {fmtBRL(value)}
              </span>
              <span className="block w-[62%] min-h-[2px] rounded-t-sm" style={{ height: `${height}%`, background: ORANGE }} />
            </button>
          );
        })}
      </div>
      <div className="flex gap-1 px-1 pt-1.5 sm:gap-3 sm:px-2.5">
        {labels.map((label) => (
          <span key={label} className="flex-1 text-center text-[11px] text-muted-foreground">{label}</span>
        ))}
      </div>
      <div className="mt-2 text-center text-xs">
        <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: ORANGE }} />
        Faturamento
      </div>
    </Panel>
  );
}

function DataTable({ headers, rows }: { headers: string[]; rows: [string, string, string][] }) {
  return (
    <table className="tabular w-full text-xs">
      <thead>
        <tr className="text-left text-muted-foreground">
          <th className="border-b px-1 py-1.5 font-semibold">{headers[0]}</th>
          <th className="whitespace-nowrap border-b px-1 py-1.5 text-right font-semibold">{headers[1]}</th>
          <th className="whitespace-nowrap border-b px-1 py-1.5 text-right font-semibold">{headers[2]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row[0]} className="border-b border-zinc-100">
            <td className="max-w-44 truncate px-1 py-[7px]" title={row[0]}>{row[0]}</td>
            <td className="whitespace-nowrap px-1 py-[7px] text-right">{row[1]}</td>
            <td className="whitespace-nowrap px-1 py-[7px] text-right">{row[2]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ExecutiveView({ mode }: { mode: "month" | "year" }) {
  const yearly = mode === "year";
  const [month, setMonth] = useState(currentMonth());
  const [year, setYear] = useState(currentMonth().slice(0, 4));
  const [selectedRegion, setSelectedRegion] = useState<DashboardRegion | null>(null);
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [saleSearch, setSaleSearch] = useState("");
  const [searchingSale, setSearchingSale] = useState(false);
  const [openSale, setOpenSale] = useState<ConsolidatedSale | null>(null);
  const [from, to] = yearly
    ? ([`${year}-01-01T00:00:00-03:00`, `${Number(year) + 1}-01-01T00:00:00-03:00`] as [string, string])
    : monthRange(month);
  const { orders, costs, dre, loading } = usePeriod(from, to);

  // Caixinha ao lado do Novo Pedido: digita o número da venda (com ou
  // sem #), Enter/buscar abre o Drawer daquela venda para completar
  // algo rápido. Busca em todas as vendas, não só no mês aberto.
  const searchSale = async () => {
    const term = saleSearchTerm(saleSearch);
    if (!term || searchingSale) return;
    setSearchingSale(true);
    try {
      // Acha por Nº da venda, Pedido G3 ou NF-e, exato ou trecho final.
      const { data: candidates, error } = await supabase
        .from("orders")
        .select("bonuses,cancel_invoice_number,channel,city,created_at,discounts,doc_type,external_id,g3_cost,g3_unit_cost,gross,id,import_position,internal_order_id,invoice_number,is_ad_sale,is_cancelled,is_repeat_customer,notes,order_key,other_fees,platform_fees,purpose,quantity,refunds,reverse_shipping,sale_date,shipping_fees,sku,state,status,stock_source,title,total_meters,updated_at")
        .or(saleSearchOrFilter(term))
        .order("import_position", { ascending: true })
        .limit(200);
      if (error) throw error;
      // Traz todos os pacotes das vendas candidatas (o Pedido G3/NF-e
      // pode estar só num pacote) para o Drawer abrir completo.
      const externalIds = [...new Set((candidates ?? []).map((r) => r.external_id))];
      const { data, error: pkgError } = externalIds.length
        ? await supabase.from("orders").select("bonuses,cancel_invoice_number,channel,city,created_at,discounts,doc_type,external_id,g3_cost,g3_unit_cost,gross,id,import_position,internal_order_id,invoice_number,is_ad_sale,is_cancelled,is_repeat_customer,notes,order_key,other_fees,platform_fees,purpose,quantity,refunds,reverse_shipping,sale_date,shipping_fees,sku,state,status,stock_source,title,total_meters,updated_at").in("external_id", externalIds)
            .order("import_position", { ascending: true })
        : { data: [], error: null };
      if (pkgError) throw pkgError;
      const picked = pickSaleToOpen((data ?? []).map((o) => ({ ...o, buyer_name: "", document: "", cep: "" })), costs, term);
      if (!picked) {
        toast.error(`Pedido ${term} não encontrado — confira o número ou cadastre pelo Novo Pedido.`);
        return;
      }
      if (picked.distinct > 1) {
        toast.info(`Há ${picked.distinct} vendas com o número ${term} — abrindo a mais recente.`);
      }
      setOpenSale(picked.sale);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao buscar o pedido.");
    } finally {
      setSearchingSale(false);
    }
  };
  const years = useQuery({ queryKey: ["order-years"], queryFn: fetchYears, enabled: yearly });

  const toggleRegion = (region: DashboardRegion) =>
    setSelectedRegion((current) => (current === region ? null : region));

  const regions = useMemo(() => regionTotals(orders), [orders]);
  const regionGross = useMemo(
    () => Object.fromEntries(regions.map((r) => [r.region, r.gross])),
    [regions],
  );
  // Daqui para baixo, tudo acompanha a região selecionada (geral quando nenhuma).
  const filtered = useMemo(() => filterOrdersByRegion(orders, selectedRegion), [orders, selectedRegion]);
  const flow = useMemo(
    () => (yearly
      ? { labels: MONTHS, values: monthlyGross(filtered, year) }
      : {
          labels: dailyGross(filtered, month).map((_, i) => String(i + 1)),
          values: dailyGross(filtered, month),
        }),
    [filtered, yearly, year, month],
  );
  const week = useMemo(() => weekdayFlow(filtered), [filtered]);
  const weekMax = Math.max(1, ...week);
  // Indicador sem dado não aparece: fatias/linhas zeradas já vêm fora das
  // agregações; card inteiro sem dado é omitido e a grade encolhe.
  const periodYear = yearly ? year : month.slice(0, 4);
  const customerVisible = showCustomerCard(orders, periodYear);
  const customerSides = useMemo(() => customerSplit(filtered), [filtered]);
  const platformSides = useMemo(() => platformSplit(filtered), [filtered]);
  const stockSides = useMemo(() => stockSplit(filtered), [filtered]);
  const organicSides = useMemo(() => organicSplit(filtered), [filtered]);
  const repeatSides = useMemo(() => repeatSplit(filtered), [filtered]);
  const regionSalesRows = regions.filter((r) => r.gross !== 0).map((r) => ({ region: r.region, value: r.gross }));
  const regionCancelRows = regions.filter((r) => r.refunds !== 0).map((r) => ({ region: r.region, value: r.refunds }));
  const dayRows = useMemo(() => dayTypeRows(filtered), [filtered]);
  const skuRows = useMemo(() => topSkus(filtered), [filtered]);
  const clientRows = useMemo(() => topClients(filtered), [filtered]);
  const stage3Count = (customerVisible && customerSides.length ? 1 : 0) + (platformSides.length ? 1 : 0) + (filtered.length ? 1 : 0);
  const diffCount = (stockSides.length ? 1 : 0) + (organicSides.length ? 1 : 0) + (repeatSides.length ? 1 : 0);
  const tableCount = (dayRows.length ? 1 : 0) + (skuRows.length ? 1 : 0) + (clientRows.length ? 1 : 0);

  return (
    <div className="space-y-3.5">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">{yearly ? "Fechamento Anual" : "Prévia Executiva do Mês"}</h1>
        {yearly ? (
          <select
            value={year}
            onChange={(e) => { setYear(e.target.value); setSelectedRegion(null); }}
            className="h-9 w-28 rounded-md border bg-card px-2 text-sm"
          >
            {[...new Set([...(years.data ?? []), year])].sort().reverse().map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        ) : (
          <Input
            type="month"
            value={month}
            onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setSelectedRegion(null); } }}
            className="w-44"
          />
        )}
        {!yearly && <Button size="sm" onClick={() => setNewOrderOpen(true)}>Novo Pedido</Button>}
        {!yearly && (
          <span className="flex items-center gap-1.5">
            <Input
              value={saleSearch}
              onChange={(e) => setSaleSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void searchSale(); }}
              placeholder="Nº venda, G3 ou cupom fiscal (NF-e)"
              aria-label="Buscar pedido pelo número"
              className="h-9 w-44 bg-card"
            />
            <Button size="sm" variant="outline" onClick={() => void searchSale()} disabled={searchingSale || !saleSearch.trim()}>
              {searchingSale ? "Buscando…" : "Buscar"}
            </Button>
          </span>
        )}
        {loading && <span className="text-sm text-muted-foreground">Carregando…</span>}
        {selectedRegion && (
          <span className="text-sm text-muted-foreground">
            Região: <b className="text-orange-600">{selectedRegion}</b> (clique de novo para voltar ao geral)
          </span>
        )}
      </div>

      {/* Painel DRE fixo no topo, sempre com o resultado geral do período. */}
      <div className="sticky top-0 z-30 bg-background pb-2">
        <DreStrip dre={dre} orders={orders} goalKey={yearly ? undefined : month} showMissingCostWarning={yearly} />
      </div>

      {!loading && orders.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {yearly ? "Nenhuma venda neste ano." : "Nenhuma venda neste mês."} Importe planilhas ou lance uma venda manual.
        </p>
      )}

      {/* Etapa 1: mapa sozinho + vendas/cancelamentos estreitos, mesma altura. */}
      <div className={`grid items-stretch gap-3.5 ${regionSalesRows.length && regionCancelRows.length ? "lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,0.8fr)]" : regionSalesRows.length || regionCancelRows.length ? "lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]" : ""}`}>
        <Panel title="Mapa">
          <div className="h-[330px]">
            <BrazilMap regionGross={regionGross} selectedRegion={selectedRegion} onSelectRegion={toggleRegion} />
          </div>
        </Panel>
        {regionSalesRows.length > 0 && (
          <Panel title="Vendas por região">
            <RegionRows rows={regionSalesRows} selectedRegion={selectedRegion} onSelectRegion={toggleRegion} />
          </Panel>
        )}
        {regionCancelRows.length > 0 && (
          <Panel title="Cancelamentos por região">
            <RegionRows compact rows={regionCancelRows} selectedRegion={selectedRegion} onSelectRegion={toggleRegion} />
          </Panel>
        )}
      </div>

      {/* Etapa 2: só o fluxo de faturamento, valores sempre visíveis. */}
      <FlowChart
        title={yearly ? "Total de Vendas por Mês" : "Total de Vendas por Dia"}
        labels={flow.labels}
        values={flow.values}
        totalLabel={selectedRegion ? `${selectedRegion} · Total ${yearly ? "do ano" : "do mês"}` : `Total ${yearly ? "do ano" : "do mês"}`}
      />

      {/* Etapa 3: três cards diferenciados (sem dado = card fora). */}
      {stage3Count > 0 && (
      <div className={`grid gap-3.5 ${gridColsClass(stage3Count)}`}>
        {customerVisible && customerSides.length > 0 && (
          <Panel title="Vendas: B2C x B2B" className="min-h-[230px]">
            <DonutCard sides={customerSides} countLabel={(s) => `${fmtNum(s.clients ?? 0)} vendas`} />
          </Panel>
        )}
        {platformSides.length > 0 && (
          <Panel title="Plataformas" className="min-h-[230px]">
            <StackedCard sides={platformSides} />
          </Panel>
        )}
        {filtered.length > 0 && (
        <Panel title="Fluxo de pedidos por dia da semana" className="min-h-[230px]">
          <div className="flex h-[150px] items-end gap-2 border-b border-zinc-300 pt-6">
            {week.map((value, i) => {
              const height = value > 0 ? Math.max(2, (value / weekMax) * 100) : 0;
              return (
                <div key={WEEK[i]} className="relative flex h-full flex-1 items-end justify-center">
                  <span
                    className="tabular absolute left-1/2 -translate-x-1/2 text-[11px] font-extrabold"
                    style={{ bottom: `calc(${height}% + 5px)` }}
                  >
                    {fmtNum(value)}
                  </span>
                  <span className="block w-[62%] min-h-[2px] rounded-t-sm" style={{ height: `${height}%`, background: ORANGE }} />
                </div>
              );
            })}
          </div>
          <div className="flex gap-2 pt-1.5">
            {WEEK.map((day) => (
              <span key={day} className="flex-1 text-center text-[11px] text-muted-foreground">{day}</span>
            ))}
          </div>
        </Panel>
        )}
      </div>
      )}

      {/* Linha diferenciada acima da última etapa (sem dado = card fora). */}
      {diffCount > 0 && (
        <div className={`grid gap-3.5 ${gridColsClass(diffCount)}`}>
          {stockSides.length > 0 && (
            <Panel title="Full x Ccabos" className="min-h-[230px]">
              <StackedCard sides={stockSides} countLabel={(s) => `${fmtNum(s.sales)} vendas`} />
            </Panel>
          )}
          {organicSides.length > 0 && (
            <Panel title="Vendas orgânicas x publicidade" className="min-h-[230px]">
              <DonutCard sides={organicSides} countLabel={(s) => `${fmtNum(s.sales)} vendas`} />
            </Panel>
          )}
          {repeatSides.length > 0 && (
            <Panel title="Cliente novo x recompra" className="min-h-[230px]">
              <HorizontalBars sides={repeatSides} countLabel={(s) => `${fmtNum(s.sales)} vendas`} />
            </Panel>
          )}
        </div>
      )}

      {/* Etapa 4: tabelas (sem dado = painel fora). */}
      {tableCount > 0 && (
      <div className={`grid gap-3.5 ${gridColsClass(tableCount)}`}>
        {dayRows.length > 0 && (
        <Panel title="Vendas por tipo de dia" className="min-h-[230px]">
          <DataTable
            headers={["Tipo de dia", "Vendas", "Bruto"]}
            rows={dayRows.map((r) => [r.label, fmtNum(r.sales), fmtBRL(r.gross)])}
          />
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            Só vendas não canceladas. Feriado e ponto facultativo seguem o calendário nacional; um feriado que cai no fim de semana conta como feriado.
          </p>
        </Panel>
        )}
        {skuRows.length > 0 && (
          <Panel title="Top 10 Mais Vendidos" className="min-h-[230px]">
            <DataTable
              headers={["SKU", "Un.", "Bruto"]}
              rows={skuRows.map((r) => [r.sku || r.title, fmtNum(r.qty), fmtBRL(r.gross)])}
            />
          </Panel>
        )}
        {clientRows.length > 0 && (
          <Panel title="Top 10 Clientes" className="min-h-[230px]">
            <DataTable
              headers={["Cliente", "Vendas", "Bruto"]}
              rows={clientRows.map((r) => [r.name, fmtNum(r.sales), fmtBRL(r.gross)])}
            />
          </Panel>
        )}
      </div>
      )}
      {/* Mesmo modal ágil de Pedidos: salva, fecha e o mês atualiza
          (NewManualOrder invalida ["orders"], que alimenta usePeriod). */}
      {newOrderOpen && <NewManualOrder open onOpenChange={setNewOrderOpen} onSaved={() => setSaleSearch("")} />}
      {/* Drawer da venda buscada na caixinha, igual ao de Pedidos. */}
      <OrderDrawer order={openSale?.representative ?? null} packages={openSale?.packages} costs={costs} onClose={() => setOpenSale(null)} onSaved={() => setSaleSearch("")} />
    </div>
  );
}
