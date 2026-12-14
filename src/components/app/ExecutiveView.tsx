import { useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Input } from "@/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { DreStrip } from "@/components/app/DreStrip";
import { BrazilMap } from "@/components/app/BrazilMap";
import { usePeriod } from "@/lib/hooks";
import { orderRegion, REGION_LABELS } from "@/lib/sales-geography";
import { CHANNEL_LABEL, computeDre, currentMonth, dayKey, fmtBRL, fmtNum, fmtPct, getDayType, monthRange, saleIdentityKey, sameMonthHistory, weekdayIndexFromISO, type DayType } from "@/lib/finance";
import { fetchOrders } from "@/lib/data";

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const WEEK = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
// Tipo do dia (ordem do painel "Vendas por tipo de dia"): rótulo exibido por tipo calculado.
const DAY_TYPE_ROWS: { tipo: DayType; label: string }[] = [
  { tipo: "util", label: "Útil" },
  { tipo: "fim de semana", label: "Fim de semana" },
  { tipo: "feriado", label: "Feriado" },
  { tipo: "ponto facultativo", label: "Ponto facultativo" },
];
const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const MONTH_FULL = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const signedPct = (value: number | null) => value == null ? "—" : `${value > 0 ? "+" : ""}${fmtPct(value)}`;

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
const brlTick = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v));

function Panel({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`overflow-hidden rounded-md border border-primary/25 bg-card p-3 shadow-[inset_0_3px_0_var(--primary)] ${className}`}>
      <h2 className="mb-2 flex items-center gap-2 text-sm font-medium"><span className="h-2 w-2 shrink-0 bg-primary" aria-hidden="true" />{title}</h2>
      {children}
    </section>
  );
}

export function ExecutiveView({ initialMode = "month" }: { initialMode?: "month" | "year" }) {
  const [mode, setMode] = useState<"month" | "year">(initialMode);
  const yearly = mode === "year";
  const [month, setMonth] = useState(currentMonth());
  const [year, setYear] = useState(currentMonth().slice(0, 4));
  const [from, to] = yearly ? [`${year}-01-01T00:00:00-03:00`, `${Number(year) + 1}-01-01T00:00:00-03:00`] as [string, string] : monthRange(month);
  const { orders: allOrders, costs, loading } = usePeriod(from, to);
  const years = useQuery({ queryKey: ["order-years"], queryFn: fetchYears, enabled: yearly });
  const historyQuery = useQuery({ queryKey: ["orders-history"], queryFn: () => fetchOrders(), enabled: !yearly });
  const [selectedRegion, setSelectedRegion] = useState("Geral");
  const orders = useMemo(
    () => selectedRegion === "Geral" ? allOrders : allOrders.filter((o) => orderRegion(o) === selectedRegion),
    [allOrders, selectedRegion],
  );
  const dre = useMemo(() => computeDre(orders, costs), [orders, costs]);
  const regionCards = useMemo(() => {
    const totals = new Map<string, { valor: number; sales: Set<string> }>();
    for (const name of ["Geral", ...REGION_LABELS, "N/I"]) totals.set(name, { valor: 0, sales: new Set() });
    for (const o of allOrders) {
      if (o.is_cancelled) continue;
      for (const name of ["Geral", orderRegion(o)]) {
        const total = totals.get(name)!;
        total.valor += Number(o.gross);
        total.sales.add(saleIdentityKey(o));
      }
    }
    return [...totals.entries()]
      .filter(([name, total]) => name !== "N/I" || total.sales.size > 0)
      .map(([name, total]) => ({ name, valor: total.valor, vendas: total.sales.size }));
  }, [allOrders]);
  const chooseRegion = (name: string) => setSelectedRegion((current) => name === "Geral" || current === name ? "Geral" : name);
  const sameMonth = useMemo(() => {
    const historyOrders = selectedRegion === "Geral"
      ? (historyQuery.data ?? [])
      : (historyQuery.data ?? []).filter((o) => orderRegion(o) === selectedRegion);
    return sameMonthHistory(historyOrders, costs, month);
  }, [historyQuery.data, selectedRegion, costs, month]);

  const agg = useMemo(() => {
    const b2: Record<string, { clientes: Set<string>; valor: number }> = { B2C: { clientes: new Set(), valor: 0 }, B2B: { clientes: new Set(), valor: 0 } };
    const days = new Map<string, { bruto: number; cancel: number }>();
    const week = WEEK.map((d) => ({ dia: d, vendas: 0, valor: 0 }));
    // Vendas por tipo de dia (só não canceladas, como o gráfico por dia da semana).
    const dayType = DAY_TYPE_ROWS.map((r) => ({ tipo: r.label, vendas: 0, valor: 0 }));
    const plat: Record<string, number> = {};
    const uf: Record<string, { n: number; v: number }> = {};
    const top: Record<string, { sku: string; title: string; qty: number; valor: number }> = {};
    for (const o of orders) {
      const k = o.doc_type === "CNPJ" ? "B2B" : "B2C";
      const bk = b2[k]!;
      bk.clientes.add(o.document || o.buyer_name);
      bk.valor += Number(o.gross);
      const d = yearly ? dayKey(o.sale_date).slice(0, 7) : dayKey(o.sale_date);
      const e = days.get(d) ?? { bruto: 0, cancel: 0 };
      e.bruto += Number(o.gross); e.cancel += Number(o.refunds); days.set(d, e);
      if (o.is_cancelled) continue;
      // Dia da semana calculado da data (Date.UTC, sem fuso do navegador):
      // JS 0 = domingo -> WEEK[6]; 1 = segunda -> WEEK[0].
      const wi = weekdayIndexFromISO(o.sale_date);
      const wd = week[wi == null ? 0 : (wi + 6) % 7]!;
      wd.vendas++; wd.valor += Number(o.gross);
      const dt = dayType[DAY_TYPE_ROWS.findIndex((r) => r.tipo === getDayType(o.sale_date))]!;
      dt.vendas++; dt.valor += Number(o.gross);
      // Correção manual não é plataforma: conta nos totais, mas não
      // entra no gráfico de participação.
      if (o.channel === "mercadolivre" || o.channel === "shopee") {
        plat[o.channel] = (plat[o.channel] ?? 0) + Number(o.gross);
      }
      const u = (uf[o.state || "N/I"] ??= { n: 0, v: 0 }); u.n++; u.v += Number(o.gross);
      const t = (top[o.sku || o.title] ??= { sku: o.sku, title: o.title, qty: 0, valor: 0 });
      t.qty += Number(o.quantity); t.valor += Number(o.gross);
    }
    // Total por mês tem que bater com o Fechamento Anual: 1 venda = 1
    // venda (não 1 linha por pacote) e as canceladas contam no bruto,
    // como no DRE — senão a soma dos meses não fecha com o painel.
    const months = MONTHS.map((m) => ({ mes: m, vendas: 0, valor: 0 }));
    const seenMonthSales = new Set<string>();
    for (const o of orders) {
      const mm = months[Number(dayKey(o.sale_date).slice(5, 7)) - 1];
      if (!mm) continue;
      mm.valor += Number(o.gross);
      const saleKey = saleIdentityKey(o);
      if (!seenMonthSales.has(saleKey)) { seenMonthSales.add(saleKey); mm.vendas++; }
    }
    const regionAll: Record<string, number> = {};
    for (const o of allOrders) {
      if (o.is_cancelled) continue;
      const reg = orderRegion(o);
      regionAll[reg] = (regionAll[reg] ?? 0) + Number(o.gross);
    }
    return {
      months,
      b2: Object.entries(b2).map(([name, x]) => ({ name, clientes: x.clientes.size, valor: x.valor })),
      days: [...days.entries()].sort().map(([d, x]) => ({ dia: yearly ? d.slice(5) : d.slice(8), ...x, liquido: x.bruto - x.cancel })),
      week,
      dayType,
      plat: Object.entries(plat)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => ({ name: CHANNEL_LABEL[k] ?? k, value: v }))
        .sort((a, b) => b.value - a.value),
      region: Object.entries(regionAll).map(([name, valor]) => ({ name, valor })).sort((a, b) => b.valor - a.valor),
      uf: Object.entries(uf).sort((a, b) => b[1].v - a[1].v),
      top: Object.values(top).sort((a, b) => b.qty - a.qty).slice(0, 10),
    };
  }, [orders, allOrders, yearly]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 text-lg font-semibold"><span className="text-primary" aria-hidden="true">■</span>Dashboard</h1>
        <div className="flex rounded-md border bg-card p-0.5" role="tablist" aria-label="Período do dashboard">
          <button type="button" onClick={() => setMode("month")} className={`rounded px-3 py-1.5 text-sm ${!yearly ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>Mês</button>
          <button type="button" onClick={() => setMode("year")} className={`rounded px-3 py-1.5 text-sm ${yearly ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>Ano</button>
        </div>
        {yearly
          ? <select value={year} onChange={(e) => setYear(e.target.value)} className="h-9 w-28 rounded-md border bg-card px-2 text-sm" aria-label="Ano">
              {[...new Set([...(years.data ?? []), year])].sort().reverse().map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          : <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" aria-label="Mês" />}
        {loading && <span className="text-sm text-muted-foreground">Carregando…</span>}
      </div>
      <section className="sticky top-0 z-20 -mx-1 border-y border-primary/25 bg-background/95 px-1 py-2 backdrop-blur" aria-label="Filtro por região">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><span className="h-2 w-2 bg-primary" aria-hidden="true" />Região</h2>
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-medium text-primary-foreground">
            {selectedRegion === "Geral" ? "Resultado geral" : `Resultado: ${selectedRegion}`}
          </span>
          <span className="text-xs text-muted-foreground">Clique numa região para filtrar o Dashboard inteiro; clique de novo ou em Geral para voltar.</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {regionCards.map((region) => {
            const active = selectedRegion === region.name;
            return (
              <button key={region.name} type="button" onClick={() => chooseRegion(region.name)} aria-pressed={active}
                className={`rounded-md border p-2.5 text-left transition ${active ? "border-primary bg-primary text-primary-foreground shadow-sm" : "border-primary/25 bg-card hover:border-primary hover:bg-accent"}`}>
                <span className="block text-xs font-semibold uppercase tracking-wide">{region.name}</span>
                <span className="tabular mt-1 block text-sm font-semibold">{fmtBRL(region.valor)}</span>
                <span className={`tabular block text-xs ${active ? "text-primary-foreground/85" : "text-muted-foreground"}`}>{fmtNum(region.vendas)} venda(s)</span>
              </button>
            );
          })}
        </div>
      </section>
      <DreStrip dre={dre} orders={orders} goalKey={!yearly && selectedRegion === "Geral" ? month : undefined} />
      {!loading && orders.length === 0 && <p className="text-sm text-muted-foreground">{selectedRegion === "Geral" ? (yearly ? "Nenhuma venda neste ano." : "Nenhuma venda neste mês.") : `Nenhuma venda de ${selectedRegion} neste período.`} {selectedRegion === "Geral" ? "Importe planilhas para começar." : "Clique em Geral para ver o resultado completo."}</p>}
      {!yearly && (
        <Panel title={`Histórico de ${MONTH_FULL[Number(month.slice(5, 7)) - 1]} — mesmo mês nos anos anteriores`}>
          <div className="grid gap-4 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.6fr)]">
            <div className="h-56">
              <ResponsiveContainer>
                <BarChart data={sameMonth.map((x) => ({ ano: x.year, bruto: x.dre.gross, gordura: x.dre.profit }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="ano" fontSize={11} />
                  <YAxis fontSize={11} tickFormatter={brlTick} />
                  <Tooltip formatter={(v: number) => fmtBRL(v)} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="bruto" name="Bruto" fill="var(--chart-5)">
                    {sameMonth.map((x) => <Cell key={x.year} fill={x.year === month.slice(0, 4) ? "var(--chart-1)" : "var(--chart-5)"} />)}
                  </Bar>
                  <Bar dataKey="gordura" name="Gordura" fill="var(--chart-4)" />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="overflow-x-auto">
              <table className="tabular w-full min-w-[720px] text-sm">
                <thead><tr className="text-left text-xs font-medium text-primary"><th className="py-1 pr-3">Ano</th><th className="py-1 pr-3 text-right">Vendas</th><th className="py-1 pr-3 text-right">Bruto</th><th className="py-1 pr-3 text-right">Var. bruto</th><th className="py-1 pr-3 text-right">Ticket</th><th className="py-1 pr-3 text-right">Cancelamentos</th><th className="py-1 pr-3 text-right">Gordura</th><th className="py-1 text-right">Margem</th></tr></thead>
                <tbody>
                  {sameMonth.map((x) => {
                    const current = x.year === month.slice(0, 4);
                    return (
                      <tr key={x.year} className={`border-t border-primary/15 ${current ? "bg-accent font-semibold" : ""}`}>
                        <td className="py-1.5 pr-3">{x.year}{current ? " (selecionado)" : ""}</td>
                        <td className="py-1.5 pr-3 text-right">{fmtNum(x.dre.salesCount)}</td>
                        <td className="py-1.5 pr-3 text-right">{fmtBRL(x.dre.gross)}</td>
                        <td className={`py-1.5 pr-3 text-right ${x.grossChange != null && x.grossChange < 0 ? "text-destructive" : x.grossChange != null && x.grossChange > 0 ? "text-positive" : ""}`}>{signedPct(x.grossChange)}</td>
                        <td className="py-1.5 pr-3 text-right">{fmtBRL(x.dre.ticket)}</td>
                        <td className="py-1.5 pr-3 text-right">{fmtBRL(x.dre.refunds)}</td>
                        <td className={`py-1.5 pr-3 text-right ${x.dre.profit < 0 ? "text-destructive" : ""}`}>{fmtBRL(x.dre.profit)}</td>
                        <td className="py-1.5 text-right">{fmtPct(x.dre.margin)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-muted-foreground">
                {historyQuery.isLoading ? "Carregando histórico…" : sameMonth.length > 1
                  ? `Comparação ano a ano de ${MONTH_FULL[Number(month.slice(5, 7)) - 1]}, respeitando o filtro ${selectedRegion === "Geral" ? "geral" : `da região ${selectedRegion}`}.`
                  : "Quando as planilhas dos anos anteriores forem subidas, o mesmo mês de cada ano aparece aqui automaticamente."}
              </p>
            </div>
          </div>
        </Panel>
      )}
      {yearly && (
        <Panel title="Total de Vendas por Mês">
          <div className="h-72"><ResponsiveContainer>
            <BarChart data={agg.months}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="mes" fontSize={11} />
              <YAxis yAxisId="v" fontSize={11} tickFormatter={brlTick} /><YAxis yAxisId="n" orientation="right" fontSize={11} allowDecimals={false} />
              <Tooltip formatter={(v: number, n) => (n === "Faturamento" ? fmtBRL(v) : fmtNum(v))} /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="v" dataKey="valor" name="Faturamento" fill="var(--chart-1)" /><Bar yAxisId="n" dataKey="vendas" name="Nº de vendas" fill="var(--chart-3)" />
            </BarChart></ResponsiveContainer></div>
        </Panel>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Faturamento Bruto x Cancelamentos (por dia)" className="lg:col-span-2">
          <div className="h-64"><ResponsiveContainer>
            <BarChart data={agg.days}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="dia" fontSize={11} /><YAxis fontSize={11} tickFormatter={brlTick} />
              <Tooltip formatter={(v: number) => fmtBRL(v)} /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="bruto" name="Bruto" fill="var(--chart-1)" /><Bar dataKey="cancel" name="Cancelamentos" fill="var(--chart-4)" />
            </BarChart></ResponsiveContainer></div>
        </Panel>
        <Panel title="Clientes por documento (B2C CPF x B2B CNPJ)">
          <div className="h-48"><ResponsiveContainer>
            <PieChart><Pie data={agg.b2} dataKey="clientes" nameKey="name" innerRadius={40} outerRadius={70}>
              {agg.b2.map((_, i) => <Cell key={i} fill={COLORS[i]} />)}</Pie><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /></PieChart>
          </ResponsiveContainer></div>
          <table className="tabular w-full text-sm">{agg.b2.map((x) => <tr key={x.name}><td>{x.name}</td><td className="text-right">{fmtNum(x.clientes)} clientes</td><td className="text-right">{fmtBRL(x.valor)}</td></tr>)}</table>
        </Panel>
        <Panel title="Vendas por dia" className="lg:col-span-2">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Dia da semana</h3>
              <div className="h-56"><ResponsiveContainer>
                <BarChart data={agg.week}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="dia" fontSize={11} /><YAxis fontSize={11} allowDecimals={false} />
                  <Tooltip formatter={(v: number, n) => (n === "valor" ? fmtBRL(v) : v)} /><Bar dataKey="vendas" name="Vendas" fill="var(--chart-1)" /></BarChart>
              </ResponsiveContainer></div>
            </div>
            <div>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Tipo de dia</h3>
              <table className="tabular w-full text-sm">
                <thead><tr className="text-left text-xs font-medium text-primary"><th>Tipo de dia</th><th className="text-right">Vendas</th><th className="text-right">Bruto</th></tr></thead>
                <tbody>{agg.dayType.map((x) => <tr key={x.tipo} className="border-t border-primary/15"><td className="py-1">{x.tipo}</td><td className="text-right">{fmtNum(x.vendas)}</td><td className="text-right">{fmtBRL(x.valor)}</td></tr>)}</tbody>
              </table>
              <p className="mt-2 text-xs text-muted-foreground">Só vendas não canceladas. Feriado e ponto facultativo seguem o calendário nacional; um feriado que cai no fim de semana conta como feriado.</p>
            </div>
          </div>
        </Panel>
        <Panel title="Participação por Plataforma">
          <div className="h-56"><ResponsiveContainer>
            <PieChart><Pie data={agg.plat} dataKey="value" nameKey="name" outerRadius={75} label={({ percent }) => `${(percent * 100).toFixed(0)}%`}>
              {agg.plat.map((_, i) => <Cell key={i} fill={COLORS[i]} />)}</Pie><Tooltip formatter={(v: number) => fmtBRL(v)} /><Legend wrapperStyle={{ fontSize: 12 }} /></PieChart>
          </ResponsiveContainer></div>
        </Panel>
        <Panel title="Vendas por Região">
          <div className="h-56"><ResponsiveContainer>
            <BarChart data={agg.region} layout="vertical"><XAxis type="number" fontSize={11} tickFormatter={brlTick} /><YAxis type="category" dataKey="name" fontSize={11} width={80} />
              <Tooltip formatter={(v: number) => fmtBRL(v)} />
              <Bar dataKey="valor" name="Bruto" fill="var(--chart-1)" cursor="pointer" onClick={(data) => chooseRegion(String((data as { name?: string }).name ?? "Geral"))}>
                {agg.region.map((region) => <Cell key={region.name} fill={selectedRegion === "Geral" || selectedRegion === region.name ? "var(--chart-1)" : "var(--chart-5)"} />)}
              </Bar></BarChart>
          </ResponsiveContainer></div>
        </Panel>
        <Panel title="Mapa de cidades compradoras" className="lg:row-span-2">
          <div className="h-[420px] min-h-[320px] w-full"><BrazilMap orders={orders} selectedRegion={selectedRegion} onSelectRegion={chooseRegion} /></div>
        </Panel>
        <Panel title="Top 10 Mais Vendidos" className="lg:col-span-1">
          <table className="tabular w-full text-sm">
            <thead><tr className="text-left text-xs font-medium text-primary"><th>SKU</th><th>Produto</th><th className="text-right">Un.</th><th className="text-right">Bruto</th></tr></thead>
            <tbody>{agg.top.map((t) => <tr key={t.sku + t.title} className="border-t border-primary/15"><td className="py-1 font-mono text-xs">{t.sku}</td><td className="max-w-48 truncate" title={t.title}>{t.title}</td><td className="text-right">{fmtNum(t.qty)}</td><td className="text-right">{fmtBRL(t.valor)}</td></tr>)}</tbody>
          </table>
        </Panel>
        <Panel title="Vendas por Estado (UF)">
          <div className="max-h-64 overflow-auto">
            <table className="tabular w-full text-sm">
              <thead><tr className="text-left text-xs font-medium text-primary"><th>UF</th><th className="text-right">Vendas</th><th className="text-right">Bruto</th></tr></thead>
              <tbody>{agg.uf.map(([k, x]) => <tr key={k} className="border-t border-primary/15"><td className="py-1">{k}</td><td className="text-right">{x.n}</td><td className="text-right">{fmtBRL(x.v)}</td></tr>)}</tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}
