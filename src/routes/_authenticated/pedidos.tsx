import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DreStrip } from "@/components/app/DreStrip";
import { OrderDrawer } from "@/components/app/OrderDrawer";
import { usePeriod } from "@/lib/hooks";
import { CHANNEL_LABEL, computeDre, fmtBRL, fmtDate, lineDeductions, lineMeterCost, lineNetSale, lineProfit, type Order } from "@/lib/finance";

export const Route = createFileRoute("/_authenticated/pedidos")({
  head: () => ({ meta: [{ title: "Pedidos — Ccabos Gestão" }, { name: "description", content: "Lista de pedidos e detalhes financeiros." }, { property: "og:title", content: "Pedidos — Ccabos Gestão" }, { property: "og:description", content: "Lista de pedidos e detalhes financeiros." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: Pedidos,
});

function Pedidos() {
  const [fromD, setFromD] = useState("");
  const [toD, setToD] = useState("");
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("all");
  const [status, setStatus] = useState("all");
  const [open, setOpen] = useState<Order | null>(null);
  const from = fromD ? `${fromD}T00:00:00-03:00` : undefined;
  const to = toD ? new Date(new Date(`${toD}T00:00:00-03:00`).getTime() + 86400000).toISOString() : undefined;
  const { orders, costs, dre, loading } = usePeriod(from, to);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const sd = s.replace(/\D/g, "");
    return orders.filter((o) =>
      (channel === "all" || o.channel === channel) &&
      (status === "all" || (status === "cancelled") === o.is_cancelled) &&
      (!s || o.external_id.includes(s) || o.buyer_name.toLowerCase().includes(s) || o.sku.toLowerCase().includes(s) ||
        (sd.length >= 3 && o.document.includes(sd)) || (!!o.invoice_number && o.invoice_number.includes(s)) ||
        o.internal_order_id.toLowerCase().includes(s)),
    );
  }, [orders, q, channel, status]);
  const pkgCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of orders) { const k = `${o.channel}|${o.external_id}`; m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  }, [orders]);
  const fdre = useMemo(() => (filtered.length === orders.length ? dre : computeDre(filtered, costs)), [filtered, orders, costs, dre]);

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Pedidos</h1>
      <DreStrip dre={fdre} orders={filtered} />
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Buscar ID, cliente, CPF/CNPJ, SKU, NF-e ou Pedido G3" value={q} onChange={(e) => setQ(e.target.value)} className="w-72" />
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos os canais</SelectItem>
            {Object.entries(CHANNEL_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos status</SelectItem><SelectItem value="active">Ativos</SelectItem><SelectItem value="cancelled">Cancelados</SelectItem></SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">De</span>
        <Input type="date" value={fromD} onChange={(e) => setFromD(e.target.value)} className="w-40" />
        <span className="text-sm text-muted-foreground">até</span>
        <Input type="date" value={toD} onChange={(e) => setToD(e.target.value)} className="w-40" />
        <span className="ml-auto text-sm text-muted-foreground">{loading ? "Carregando…" : `${filtered.length} linha(s)`}</span>
      </div>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="tabular w-full text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>{["NF-e", "PEDIDO", "ID DA VENDA", "DATA", "PLATAFORMA", "CLIENTE", "DOCUMENTO", "REGIÃO", "SKU", "LANCE", "VENDA BRUTA", "TARIFA PLATAFORMA", "CUPONS", "CUSTOS ENVIO", "BÔNUS", "VENDA LÍQUIDA", "METRO G3", "TOTAL G3", "GORDURA", "ORIGEM DA VENDA", "PRODUTO", "CIDADE", "UF", "STATUS DO PEDIDO", "NF-e Devolução", "ESTORNO", "Estoque", "Recompra", "Qtd", "Deduções"].map((h) => <th key={h} className="whitespace-nowrap px-2 py-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {filtered.map((o) => {
              const ded = lineDeductions(o);
              const p = lineProfit(o, costs);
              return (
                <tr key={o.id} onClick={() => setOpen(o)} className="cursor-pointer border-t hover:bg-muted/60">
                  <td className="px-2 font-mono text-xs">{o.invoice_number}</td>
                  <td className="px-2 font-mono text-xs">{o.internal_order_id}</td>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{o.external_id}{(pkgCount.get(`${o.channel}|${o.external_id}`) ?? 1) > 1 && (
                    <span className="ml-1.5 rounded bg-accent px-1.5 py-0.5 font-sans text-[10px] text-accent-foreground">{pkgCount.get(`${o.channel}|${o.external_id}`)} pacotes</span>)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{fmtDate(o.sale_date)}</td>
                  <td className="px-2">{CHANNEL_LABEL[o.channel]}</td>
                  <td className="max-w-40 truncate px-2" title={o.buyer_name}>{o.buyer_name}</td>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{o.document}{o.doc_type ? ` (${o.doc_type})` : ""}</td>
                  <td className="px-2">{o.state}</td>
                  <td className="px-2 font-mono text-xs">{o.sku}</td>
                  <td className="px-2 text-right">{Number(o.total_meters) || ""}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(Number(o.gross))}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(Number(o.platform_fees))}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(Number(o.discounts))}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(Number(o.shipping_fees))}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(Number(o.bonuses))}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(lineNetSale(o))}</td>
                  <td className="whitespace-nowrap px-2 text-right">{lineMeterCost(o) != null ? fmtBRL(lineMeterCost(o) ?? 0) : ""}</td>
                  <td className="whitespace-nowrap px-2 text-right">{o.g3_cost != null ? fmtBRL(Number(o.g3_cost)) : ""}</td>
                  <td className={`whitespace-nowrap px-2 text-right ${p < 0 ? "text-destructive" : ""}`}>{fmtBRL(p)}</td>
                  <td className="px-2">{o.is_ad_sale ? "Publicidade" : "Orgânico"}</td>
                  <td className="max-w-64 truncate px-2" title={o.title}>{o.title}</td>
                  <td className="max-w-32 truncate px-2" title={o.city}>{o.city}</td>
                  <td className="px-2">{o.state}</td>
                  <td className={`max-w-36 truncate px-2 ${o.is_cancelled ? "text-destructive" : ""}`} title={o.status}>{o.status}</td>
                  <td className="px-2 font-mono text-xs">{o.cancel_invoice_number}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(Number(o.refunds))}</td>
                  <td className="px-2">{o.stock_source === "full" ? "Full" : "Ccabos"}</td>
                  <td className="px-2">{o.is_repeat_customer ? "Sim" : ""}</td>
                  <td className="px-2 text-right">{Number(o.quantity)}</td>
                  <td className="px-2 text-right">{fmtBRL(ded)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <OrderDrawer order={open} costs={costs} onClose={() => setOpen(null)} />
    </div>
  );
}
