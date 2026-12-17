import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchCosts } from "@/lib/data";
import { downloadCostSheet, parseCostNumber, readCostFile } from "@/lib/cost-sheet";
import { canonicalSku, DESOVA_ALIASES, isDesovaSku, mergeSkuCostRows, skuCostWrite, type SkuCostDisplayRow } from "@/lib/sku-costs";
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
    const all = mergeSkuCostRows(costs.data?.rows ?? [], sold.data ?? new Map());
    const f = filter.toLowerCase();
    return all.filter((r) => !f || r.sku.toLowerCase().includes(f) || r.description.toLowerCase().includes(f) || r.soldTitle.toLowerCase().includes(f) || (r.sku === "Desova" && DESOVA_ALIASES.join(" ").toLowerCase().includes(f)));
  }, [costs.data, sold.data, filter]);
  const savedCount = costs.data?.rows.length ?? 0;

  /** Grava título/preço do SKU; sem título e sem preço apaga a linha. */
  async function writeSku(sku: string, description: string, unitCost: number | null, okMessage: string) {
    const write = skuCostWrite(sku, description, unitCost);
    const { error } = write.action === "delete"
      ? await supabase.from("sku_costs").delete().eq("sku", sku)
      : await supabase.from("sku_costs").upsert({ ...write.row, updated_at: new Date().toISOString() });
    if (error) { toast.error(errorMessage(error, "Erro ao salvar SKU")); return false; }
    toast.success(okMessage);
    qc.invalidateQueries({ queryKey: ["costs"] });
    return true;
  }

  /** Só grava no OK: digitar/colar é rascunho local, nada sai da tela antes. */
  async function saveRow(row: SkuCostDisplayRow, description: string, priceText: string) {
    let unit_cost: number | null = null;
    if (priceText.trim() !== "") {
      unit_cost = parseCostNumber(priceText);
      if (unit_cost === null || unit_cost < 0) { toast.error("Preço do metro inválido"); return false; }
    }
    return writeSku(row.sku, description, unit_cost, `SKU ${row.sku} salvo`);
  }

  const [clearAllText, setClearAllText] = useState("");
  const [clearingAll, setClearingAll] = useState(false);
  async function clearAllSkus() {
    if (clearAllText.trim().toUpperCase() !== "LIMPAR" || clearingAll) return;
    setClearingAll(true);
    try {
      const { error } = await supabase.from("sku_costs").delete().neq("sku", "");
      if (error) throw error;
      toast.success("Todos os preços e títulos de SKU foram limpos");
      setClearAllText("");
      qc.invalidateQueries({ queryKey: ["costs"] });
    } catch (e) {
      toast.error(errorMessage(e, "Erro ao limpar os SKUs"));
    } finally { setClearingAll(false); }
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
        <p className="text-sm text-muted-foreground">Aqui tu cadastra o TÍTULO do cabo e o valor REAL DO METRO de cada SKU (R$/m). É a base do cálculo: venda sem Custo G3 gravado desconta preço do metro × LANCE. Venda com Custo G3 gravado continua valendo o gravado. 2024 e 2025 estão blindados: mudar título ou preço aqui não altera os números fechados, que usam só o custo gravado em cada venda. SKUs vendidos sem preço aparecem primeiro. Clique em Editar, cole ou corrija o título e o valor sem pressa, e só aperte OK para gravar.</p>
        <div className="flex flex-wrap gap-2">
          <Input placeholder="Filtrar SKU ou título" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-64" />
          <Input placeholder="Novo SKU" value={newSku.sku} onChange={(e) => setNewSku({ ...newSku, sku: e.target.value })} className="w-32" />
          <Input placeholder="Título do cabo" value={newSku.description} onChange={(e) => setNewSku({ ...newSku, description: e.target.value })} className="w-48" />
          <Input placeholder="R$/m" value={newSku.unit_cost} onChange={(e) => setNewSku({ ...newSku, unit_cost: e.target.value })} className="w-24" />
          <Button size="sm" onClick={async () => { const sku = canonicalSku(newSku.sku.trim()); if (!sku) return; const price = newSku.unit_cost.trim() ? parseCostNumber(newSku.unit_cost) : null; if (newSku.unit_cost.trim() && (price === null || (price <= 0 && !isDesovaSku(sku)))) { toast.error("Preço do metro inválido"); return; } if (await writeSku(sku, newSku.description, price, `SKU ${sku} salvo`)) setNewSku({ sku: "", description: "", unit_cost: "" }); }}>Adicionar</Button>
        </div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="tabular w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground"><tr><th className="p-2">SKU</th><th>Título do cabo (editável)</th><th className="w-44">Preço do metro (R$/m)</th><th className="w-40"></th></tr></thead>
            <tbody>{rows.map((r) => <SkuRow key={r.sku} row={r} onSave={saveRow} />)}</tbody>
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
        <div className="space-y-2 border-t pt-3">
          <h2 className="text-sm font-semibold">Limpar todos os SKUs</h2>
          <p className="text-xs text-muted-foreground">Apaga preço e título de todos os {savedCount} SKUs cadastrados, para recadastrar do zero. Não mexe em nenhuma venda: 2024/2025 blindados não mudam, e venda de ano aberto sem Custo G3 gravado volta para o aviso "sem Custo G3" até cadastrar o preço de novo. Digite LIMPAR para confirmar.</p>
          <Input placeholder="Digite LIMPAR" value={clearAllText} onChange={(e) => setClearAllText(e.target.value)} />
          <Button size="sm" variant="destructive" className="w-full" disabled={clearAllText.trim().toUpperCase() !== "LIMPAR" || clearingAll || savedCount === 0} onClick={() => void clearAllSkus()}>
            {clearingAll ? "Limpando..." : "Limpar todos os preços e títulos"}
          </Button>
        </div>
      </aside>
    </div>
  );
}

function SkuRow({ row, onSave }: { row: SkuCostDisplayRow; onSave: (row: SkuCostDisplayRow, description: string, priceText: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState(!row.hasSaved && !row.locked);
  const [description, setDescription] = useState(row.description);
  const [price, setPrice] = useState(row.unit_cost == null ? "" : String(row.unit_cost));
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  return (
    <tr className="border-t">
      <td className="p-2 font-mono text-xs">{row.sku}</td>
      <td className="py-1 pr-2">
        <Input ref={titleRef} value={description} disabled={!editing}
          placeholder={row.soldTitle ? `sem título — vendido como: ${row.soldTitle}` : "sem título"}
          title={row.soldTitle || undefined} className="h-8"
          onChange={(e) => setDescription(e.target.value)} />
      </td>
      <td className="py-1 pr-2">
        <Input value={price} disabled={!editing} placeholder="sem preço do metro"
          className={`h-8 text-right ${price.trim() === "" ? "border-destructive" : ""}`}
          onChange={(e) => setPrice(e.target.value)} />
      </td>
      <td className="py-1 pr-2">
        {row.locked ? (
          <span className="text-xs text-muted-foreground">Cadastrado</span>
        ) : (
          <div className="flex gap-1">
            <Button size="sm" className="h-8" disabled={!editing || saving} onClick={async () => { setSaving(true); try { if (await onSave(row, description, price)) setEditing(false); } finally { setSaving(false); } }}>{saving ? "..." : "OK"}</Button>
            <Button size="sm" variant="outline" className="h-8" disabled={saving} onClick={() => { setEditing(true); requestAnimationFrame(() => titleRef.current?.focus()); }}>Editar</Button>
          </div>
        )}
      </td>
    </tr>
  );
}
