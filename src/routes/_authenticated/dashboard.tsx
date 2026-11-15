import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Input } from "@/components/ui/input";
import { DreStrip } from "@/components/app/DreStrip";
import { BrazilMap } from "@/components/app/BrazilMap";
import { usePeriod } from "@/lib/hooks";
import { BR_STATES } from "@/lib/br-geo";
import { CHANNEL_LABEL, TZ, currentMonth, dayKey, fmtBRL, fmtNum, monthRange, yearRange } from "@/lib/finance";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Prévia Executiva do Mês — Ccabos Gestão" }, { name: "description", content: "Indicadores e DRE do mês." }] }),
  component: Dashboard,
});

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const WEEK = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const WEEK_EN: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
const brlTick = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v));

function Panel({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-md border bg-card p-3 ${className}`}>
      <h2 className="mb-2 text-sm font-medium">{title}</h2>
      {children}
    </section>
  );
}

const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

function Dashboard() {
  const [month, setMonth] = useState(currentMonth());
  const [mode, setMode] = useState<"mes" | "ano">("mes");
  const [year, setYear] = useState(currentMonth().slice(0, 4));
  const [from, to] = mode === "ano" ? yearRange(year) : monthRange(month);
  const { orders, dre, loading } = usePeriod(from, to);

  const agg = useMemo(() => {
    const b2: Record<string, { clientes: Set<string>; valor: number }> = { B2C: { clientes: new Set(), valor: 0 }, B2B: { clientes: new Set(), valor: 0 } };
    const days = new Map<string, { bruto: number; cancel: number }>();
    const week = WEEK.map((d) => ({ dia: d, vendas: 0, valor: 0 }));
    const plat: Record<string, number> = {};
    const region: Record<string, number> = {};
    const uf: Record<string, { n: number; v: number }> = {};
    const top: Record<string, { sku: string; title: string; qty: number; valor: number }> = {};
    for (const o of orders) {
      const k = o.doc_type === "CNPJ" ? "B2B" : "B2C";
      const bk = b2[k]!;
      bk.clientes.add(o.document || o.buyer_name);
      bk.valor += Number(o.gross);
      const d = mode === "ano" ? dayKey(o.sale_date).slice(0, 7) : dayKey(o.sale_date);
      const e = days.get(d) ?? { bruto: 0, cancel: 0 };
      e.bruto += Number(o.gross); e.cancel += Number(o.refunds); days.set(d, e);
      if (o.is_cancelled) continue;
      const wd = week[WEEK_EN[new Date(o.sale_date).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ })] ?? 0]!;
      wd.vendas++; wd.valor += Number(o.gross);
      plat[o.channel] = (plat[o.channel] ?? 0) + Number(o.gross);
      const reg = BR_STATES[o.state]?.region ?? "N/I";
      region[reg] = (region[reg] ?? 0) + Number(o.gross);
      const u = (uf[o.state || "N/I"] ??= { n: 0, v: 0 }); u.n++; u.v += Number(o.gross);
      const t = (top[o.sku || o.title] ??= { sku: o.sku, title: o.title, qty: 0, valor: 0 });
      t.qty += Number(o.quantity); t.valor += Number(o.gross);
    }
    return {
      b2: Object.entries(b2).map(([name, x]) => ({ name, clientes: x.clientes.size, valor: x.valor })),
      days: [...days.entries()].sort().map(([d, x]) => ({ dia: mode === "ano" ? MESES[Number(d.slice(5, 7)) - 1]! : d.slice(8), ...x, liquido: x.bruto - x.cancel })),
      week,
      plat: Object.entries(plat).map(([k, v]) => ({ name: CHANNEL_LABEL[k] ?? k, value: v })),
      region: Object.entries(region).map(([name, valor]) => ({ name, valor })).sort((a, b) => b.valor - a.valor),
      uf: Object.entries(uf).sort((a, b) => b[1].v - a[1].v),
      top: Object.values(top).sort((a, b) => b.qty - a.qty).slice(0, 10),
    };
  }, [orders, mode]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">{mode === "ano" ? "Resumo Anual" : "Prévia Executiva do Mês"}</h1>
        <div className="flex rounded-md border bg-card p-0.5 text-sm">
          {(["mes", "ano"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={`rounded px-3 py-1 ${mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{m === "mes" ? "Mês" : "Ano"}</button>
          ))}
        </div>
        {mode === "mes"
          ? <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" />
          : <Input type="number" min={2015} max={2100} value={year} onChange={(e) => /^\d{4}$/.test(e.target.value) && setYear(e.target.value)} className="w-28" />}
        {loading && <span className="text-sm text-muted-foreground">Carregando…</span>}
      </div>
      <DreStrip dre={dre} />
      {!loading && orders.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma venda neste período. Importe planilhas.</p>}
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
