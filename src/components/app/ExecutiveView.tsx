import { useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Input } from "@/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { DreStrip } from "@/components/app/DreStrip";
import { BrazilMap } from "@/components/app/BrazilMap";
import { usePeriod } from "@/lib/hooks";
import { BR_STATES } from "@/lib/br-geo";
import { regionStates } from "@/lib/sales-geography";
import { CHANNEL_LABEL, currentMonth, dayKey, fmtBRL, fmtNum, getDayType, monthRange, saleIdentityKey, weekdayIndexFromISO, type DayType } from "@/lib/finance";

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
    <section className={`rounded-md border bg-card p-3 ${className}`}>
      <h2 className="mb-2 text-sm font-medium">{title}</h2>
      {children}
    </section>
  );
}

export function ExecutiveView({ mode }: { mode: "month" | "year" }) {
  const yearly = mode === "year";
  const [month, setMonth] = useState(currentMonth());
  const [year, setYear] = useState(currentMonth().slice(0, 4));
  const [from, to] = yearly ? [`${year}-01-01T00:00:00-03:00`, `${Number(year) + 1}-01-01T00:00:00-03:00`] as [string, string] : monthRange(month);
  const { orders, dre, loading } = usePeriod(from, to);
  const years = useQuery({ queryKey: ["order-years"], queryFn: fetchYears, enabled: yearly });

  const agg = useMemo(() => {
    const b2: Record<string, { clientes: Set<string>; valor: number }> = { B2C: { clientes: new Set(), valor: 0 }, B2B: { clientes: new Set(), valor: 0 } };
    const days = new Map<string, { bruto: number; cancel: number }>();
    const week = WEEK.map((d) => ({ dia: d, vendas: 0, valor: 0 }));
    // Vendas por tipo de dia (só não canceladas, como o gráfico por dia da semana).
    const dayType = DAY_TYPE_ROWS.map((r) => ({ tipo: r.label, vendas: 0, valor: 0 }));
    const plat: Record<string, number> = {};
    const region: Record<string, number> = {};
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
      plat[o.channel] = (plat[o.channel] ?? 0) + Number(o.gross);
      const reg = BR_STATES[o.state]?.region ?? (regionStates(o.state) ? o.state : regionStates(o.city) ? o.city : "N/I");
      region[reg] = (region[reg] ?? 0) + Number(o.gross);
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
    return {
      months,
      b2: Object.entries(b2).map(([name, x]) => ({ name, clientes: x.clientes.size, valor: x.valor })),
      days: [...days.entries()].sort().map(([d, x]) => ({ dia: yearly ? d.slice(5) : d.slice(8), ...x, liquido: x.bruto - x.cancel })),
      week,
      dayType,
      plat: Object.entries(plat).map(([k, v]) => ({ name: CHANNEL_LABEL[k] ?? k, value: v })),
      region: Object.entries(region).map(([name, valor]) => ({ name, valor })).sort((a, b) => b.valor - a.valor),
      uf: Object.entries(uf).sort((a, b) => b[1].v - a[1].v),
      top: Object.values(top).sort((a, b) => b.qty - a.qty).slice(0, 10),
    };
  }, [orders]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">{yearly ? "Fechamento Anual" : "Prévia Executiva do Mês"}</h1>
        {yearly
          ? <select value={year} onChange={(e) => setYear(e.target.value)} className="h-9 w-28 rounded-md border bg-card px-2 text-sm">
              {[...new Set([...(years.data ?? []), year])].sort().reverse().map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          : <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" />}
        {loading && <span className="text-sm text-muted-foreground">Carregando…</span>}
      </div>
      <DreStrip dre={dre} orders={orders} goalKey={yearly ? undefined : month} />
      {!loading && orders.length === 0 && <p className="text-sm text-muted-foreground">{yearly ? "Nenhuma venda neste ano." : "Nenhuma venda neste mês."} Importe planilhas ou lance uma venda manual.</p>}
      {yearly && (
        <Panel title="Total de Vendas por Mês">
          <div className="h-72"><ResponsiveContainer>
            <BarChart data={agg.months}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="mes" fontSize={11} />
              <YAxis yAxisId="v" fontSize={11} tickFormatter={brlTick} /><YAxis yAxisId="n" orientation="right" fontSize={11} allowDecimals={false} />
              <Tooltip formatter={(v: number, n) => (n === "Faturamento" ? fmtBRL(v) : fmtNum(v))} /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="v" dataKey="valor" name="Faturamento" fill="var(--chart-1)" /><Bar yAxisId="n" dataKey="vendas" name="Nº de vendas" fill="var(--chart-2)" />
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
        <Panel title="Vendas por Dia da Semana">
          <div className="h-56"><ResponsiveContainer>
            <BarChart data={agg.week}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="dia" fontSize={11} /><YAxis fontSize={11} allowDecimals={false} />
              <Tooltip formatter={(v: number, n) => (n === "valor" ? fmtBRL(v) : v)} /><Bar dataKey="vendas" name="Vendas" fill="var(--chart-3)" /></BarChart>
          </ResponsiveContainer></div>
        </Panel>
        <Panel title="Vendas por tipo de dia">
          <table className="tabular w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th>Tipo de dia</th><th className="text-right">Vendas</th><th className="text-right">Bruto</th></tr></thead>
            <tbody>{agg.dayType.map((x) => <tr key={x.tipo} className="border-t"><td className="py-1">{x.tipo}</td><td className="text-right">{fmtNum(x.vendas)}</td><td className="text-right">{fmtBRL(x.valor)}</td></tr>)}</tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">Só vendas não canceladas. Feriado e ponto facultativo seguem o calendário nacional; um feriado que cai no fim de semana conta como feriado.</p>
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
              <Tooltip formatter={(v: number) => fmtBRL(v)} /><Bar dataKey="valor" name="Bruto" fill="var(--chart-2)" /></BarChart>
          </ResponsiveContainer></div>
        </Panel>
        <Panel title="Mapa de cidades compradoras" className="lg:row-span-2">
          <div className="h-[420px]"><BrazilMap orders={orders} /></div>
        </Panel>
        <Panel title="Top 10 Mais Vendidos" className="lg:col-span-1">
          <table className="tabular w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th>SKU</th><th>Produto</th><th className="text-right">Un.</th><th className="text-right">Bruto</th></tr></thead>
            <tbody>{agg.top.map((t) => <tr key={t.sku + t.title} className="border-t"><td className="py-1 font-mono text-xs">{t.sku}</td><td className="max-w-48 truncate" title={t.title}>{t.title}</td><td className="text-right">{fmtNum(t.qty)}</td><td className="text-right">{fmtBRL(t.valor)}</td></tr>)}</tbody>
          </table>
        </Panel>
        <Panel title="Vendas por Estado (UF)">
          <div className="max-h-64 overflow-auto">
            <table className="tabular w-full text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground"><th>UF</th><th className="text-right">Vendas</th><th className="text-right">Bruto</th></tr></thead>
              <tbody>{agg.uf.map(([k, x]) => <tr key={k} className="border-t"><td className="py-1">{k}</td><td className="text-right">{x.n}</td><td className="text-right">{fmtBRL(x.v)}</td></tr>)}</tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}
