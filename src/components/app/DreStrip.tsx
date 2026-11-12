import { fmtBRL, fmtNum, fmtPct, type Dre } from "@/lib/finance";

export function DreStrip({ dre }: { dre: Dre }) {
  const items: [string, string, string?][] = [
    ["Faturamento Bruto", fmtBRL(dre.gross)],
    ["Ticket Médio", fmtBRL(dre.ticket)],
    ["Vendas Totais", fmtNum(dre.salesCount)],
    ["Fat. Líquido de Vendas", fmtBRL(dre.net), `Cancelamentos ${fmtBRL(dre.refunds)}`],
    ["Deduções Operacionais", `− ${fmtBRL(dre.deductions)}`],
    ["Bonificações", `+ ${fmtBRL(dre.bonuses)}`],
    ["Custo G3 (CMV)", `− ${fmtBRL(dre.cmv)}`],
    ["Publicidade (ADS)", `− ${fmtBRL(dre.ads)}`],
    ["Lucro Final", fmtBRL(dre.profit), `Margem ${fmtPct(dre.margin)}`],
  ];
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-3 lg:grid-cols-9">
        {items.map(([label, value, sub], i) => (
          <div key={label} className={`bg-card px-3 py-2.5 ${i === items.length - 1 ? "bg-accent" : ""}`}>
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
            <div className={`tabular mt-0.5 text-base font-semibold ${i === items.length - 1 ? (dre.profit < 0 ? "text-destructive" : "text-positive") : ""}`}>{value}</div>
            {sub && <div className="tabular text-xs text-muted-foreground">{sub}</div>}
          </div>
        ))}
      </div>
      {dre.missingCostSkus.length > 0 && (
        <p className="text-xs text-destructive">
          {dre.missingCostSkus.length} SKU(s) sem Custo G3 cadastrado — o lucro está superestimado: {dre.missingCostSkus.slice(0, 8).join(", ")}
          {dre.missingCostSkus.length > 8 ? "…" : ""}
        </p>
      )}
    </div>
  );
}
