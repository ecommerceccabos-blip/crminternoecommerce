import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { CHANNEL_LABEL, fmtBRL, fmtDate, lineCmv, lineMeterCost, lineProfit, type CostMap, type Order } from "@/lib/finance";

export function OrderDrawer({ order, costs, onClose }: { order: Order | null; costs: CostMap; onClose: () => void }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState("");
  useEffect(() => setNotes(order?.notes ?? ""), [order]);
  if (!order) return null;
  const net = Number(order.gross) - Number(order.refunds);
  const rows: [string, number, string?][] = [
    ["Receita bruta", Number(order.gross)],
    ["Cancelamentos / reembolsos", -Number(order.refunds)],
    ["Faturamento líquido", net, "b"],
    ["Comissões e taxas da plataforma", -Number(order.platform_fees)],
    ["Frete", -Number(order.shipping_fees)],
    ["Frete reverso", -Number(order.reverse_shipping)],
    ["Outras taxas / descontos do vendedor", -Number(order.other_fees)],
    ["Descontos", -Number(order.discounts)],
    ["Bonificações", Number(order.bonuses)],
    [order.g3_cost != null ? "Custo G3 (planilha interna)" : `Custo G3 (${order.quantity} × ${fmtBRL(costs[order.sku] ?? 0)})`, -lineCmv(order, costs)],
    ["Lucro da venda", lineProfit(order, costs), "b"],
  ];
  async function save() {
    if (!order) return;
    const { error } = await supabase.from("orders").update({ notes, updated_at: new Date().toISOString() }).eq("id", order.id);
    if (error) {
      toast.error("Erro ao salvar observação");
      return;
    }
    toast.success("Observação salva");
    qc.invalidateQueries({ queryKey: ["orders"] });
  }
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader><SheetTitle className="font-mono text-base">{CHANNEL_LABEL[order.channel]} · {order.external_id}</SheetTitle></SheetHeader>
        <div className="space-y-4 px-4 pb-6 text-sm">
          <dl className="grid grid-cols-[120px_1fr] gap-y-1">
            <dt className="text-muted-foreground">Data</dt><dd>{fmtDate(order.sale_date)}</dd>
            <dt className="text-muted-foreground">Status</dt><dd className={order.is_cancelled ? "text-destructive" : ""}>{order.status}</dd>
            <dt className="text-muted-foreground">Produto</dt><dd>{order.title}</dd>
            <dt className="text-muted-foreground">SKU</dt><dd className="font-mono">{order.sku || "—"}</dd>
            <dt className="text-muted-foreground">Cliente</dt><dd>{order.buyer_name || "—"}</dd>
            <dt className="text-muted-foreground">{order.doc_type || "Documento"}</dt><dd className="font-mono">{order.document || "—"}</dd>
            <dt className="text-muted-foreground">Local</dt><dd>{[order.city, order.state, order.cep].filter(Boolean).join(" · ") || "—"}</dd>
            <dt className="text-muted-foreground">Publicidade</dt><dd>{order.is_ad_sale ? "Sim" : "Não"}</dd>
            <dt className="text-muted-foreground">NF-e saída</dt><dd className="font-mono">{order.invoice_number || "—"}</dd>
            <dt className="text-muted-foreground">NF-e devolução</dt><dd className="font-mono">{order.cancel_invoice_number || "—"}</dd>
            <dt className="text-muted-foreground">Pedido G3</dt><dd className="font-mono">{order.internal_order_id || "—"}</dd>
            <dt className="text-muted-foreground">LANCE</dt><dd>{Number(order.total_meters) ? `${Number(order.total_meters)} m` : "—"}</dd>
            <dt className="text-muted-foreground">METRO G3</dt><dd>{lineMeterCost(order) != null ? fmtBRL(lineMeterCost(order) ?? 0) : "—"}</dd>
            <dt className="text-muted-foreground">Estoque</dt><dd>{order.stock_source === "full" ? "Full" : "Ccabos"}</dd>
            <dt className="text-muted-foreground">Cliente</dt><dd>{order.is_repeat_customer ? "Recompra" : "1º pedido"}</dd>
            {order.purpose && <><dt className="text-muted-foreground">Finalidade</dt><dd>{order.purpose}</dd></>}
          </dl>
          <table className="tabular w-full">
            <tbody>{rows.map(([l, v, b]) => (
              <tr key={l} className={`border-t ${b ? "font-semibold" : ""}`}><td className="py-1.5">{l}</td>
                <td className={`text-right ${v < 0 ? "text-destructive" : ""}`}>{fmtBRL(v)}</td></tr>
            ))}</tbody>
          </table>
          <div className="space-y-2">
            <label className="text-sm font-medium">Observação</label>
            <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Motivo de cancelamento, nota fiscal, pedido interno…" />
            <Button size="sm" onClick={save}>Salvar observação</Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
