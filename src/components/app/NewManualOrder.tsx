import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { buildDateFromParts, toUF } from "@/lib/parsers";
import { docType, orderKeyWithVolume } from "@/lib/finance";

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

function parseDecimal(v: string): number | null {
  const s = v.trim().replace(/\s/g, "");
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

/** Data e hora de agora (America/Sao_Paulo) só para pré-preencher o
 *  formulário — nunca como fallback de data inválida. A hora já vem
 *  com a hora atual, não 00:00: é só conferir e salvar. */
function todayISO(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

function nowTime(): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}

const initialForm = () => ({
  date: todayISO(),
  time: nowTime(),
  buyer: "",
  document: "",
  sku: "",
  title: "",
  quantity: "1",
  meters: "",
  gross: "",
  g3: "",
  invoice: "",
  g3Order: "",
  city: "",
  state: "",
  notes: "",
});

export function NewManualOrder({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(initialForm);
  // Toda vez que o formulário abre, data e hora voltam para agora —
  // se o usuário deixou a tela aberta por horas, não fica a hora velha.
  useEffect(() => {
    if (open) {
      setForm(initialForm());
      setError("");
    }
  }, [open]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...patch }));
  const close = () => {
    setForm(initialForm());
    setError("");
    onOpenChange(false);
  };

  async function save() {
    setError("");
    const buyer = form.buyer.trim();
    const sku = form.sku.trim();
    const title = form.title.trim();
    if (!buyer) { const msg = "Informe o cliente."; setError(msg); toast.error(msg); return; }
    if (!sku) { const msg = "Informe o SKU."; setError(msg); toast.error(msg); return; }
    if (!title) { const msg = "Informe o produto."; setError(msg); toast.error(msg); return; }
    // Data montada matematicamente a partir de Dia/Mês/Ano/Hora — sem
    // fallback para a data do servidor: data inválida rejeita o pedido.
    const [y, mo, d] = form.date.split("-").map(Number);
    const built = buildDateFromParts(d, mo, y, form.time || undefined);
    if (!built.ok) { setError(built.error); toast.error(built.error); return; }
    const gross = parseMoney(form.gross);
    if (gross == null || Number.isNaN(gross) || gross <= 0) {
      const msg = "Informe a venda bruta maior que zero.";
      setError(msg); toast.error(msg); return;
    }
    const qty = Number(form.quantity.replace(",", "."));
    if (!Number.isFinite(qty) || qty < 1 || !Number.isInteger(qty)) {
      const msg = "Informe uma quantidade válida (1 ou mais).";
      setError(msg); toast.error(msg); return;
    }
    const meters = parseDecimal(form.meters);
    if (Number.isNaN(meters) || (meters ?? 0) < 0) {
      const msg = "LANCE inválido — informe um número maior ou igual a 0.";
      setError(msg); toast.error(msg); return;
    }
    const g3 = parseMoney(form.g3);
    if (Number.isNaN(g3) || (g3 ?? 0) < 0) {
      const msg = "Custo G3 inválido — informe um valor maior ou igual a 0.";
      setError(msg); toast.error(msg); return;
    }
    const document = form.document.replace(/\D/g, "");
    const stamp = built.iso.slice(0, 19).replace(/[-:T]/g, ""); // AAAAMMDDHHMMSS da data da venda
    let externalId = `MANUAL-${stamp}`;
    setSaving(true);
    // Sufixo aleatório curto só se o external_id já existir.
    const { data: clash } = await supabase.from("orders").select("id").eq("external_id", externalId).maybeSingle();
    if (clash) externalId = `${externalId}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const { error: insertError } = await supabase.from("orders").insert({
      channel: "manual",
      external_id: externalId,
      order_key: orderKeyWithVolume("manual", externalId, sku, 1),
      sale_date: built.iso,
      status: "Concluída",
      is_cancelled: false,
      sku,
      title,
      quantity: qty,
      total_meters: meters ?? 0,
      gross,
      g3_cost: g3,
      invoice_number: form.invoice.trim(),
      internal_order_id: form.g3Order.trim(),
      buyer_name: buyer,
      document,
      doc_type: docType(document),
      city: form.city.trim(),
      state: toUF(form.state),
      cep: "",
      notes: form.notes.trim(),
      platform_fees: 0,
      shipping_fees: 0,
      reverse_shipping: 0,
      other_fees: 0,
      discounts: 0,
      bonuses: 0,
      refunds: 0,
      is_ad_sale: false,
      is_repeat_customer: false,
      stock_source: "ccabos",
    });
    setSaving(false);
    if (insertError) {
      const msg = "Erro ao criar o pedido manual. Tente novamente.";
      setError(msg); toast.error(msg); return;
    }
    toast.success("Pedido manual criado");
    qc.invalidateQueries({ queryKey: ["orders"] });
    close();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Novo Pedido</DialogTitle>
          <DialogDescription>Venda avulsa de balcão ou WhatsApp, cadastrada direto pela interface — sem planilha.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="space-y-1">
            <label className="font-medium">Data *</label>
            <Input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Hora (automática)</label>
            <Input type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Cliente *</label>
            <Input value={form.buyer} onChange={(e) => set({ buyer: e.target.value })} placeholder="Nome do cliente" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Documento (CPF/CNPJ)</label>
            <Input value={form.document} onChange={(e) => set({ document: e.target.value })} placeholder="Só números" inputMode="numeric" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Quantidade</label>
            <Input type="number" min={1} step={1} value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label className="font-medium">SKU *</label>
            <Input value={form.sku} onChange={(e) => set({ sku: e.target.value })} placeholder="SKU do produto" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">LANCE (m)</label>
            <Input inputMode="decimal" value={form.meters} onChange={(e) => set({ meters: e.target.value })} placeholder="Metragem (opcional)" />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Produto / Título *</label>
            <Input value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="Nome do produto" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Venda Bruta (R$) *</label>
            <Input inputMode="decimal" value={form.gross} onChange={(e) => set({ gross: e.target.value })} placeholder="0,00" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Custo G3 (R$)</label>
            <Input inputMode="decimal" value={form.g3} onChange={(e) => set({ g3: e.target.value })} placeholder="vazio = custo por SKU" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">NF-e</label>
            <Input value={form.invoice} onChange={(e) => set({ invoice: e.target.value })} placeholder="Nº da NF-e (opcional)" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Nº Pedido G3</label>
            <Input value={form.g3Order} onChange={(e) => set({ g3Order: e.target.value })} placeholder="Pedido G3 (opcional)" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Cidade</label>
            <Input value={form.city} onChange={(e) => set({ city: e.target.value })} placeholder="Cidade (opcional)" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">UF</label>
            <Input value={form.state} onChange={(e) => set({ state: e.target.value })} placeholder="UF (opcional)" maxLength={2} />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Observação</label>
            <Textarea rows={3} value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Observação (opcional)" />
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Salvando…" : "Criar pedido"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
