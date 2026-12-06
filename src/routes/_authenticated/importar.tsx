import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { parseMercadoLivre, parseShopee, planSync, type SyncPlan } from "@/lib/parsers";
import { parseInternal, planInternal, type Existing } from "@/lib/internal-sheet";

export const Route = createFileRoute("/_authenticated/importar")({
  head: () => ({ meta: [{ title: "Importar planilhas — Ccabos Gestão" }, { name: "description", content: "Importação de vendas Mercado Livre e Shopee." }, { property: "og:title", content: "Importar planilhas — Ccabos Gestão" }, { property: "og:description", content: "Importação de vendas Mercado Livre e Shopee." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: Importar,
});

type Result = SyncPlan & { file: string; total: number };

function Importar() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  async function handle(file: File, kind: "ml" | "shopee") {
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const rows = kind === "ml" ? parseMercadoLivre(buf) : parseShopee(buf);
      if (!rows.length) throw new Error("Nenhuma venda encontrada. Confira se a planilha é do canal correto.");
      const keys = [...new Set(rows.map((r) => r.order_key))];
      const existing = new Map<string, { is_cancelled: boolean; status: string; gross: number; refunds: number }>();
      for (let i = 0; i < keys.length; i += 200) {
        const { data, error } = await supabase.from("orders").select("order_key,is_cancelled,status,gross,refunds").in("order_key", keys.slice(i, i + 200));
        if (error) throw error;
        for (const d of data) existing.set(d.order_key, d);
      }
      const plan = planSync(rows, existing);
      for (let i = 0; i < plan.toWrite.length; i += 500) {
        const chunk = plan.toWrite.slice(i, i + 500).map((r) => ({ ...r, updated_at: new Date().toISOString() }));
        const { error } = await supabase.from("orders").upsert(chunk, { onConflict: "order_key" });
        if (error) throw error;
      }
      await supabase.rpc("recompute_repeat_customers");
      setResults((r) => [{ ...plan, file: file.name, total: rows.length }, ...r]);
      toast.success(`${file.name}: ${plan.created} novas, ${plan.cancelled} cancelamentos`);
      qc.invalidateQueries({ queryKey: ["orders"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao importar");
    } finally {
      setBusy(false);
    }
  }

  async function handleInternal(file: File) {
    setBusy(true);
    try {
      const rows = parseInternal(await file.arrayBuffer());
      if (!rows.length) throw new Error("Nenhuma linha encontrada. A planilha precisa ter a coluna N.º de venda (ou VENDA) e METRAGEM, N° Pedido G3 ou SKU.");
      const ids = [...new Set(rows.map((r) => r.external_id))];
      const existing: Existing[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("orders").select("order_key,external_id,sku,channel,is_cancelled,status,refunds,gross").in("external_id", ids.slice(i, i + 200));
        if (error) throw error;
        existing.push(...data);
      }
      const plan = planInternal(rows, existing);
      const now = new Date().toISOString();
      for (const list of [plan.updates, plan.inserts as Record<string, unknown>[]]) {
        for (let i = 0; i < list.length; i += 500) {
          const chunk = list.slice(i, i + 500).map((r) => ({ ...r, updated_at: now })) as never[];
          const { error } = await supabase.from("orders").upsert(chunk, { onConflict: "order_key" });
          if (error) throw error;
        }
      }
      await supabase.rpc("recompute_repeat_customers");
      setResults((r) => [{ toWrite: [], file: file.name, total: rows.length, created: plan.inserts.length, cancelled: plan.cancelled, updated: plan.updates.length, skipped: rows.length - plan.inserts.length - plan.updates.length }, ...r]);
      toast.success(`${file.name}: ${plan.updates.length} complementadas, ${plan.inserts.length} novas`);
      qc.invalidateQueries({ queryKey: ["orders"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao importar");
    } finally {
      setBusy(false);
    }
  }

  const Picker = ({ kind, label, hint }: { kind: "ml" | "shopee"; label: string; hint: string }) => (
    <div className="rounded-md border bg-card p-4">
      <h2 className="font-medium">{label}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{hint}</p>
      <input type="file" accept=".xlsx,.xls" disabled={busy} className="text-sm"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) handle(f, kind); e.target.value = ""; }} />
    </div>
  );

  return (
    <div className="max-w-4xl space-y-4">
      <h1 className="text-lg font-semibold">Importar planilhas</h1>
      <p className="text-sm text-muted-foreground">
        Vendas já existentes (mesmo ID + SKU) não são duplicadas. Se uma venda passou para cancelada, reembolsada ou devolvida, o status e os estornos são atualizados. Uma planilha antiga nunca desfaz um cancelamento.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {Picker({ kind: "ml", label: "Mercado Livre", hint: "Relatório de Vendas (.xlsx), aba 'Vendas BR', cabeçalho na linha 6." })}
        {Picker({ kind: "shopee", label: "Shopee", hint: "Exportação de pedidos (.xlsx), aba 'orders', cabeçalho na linha 1." })}
      </div>
      <div className="rounded-md border bg-card p-4">
        <h2 className="font-medium">Planilha interna Ccabos (complemento e histórico)</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Cruza pela coluna VENDA + SKU. Venda já importada: recebe NF-e, NF-e de devolução, Pedido G3, metragem, Total G3, estoque (Full/Ccabos) e recompra, e é cancelada se houver devolução. Venda que não existe no sistema é criada com os valores da planilha. Sem coluna de Full, o estoque fica como Ccabos.
        </p>
        <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} className="text-sm"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleInternal(f); e.target.value = ""; }} />
      </div>
      {busy && <p className="text-sm">Processando…</p>}
      {results.length > 0 && (
        <table className="tabular w-full rounded-md border bg-card text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground"><tr><th className="p-2">Arquivo</th><th>Linhas</th><th>Novas</th><th>Novos cancelamentos</th><th>Atualizadas / complementadas</th><th>Ignoradas (duplicadas)</th></tr></thead>
          <tbody>{results.map((r, i) => (
            <tr key={i} className="border-t"><td className="p-2">{r.file}</td><td>{r.total}</td><td>{r.created}</td><td className="text-destructive">{r.cancelled}</td><td>{r.updated}</td><td>{r.skipped}</td></tr>
          ))}</tbody>
        </table>
      )}
      <Button variant="outline" size="sm" onClick={() => setResults([])} disabled={!results.length}>Limpar resumo</Button>
    </div>
  );
}
