import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ComponentProps, type FormEvent } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fetchCosts } from "@/lib/data";
import { docType, fmtBRL, TZ } from "@/lib/finance";
import { toUF } from "@/lib/parsers";

export const Route = createFileRoute("/_authenticated/venda-manual")({
  head: () => ({ meta: [{ title: "Venda Manual — Ccabos Gestão" }, { name: "description", content: "Lançamento de venda direta, WhatsApp ou balcão." }] }),
  component: VendaManual,
});

const today = () => new Date().toLocaleString("sv-SE", { timeZone: TZ }).slice(0, 16).replace(" ", "T");
const empty = () => ({ date: today(), origin: "WhatsApp", sku: "", title: "", qty: "1", price: "", shipping: "", fees: "", buyer: "", document: "", city: "", state: "", cep: "", notes: "" });

function VendaManual() {
  const qc = useQueryClient();
  const costs = useQuery({ queryKey: ["costs"], queryFn: fetchCosts });
  const [f, setF] = useState(empty);
  const set = (k: keyof ReturnType<typeof empty>) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const n = (s: string) => Number(s.replace(",", ".")) || 0;
  const total = n(f.qty) * n(f.price);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!total) { toast.error("Informe quantidade e preço"); return; }
    const id = `M${Date.now()}`;
    const document = f.document.replace(/\D/g, "");
    const { error } = await supabase.from("orders").insert({
      order_key: `manual|${id}|${f.sku}`, channel: "manual", external_id: id, sale_date: `${f.date}:00-03:00`,
      status: `Concluída (${f.origin})`, sku: f.sku.trim(), title: f.title, quantity: n(f.qty), gross: total,
      shipping_fees: n(f.shipping), other_fees: n(f.fees), buyer_name: f.buyer, document, doc_type: docType(document),
      city: f.city, state: toUF(f.state), cep: f.cep.replace(/\D/g, ""), notes: f.notes,
    });
    if (error) { toast.error("Erro ao salvar venda"); return; }
    toast.success(`Venda ${id} registrada`);
    qc.invalidateQueries({ queryKey: ["orders"] });
    setF(empty());
  }

  const F = ({ k, label, ...p }: { k: keyof ReturnType<typeof empty>; label: string } & ComponentProps<typeof Input>) => (
    <div className="space-y-1"><Label className="text-xs">{label}</Label><Input value={f[k]} onChange={set(k)} {...p} /></div>
  );

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-4">
      <h1 className="text-lg font-semibold">Venda Manual</h1>
      <div className="grid grid-cols-2 gap-3 rounded-md border bg-card p-4 sm:grid-cols-4">
        {F({ k: "date", label: "Data", type: "datetime-local", required: true })}
        {F({ k: "origin", label: "Origem (direta, WhatsApp, balcão)" })}
        {F({ k: "sku", label: "SKU", list: "skus", onBlur: () => { const c = costs.data?.rows.find((r) => r.sku === f.sku); if (c && !f.title) setF({ ...f, title: c.description }); } })}
        {F({ k: "title", label: "Produto", required: true })}
        {F({ k: "qty", label: "Quantidade", inputMode: "decimal", required: true })}
        {F({ k: "price", label: "Preço unitário (R$)", inputMode: "decimal", required: true })}
        {F({ k: "shipping", label: "Frete pago pela loja (R$)", inputMode: "decimal" })}
        {F({ k: "fees", label: "Outras taxas (R$)", inputMode: "decimal" })}
        {F({ k: "buyer", label: "Cliente" })}
        {F({ k: "document", label: "CPF / CNPJ" })}
        {F({ k: "city", label: "Cidade" })}
        {F({ k: "state", label: "UF", maxLength: 2 })}
        {F({ k: "cep", label: "CEP" })}
        <div className="col-span-2 space-y-1 sm:col-span-3"><Label className="text-xs">Observação</Label><Textarea rows={2} value={f.notes} onChange={set("notes")} /></div>
      </div>
      <datalist id="skus">{costs.data?.rows.map((r) => <option key={r.sku} value={r.sku}>{r.description}</option>)}</datalist>
      <div className="flex items-center gap-4">
        <Button type="submit">Registrar venda</Button>
        <span className="tabular text-sm">Total: <b>{fmtBRL(total)}</b>{costs.data?.map[f.sku] !== undefined && <> · Custo G3: {fmtBRL(n(f.qty) * (costs.data.map[f.sku] ?? 0))}</>}</span>
      </div>
    </form>
  );
}
