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
import { channelLabel, computeDre, stockSourceLabel, presentChannelOptions, consolidateSales, formatInvoiceNumber, fmtBRL, fmtNum, fmtDate, getWeekdayLabel, type ConsolidatedSale } from "@/lib/finance";
import { countMissingG3Sales, countNegativeSales, countProblemSales, saleMatchesFilters, saleProblems } from "@/lib/order-filter";
import { findSaleByDeepLink } from "@/lib/pendencias";

export const Route = createFileRoute("/_authenticated/pedidos")({
  head: () => ({ meta: [{ title: "Pedidos — Ccabos Gestão" }, { name: "description", content: "Lista de pedidos e detalhes financeiros." }, { property: "og:title", content: "Pedidos — Ccabos Gestão" }, { property: "og:description", content: "Lista de pedidos e detalhes financeiros." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  // Deep-link da venda: /pedidos?venda=<canal|identidade> abre o Drawer
  // direto naquela venda (é o clique da aba Pendências). Fechar o Drawer
  // limpa o parâmetro.
  validateSearch: (search: Record<string, unknown>): { venda?: string | undefined; semCusto?: boolean | undefined; sku?: string | undefined; busca?: string | undefined; cadastrar?: string | undefined } => ({
    venda: typeof search['venda'] === "string" && search['venda'] ? search['venda'] : undefined,
    // Deep-link da aba Pendências: /pedidos?cadastrar=<nº da venda> abre
    // o Novo Pedido já com o número, para corrigir e integrar a venda
    // que foi rejeitada/ignorada na importação e não está registrada.
    cadastrar: typeof search['cadastrar'] === "string" && search['cadastrar'] ? search['cadastrar'] : undefined,
    // Deep-link do aviso "SKUs sem Custo G3": /pedidos?semCusto=1 (e
    // &sku=<SKU> quando clica num SKU específico da lista).
    semCusto: search['semCusto'] === true || search['semCusto'] === "1" || search['semCusto'] === 1 ? true : undefined,
    sku: typeof search['sku'] === "string" && search['sku'] ? search['sku'] : undefined,
    busca: typeof search['busca'] === "string" && search['busca'] ? search['busca'] : undefined,
  }),
  component: Pedidos,
});

function Pedidos() {
  const { venda, semCusto, sku, busca, cadastrar } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [fromD, setFromD] = useState("");
  const [toD, setToD] = useState("");
  const [q, setQ] = useState(busca ?? "");
  const [channel, setChannel] = useState("all");
  const [status, setStatus] = useState("all");
  const [year, setYear] = useState("all");
  const [missingG3, setMissingG3] = useState(!!semCusto);
  const [negativeSale, setNegativeSale] = useState(false);
  const [withProblem, setWithProblem] = useState(false);
  const [skuFilter, setSkuFilter] = useState(sku ?? "");
  const [open, setOpen] = useState<ConsolidatedSale | null>(null);
  // Renderiza só as primeiras vendas da lista (100 por vez): montar
  // milhares de linhas × 31 colunas de uma vez travava a troca de
  // página. Contadores e DRE continuam sobre todas as vendas.
  const [visibleCount, setVisibleCount] = useState(100);
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  useEffect(() => { if (cadastrar) setNewOrderOpen(true); }, [cadastrar]);
  useEffect(() => { if (semCusto) setMissingG3(true); }, [semCusto]);
  useEffect(() => { if (sku) setSkuFilter(sku); }, [sku]);
  useEffect(() => { if (busca) setQ(busca); }, [busca]);
  const from = fromD ? `${fromD}T00:00:00-03:00` : undefined;
  const to = toD ? new Date(new Date(`${toD}T00:00:00-03:00`).getTime() + 86400000).toISOString() : undefined;
  const { orders, costs, costNames, adExpenses, dre, loading } = usePeriod(from, to);

  // Uma linha por venda: agrupa os pacotes pela identidade da venda e
  // filtra por venda — se qualquer pacote casa com a busca, a venda
  // inteira entra (todos os pacotes). O DreStrip continua calculado a
  // partir das linhas individuais (filtered), não do agrupado.
  const allSales = useMemo(() => consolidateSales(orders, costs, costNames), [orders, costs, costNames]);
  const missingG3Count = useMemo(() => countMissingG3Sales(allSales, costs), [allSales, costs]);
  const negativeSaleCount = useMemo(() => countNegativeSales(allSales, costs), [allSales, costs]);
  const problemCount = useMemo(() => countProblemSales(allSales, costs), [allSales, costs]);
  const yearOptions = useMemo(
    () => [...new Set(orders.map((o) => String(o.sale_date ?? "").slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))].sort().reverse(),
    [orders],
  );
  const grouped = useMemo(
    () => allSales.filter((g) => saleMatchesFilters(g, { query: q, sku: skuFilter, channel, status, year, missingG3, negativeSale, withProblem, costs })),
    [allSales, q, skuFilter, channel, status, year, missingG3, negativeSale, withProblem, costs],
  );
  const filtered = useMemo(() => grouped.flatMap((g) => g.packages), [grouped]);
  useEffect(() => { setVisibleCount(100); }, [q, skuFilter, channel, status, year, missingG3, negativeSale, withProblem, fromD, toD]);
  const visibleSales = grouped.slice(0, visibleCount);
  // DRE do topo soma TUDO (normal + com problema): a separação do
  // painel não muda número nenhum.
  const dreOrders = useMemo(
    () => allSales.filter((g) => saleMatchesFilters(g, { query: q, sku: skuFilter, channel, status, year, missingG3, negativeSale, includeProblems: true, costs })).flatMap((g) => g.packages),
    [allSales, q, skuFilter, channel, status, year, missingG3, negativeSale, costs],
  );
  // Filtro de canal derivado dos pedidos presentes: só aparece
  // plataforma com dado cadastrado; manual/balcão/WhatsApp fora.
  const channelOptions = useMemo(() => presentChannelOptions(orders), [orders]);
  useEffect(() => {
    if (!loading && channel !== "all" && !channelOptions.some((c) => c.value === channel)) setChannel("all");
  }, [loading, channel, channelOptions]);
  const fdre = useMemo(() => (dreOrders.length === orders.length ? dre : computeDre(dreOrders, costs, adExpenses)), [dreOrders, orders, costs, adExpenses, dre]);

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
    if (!venda) { handledVenda.current = null; return; }
    if (loading || handledVenda.current === venda) return;
    handledVenda.current = venda;
    const all = consolidateSales(orders, costs, costNames);
    const sale = findSaleByDeepLink(all, venda);
    if (sale) {
      setOpen(sale);
    } else {
      toast.error(`Venda ${venda.split("|").pop() ?? venda} não encontrada no banco — sem venda registrada para abrir.`);
      void navigate({ search: {}, replace: true });
    }
  }, [venda, loading, orders, costs, costNames, navigate]);

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Pedidos</h1>
      <DreStrip dre={fdre} orders={dreOrders} />
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Buscar ID, SKU, cupom fiscal (NF-e) ou Pedido G3" value={q} onChange={(e) => setQ(e.target.value)} className="w-72" />
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos os canais</SelectItem>
            {channelOptions.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos status</SelectItem><SelectItem value="active">Ativos</SelectItem><SelectItem value="cancelled">Cancelados</SelectItem></SelectContent>
        </Select>
        <Select value={year} onValueChange={setYear}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos os anos</SelectItem>
            {yearOptions.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
        </Select>
        <Button size="sm" variant={missingG3 ? "default" : "outline"} onClick={() => setMissingG3((v) => !v)}>
          Sem Custo G3 ({missingG3Count})
        </Button>
        <Button size="sm" variant={negativeSale ? "default" : "outline"} onClick={() => setNegativeSale((v) => !v)}>
          VENDA NEGATIVA ({negativeSaleCount})
        </Button>
        {/* Botão sempre vermelho com o contador das que estão dentro.
            Venda com problema sai do painel normal e fica só aqui
            dentro (vermelha, com o motivo); corrigiu, volta ao painel
            normal sozinha porque o filtro recalcula. DRE soma tudo. */}
        <Button size="sm" variant="destructive" className={withProblem ? "ring-2 ring-destructive/50 ring-offset-1" : "opacity-90"} onClick={() => setWithProblem((v) => !v)} title={withProblem ? "Voltar ao painel normal (só vendas sem problema)" : "Entrar nas vendas com problema, uma por uma"}>
          COM PROBLEMA ({problemCount})
        </Button>
        {skuFilter && (
          <Button size="sm" variant="secondary" onClick={() => setSkuFilter("")} title="Limpar filtro de SKU">
            SKU {skuFilter} ✕
          </Button>
        )}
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
            <tr>{["CUPOM FISCAL (NF-e)", "PEDIDO", "ID DA VENDA", "DATA", "DIA DA SEMANA", "PLATAFORMA", "TIPO", "REGIÃO", "SKU", "LANCE TOTAL (m)", "VENDA BRUTA", "TARIFA PLATAFORMA", "CUPONS", "CUSTOS ENVIO", "ENVIO REVERSO", "OUTRAS TAXAS", "BÔNUS", "VENDA LÍQUIDA", "METRO G3", "TOTAL G3", "GORDURA", "ORIGEM DA VENDA", "PRODUTO", "CIDADE", "UF", "STATUS DO PEDIDO", "NF-e Devolução", "ESTORNO", "Estoque", "Recompra", "Qtd"].map((h) => <th key={h} className="whitespace-nowrap px-2 py-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {visibleSales.map((g) => {
              const o = g.representative;
              // União ML + Shopee: campo que a plataforma não traz fica
              // em branco (nunca R$ 0,00 inventado). Valor presente na
              // linha (ex.: cupom da planilha interna) sempre aparece.
              const money = (v: number, applies = true) => (applies && v !== 0 ? fmtBRL(v) : "");
              const isShopee = g.channel === "shopee";
              const problems = withProblem ? saleProblems(g.packages, costs) : [];
              return (
                <tr key={g.key} onClick={() => openSale(g)} className={`cursor-pointer border-t ${problems.length ? "bg-destructive/10 hover:bg-destructive/15" : "hover:bg-muted/60"}`}>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{formatInvoiceNumber(g.invoiceNumber, g.channel)}</td>
                  <td className="px-2 font-mono text-xs">{o.internal_order_id}</td>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{o.external_id}{g.packageCount > 1 && (
                    <span className="ml-1.5 rounded bg-accent px-1.5 py-0.5 font-sans text-[10px] text-accent-foreground">{g.packageCount} pacotes</span>)}
                    {problems.length > 0 && (
                      <span className="ml-1.5 rounded bg-destructive px-1.5 py-0.5 font-sans text-[10px] font-medium text-destructive-foreground" title={`Ajustar manualmente: ${problems.join(", ")}`}>{problems.join(" · ")}</span>)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{fmtDate(o.sale_date)}</td>
                  {/* Só o dia da semana, calculado da data — sem selo de fim de semana nem de feriado. */}
                  <td className="whitespace-nowrap px-2 py-1.5">{getWeekdayLabel(o.sale_date)}</td>
                  <td className="px-2">{channelLabel(o.channel) ?? ""}</td>
                  <td className="whitespace-nowrap px-2">{o.doc_type === "CNPJ" ? "B2B" : o.doc_type === "CPF" ? "B2C" : ""}</td>
                  <td className="px-2">{o.state}</td>
                  <td className="px-2 font-mono text-xs">{g.skuLabel}</td>
                  <td className="px-2 text-right">{g.totalMeters ? fmtNum(g.totalMeters) : ""}</td>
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
                  <td className={`max-w-36 truncate px-2 ${g.isCancelled ? "text-destructive" : ""}`} title={g.status}>{g.status}</td>
                  <td className="whitespace-nowrap px-2 font-mono text-xs">{formatInvoiceNumber(g.cancelInvoiceNumber, g.channel)}</td>
                  <td className="whitespace-nowrap px-2 text-right">{money(g.refunds)}</td>
                  <td className="px-2">{stockSourceLabel(o.stock_source, o.channel)}</td>
                  <td className="px-2">{o.is_repeat_customer ? "Sim" : ""}</td>
                  <td className="px-2 text-right">{g.quantity}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {grouped.length > visibleCount && (
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => setVisibleCount((v) => v + 100)}>
            Mostrar mais vendas
          </Button>
          <span className="text-sm text-muted-foreground">
            Mostrando {visibleCount} de {grouped.length} venda(s)
          </span>
        </div>
      )}
      <OrderDrawer order={open?.representative ?? null} packages={open?.packages} costs={costs} onClose={closeSale} onSaved={() => setQ("")} />
      {newOrderOpen && <NewManualOrder open initialOrderNumber={cadastrar} onOpenChange={(o) => { setNewOrderOpen(o); if (!o && cadastrar) void navigate({ search: (prev) => ({ ...prev, cadastrar: undefined }), replace: true }); }} onSaved={() => setQ("")} />}
    </div>
  );
}
