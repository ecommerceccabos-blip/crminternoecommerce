import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { fmtBRL, fmtNum, fmtPct, isCleanCancelled, type Dre, type Order } from "@/lib/finance";

function Cell({ label, value, sub, tone }: { label: string; value: string; sub?: string | undefined; tone?: string | undefined }) {
  return (
    <div className="min-w-0 bg-card px-2.5 py-1.5">
      <div className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`tabular truncate text-sm font-semibold leading-tight ${tone ?? ""}`}>{value}</div>
      {sub && <div className="tabular truncate text-[11px] leading-tight text-muted-foreground">{sub}</div>}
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
    <div className="min-w-0 bg-accent px-2.5 py-1.5">
      <div className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">Meta Mensal</div>
      <input aria-label="Meta Mensal" defaultValue={goal || ""} key={`${goalKey}-${goal}`} onBlur={(e) => save(e.target.value)} placeholder="Definir meta (R$)"
        className="tabular w-full rounded border bg-card px-1.5 py-0 text-sm leading-tight" />
      {goal > 0 && <>
        <div className="mt-0.5 h-1 overflow-hidden rounded bg-border"><div className={`h-full ${pct < 0 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.min(Math.abs(pct) * 100, 100)}%` }} /></div>
        <div className={`tabular truncate text-[11px] leading-tight ${pct < 0 ? "font-semibold text-destructive" : ""}`}>{fmtPct(pct)} atingido · {left > 0 ? `faltam ${fmtBRL(left)}` : "meta batida"}</div>
      </>}
    </div>
  );
}

export function DreStrip({ dre, orders, goalKey, onNewOrder, showMissingCostWarning = true }: { dre: Dre; orders: Order[]; goalKey?: string | undefined; onNewOrder?: (() => void) | undefined; showMissingCostWarning?: boolean | undefined }) {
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
    ["Integração G3", `− ${fmtBRL(dre.cmv)}`],
    ["ADS", `− ${fmtBRL(dre.ads)}`],
    ["Gordura", fmtBRL(dre.profit), `Margem ${fmtPct(dre.margin)}`, dre.profit < 0 ? "text-destructive" : "text-positive"],
  ];
  return (
    <div className="space-y-1.5">
      {/* Topo compacto: blocos estreitos e o botão Novo Pedido grande ao
          lado da Meta (pedido dele no print de 2026-12-16), sem espaço
          branco excessivo. Só exibição — valores/somas do DRE intactos. */}
      <div className={`grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-3 ${onNewOrder ? "lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.85fr)_minmax(0,1.15fr)_minmax(150px,0.9fr)]" : goalKey ? "lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.85fr)_minmax(0,1.15fr)]" : "lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.85fr)]"}`}>
        <Cell label="Faturamento Bruto" value={fmtBRL(dre.gross)} />
        <Cell label="Ticket Médio Bruto" value={fmtBRL(dre.ticket)} />
        <Cell label="Nº de Vendas Bruto" value={fmtNum(dre.salesCount)} />
        {goalKey && <Goal gross={dre.gross} profit={dre.profit} goalKey={goalKey} />}
        {onNewOrder && (
          <button
            type="button"
            onClick={onNewOrder}
            className="col-span-2 flex min-h-[52px] items-center justify-center gap-1.5 bg-orange-500 px-3 py-2 text-base font-bold text-white transition-colors hover:bg-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 sm:col-span-1"
          >
            + Novo Pedido
          </button>
        )}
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
