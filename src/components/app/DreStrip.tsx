import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { fmtBRL, fmtNum, fmtPct, isCleanCancelled, type Dre, type Order } from "@/lib/finance";

function Cell({ label, value, sub, tone }: { label: string; value: string; sub?: string | undefined; tone?: string | undefined }) {
  return (
    <div className="bg-card px-3 py-2.5">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`tabular mt-0.5 text-base font-semibold ${tone ?? ""}`}>{value}</div>
      {sub && <div className="tabular text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function Goal({ gross, profit, goalKey }: { gross: number; profit: number; goalKey: string }) {
  const [goal, setGoal] = useState(0);
  useEffect(() => { setGoal(Number(localStorage.getItem(`meta:${goalKey}`) ?? 0)); }, [goalKey]);
  const save = (v: string) => { const n = Number(v.replace(/\./g, "").replace(",", ".")) || 0; setGoal(n); localStorage.setItem(`meta:${goalKey}`, String(n)); };
  // Meta negativa: gordura < 0 (ex. ADS com bruto ainda 0) mostra %
  // negativo = gordura/meta, nunca 0,0% neutro. Faltam segue meta-bruto.
  const pct = goal > 0 ? (profit < 0 ? profit / goal : gross / goal) : 0;
  const left = Math.max(goal - gross, 0);
  return (
    <div className="bg-accent px-3 py-2.5">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Meta Mensal</div>
      <input aria-label="Meta Mensal" defaultValue={goal || ""} key={`${goalKey}-${goal}`} onBlur={(e) => save(e.target.value)} placeholder="Definir meta (R$)"
        className="tabular mt-0.5 w-full rounded border bg-card px-1.5 py-0.5 text-sm" />
      {goal > 0 && <>
        <div className="mt-1 h-1.5 overflow-hidden rounded bg-border"><div className={`h-full ${pct < 0 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.min(Math.abs(pct) * 100, 100)}%` }} /></div>
        <div className={`tabular mt-1 text-xs ${pct < 0 ? "font-semibold text-destructive" : ""}`}>{fmtPct(pct)} atingido · {left > 0 ? `faltam ${fmtBRL(left)}` : "meta batida"}</div>
      </>}
    </div>
  );
}

export function DreStrip({ dre, orders, goalKey, showMissingCostWarning = true }: { dre: Dre; orders: Order[]; goalKey?: string | undefined; showMissingCostWarning?: boolean | undefined }) {
  let taxas = 0, fretes = 0, cupons = 0;
  for (const o of orders) {
    if (isCleanCancelled(o)) continue; // cancelada limpa: só bruto/estorno
    taxas += Number(o.platform_fees) + Number(o.other_fees);
    fretes += Number(o.shipping_fees) + Number(o.reverse_shipping);
    cupons += Number(o.discounts ?? 0);
  }
  const second: [string, string, string?, string?][] = [
    ["Custos com Taxas", `− ${fmtBRL(taxas)}`],
    ["Custos com Fretes", `− ${fmtBRL(fretes)}`],
    ["Desconto Cupons", `− ${fmtBRL(cupons)}`],
    ["Bônus nas Vendas", `+ ${fmtBRL(dre.bonuses)}`],
    ["Cancelamento", `− ${fmtBRL(dre.refunds)}`],
    ["Integração G3", `− ${fmtBRL(dre.cmv)}`, dre.totalMeters > 0 ? `${fmtNum(dre.totalMeters)} m no total` : undefined],
    ["ADS", `− ${fmtBRL(dre.ads)}`],
    ["Gordura", fmtBRL(dre.profit), `Margem ${fmtPct(dre.margin)}`, dre.profit < 0 ? "text-destructive" : "text-positive"],
  ];
  return (
    <div className="space-y-2">
      <div className={`grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border ${goalKey ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <Cell label="Faturamento Bruto" value={fmtBRL(dre.gross)} />
        <Cell label="Ticket Médio Bruto" value={fmtBRL(dre.ticket)} />
        <Cell label="Nº de Vendas Bruto" value={fmtNum(dre.salesCount)} />
        {goalKey && <Goal gross={dre.gross} profit={dre.profit} goalKey={goalKey} />}
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-4 lg:grid-cols-8">
        {second.map(([l, v, s, t]) => <Cell key={l} label={l} value={v} sub={s} tone={t} />)}
      </div>
      {/* Aviso sem Custo G3: fora da Prévia do Mês (pedido dele em
          2026-12-16); continua em Pedidos/Fechamento Anual. */}
      {showMissingCostWarning && dre.missingCostSkus.length > 0 && (
        <p className="text-xs text-destructive">
          <Link to="/pedidos" search={{ semCusto: true }} className="font-medium underline underline-offset-2">
            {dre.missingCostSkus.length} SKU(s) sem Custo G3 cadastrado — o lucro está superestimado
          </Link>
          {": "}
          {dre.missingCostSkus.slice(0, 8).map((sku, i) => (
            <span key={sku}>
              {i > 0 ? ", " : ""}
              <Link to="/pedidos" search={{ semCusto: true, sku }} className="underline underline-offset-2">{sku}</Link>
            </span>
          ))}
          {dre.missingCostSkus.length > 8 && (
            <>
              {"… "}
              <Link to="/pedidos" search={{ semCusto: true }} className="underline underline-offset-2">ver todas as vendas sem Custo G3</Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
