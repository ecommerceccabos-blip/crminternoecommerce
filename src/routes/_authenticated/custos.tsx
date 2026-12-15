import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchCosts } from "@/lib/data";
import { downloadCostSheet, readCostFile } from "@/lib/cost-sheet";
import { errorMessage } from "@/lib/error-message";

export const Route = createFileRoute("/_authenticated/custos")({
  head: () => ({ meta: [{ title: "Custo G3 — Ccabos Gestão" }, { name: "description", content: "Preço do metro (R$/m) por SKU: a base do cálculo do Custo G3 total (metro × LANCE)." }, { property: "og:title", content: "Custo G3 — Ccabos Gestão" }, { property: "og:description", content: "Preço do metro (R$/m) por SKU: a base do cálculo do Custo G3 total (metro × LANCE)." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: Custos,
});

function Custos() {
  const qc = useQueryClient();
  const costs = useQuery({ queryKey: ["costs"], queryFn: fetchCosts });
  const sold = useQuery({
    queryKey: ["sold-skus"],
    queryFn: async () => {
      const m = new Map<string, string>();
      for (let p = 0; ; p++) {
        const { data, error } = await supabase.from("orders").select("sku,title").neq("sku", "").range(p * 1000, p * 1000 + 999);
        if (error) throw error;
        for (const r of data) if (!m.has(r.sku)) m.set(r.sku, r.title);
        if (data.length < 1000) break;
      }
      return m;
    },
  });
  const [filter, setFilter] = useState("");
  const [newSku, setNewSku] = useState({ sku: "", description: "", unit_cost: "" });

  const rows = useMemo(() => {
    const saved = new Map((costs.data?.rows ?? []).map((r) => [r.sku, r]));
    const all = new Map<string, { sku: string; description: string; unit_cost: number | null }>();
    for (const [sku, title] of sold.data ?? []) all.set(sku, { sku, description: saved.get(sku)?.description || title, unit_cost: saved.get(sku)?.unit_cost ?? null });
    for (const r of saved.values()) if (!all.has(r.sku)) all.set(r.sku, { ...r, unit_cost: Number(r.unit_cost) });
    const f = filter.toLowerCase();
    return [...all.values()].filter((r) => !f || r.sku.toLowerCase().includes(f) || r.description.toLowerCase().includes(f))
      .sort((a, b) => (a.unit_cost === null ? -1 : 0) - (b.unit_cost === null ? -1 : 0) || a.sku.localeCompare(b.sku));
  }, [costs.data, sold.data, filter]);

  async function saveCost(sku: string, description: string, value: string) {
    if (value.trim() === "") return;
    const unit_cost = Number(value.replace(",", "."));
    if (!isFinite(unit_cost) || unit_cost < 0) { toast.error("Preço do metro inválido"); return; }
    const { error } = await supabase.from("sku_costs").upsert({ sku, description, unit_cost, updated_at: new Date().toISOString() });
    if (error) { toast.error("Erro ao salvar preço do metro"); return; }
    toast.success(`Preço do metro de ${sku} salvo`);
    qc.invalidateQueries({ queryKey: ["costs"] });
  }

  const [busy, setBusy] = useState(false);
  async function importSheet(file: File) {
    setBusy(true);
    try {
      const { items, skipped } = await readCostFile(file);
      if (!items.length) { toast.error("Nenhum preço do metro válido encontrado na planilha"); return; }
      const now = new Date().toISOString();
      for (let i = 0; i < items.length; i += 500) {
        const { error } = await supabase.from("sku_costs").upsert(items.slice(i, i + 500).map((r) => ({ ...r, updated_at: now })));
        if (error) throw error;
      }
      toast.success(`${items.length} preços do metro atualizados${skipped ? ` · ${skipped} linhas ignoradas` : ""}`);
      qc.invalidateQueries({ queryKey: ["costs"] });
    } catch (e) {
      toast.error(errorMessage(e, "Erro ao importar planilha"));
    } finally { setBusy(false); }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section className="space-y-3">
        <h1 className="text-lg font-semibold">Custo G3 — preço do metro por SKU</h1>
        <p className="text-sm text-muted-foreground">Aqui tu cadastra o valor REAL DO METRO de cada SKU (R$/m). É a base do cálculo: venda sem Custo G3 gravado desconta preço do metro × LANCE. Venda com Custo G3 gravado continua valendo o gravado. 2024 está blindado: mudar o preço aqui não altera 2024, que usa só o custo gravado em cada venda. SKUs vendidos sem preço aparecem primeiro. Edite o valor e saia do campo para salvar.</p>
        <div className="flex flex-wrap gap-2">
          <Input placeholder="Filtrar SKU ou descrição" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-64" />
          <Input placeholder="Novo SKU" value={newSku.sku} onChange={(e) => setNewSku({ ...newSku, sku: e.target.value })} className="w-32" />
          <Input placeholder="Descrição" value={newSku.description} onChange={(e) => setNewSku({ ...newSku, description: e.target.value })} className="w-48" />
          <Input placeholder="R$/m" value={newSku.unit_cost} onChange={(e) => setNewSku({ ...newSku, unit_cost: e.target.value })} className="w-24" />
          <Button size="sm" onClick={async () => { if (!newSku.sku) return; await saveCost(newSku.sku.trim(), newSku.description, newSku.unit_cost || "0"); setNewSku({ sku: "", description: "", unit_cost: "" }); }}>Adicionar</Button>
        </div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="tabular w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground"><tr><th className="p-2">SKU</th><th>Descrição</th><th className="w-44">Preço do metro (R$/m)</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.sku} className="border-t">
                <td className="p-2 font-mono text-xs">{r.sku}</td>
                <td className="max-w-md truncate" title={r.description}>{r.description}</td>
                <td className="py-1 pr-2">
                  <Input key={`${r.sku}-${r.unit_cost}`} defaultValue={r.unit_cost ?? ""} placeholder="sem preço do metro"
                    className={`h-8 text-right ${r.unit_cost === null ? "border-destructive" : ""}`}
                    onBlur={(e) => e.target.value !== String(r.unit_cost ?? "") && saveCost(r.sku, r.description, e.target.value)} />
                </td>
              </tr>
            ))}</tbody>
          </table>
          {rows.length === 0 && <p className="p-3 text-sm text-muted-foreground">Nenhum SKU ainda. Importe vendas ou adicione manualmente.</p>}
        </div>
      </section>
      <aside className="space-y-3 rounded-md border bg-card p-4">
        <h2 className="text-sm font-semibold">Atualizar de uma vez (planilha)</h2>
        <p className="text-xs text-muted-foreground">1. Baixe a planilha com todos os SKUs. 2. Preencha a coluna Preço do metro (R$/m). 3. Envie de volta — os preços são atualizados por SKU.</p>
        <Button size="sm" variant="secondary" className="w-full" onClick={() => downloadCostSheet(rows)}>Baixar planilha de preços do metro</Button>
        <label className="block">
          <span className="sr-only">Enviar planilha</span>
          <Input type="file" accept=".xlsx,.xls,.csv" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importSheet(f); e.target.value = ""; }} />
        </label>
        {busy && <p className="text-xs text-muted-foreground">Importando...</p>}
      </aside>
    </div>
  );
}
