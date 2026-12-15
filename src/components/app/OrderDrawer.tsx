import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { channelLabel, fmtBRL, fmtDate, lineCmv, lineMeterCost, lineProfit, sortPackages, type CostMap, type Order } from "@/lib/finance";
import { loadPendencias, pendenciaFromOrder, persistPendencias } from "@/lib/pendencias";
import { lockedYearOf, lockedYearReason } from "@/lib/locked-years";

/**
 * Valores em reais no formato brasileiro: "123,45", "1.234,56" ou "123.45".
 * Retorna null quando vazio, NaN quando inválido.
 */
function parseMoney(v: string): number | null {
  const s = v.trim().replace(/[R$\s]/g, "");
  if (!s) return null;
  const norm = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}

/** Metragem (LANCE): aceita vírgula decimal. Vazio vira null (= 0 ao salvar), inválido vira NaN. */
function parseMeters(v: string): number | null {
  const s = v.trim().replace(/\s/g, "");
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

const fmtMoneyInput = (n: number | null): string => (n == null ? "" : n.toFixed(2).replace(".", ","));

type PkgEdit = { meters: string; g3: string };

export function OrderDrawer({ order, packages: packagesProp, costs, onClose }: { order: Order | null; packages?: Order[]; costs: CostMap; onClose: () => void }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState("");
  // Campos da venda (pedido representativo).
  const [g3Order, setG3Order] = useState("");
  const [invoice, setInvoice] = useState("");
  // Campos por pacote, por id do pacote: LANCE e Custo G3 de cada volume.
  const [pkgEdits, setPkgEdits] = useState<Record<string, PkgEdit>>({});
  // Pendência desta venda: caixa + o que precisa resolver. Salva em
  // localStorage junto com "Salvar alterações" e aparece na aba Pendências.
  const [isPendencia, setIsPendencia] = useState(false);
  const [pendenciaNote, setPendenciaNote] = useState("");
  useEffect(() => {
    setNotes(order?.notes ?? "");
    setG3Order(order?.internal_order_id ?? "");
    setInvoice(order?.invoice_number ?? "");
    const prev = order ? loadPendencias()[order.order_key] : undefined;
    setIsPendencia(Boolean(prev && !prev.resolved));
    setPendenciaNote(prev?.note ?? "");
    const pkgs = sortPackages(packagesProp?.length ? packagesProp : order ? [order] : []);
    const next: Record<string, PkgEdit> = {};
    for (const p of pkgs) {
      next[p.id] = {
        meters: Number(p.total_meters) ? String(Number(p.total_meters)).replace(".", ",") : "",
        g3: fmtMoneyInput(p.g3_cost ?? null),
      };
    }
    setPkgEdits(next);
  }, [order, packagesProp]);
  if (!order) return null;
  // Pacotes da venda, na ordem de importação (vol1, vol2, …). Sem a prop,
  // cai para a venda de pacote único (o próprio pedido representativo).
  const packages = sortPackages(packagesProp?.length ? packagesProp : [order]);
  // Ano blindado (2024): venda somente leitura — LANCE, Custo G3,
  // Pedido G3, NF-e e observação não salvam. Pendência (localStorage)
  // continua liberada.
  const lockedYear = lockedYearOf(order.sale_date) ?? packages.map((x) => lockedYearOf(x.sale_date)).find((y) => y != null) ?? null;
  const locked = lockedYear != null;
  // Pacotes com as edições aplicadas, para o resultado financeiro recalcular
  // na tela enquanto o usuário digita (o valor salvo só muda ao clicar em
  // "Salvar alterações").
  const effective = packages.map((p) => {
    if (locked) return p;
    const e = pkgEdits[p.id];
    if (!e) return p;
    const m = parseMeters(e.meters);
    const g = parseMoney(e.g3);
    return {
      ...p,
      total_meters: m == null || Number.isNaN(m) ? Number(p.total_meters) || 0 : m,
      g3_cost: g == null ? null : Number.isNaN(g) ? (p.g3_cost ?? null) : g,
    };
  });
  const sum = (f: (o: Order) => number) => effective.reduce((s, o) => s + f(o), 0);
  const net = sum((o) => Number(o.gross)) - sum((o) => Number(o.refunds));
  // Resultado financeiro unificado: somas de todos os pacotes. Taxas de
  // nível de pedido da Shopee já vêm só no primeiro pacote, então a soma
  // não duplica nada.
  const rows: [string, number, string?][] = [
    ["Receita bruta", sum((o) => Number(o.gross))],
    ["Cancelamentos / reembolsos", -sum((o) => Number(o.refunds))],
    ["Faturamento líquido", net, "b"],
    ["Comissões e taxas da plataforma", -sum((o) => Number(o.platform_fees))],
    ["Frete", -sum((o) => Number(o.shipping_fees))],
    ["Frete reverso", -sum((o) => Number(o.reverse_shipping))],
    ["Outras taxas / descontos do vendedor", -sum((o) => Number(o.other_fees))],
    ["Descontos", -sum((o) => Number(o.discounts ?? 0))],
    ["Bonificações", sum((o) => Number(o.bonuses))],
    ["Custo G3 total (soma dos pacotes)", -sum((o) => lineCmv(o, costs))],
    ["Lucro da venda", sum((o) => lineProfit(o, costs)), "b"],
  ];
  const setPkgEdit = (id: string, patch: Partial<PkgEdit>) =>
    setPkgEdits((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { meters: "", g3: "" }), ...patch } }));
  async function save() {
    if (!order) return;
    if (locked) {
      const prevPend = loadPendencias()[order.order_key];
      const pendChanged = isPendencia !== Boolean(prevPend && !prevPend.resolved) ||
        (isPendencia && pendenciaNote.trim() !== (prevPend?.note ?? ""));
      if (pendChanged) {
        const map = loadPendencias();
        if (isPendencia) {
          map[order.order_key] = pendenciaFromOrder(order, packages.length, pendenciaNote, prevPend ? { ...prevPend, resolved: false } : undefined);
        } else {
          delete map[order.order_key];
        }
        persistPendencias(map);
        toast.success("Pendência salva — venda de ano blindado não foi alterada");
      } else {
        toast.error(lockedYearReason(lockedYear!));
      }
      return;
    }
    // Validação: LANCE e Custo G3 por pacote, números >= 0. Custo G3 vazio
    // é válido e vira null (volta a usar o custo por SKU).
    for (let i = 0; i < packages.length; i++) {
      const p = packages[i]!;
      const e = pkgEdits[p.id];
      if (!e) continue;
      const m = parseMeters(e.meters);
      if (Number.isNaN(m) || (m ?? 0) < 0) {
        toast.error(`LANCE inválido no Pacote ${i + 1} — informe um número maior ou igual a 0`);
        return;
      }
      const g = parseMoney(e.g3);
      if (Number.isNaN(g) || (g ?? 0) < 0) {
        toast.error(`Custo G3 inválido no Pacote ${i + 1} — informe um valor maior ou igual a 0`);
        return;
      }
    }
    const now = new Date().toISOString();
    // Junta as alterações por id (o representativo também é um pacote):
    // só entram pacotes/campos que realmente mudaram.
    const patches = new Map<string, Record<string, unknown>>();
    const repChanged =
      notes !== (order.notes ?? "") ||
      g3Order.trim() !== (order.internal_order_id ?? "") ||
      invoice.trim() !== (order.invoice_number ?? "");
    if (repChanged) {
      patches.set(order.id, { notes, internal_order_id: g3Order.trim(), invoice_number: invoice.trim(), updated_at: now });
    }
    for (const p of packages) {
      const e = pkgEdits[p.id];
      if (!e) continue;
      const m = parseMeters(e.meters);
      const meters = m == null ? 0 : m;
      const g = parseMoney(e.g3);
      const g3 = g == null ? null : g;
      if (meters !== (Number(p.total_meters) || 0) || g3 !== (p.g3_cost ?? null)) {
        patches.set(p.id, { ...(patches.get(p.id) ?? {}), total_meters: meters, g3_cost: g3, updated_at: now });
      }
    }
    // Pendência: salva (ou remove) junto com as demais alterações.
    const prevPend = loadPendencias()[order.order_key];
    const pendChanged = isPendencia !== Boolean(prevPend && !prevPend.resolved) ||
      (isPendencia && pendenciaNote.trim() !== (prevPend?.note ?? ""));
    if (pendChanged) {
      const map = loadPendencias();
      if (isPendencia) {
        map[order.order_key] = pendenciaFromOrder(order, packages.length, pendenciaNote, prevPend ? { ...prevPend, resolved: false } : undefined);
      } else {
        delete map[order.order_key];
      }
      persistPendencias(map);
    }
    if (patches.size === 0 && !pendChanged) {
      toast("Nenhuma alteração para salvar");
      return;
    }
    for (const [id, patch] of patches) {
      const { error } = await supabase.from("orders").update(patch).eq("id", id);
      if (error) {
        toast.error("Erro ao salvar alterações");
        return;
      }
    }
    toast.success(isPendencia ? "Alterações salvas — venda marcada como pendência" : "Alterações salvas");
    qc.invalidateQueries({ queryKey: ["orders"] });
  }
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader><SheetTitle className="font-mono text-base">{channelLabel(order.channel) ? `${channelLabel(order.channel)} · ` : ""}{order.external_id}{packages.length > 1 ? ` · ${packages.length} pacotes` : ""}</SheetTitle></SheetHeader>
        <div className="space-y-4 px-4 pb-6 text-sm">
          {locked && (
            <div className="rounded-md border border-amber-500/50 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <strong>{lockedYear} blindado</strong> — ano fechado, somente leitura. Preços, custos e dados desta venda não podem ser alterados. A pendência abaixo continua liberada.
            </div>
          )}
          <dl className="grid grid-cols-[120px_1fr] gap-y-1">
            <dt className="text-muted-foreground">Data</dt><dd>{fmtDate(order.sale_date)}</dd>
            <dt className="text-muted-foreground">Status</dt><dd className={order.is_cancelled ? "text-destructive" : ""}>{order.status}</dd>
            <dt className="text-muted-foreground">Produto</dt><dd>{order.title}</dd>
            <dt className="text-muted-foreground">SKU</dt><dd className="font-mono">{order.sku || "—"}</dd>
            <dt className="text-muted-foreground">Cliente</dt><dd>{order.buyer_name || "—"}</dd>
            <dt className="text-muted-foreground">{order.doc_type || "Documento"}</dt><dd className="font-mono">{order.document || "—"}</dd>
            <dt className="text-muted-foreground">Local</dt><dd>{[order.city, order.state, order.cep].filter(Boolean).join(" · ") || "—"}</dd>
            <dt className="text-muted-foreground">Publicidade</dt><dd>{order.is_ad_sale ? "Sim" : "Não"}</dd>
            <dt className="text-muted-foreground">NF-e saída</dt><dd><Input value={invoice} disabled={locked} onChange={(e) => setInvoice(e.target.value)} placeholder="Nº da NF-e" className="h-8" /></dd>
            <dt className="text-muted-foreground">NF-e devolução</dt><dd className="font-mono">{order.cancel_invoice_number || "—"}</dd>
            <dt className="text-muted-foreground">Pedido G3</dt><dd><Input value={g3Order} disabled={locked} onChange={(e) => setG3Order(e.target.value)} placeholder="Nº Pedido G3" className="h-8" /></dd>
            <dt className="text-muted-foreground">METRO G3</dt><dd>{lineMeterCost(effective[0]!) != null ? fmtBRL(lineMeterCost(effective[0]!) ?? 0) : "—"}</dd>
            <dt className="text-muted-foreground">Estoque</dt><dd>{order.stock_source === "full" ? "Full" : "Ccabos"}</dd>
            <dt className="text-muted-foreground">Cliente</dt><dd>{order.is_repeat_customer ? "Recompra" : "1º pedido"}</dd>
            {order.purpose && <><dt className="text-muted-foreground">Finalidade</dt><dd>{order.purpose}</dd></>}
          </dl>
          <div className="space-y-2">
            <h3 className="font-medium">Pacotes ({packages.length})</h3>
            {packages.map((p, i) => {
              const eff = effective[i]!;
              return (
                <div key={p.id} className="space-y-2 rounded-md border p-3">
                  <div className="font-medium">Pacote {i + 1}</div>
                  <dl className="grid grid-cols-[110px_1fr] gap-y-1">
                    <dt className="text-muted-foreground">SKU</dt><dd className="font-mono">{p.sku || "—"}</dd>
                    <dt className="text-muted-foreground">Produto</dt><dd>{p.title || "—"}</dd>
                    <dt className="text-muted-foreground">Quantidade</dt><dd>{Number(p.quantity)}</dd>
                    <dt className="text-muted-foreground">Custo G3 efetivo</dt><dd>{fmtBRL(lineCmv(eff, costs))}</dd>
                  </dl>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">LANCE (m)</label>
                      <Input inputMode="decimal" disabled={locked} value={pkgEdits[p.id]?.meters ?? ""} onChange={(e) => setPkgEdit(p.id, { meters: e.target.value })} placeholder="0" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">Custo G3 (R$)</label>
                      <Input inputMode="decimal" disabled={locked} value={pkgEdits[p.id]?.g3 ?? ""} onChange={(e) => setPkgEdit(p.id, { g3: e.target.value })} placeholder={locked ? "custo gravado na venda" : "vazio = custo por SKU"} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <table className="tabular w-full">
            <tbody>{rows.map(([l, v, b]) => (
              <tr key={l} className={`border-t ${b ? "font-semibold" : ""}`}><td className="py-1.5">{l}</td>
                <td className={`text-right ${v < 0 ? "text-destructive" : ""}`}>{fmtBRL(v)}</td></tr>
            ))}</tbody>
          </table>
          <div className="space-y-2 rounded-md border p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={isPendencia} onChange={(e) => setIsPendencia(e.target.checked)} />
              Marcar como pendência
            </label>
            {isPendencia && (
              <Textarea rows={3} value={pendenciaNote} onChange={(e) => setPendenciaNote(e.target.value)}
                placeholder="O que precisa resolver nesta venda? Ex.: conferir o Total G3, pedir a NF-e, confirmar o cancelamento…" />
            )}
            <p className="text-xs text-muted-foreground">Marcada, a venda aparece na aba Pendências. Salva junto com “Salvar alterações”, neste navegador.</p>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">Observação</label>
            <Textarea rows={4} value={notes} disabled={locked} onChange={(e) => setNotes(e.target.value)} placeholder="Motivo de cancelamento, nota fiscal, pedido interno…" />
            <Button size="sm" onClick={save}>Salvar alterações</Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
