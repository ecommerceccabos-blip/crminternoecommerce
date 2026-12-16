import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { buildDateFromParts } from "@/lib/parsers";
import { buildManualOrderRows, normalizeSaleNumber, suggestedManualG3 } from "@/lib/manual-order";
import { fetchCosts } from "@/lib/data";
import { fmtBRL, type CostMap } from "@/lib/finance";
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
  packages: "1",
  invoice: "",
  g3Order: "",
  notes: "",
});

/** Campos de CADA pacote: SKU, quantidade, LANCE e Custo G3.
 *  Com mais de 1 pacote, cada um ganha os seus (Pacote 1, Pacote 2…)
 *  para diferenciar mais de 1 SKU no mesmo pedido. */
type PackageFields = { sku: string; quantity: string; meters: string; g3: string; g3Auto: boolean };
const emptyPackage = (): PackageFields => ({ sku: "", quantity: "1", meters: "", g3: "", g3Auto: false });

/** Ao mexer em SKU/LANCE: se o Custo G3 está vazio ou foi sugerido
 *  antes, sugere preço do metro do SKU × LANCE (editável — digitar
 *  por cima desliga a sugestão). Sem preço/LANCE, limpa a sugestão. */
function withG3Suggestion(pkg: PackageFields, patch: Partial<PackageFields>, costs: CostMap): PackageFields {
  const next = { ...pkg, ...patch };
  if ("g3" in patch) return { ...next, g3Auto: false };
  if (!("sku" in patch) && !("meters" in patch)) return next;
  if (next.g3.trim() && !next.g3Auto) return next;
  const meters = parseDecimal(next.meters);
  const suggested = meters != null && !Number.isNaN(meters)
    ? suggestedManualG3(next.sku, meters, costs)
    : null;
  if (suggested == null) return next.g3Auto ? { ...next, g3: "", g3Auto: false } : next;
  return { ...next, g3: suggested.toFixed(2).replace(".", ","), g3Auto: true };
}
const initialPackages = (): PackageFields[] => Array.from({ length: 9 }, emptyPackage);

/** Lances mais usados (pedido dele em 2026-12-16): números em texto
 *  discreto embaixo do campo LANCE — 10 · 50 · 100, sem cara de botão
 *  para não distrair no preenchimento. Um clique no número preenche
 *  na hora, sem digitar. Clicar de novo no mesmo valor não limpa;
 *  digitar por cima continua valendo para qualquer outra metragem. */
const QUICK_LANCES = [10, 50, 100] as const;

function LanceField({ value, onChange }: { value: string; onChange: (meters: string) => void }) {
  return (
    <div className="space-y-1">
      <label className="font-medium">LANCE (m)</label>
      <Input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Metragem (opcional)" />
      <div className="flex items-center gap-1 pt-0.5 text-xs text-muted-foreground">
        {QUICK_LANCES.map((m, i) => (
          <span key={m} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden="true">·</span>}
            <span
              role="button"
              tabIndex={0}
              className={`cursor-pointer px-0.5 hover:text-foreground hover:underline ${value.trim() === String(m) ? "font-medium text-foreground" : ""}`}
              onClick={() => onChange(String(m))}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onChange(String(m));
                }
              }}
            >
              {m}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function NewManualOrder({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  // Preços do metro por SKU (aba Custo G3) para sugerir o total.
  const costsQuery = useQuery({ queryKey: ["costs"], queryFn: fetchCosts, enabled: open, staleTime: 5 * 60_000 });
  const costs: CostMap = costsQuery.data?.map ?? {};
  const [form, setForm] = useState(initialForm);
  const [pkgFields, setPkgFields] = useState<PackageFields[]>(initialPackages);
  const setPackage = (i: number, patch: Partial<PackageFields>) =>
    setPkgFields((prev) => prev.map((p, j) => (j === i ? withG3Suggestion(p, patch, costs) : p)));
  // Toda vez que o formulário abre, data e hora voltam para agora —
  // se o usuário deixou a tela aberta por horas, não fica a hora velha.
  useEffect(() => {
    if (open) {
      setForm(initialForm());
      setPkgFields(initialPackages());
      setError("");
    }
  }, [open]);
  const numberRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) numberRef.current?.focus(); }, [open ]);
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
    const externalId = normalizeSaleNumber(form.orderNumber);
    if (!externalId) { const msg = "Informe o número do pedido."; setError(msg); toast.error(msg); return; }
    // Data montada matematicamente a partir de Dia/Mês/Ano/Hora — sem
    // fallback para a data do servidor: data inválida rejeita o pedido.
    const [y, mo, d] = form.date.split("-").map(Number);
    const built = buildDateFromParts(d, mo, y, form.time || undefined);
    if (!built.ok) { setError(built.error); toast.error(built.error); return; }
    // Só ano totalmente blindado (2024) barra criar. Em 2025 as vendas
    // registradas são imutáveis, mas nº novo é venda nova e entra —
    // a duplicidade abaixo barra nº que já existe.
    const lockedReason = lockedDateReason(built.iso);
    if (lockedReason) { setError(lockedReason); toast.error(lockedReason); return; }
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
      packages.push({ sku: f.sku.trim(), quantity: qty, totalMeters: meters ?? 0, g3Cost: g3, g3UnitCost: f.g3Auto ? (costs[f.sku.trim()] ?? null) : null });
    }
    setSaving(true);
    // Não duplicar: sem seletor de plataforma, o número da venda é a
    // identidade do pré-cadastro — se já existe venda com esse número
    // (manual aguardando ou já completada pela planilha), avisa.
    const { data: clash } = await supabase.from("orders").select("order_key").eq("external_id", externalId).limit(1);
    if (clash && clash.length > 0) {
      setSaving(false);
      const msg = "Esse número de pedido já está cadastrado.";
      setError(msg); toast.error(msg); return;
    }
    const rows = buildManualOrderRows({
      externalId,
      saleDateIso: built.iso,
      packages,
      invoiceNumber: form.invoice.trim(),
      internalOrderId: form.g3Order.trim(),
      notes: form.notes.trim(),
    });
    const { error: insertError } = await supabase.from("orders").insert(rows);
    setSaving(false);
    if (insertError) {
      const msg = "Erro ao criar o pedido. Tente novamente.";
      setError(msg); toast.error(msg); return;
    }
    toast.success(pkgCount > 1 ? `Pedido ${externalId} finalizado com ${pkgCount} pacotes` : `Pedido ${externalId} finalizado`);
    close();
    void qc.invalidateQueries({ queryKey: ["orders"] });
  }

  const pkgCount = Math.min(9, Math.max(1, Math.trunc(Number(form.packages) || 1)));

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Novo Pedido</DialogTitle>
          <DialogDescription>Só o número do pedido é obrigatório — registre a venda e os pacotes agora e complete depois com a planilha da plataforma.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); if (!saving) void save(); }}>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Nº do Pedido *</label>
            <Input ref={numberRef} autoFocus value={form.orderNumber} onChange={(e) => set({ orderNumber: e.target.value })} placeholder="#200001... ou só o número" />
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
              <LanceField value={pkgFields[0]!.meters} onChange={(meters) => setPackage(0, { meters })} />
              <div className="space-y-1">
                <label className="font-medium">Custo G3 (R$)</label>
                <Input inputMode="decimal" value={pkgFields[0]!.g3} onChange={(e) => setPackage(0, { g3: e.target.value })} placeholder="vazio = preço do metro × LANCE" />
                {pkgFields[0]!.g3Auto && costs[pkgFields[0]!.sku.trim()] !== undefined && (
                  <p className="text-xs text-muted-foreground">Sugerido: {fmtBRL(costs[pkgFields[0]!.sku.trim()]!)}/m × {pkgFields[0]!.meters} m — pode editar.</p>
                )}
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
                    <LanceField value={pkgFields[i]!.meters} onChange={(meters) => setPackage(i, { meters })} />
                    <div className="space-y-1">
                      <label className="font-medium">Custo G3 (R$)</label>
                      <Input inputMode="decimal" value={pkgFields[i]!.g3} onChange={(e) => setPackage(i, { g3: e.target.value })} placeholder="vazio = preço do metro × LANCE" />
                      {pkgFields[i]!.g3Auto && costs[pkgFields[i]!.sku.trim()] !== undefined && (
                        <p className="text-xs text-muted-foreground">Sugerido: {fmtBRL(costs[pkgFields[i]!.sku.trim()]!)}/m × {pkgFields[i]!.meters} m — pode editar.</p>
                      )}
                    </div>
                  </div>
                </fieldset>
              ))}
            </div>
          )}
          {/* Ao lado do Custo G3 fica o Nº Pedido G3; embaixo, a NF-e
              (pedido dele pelo print em 2026-12-16). */}
          <div className="space-y-1">
            <label className="font-medium">Nº Pedido G3</label>
            <Input value={form.g3Order} onChange={(e) => set({ g3Order: e.target.value })} placeholder="Pedido G3 (opcional)" />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">NF-e</label>
            <Input value={form.invoice} onChange={(e) => set({ invoice: e.target.value })} placeholder="Nº da NF-e (opcional)" />
            <p className="text-xs text-muted-foreground">Série automática quando a planilha completar: Mercado Livre série 02 · Shopee série 04.</p>
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Observação</label>
            <Textarea rows={3} value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Observação (opcional)" />
          </div>
        </form>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Salvando…" : "Salvar e fechar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
