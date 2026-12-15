import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { buildDateFromParts, toUF } from "@/lib/parsers";
import { buildManualOrderRows } from "@/lib/manual-order";
import { lockedDateReason } from "@/lib/locked-years";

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
  // Só o número do pedido é obrigatório: o pré-cadastro serve para
  // registrar a venda (e os pacotes, se houver) e completar depois com
  // a planilha da plataforma. Todo o resto é opcional.
  orderNumber: "",
  platform: "mercadolivre",
  packages: "1",
  buyer: "",
  document: "",
  title: "",
  gross: "",
  invoice: "",
  g3Order: "",
  city: "",
  state: "",
  notes: "",
});

/** Campos de CADA pacote: SKU, quantidade, LANCE e Custo G3.
 *  Com mais de 1 pacote, cada um ganha os seus (Pacote 1, Pacote 2…)
 *  para diferenciar mais de 1 SKU no mesmo pedido. */
type PackageFields = { sku: string; quantity: string; meters: string; g3: string };
const emptyPackage = (): PackageFields => ({ sku: "", quantity: "1", meters: "", g3: "" });
const initialPackages = (): PackageFields[] => Array.from({ length: 9 }, emptyPackage);

export function NewManualOrder({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(initialForm);
  const [pkgFields, setPkgFields] = useState<PackageFields[]>(initialPackages);
  const setPackage = (i: number, patch: Partial<PackageFields>) =>
    setPkgFields((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  // Toda vez que o formulário abre, data e hora voltam para agora —
  // se o usuário deixou a tela aberta por horas, não fica a hora velha.
  useEffect(() => {
    if (open) {
      setForm(initialForm());
      setPkgFields(initialPackages());
      setError("");
    }
  }, [open]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...patch }));
  const close = () => {
    setForm(initialForm());
    setPkgFields(initialPackages());
    setError("");
    onOpenChange(false);
  };

  async function save() {
    setError("");
    // Único campo obrigatório: o número do pedido.
    const externalId = form.orderNumber.trim();
    if (!externalId) { const msg = "Informe o número do pedido."; setError(msg); toast.error(msg); return; }
    const channel = form.platform;
    const title = form.title.trim();
    const buyer = form.buyer.trim();
    // Data montada matematicamente a partir de Dia/Mês/Ano/Hora — sem
    // fallback para a data do servidor: data inválida rejeita o pedido.
    const [y, mo, d] = form.date.split("-").map(Number);
    const built = buildDateFromParts(d, mo, y, form.time || undefined);
    if (!built.ok) { setError(built.error); toast.error(built.error); return; }
    const lockedReason = lockedDateReason(built.iso);
    if (lockedReason) { setError(lockedReason); toast.error(lockedReason); return; }
    // Todo o resto é opcional: sem valor informado, o pré-cadastro fica
    // com zero e é completado depois pela planilha da plataforma.
    const gross = parseMoney(form.gross);
    if (Number.isNaN(gross) || (gross ?? 0) < 0) {
      const msg = "Venda bruta inválida — informe um valor maior ou igual a 0.";
      setError(msg); toast.error(msg); return;
    }
    const pkgCount = Number(form.packages || "1");
    if (!Number.isFinite(pkgCount) || pkgCount < 1 || pkgCount > 9 || !Number.isInteger(pkgCount)) {
      const msg = "Informe o número de pacotes (1 a 9).";
      setError(msg); toast.error(msg); return;
    }
    // SKU, quantidade, LANCE e Custo G3 são de cada pacote. Só o nº
    // do pedido é obrigatório: SKU vazio sobe igual, e o resto vazio
    // vira zero — a planilha da plataforma completa depois, casando
    // cada pacote pelo SKU.
    const packages = [];
    for (let i = 0; i < pkgCount; i++) {
      const f = pkgFields[i] ?? emptyPackage();
      const label = pkgCount > 1 ? `Pacote ${i + 1}: ` : "";
      const qty = Number((f.quantity || "1").replace(",", "."));
      if (!Number.isFinite(qty) || qty < 1 || !Number.isInteger(qty)) {
        const msg = `${label}informe uma quantidade válida (1 ou mais).`;
        setError(msg); toast.error(msg); return;
      }
      const meters = parseDecimal(f.meters);
      if (Number.isNaN(meters) || (meters ?? 0) < 0) {
        const msg = `${label}LANCE inválido — informe um número maior ou igual a 0.`;
        setError(msg); toast.error(msg); return;
      }
      const g3 = parseMoney(f.g3);
      if (Number.isNaN(g3) || (g3 ?? 0) < 0) {
        const msg = `${label}Custo G3 inválido — informe um valor maior ou igual a 0.`;
        setError(msg); toast.error(msg); return;
      }
      packages.push({ sku: f.sku.trim(), quantity: qty, totalMeters: meters ?? 0, g3Cost: g3 });
    }
    const document = form.document.replace(/\D/g, "");
    setSaving(true);
    // Não duplicar: se esse número já foi pré-cadastrado nessa plataforma,
    // avisa em vez de criar outra venda com o mesmo número.
    const { data: clash } = await supabase.from("orders").select("order_key").eq("channel", channel).eq("external_id", externalId).limit(1);
    if (clash && clash.length > 0) {
      setSaving(false);
      const msg = "Esse número de pedido já está cadastrado nessa plataforma.";
      setError(msg); toast.error(msg); return;
    }
    const rows = buildManualOrderRows({
      channel,
      externalId,
      saleDateIso: built.iso,
      packages,
      title,
      gross: gross ?? 0,
      invoiceNumber: form.invoice.trim(),
      internalOrderId: form.g3Order.trim(),
      buyerName: buyer,
      document,
      city: form.city.trim(),
      state: toUF(form.state),
      notes: form.notes.trim(),
    });
    const { error: insertError } = await supabase.from("orders").insert(rows);
    setSaving(false);
    if (insertError) {
      const msg = "Erro ao criar o pedido. Tente novamente.";
      setError(msg); toast.error(msg); return;
    }
    toast.success(pkgCount > 1 ? `Pedido criado com ${pkgCount} pacotes` : "Pedido criado");
    qc.invalidateQueries({ queryKey: ["orders"] });
    close();
  }

  const pkgCount = Math.min(9, Math.max(1, Math.trunc(Number(form.packages) || 1)));

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Novo Pedido</DialogTitle>
          <DialogDescription>Só o número do pedido é obrigatório — registre a venda e os pacotes agora e complete depois com a planilha da plataforma.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Nº do Pedido *</label>
            <Input value={form.orderNumber} onChange={(e) => set({ orderNumber: e.target.value })} placeholder="Número da venda na plataforma" inputMode="numeric" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Plataforma</label>
            <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm" value={form.platform} onChange={(e) => set({ platform: e.target.value })}>
              <option value="mercadolivre">Mercado Livre</option>
              <option value="shopee">Shopee</option>
              <option value="amazon">Amazon</option>
              <option value="manual">Balcão / WhatsApp</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Pacotes</label>
            <Input type="number" min={1} max={9} step={1} value={form.packages} onChange={(e) => set({ packages: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Data</label>
            <Input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Hora (automática)</label>
            <Input type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Cliente</label>
            <Input value={form.buyer} onChange={(e) => set({ buyer: e.target.value })} placeholder="Nome do cliente" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Documento (CPF/CNPJ)</label>
            <Input value={form.document} onChange={(e) => set({ document: e.target.value })} placeholder="Só números" inputMode="numeric" />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Produto / Título</label>
            <Input value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="Nome do produto" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Venda Bruta (R$)</label>
            <Input inputMode="decimal" value={form.gross} onChange={(e) => set({ gross: e.target.value })} placeholder="0,00" />
          </div>
          {pkgCount === 1 ? (
            <>
              <div className="space-y-1">
                <label className="font-medium">SKU</label>
                <Input value={pkgFields[0]!.sku} onChange={(e) => setPackage(0, { sku: e.target.value })} placeholder="SKU do produto" />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Quantidade</label>
                <Input type="number" min={1} step={1} value={pkgFields[0]!.quantity} onChange={(e) => setPackage(0, { quantity: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="font-medium">LANCE (m)</label>
                <Input inputMode="decimal" value={pkgFields[0]!.meters} onChange={(e) => setPackage(0, { meters: e.target.value })} placeholder="Metragem (opcional)" />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Custo G3 (R$)</label>
                <Input inputMode="decimal" value={pkgFields[0]!.g3} onChange={(e) => setPackage(0, { g3: e.target.value })} placeholder="vazio = custo por SKU" />
              </div>
            </>
          ) : (
            <div className="col-span-2 space-y-3">
              {Array.from({ length: pkgCount }, (_, i) => (
                <fieldset key={i} className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 font-medium">Pacote {i + 1}</legend>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="font-medium">SKU</label>
                      <Input value={pkgFields[i]!.sku} onChange={(e) => setPackage(i, { sku: e.target.value })} placeholder="SKU deste pacote" />
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium">Quantidade</label>
                      <Input type="number" min={1} step={1} value={pkgFields[i]!.quantity} onChange={(e) => setPackage(i, { quantity: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium">LANCE (m)</label>
                      <Input inputMode="decimal" value={pkgFields[i]!.meters} onChange={(e) => setPackage(i, { meters: e.target.value })} placeholder="Metragem (opcional)" />
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium">Custo G3 (R$)</label>
                      <Input inputMode="decimal" value={pkgFields[i]!.g3} onChange={(e) => setPackage(i, { g3: e.target.value })} placeholder="vazio = custo por SKU" />
                    </div>
                  </div>
                </fieldset>
              ))}
            </div>
          )}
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
