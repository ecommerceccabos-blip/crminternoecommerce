import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchAds, fetchCosts } from "@/lib/data";
import { CHANNEL_LABEL, currentMonth, fmtBRL } from "@/lib/finance";

export const Route = createFileRoute("/_authenticated/custos")({
  head: () => ({ meta: [{ title: "Custo G3 e ADS — Ccabos Gestão" }, { name: "description", content: "Custos por SKU e investimento em publicidade." }] }),
  component: Custos,
});

function Custos() {
  const qc = useQueryClient();
  const costs = useQuery({ queryKey: ["costs"], queryFn: fetchCosts });
  const ads = useQuery({ queryKey: ["ads", "all"], queryFn: () => fetchAds() });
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
    void 0;
    const unit_cost = Number(value.replace(",", "."));
    if (!isFinite(unit_cost) || unit_cost < 0) { toast.error("Custo inválido"); return; }
    const { error } = await supabase.from("sku_costs").upsert({ sku, description, unit_cost, updated_at: new Date().toISOString() });
    if (error) { toast.error("Erro ao salvar custo"); return; }
    toast.success(`Custo de ${sku} salvo`);
    qc.invalidateQueries({ queryKey: ["costs"] });
  }

  const [ad, setAd] = useState({ month: currentMonth(), channel: "mercadolivre", amount: "", description: "" });
  async function addAd() {
    const amount = Number(ad.amount.replace(",", "."));
    if (!amount) { toast.error("Informe o valor"); return; }
    const { error } = await supabase.from("ad_expenses").insert({ month: `${ad.month}-01`, channel: ad.channel, amount, description: ad.description });
    if (error) { toast.error("Erro ao salvar"); return; }
    setAd({ ...ad, amount: "", description: "" });
    qc.invalidateQueries({ queryKey: ["ads"] });
  }
  async function delAd(id: string) {
    await supabase.from("ad_expenses").delete().eq("id", id);
    qc.invalidateQueries({ queryKey: ["ads"] });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section className="space-y-3">
        <h1 className="text-lg font-semibold">Custo G3 (CMV) por SKU</h1>
        <p className="text-sm text-muted-foreground">Custo unitário da mercadoria. SKUs vendidos sem custo aparecem primeiro. Edite o valor e saia do campo para salvar.</p>
        <div className="flex flex-wrap gap-2">
          <Input placeholder="Filtrar SKU ou descrição" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-64" />
          <Input placeholder="Novo SKU" value={newSku.sku} onChange={(e) => setNewSku({ ...newSku, sku: e.target.value })} className="w-32" />
          <Input placeholder="Descrição" value={newSku.description} onChange={(e) => setNewSku({ ...newSku, description: e.target.value })} className="w-48" />
          <Input placeholder="Custo" value={newSku.unit_cost} onChange={(e) => setNewSku({ ...newSku, unit_cost: e.target.value })} className="w-24" />
          <Button size="sm" onClick={async () => { if (!newSku.sku) return; await saveCost(newSku.sku.trim(), newSku.description, newSku.unit_cost || "0"); setNewSku({ sku: "", description: "", unit_cost: "" }); }}>Adicionar</Button>
        </div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="tabular w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground"><tr><th className="p-2">SKU</th><th>Descrição</th><th className="w-36">Custo unitário (R$)</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.sku} className="border-t">
                <td className="p-2 font-mono text-xs">{r.sku}</td>
                <td className="max-w-md truncate" title={r.description}>{r.description}</td>
                <td className="py-1 pr-2">
                  <Input key={`${r.sku}-${r.unit_cost}`} defaultValue={r.unit_cost ?? ""} placeholder="sem custo"
                    className={`h-8 text-right ${r.unit_cost === null ? "border-destructive" : ""}`}
                    onBlur={(e) => e.target.value !== String(r.unit_cost ?? "") && saveCost(r.sku, r.description, e.target.value)} />
                </td>
              </tr>
            ))}</tbody>
          </table>
          {rows.length === 0 && <p className="p-3 text-sm text-muted-foreground">Nenhum SKU ainda. Importe vendas ou adicione manualmente.</p>}
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Investimento em Publicidade (ADS)</h2>
        <p className="text-sm text-muted-foreground">Lançado por mês e canal; descontado no Lucro Final do período.</p>
        <div className="grid grid-cols-2 gap-2 rounded-md border bg-card p-3">
          <Input type="month" value={ad.month} onChange={(e) => setAd({ ...ad, month: e.target.value })} />
          <Select value={ad.channel} onValueChange={(v) => setAd({ ...ad, channel: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(CHANNEL_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
          </Select>
          <Input placeholder="Valor (R$)" value={ad.amount} onChange={(e) => setAd({ ...ad, amount: e.target.value })} />
          <Input placeholder="Descrição" value={ad.description} onChange={(e) => setAd({ ...ad, description: e.target.value })} />
          <Button size="sm" className="col-span-2" onClick={addAd}>Lançar ADS</Button>
        </div>
        <table className="tabular w-full rounded-md border bg-card text-sm">
          <tbody>{(ads.data ?? []).map((a) => (
            <tr key={a.id} className="border-t"><td className="p-2">{a.month.slice(0, 7)}</td><td>{CHANNEL_LABEL[a.channel]}</td><td className="truncate">{a.description}</td>
              <td className="text-right">{fmtBRL(Number(a.amount))}</td><td className="w-10 text-right"><Button variant="ghost" size="sm" onClick={() => delAd(a.id)}>×</Button></td></tr>
          ))}</tbody>
        </table>
      </section>
    </div>
  );
}
