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
import { firstClipboardImage, g3PrintPreview, hasG3PrintFields, parseG3PrintText, type G3PrintFields } from "@/lib/g3-print";

/** OCR leve no navegador (tesseract.js via CDN, sem chave): a
 *  imagem não sai do aparelho. Carrega só quando ele envia um
 *  print, para a abertura do Novo Pedido continuar ágil. */
type TesseractLike = {
  recognize: (image: File, lang: string, opts?: { logger?: (m: { status: string; progress: number }) => void }) => Promise<{ data: { text: string } }>;
};
let tesseractPromise: Promise<TesseractLike> | null = null;
function loadTesseract(): Promise<TesseractLike> {
  const w = window as unknown as { Tesseract?: TesseractLike };
  if (w.Tesseract) return Promise.resolve(w.Tesseract);
  tesseractPromise ??= new Promise<TesseractLike>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
    s.onload = () => (w.Tesseract ? resolve(w.Tesseract) : reject(new Error("ocr")));
    s.onerror = () => { tesseractPromise = null; reject(new Error("ocr")); };
    document.head.appendChild(s);
  });
  return tesseractPromise;
}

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
  // Dados do cliente só entram pelo print do G3 (campos aparecem
  // para conferir/corrigir quando o print reconhecer algum).
  customerName: "",
  document: "",
  address: "",
  neighborhood: "",
  city: "",
  state: "",
  cep: "",
});

/** Campos de CADA pacote: SKU, quantidade, LANCE e Custo G3.
 *  Com mais de 1 pacote, cada um ganha os seus (Pacote 1, Pacote 2…)
 *  para diferenciar mais de 1 SKU no mesmo pedido. */
type PackageFields = { sku: string; quantity: string; meters: string; g3: string; g3Auto: boolean };
const emptyPackage = (): PackageFields => ({ sku: "", quantity: "1", meters: "", g3: "", g3Auto: false });

/** Ao mexer em SKU/LANCE/quantidade: se o Custo G3 está vazio ou
 *  foi sugerido antes, sugere preço do metro do SKU × LANCE ×
 *  quantidade do pacote (editável — digitar por cima desliga a
 *  sugestão). Sem preço/LANCE, limpa a sugestão. */
function withG3Suggestion(pkg: PackageFields, patch: Partial<PackageFields>, costs: CostMap): PackageFields {
  const next = { ...pkg, ...patch };
  if ("g3" in patch) return { ...next, g3Auto: false };
  if (!("sku" in patch) && !("meters" in patch) && !("quantity" in patch)) return next;
  if (next.g3.trim() && !next.g3Auto) return next;
  const meters = parseDecimal(next.meters);
  const qty = parseDecimal(next.quantity);
  const suggested = meters != null && !Number.isNaN(meters)
    ? suggestedManualG3(next.sku, meters, costs, qty)
    : null;
  if (suggested == null) return next.g3Auto ? { ...next, g3: "", g3Auto: false } : next;
  return { ...next, g3: suggested.toFixed(2).replace(".", ","), g3Auto: true };
}
const initialPackages = (): PackageFields[] => Array.from({ length: 9 }, emptyPackage);

function LanceField({ value, onChange }: { value: string; onChange: (meters: string) => void }) {
  return (
    <div className="space-y-1">
      <label className="font-medium">LANCE (m)</label>
      <Input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Metragem (opcional)" />
    </div>
  );
}

export function NewManualOrder({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; onSaved?: () => void }) {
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
      setPrintPreview(null);
      setPrintError("");
    }
  }, [open]);
  const numberRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) numberRef.current?.focus(); }, [open ]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Print do G3: prévia do que o OCR reconheceu, para conferir
  // antes de salvar — nunca salva sozinho.
  const [printPreview, setPrintPreview] = useState<{ url: string; fields: G3PrintFields } | null>(null);
  const [printError, setPrintError] = useState("");
  const [readingPrint, setReadingPrint] = useState(false);
  const printInputRef = useRef<HTMLInputElement>(null);

  async function readG3Print(file: File) {
    setPrintError("");
    setReadingPrint(true);
    const url = URL.createObjectURL(file);
    try {
      const Tesseract = await loadTesseract();
      const { data } = await Tesseract.recognize(file, "por+eng");
      const fields = parseG3PrintText(data.text ?? "");
      if (!hasG3PrintFields(fields)) {
        URL.revokeObjectURL(url);
        const msg = "Não consegui ler os dados desse print. Tente uma imagem mais nítida ou preencha manualmente.";
        setPrintError(msg); toast.error(msg);
        return;
      }
      // Preenche só o reconhecido; o resto fica como está.
      setForm((prev) => ({
        ...prev,
        ...(fields.saleNumber ? { orderNumber: fields.saleNumber } : {}),
        ...(fields.date ? { date: fields.date } : {}),
        ...(fields.invoice ? { invoice: fields.invoice } : {}),
        ...(fields.g3Order ? { g3Order: fields.g3Order } : {}),
        ...(fields.customerName ? { customerName: fields.customerName } : {}),
        ...(fields.document ? { document: fields.document } : {}),
        ...(fields.address ? { address: fields.address } : {}),
        ...(fields.neighborhood ? { neighborhood: fields.neighborhood } : {}),
        ...(fields.city ? { city: fields.city } : {}),
        ...(fields.state ? { state: fields.state } : {}),
        ...(fields.cep ? { cep: fields.cep } : {}),
      }));
      setPkgFields((prev) => prev.map((p, j) => (j === 0
        ? withG3Suggestion(p, {
            ...(fields.sku ? { sku: fields.sku } : {}),
            ...(fields.quantity != null ? { quantity: String(fields.quantity) } : {}),
            ...(fields.meters != null ? { meters: String(fields.meters).replace(".", ",") } : {}),
          }, costs)
        : p)));
      setPrintPreview((prev) => { if (prev) URL.revokeObjectURL(prev.url); return { url, fields }; });
      toast.success("Print lido — confira os dados antes de salvar.");
    } catch {
      URL.revokeObjectURL(url);
      const msg = "Não consegui ler o print agora (OCR indisponível). Preencha manualmente ou tente de novo.";
      setPrintError(msg); toast.error(msg);
    } finally {
      setReadingPrint(false);
    }
  }
  const set = (patch: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...patch }));
  const close = () => {
    setForm(initialForm());
    setPkgFields(initialPackages());
    setError("");
    setPrintPreview((prev) => { if (prev) URL.revokeObjectURL(prev.url); return null; });
    setPrintError("");
    onOpenChange(false);
  };

  // Sucesso (ou número já cadastrado): fecha SEMPRE, limpa tudo e
  // avisa a tela pai para limpar a busca — nunca fica aberto com os
  // dados do pedido anterior para misturar com o próximo.
  const finishAndClose = (msg: string) => {
    toast.success(msg);
    close();
    onSaved?.();
    void qc.invalidateQueries({ queryKey: ["orders"] });
  };

  async function save() {
    if (saving) return;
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
    try {
      // Não duplicar: se o número já existe, NÃO fica aberto com os
      // dados na tela (mistura com o próximo) — fecha e limpa.
      const { data: clash, error: clashError } = await supabase.from("orders").select("order_key").eq("external_id", externalId).limit(1);
      if (clashError) throw clashError;
      if (clash && clash.length > 0) {
        finishAndClose(`Pedido ${externalId} já estava cadastrado — tela fechada e limpa.`);
        return;
      }
      const rows = buildManualOrderRows({
        externalId,
        saleDateIso: built.iso,
        packages,
        invoiceNumber: form.invoice.trim(),
        internalOrderId: form.g3Order.trim(),
        notes: form.notes.trim(),
        buyerName: form.customerName,
        document: form.document,
        address: form.address,
        neighborhood: form.neighborhood,
        city: form.city,
        state: form.state,
        cep: form.cep,
      });
      const { error: insertError } = await supabase.from("orders").insert(rows);
      if (insertError) {
        // Duplicidade detectada pelo banco também fecha e limpa.
        if ((insertError as { code?: string }).code === "23505") {
          finishAndClose(`Pedido ${externalId} já estava cadastrado — tela fechada e limpa.`);
          return;
        }
        throw insertError;
      }
      finishAndClose(pkgCount > 1 ? `Pedido ${externalId} finalizado com ${pkgCount} pacotes` : `Pedido ${externalId} finalizado`);
    } catch (e) {
      const detail = e instanceof Error ? e.message : (e as { message?: string })?.message;
      const msg = detail ? `Erro ao criar o pedido: ${detail}` : "Erro ao criar o pedido. Tente novamente.";
      setError(msg); toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  const pkgCount = Math.min(9, Math.max(1, Math.trunc(Number(form.packages) || 1)));
  const removePackage = (i: number) => {
    if (pkgCount <= 1) {
      if (!window.confirm("Excluir o único pacote? Os campos dele serão limpos.")) return;
      setPkgFields((prev) => prev.map((p, j) => (j === 0 ? emptyPackage() : p)));
      return;
    }
    if (!window.confirm(`Excluir o Pacote ${i + 1}?`)) return;
    setPkgFields((prev) => {
      const next = prev.filter((_, j) => j !== i);
      while (next.length < 9) next.push(emptyPackage());
      return next;
    });
    set({ packages: String(pkgCount - 1) });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onPaste={(e) => {
          // Colar print com Ctrl+V igual ao chat: imagem na área de
          // transferência lê e preenche para conferir; texto colado
          // segue normal no campo.
          const file = firstClipboardImage(e.clipboardData);
          if (!file) return;
          e.preventDefault();
          if (!readingPrint) void readG3Print(file);
        }}
      >
        <DialogHeader>
          <DialogTitle>Novo Pedido</DialogTitle>
          <DialogDescription>Só o número do pedido é obrigatório — registre a venda e os pacotes agora e complete depois com a planilha da plataforma.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); if (!saving) void save(); }}>
          <div className="col-span-2 space-y-2 rounded-md border border-dashed p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" disabled={readingPrint} onClick={() => printInputRef.current?.click()}>
                {readingPrint ? "Lendo print…" : "Enviar print do G3"}
              </Button>
              <span className="text-xs text-muted-foreground">Ou cole o print aqui com <strong>Ctrl+V</strong>, igual ao chat. Lê a imagem e preenche Nº da venda, data, SKU, quantidade, LANCE, NF-e, Pedido G3 e os dados do cliente (nome, endereço, bairro, cidade/UF, CEP e CPF/CNPJ). Confira antes de salvar — nada salva sozinho.</span>
            </div>
            <input
              ref={printInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readG3Print(f); }}
            />
            {printError && <p className="text-sm text-destructive">{printError}</p>}
            {printPreview && (
              <div className="flex gap-3">
                <img src={printPreview.url} alt="Print do G3 enviado ou colado" className="max-h-28 rounded border object-contain" />
                <div className="text-xs">
                  <p className="font-medium">Reconhecido no print — confira nos campos abaixo:</p>
                  <ul className="mt-1 space-y-0.5">
                    {g3PrintPreview(printPreview.fields).map((r) => (
                      <li key={r.label}>{r.label}: <strong>{r.value}</strong></li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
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
                <Input inputMode="decimal" value={pkgFields[0]!.g3} onChange={(e) => setPackage(0, { g3: e.target.value })} placeholder="vazio = preço do metro × LANCE × qtd" />
                {pkgFields[0]!.g3Auto && costs[pkgFields[0]!.sku.trim()] !== undefined && (
                  <p className="text-xs text-muted-foreground">Sugerido: {fmtBRL(costs[pkgFields[0]!.sku.trim()]!)}/m × {pkgFields[0]!.meters} m × {pkgFields[0]!.quantity || 1} — pode editar.</p>
                )}
              </div>
              <div className="col-span-2 flex justify-end">
                <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => removePackage(0)}>Excluir pacote</Button>
              </div>
            </>
          ) : (
            <div className="col-span-2 space-y-3">
              {Array.from({ length: pkgCount }, (_, i) => (
                <fieldset key={i} className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 font-medium">Pacote {i + 1}</legend>
                  <div className="flex justify-end">
                    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-destructive" onClick={() => removePackage(i)}>Excluir pacote</Button>
                  </div>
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
                      <Input inputMode="decimal" value={pkgFields[i]!.g3} onChange={(e) => setPackage(i, { g3: e.target.value })} placeholder="vazio = preço do metro × LANCE × qtd" />
                      {pkgFields[i]!.g3Auto && costs[pkgFields[i]!.sku.trim()] !== undefined && (
                        <p className="text-xs text-muted-foreground">Sugerido: {fmtBRL(costs[pkgFields[i]!.sku.trim()]!)}/m × {pkgFields[i]!.meters} m × {pkgFields[i]!.quantity || 1} — pode editar.</p>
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
          {/* Dados do cliente vindos do print do G3: só aparecem
              quando o print reconheceu algum, editáveis para
              conferir/corrigir antes de salvar. Endereço/bairro
              gravam na observação (sem campo próprio no pedido). */}
          {(form.customerName || form.document || form.address || form.neighborhood || form.city || form.state || form.cep) && (
            <fieldset className="col-span-2 space-y-2 rounded-md border p-3">
              <legend className="px-1 font-medium">Cliente (do print do G3 — confira)</legend>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-medium">Nome do cliente</label>
                  <Input value={form.customerName} onChange={(e) => set({ customerName: e.target.value })} placeholder="Nome do cliente" />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">CPF/CNPJ</label>
                  <Input value={form.document} onChange={(e) => set({ document: e.target.value })} placeholder="CPF ou CNPJ" />
                </div>
                <div className="col-span-2 space-y-1">
                  <label className="font-medium">Endereço</label>
                  <Input value={form.address} onChange={(e) => set({ address: e.target.value })} placeholder="Endereço (vai na observação)" />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Bairro</label>
                  <Input value={form.neighborhood} onChange={(e) => set({ neighborhood: e.target.value })} placeholder="Bairro (vai na observação)" />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">CEP</label>
                  <Input value={form.cep} onChange={(e) => set({ cep: e.target.value })} placeholder="00000-000" />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Cidade</label>
                  <Input value={form.city} onChange={(e) => set({ city: e.target.value })} placeholder="Cidade" />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">UF</label>
                  <Input value={form.state} maxLength={2} onChange={(e) => set({ state: e.target.value.toUpperCase() })} placeholder="UF" />
                </div>
              </div>
            </fieldset>
          )}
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
