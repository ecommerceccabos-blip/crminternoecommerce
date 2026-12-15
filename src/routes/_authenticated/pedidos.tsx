import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DreStrip } from "@/components/app/DreStrip";
import { OrderDrawer } from "@/components/app/OrderDrawer";
import { NewManualOrder } from "@/components/app/NewManualOrder";
import { Button } from "@/components/ui/button";
import { usePeriod } from "@/lib/hooks";
import { channelLabel, computeDre, stockSourceLabel, presentChannelOptions, consolidateSales, fmtBRL, fmtDate, getWeekdayLabel, type ConsolidatedSale } from "@/lib/finance";

export const Route = createFileRoute("/_authenticated/pedidos")({
  head: () => ({ meta: [{ title: "Pedidos — Ccabos Gestão" }, { name: "description", content: "Lista de pedidos e detalhes financeiros." }, { property: "og:title", content: "Pedidos — Ccabos Gestão" }, { property: "og:description", content: "Lista de pedidos e detalhes financeiros." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  // Deep-link da venda: /pedidos?venda=<canal|identidade> abre o Drawer
  // direto naquela venda (é o clique da aba Pendências). Fechar o Drawer
  // limpa o parâmetro.
  validateSearch: (search: Record<string, unknown>): { venda?: string | undefined } => ({
    venda: typeof search['venda'] === "string" && search['venda'] ? search['venda'] : undefined,
  }),
  component: Pedidos,
});

function Pedidos() {
  const { venda } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [fromD, setFromD] = useState("");
  const [toD, setToD] = useState("");
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("all");
  const [status, setStatus] = useState("all");
  const [open, setOpen] = useState<ConsolidatedSale | null>(null);
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const from = fromD ? `${fromD}T00:00:00-03:00` : undefined;
  const to = toD ? new Date(new Date(`${toD}T00:00:00-03:00`).getTime() + 86400000).toISOString() : undefined;
  const { orders, costs, adExpenses, dre, loading } = usePeriod(from, to);

  // Uma linha por venda: agrupa os pacotes pela identidade da venda e
  // filtra por venda — se qualquer pacote casa com a busca, a venda
  // inteira entra (todos os pacotes). O DreStrip continua calculado a
  // partir das linhas individuais (filtered), não do agrupado.
  const grouped = useMemo(() => {
    const s = q.trim().toLowerCase();
    const sd = s.replace(/\D/g, "");
    const matches = (o: { external_id: string; buyer_name: string; sku: string; document: string; invoice_number: string | null; internal_order_id: string }) =>
      !s || o.external_id.includes(s) || o.buyer_name.toLowerCase().includes(s) || o.sku.toLowerCase().includes(s) ||
      (sd.length >= 3 && o.document.includes(sd)) || (!!o.invoice_number && o.invoice_number.includes(s)) ||
      o.internal_order_id.toLowerCase().includes(s);
    return consolidateSales(orders, costs).filter((g) =>
      (channel === "all" || g.channel === channel) &&
      (status === "all" || (status === "cancelled") === g.isCancelled) &&
      g.packages.some(matches),
    );
  }, [orders, costs, q, channel, status]);
  const filtered = useMemo(() => grouped.flatMap((g) => g.packages), [grouped]);
  // Filtro de canal derivado dos pedidos presentes: só aparece
  // plataforma com dado cadastrado; manual/balcão/WhatsApp fora.
  const channelOptions = useMemo(() => presentChannelOptions(orders), [orders]);
  useEffect(() => {
    if (!loading && channel !== "all" && !channelOptions.some((c) => c.value === channel)) setChannel("all");
  }, [loading, channel, channelOptions]);
  const fdre = useMemo(() => (filtered.length === orders.length ? dre : computeDre(filtered, costs, adExpenses)), [filtered, orders, costs, adExpenses, dre]);

  const openSale = (g: ConsolidatedSale) => {
    setOpen(g);
    void navigate({ search: { venda: g.key }, replace: true });
  };
  const closeSale = () => {
    setOpen(null);
    if (venda) void navigate({ search: {}, replace: true });
  };

  // Deep-link ?venda=<identidade>: abre o Drawer da venda ao carregar,
  // sem depender dos filtros da lista. Aceita também a order_key de um
  // pacote. Venda inexistente avisa e limpa o parâmetro (sem clique morto).
  const handledVenda = useRef<string | null>(null);
  useEffect(() => {
    if (!venda || loading || handledVenda.current === venda) return;
    handledVenda.current = venda;
    const all = consolidateSales(orders, costs);
    const sale = all.find((g) => g.key === venda) ??
      all.find((g) => g.packages.some((p) => p.order_key === venda));
    if (sale) {
      setOpen(sale);
    } else {
      toast.error(`Venda ${venda.split("|").pop() ?? venda} não encontrada no banco — sem venda registrada para abrir.`);
      void navigate({ search: {}, replace: true });
    }
  }, [venda, loading, orders, costs, navigate]);

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Pedidos</h1>
      <DreStrip dre={fdre} orders={filtered} />
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Buscar ID, cliente, CPF/CNPJ, SKU, NF-e ou Pedido G3" value={q} onChange={(e) => setQ(e.target.value)} className="w-72" />
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos os canais</SelectItem>
            {channelOptions.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos status</SelectItem><SelectItem value="active">Ativos</SelectItem><SelectItem value="cancelled">Cancelados</SelectItem></SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">De</span>
        <Input type="date" value={fromD} onChange={(e) => setFromD(e.target.value)} className="w-40" />
        <span className="text-sm text-muted-foreground">até</span>
        <Input type="date" value={toD} onChange={(e) => setToD(e.target.value)} className="w-40" />
        <Button size="sm" onClick={() => setNewOrderOpen(true)}>Novo Pedido</Button>
        <span className="ml-auto text-sm text-muted-foreground">{loading ? "Carregando…" : `${grouped.length} venda(s)`}</span>
      </div>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="tabular w-full text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>{["NF-e", "PEDIDO", "ID DA VENDA", "DATA", "DIA DA SEMANA", "PLATAFORMA", "CLIENTE", "DOCUMENTO", "REGIÃO", "SKU", "LANCE", "VENDA BRUTA", "TARIFA PLATAFORMA", "CUPONS", "CUSTOS ENVIO", "ENVIO REVERSO", "OUTRAS TAXAS", "BÔNUS", "VENDA LÍQUIDA", "METRO G3", "TOTAL G3", "GORDURA", "ORIGEM DA VENDA", "PRODUTO", "CIDADE", "UF", "CEP", "STATUS DO PEDIDO", "NF-e Devolução", "ESTORNO", "Estoque", "Recompra", "Qtd"].map((h) => <th key={h} className="whitespace-nowrap px-2 py-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {grouped.map((g) => {
              const o = g.representative;
              // União ML + Shopee: campo que a plataforma não traz fica
              // em branco (nunca R$ 0,00 inventado). Valor presente na
              // linha (ex.: cupom da planilha interna) sempre aparece.
              const money = (v: number, applies = true) => (applies && v !== 0 ? fmtBRL(v) : "");
              const isShopee = g.channel === "shopee";
              return (
                <tr key={g.key} onClick={() => openSale(g)} className="cursor-pointer border-t hover:bg-muted/60">
                  <td className="px-2 font-mono text-xs">{o.invoice_number}</td>
                  <td className="px-2 font-mono text-xs">{o.internal_order_id}</td>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{o.external_id}{g.packageCount > 1 && (
                    <span className="ml-1.5 rounded bg-accent px-1.5 py-0.5 font-sans text-[10px] text-accent-foreground">{g.packageCount} pacotes</span>)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{fmtDate(o.sale_date)}</td>
                  {/* Só o dia da semana, calculado da data — sem selo de fim de semana nem de feriado. */}
                  <td className="whitespace-nowrap px-2 py-1.5">{getWeekdayLabel(o.sale_date)}</td>
                  <td className="px-2">{channelLabel(o.channel) ?? ""}</td>
                  <td className="max-w-40 truncate px-2" title={o.buyer_name}>{o.buyer_name}</td>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{o.document}{o.doc_type ? ` (${o.doc_type})` : ""}</td>
                  <td className="px-2">{o.state}</td>
                  <td className="px-2 font-mono text-xs">{g.skuLabel}</td>
                  <td className="px-2 text-right">{g.totalMeters || ""}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(g.gross)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(g.platformFees)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{money(g.discounts)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{money(g.shippingFees, !isShopee || g.shippingFees !== 0)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{money(g.reverseShipping, isShopee || g.reverseShipping !== 0)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{money(g.otherFees)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{money(g.bonuses, !isShopee || g.bonuses !== 0)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{fmtBRL(g.netSale)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{g.meterCost != null ? fmtBRL(g.meterCost) : ""}</td>
                  <td className="whitespace-nowrap px-2 text-right">{g.totalG3 > 0 ? fmtBRL(g.totalG3) : ""}</td>
                  <td className={`whitespace-nowrap px-2 text-right ${g.profit < 0 ? "text-destructive" : ""}`}>{fmtBRL(g.profit)}</td>
                  <td className="px-2">{o.is_ad_sale ? "Publicidade" : g.channel === "mercadolivre" ? "Orgânico" : ""}</td>
                  <td className="max-w-64 truncate px-2" title={g.titleLabel}>{g.titleLabel}</td>
                  <td className="max-w-32 truncate px-2" title={o.city}>{o.city}</td>
                  <td className="px-2">{o.state}</td>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{o.cep}</td>
                  <td className={`max-w-36 truncate px-2 ${g.isCancelled ? "text-destructive" : ""}`} title={g.status}>{g.status}</td>
                  <td className="px-2 font-mono text-xs">{g.cancelInvoiceNumber}</td>
                  <td className="whitespace-nowrap px-2 text-right">{money(g.refunds)}</td>
                  <td className="px-2">{stockSourceLabel(o.stock_source)}</td>
                  <td className="px-2">{o.is_repeat_customer ? "Sim" : ""}</td>
                  <td className="px-2 text-right">{g.quantity}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <OrderDrawer order={open?.representative ?? null} packages={open?.packages} costs={costs} onClose={closeSale} />
      <NewManualOrder open={newOrderOpen} onOpenChange={setNewOrderOpen} />
    </div>
  );
}
