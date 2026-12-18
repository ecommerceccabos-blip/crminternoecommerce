import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cleanCancelledRow, dedupeOrderWrites, fmtBRL, fmtDate, groupOrderWritesByShape, orderKeyWithVolume, saleIdentityKey, sanitizeOrderWrite, type Order } from "@/lib/finance";
import { parseMercadoLivreWithRejections, parseShopeeWithRejections, planSync, type PlaceholderRow, type RejectedPlatformRow, type SyncDetail } from "@/lib/parsers";
import { volumeOfOrderKey } from "@/lib/finance";
import { parseInternalWithRejections, planInternal, type Existing, type InternalDetail, type InternalRow, type RejectedInternalRow } from "@/lib/internal-sheet";
import { autoFlagDetails, essentialProblems, loadPendencias, problemNoteFor, mergeAutoPendencias, persistPendencias, pruneAutoImportMarks, type ImportFlagDetail } from "@/lib/pendencias";
import { saleProblems } from "@/lib/order-filter";
import { buildCostMap } from "@/lib/sku-costs";
import { errorMessage } from "@/lib/error-message";
import { existingLockedReason, existingLockedYearOf, lockedDateReason, lockedYearOf, lockedYearReason, saleYear } from "@/lib/locked-years";
import { cleanYearBlockReason, cleanYearConfirmed, cleanYearOptions, yearRangeUtc } from "@/lib/clean-year";
import { planRepeatCustomerUpdates, type RepeatOrderRow } from "@/lib/repeat-customers";
import { mlDaughterIdFromNotes } from "@/lib/ml-pack";

export const Route = createFileRoute("/_authenticated/importar")({
  head: () => ({ meta: [{ title: "Importar planilhas — Ccabos Gestão" }, { name: "description", content: "Importação de vendas Mercado Livre e Shopee." }, { property: "og:title", content: "Importar planilhas — Ccabos Gestão" }, { property: "og:description", content: "Importação de vendas Mercado Livre e Shopee." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: Importar,
});

/** Uma linha do relatório de importação, com o motivo em português claro. */
type ReviewDetail = {
  order_key: string; channel: string; external_id: string; sku: string; title: string; buyer_name: string;
  sale_date: string | null; gross: number; status: string; category: string; reason: string;
  invoice_number: string;
  /** Posição na lista (a order_key se repete entre ignoradas da mesma venda). */
  idx: number;
  /** Linha original da planilha (só nas ignoradas internas): permite
   *  abrir, corrigir e salvar a linha como venda. */
  row?: InternalRow;
};

type Result = {
  file: string; at: string; kind: "platform" | "internal";
  total: number; dedupedTotal: number; duplicates: number; rejected: number;
  created: number; cancelled: number; updated: number; skipped: number; problems?: number;
  details: ReviewDetail[];
};

/** Categorias disjuntas: somam o total de linhas dedupadas. "duplicada"
 *  (linha repetida na planilha) é contada à parte. */
const CATEGORY_LABELS: Record<string, string> = {
  todas: "Todas as linhas", nova: "Novas", inserida: "Novas",
  cancelamento: "Cancelamentos", cancelada: "Cancelamentos",
  atualizada: "Atualizadas", complementada: "Atualizadas",
  ignorada: "Ignoradas", duplicada: "Repetidas", rejeitada: "Rejeitadas",
};

const categoryLabel = (c: string) => CATEGORY_LABELS[c] ?? c;

function toReviewDetail(d: SyncDetail | InternalDetail, idx = 0): ReviewDetail {
  return {
    order_key: d.order_key, channel: d.channel, external_id: d.external_id, sku: d.sku,
    title: d.title ?? "", buyer_name: "", sale_date: d.sale_date ?? null,
    gross: Number(d.gross) || 0, status: d.status ?? "", category: d.category, reason: d.reason,
    invoice_number: d.invoice_number ?? "",
    idx, row: (d as InternalDetail).row,
  };
}

/** Linha rejeitada pelo leitor de data: não entrou na importação.
 *  A chave `rejeitada:<id>` só existe no relatório — ela marca a
 *  pendência, não é uma venda no banco. */
function toRejectedDetail(r: RejectedInternalRow | RejectedPlatformRow, idx = 0): ReviewDetail {
  const platform = r as RejectedPlatformRow;
  return {
    order_key: `rejeitada:${r.external_id}`, channel: platform.channel ?? "manual", external_id: r.external_id,
    sku: platform.sku ?? "", title: platform.title ?? "", buyer_name: "",
    sale_date: null, gross: platform.gross ?? 0, status: "Rejeitada",
    category: "rejeitada", reason: r.reason, invoice_number: "", idx,
  };
}

/** Revisão salva em localStorage (neste navegador/dispositivo, não no banco). */
const reviewKey = (file: string, at: string) => `revisao-importacao:${file}:${at}`;
type ReviewRecord = {
  note: string; status: string; flagged: string[]; updatedAt: string;
  /** Detalhe legível de cada linha marcada (motivo, cliente, valor…),
   *  para a aba Pendências mostrar o item sem precisar reabrir o relatório. */
  flaggedDetails: Record<string, ImportFlagDetail>;
};
const EMPTY_REVIEW: ReviewRecord = { note: "", status: "pendente", flagged: [], flaggedDetails: {}, updatedAt: "" };

const flagDetailOf = (d: ReviewDetail): ImportFlagDetail => ({
  external_id: d.external_id, channel: d.channel, sku: d.sku, title: d.title,
  buyer_name: "", sale_date: d.sale_date, gross: d.gross,
  status: d.status, category: d.category, reason: d.reason, invoice_number: d.invoice_number,
});
function loadReview(file: string, at: string): ReviewRecord {
  try {
    const raw = localStorage.getItem(reviewKey(file, at));
    if (!raw) return EMPTY_REVIEW;
    const p = JSON.parse(raw) as Partial<ReviewRecord>;
    return {
      note: typeof p.note === "string" ? p.note : "",
      status: typeof p.status === "string" ? p.status : "pendente",
      flagged: Array.isArray(p.flagged) ? p.flagged.filter((x): x is string => typeof x === "string") : [],
      flaggedDetails: p.flaggedDetails && typeof p.flaggedDetails === "object" ? Object.fromEntries(Object.entries(p.flaggedDetails).map(([k, v]) => [k, { ...(v as object), buyer_name: "" }])) as ReviewRecord["flaggedDetails"] : {},
      updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : "",
    };
  } catch { return EMPTY_REVIEW; }
}
function persistReview(file: string, at: string, rec: ReviewRecord) {
  try { localStorage.setItem(reviewKey(file, at), JSON.stringify(rec)); } catch { /* armazenamento indisponível: a revisão só não persiste */ }
}

const PAGE = 100;

/** Painel do resultado: lista clicável por categoria + bloco de revisão salvo. */
function ResultPanel({ result, onDetailSaved }: { result: Result; onDetailSaved: (idx: number) => void }) {
  const qc = useQueryClient();
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [visible, setVisible] = useState(PAGE);
  // Marcas automáticas concluídas se limpam sozinhas ao abrir
  // (2026-12-18): cancelada e problema da bruta Shopee em venda que
  // já existia não ficam em Revisão/Pendências.
  const [review, setReview] = useState<ReviewRecord>(() => { pruneAutoImportMarks(); return loadReview(result.file, result.at); });
  // Marcação automática só para rejeitada de verdade e venda nova
  // sem o essencial (2026-12-18, "Concluir essas marcas Shopee"):
  // bruta que só completa venda existente não marca problema por
  // campo que a plataforma não traz, e cancelada/ignorada não
  // marcam. Sem duplicar marcação a cada subida.
  useEffect(() => {
    const bad = autoFlagDetails(result.details.map((d) => ({ ...flagDetailOf(d), order_key: d.order_key })));
    if (!bad.length) return;
    const byKey = new Map(result.details.map((d) => [d.order_key, d]));
    persistPendencias(mergeAutoPendencias(loadPendencias(), bad.map((d) => ({
      order_key: d.order_key, external_id: d.external_id, channel: d.channel, sku: d.sku,
      title: d.title, sale_date: d.sale_date, gross: d.gross,
      status: d.category === "rejeitada" ? "Rejeitada" : d.status || d.category,
      packages: 1, note: d.reason,
    }))));
    setReview((prev) => {
      const missing = bad.filter((d) => !prev.flagged.includes(d.order_key));
      if (!missing.length) return prev;
      const flaggedDetails = { ...prev.flaggedDetails };
      for (const d of missing) flaggedDetails[d.order_key] = flagDetailOf(byKey.get(d.order_key)!);
      const rec = { ...prev, flagged: [...prev.flagged, ...missing.map((d) => d.order_key)], flaggedDetails, updatedAt: new Date().toISOString() };
      persistReview(result.file, result.at, rec);
      return rec;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.file, result.at]);
  // Linha ignorada aberta para corrigir e salvar como venda.
  const [editing, setEditing] = useState<{ detail: ReviewDetail; row: InternalRow } | null>(null);
  const [editForm, setEditForm] = useState({ sku: "", gross: "", meters: "", invoice: "", g3Order: "", buyer: "" });
  const [savingSale, setSavingSale] = useState(false);

  const openEdit = (d: ReviewDetail) => {
    if (!d.row) return;
    setEditForm({
      sku: d.row.sku, gross: String(d.row.gross).replace(".", ","),
      meters: String(d.row.total_meters ?? ""), invoice: d.row.invoice_number,
      g3Order: d.row.internal_order_id, buyer: "",
    });
    setEditing({ detail: d, row: d.row });
  };

  /** Salva a linha ignorada como venda: corrige os campos se preciso e
   *  cria um pacote novo (próximo volume) da venda, em vez de descartar. */
  const saveAsSale = async () => {
    if (!editing) return;
    const { detail, row } = editing;
    const sku = editForm.sku.trim();
    const gross = Number(editForm.gross.replace(/\./g, "").replace(",", "."));
    const meters = Number(editForm.meters.replace(",", "."));
    if (!row.sale_date) { toast.error("Esta linha não tem data válida com ano — corrija a data na planilha e importe de novo; nenhuma data foi inventada."); return; }
    const lockedReason = lockedDateReason(row.sale_date);
    if (lockedReason) { toast.error(lockedReason); return; }
    if (!sku) { toast.error("Informe o SKU."); return; }
    if (!Number.isFinite(gross) || gross < 0) { toast.error("Valor bruto inválido."); return; }
    if (editForm.meters !== "" && (!Number.isFinite(meters) || meters < 0)) { toast.error("LANCE inválido."); return; }
    setSavingSale(true);
    try {
      const channel = row.channel ?? "manual";
      const { data, error } = await supabase.from("orders").select("order_key,sale_date").eq("channel", channel).eq("external_id", row.external_id);
      if (error) throw error;
      const existingLocked = (data ?? []).map((o) => lockedYearOf(o.sale_date)).find((y) => y != null);
      if (existingLocked != null) { toast.error(lockedYearReason(existingLocked)); return; }
      // Vendas existentes blindadas (2025): salvar como pacote novo de
      // venda já registrada é alteração da venda blindada. Sem venda
      // registrada, a linha de 2025 é venda nova e entra normal.
      if ((data ?? []).length) {
        const existingBlind = existingLockedYearOf(row.sale_date) ??
          (data ?? []).map((o) => existingLockedYearOf(o.sale_date)).find((y) => y != null) ?? null;
        if (existingBlind != null) { toast.error(existingLockedReason(existingBlind)); return; }
      }
      const vol = Math.max(0, ...(data ?? []).filter((o) => o.order_key.includes(`|${sku}|`)).map((o) => volumeOfOrderKey(o.order_key))) + 1;
      // Campo opcional não preenchido sobe igual com padrão vazio/zero
      // (coisa velha não tem esses dados) — nunca null em NOT NULL.
      const { error: insertError } = await supabase.from("orders").insert(sanitizeOrderWrite(cleanCancelledRow({
        order_key: orderKeyWithVolume(channel, row.external_id, sku, vol),
        channel, external_id: row.external_id,
        sale_date: row.sale_date,
        status: row.is_cancelled ? "Cancelado" : (row.status || "Concluída"),
        is_cancelled: !!row.is_cancelled, sku, title: "", quantity: row.quantity || 1,
        total_meters: editForm.meters === "" ? (row.total_meters ?? 0) : meters,
        gross, platform_fees: row.platform_fees ?? 0, shipping_fees: row.shipping_fees ?? 0,
        reverse_shipping: 0, other_fees: 0, bonuses: row.bonuses ?? 0,
        refunds: row.is_cancelled ? row.refunds || gross : (row.refunds ?? 0), discounts: row.discounts ?? 0,
        buyer_name: "", document: "", doc_type: row.doc_type ?? "",
        city: row.city ?? "", state: row.state ?? "", cep: "",
        invoice_number: editForm.invoice.trim(), internal_order_id: editForm.g3Order.trim(),
        g3_cost: row.g3_cost ?? null, ...(row.g3_unit_cost != null ? { g3_unit_cost: row.g3_unit_cost } : {}),
        stock_source: row.stock_source ?? "", is_repeat_customer: !!row.is_repeat_customer, purpose: row.purpose ?? "",
        is_ad_sale: !!row.is_ad_sale,
      })) as never);
      if (insertError) throw insertError;
      toast.success(`Venda ${row.external_id} salva como pacote ${vol}`);
      qc.invalidateQueries({ queryKey: ["orders"] });
      onDetailSaved(detail.idx);
      setEditing(null);
    } catch (e) {
      toast.error(errorMessage(e, "Erro ao salvar a venda."));
    } finally {
      setSavingSale(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return result.details.filter((d) =>
      (openCat === null || openCat === "todas" || d.category === openCat) &&
      (!onlyFlagged || review.flagged.includes(d.order_key)) &&
      (!q || d.external_id.toLowerCase().includes(q) || d.sku.toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q)),
    );
  }, [result, openCat, search, onlyFlagged, review.flagged]);

  const toggleFlag = (orderKey: string) => {
    const flagged = review.flagged.includes(orderKey);
    const next = flagged
      ? review.flagged.filter((k) => k !== orderKey)
      : [...review.flagged, orderKey];
    const detail = result.details.find((d) => d.order_key === orderKey);
    const flaggedDetails = { ...review.flaggedDetails };
    if (!flagged && detail) flaggedDetails[orderKey] = flagDetailOf(detail);
    else delete flaggedDetails[orderKey];
    const rec = { ...review, flagged: next, flaggedDetails, updatedAt: new Date().toISOString() };
    setReview(rec);
    persistReview(result.file, result.at, rec);
    // Linha rejeitada marcada: vira pendência de verdade na aba
    // Pendências, com o motivo da rejeição — e some de lá ao desmarcar.
    if (detail?.category === "rejeitada") {
      const map = loadPendencias();
      const now = new Date().toISOString();
      if (!flagged) {
        map[orderKey] = {
          order_key: orderKey, external_id: detail.external_id, channel: detail.channel, sku: detail.sku,
          title: detail.title, buyer_name: detail.buyer_name, sale_date: detail.sale_date, gross: detail.gross, status: "Rejeitada",
          packages: 1, note: detail.reason, resolved: false, createdAt: map[orderKey]?.createdAt ?? now, updatedAt: now,
        };
      } else {
        delete map[orderKey];
      }
      persistPendencias(map);
    }
  };

  /** Marcar/desmarcar todas as linhas da lista aberta, em massa.
   *  Rejeitadas marcadas viram pendência na aba Pendências, com o motivo. */
  const toggleFlagAll = (flag: boolean) => {
    const keys = filtered.map((d) => d.order_key);
    const next = flag
      ? [...new Set([...review.flagged, ...keys])]
      : review.flagged.filter((k) => !keys.includes(k));
    const flaggedDetails = { ...review.flaggedDetails };
    for (const d of filtered) {
      if (flag) flaggedDetails[d.order_key] = flagDetailOf(d);
      else delete flaggedDetails[d.order_key];
    }
    const rec = { ...review, flagged: next, flaggedDetails, updatedAt: new Date().toISOString() };
    setReview(rec);
    persistReview(result.file, result.at, rec);
    const map = loadPendencias();
    const now = new Date().toISOString();
    for (const d of filtered) {
      if (d.category !== "rejeitada") continue;
      if (flag) {
        map[d.order_key] = {
          order_key: d.order_key, external_id: d.external_id, channel: d.channel, sku: d.sku,
          title: d.title, buyer_name: "", sale_date: d.sale_date, gross: d.gross, status: "Rejeitada",
          packages: 1, note: d.reason, resolved: false, createdAt: map[d.order_key]?.createdAt ?? now, updatedAt: now,
        };
      } else {
        delete map[d.order_key];
      }
    }
    persistPendencias(map);
    toast.success(flag ? `${keys.length} linha(s) marcada(s) como pendência` : "Marcações removidas");
  };

  const saveReview = () => {
    const rec = { ...review, updatedAt: new Date().toISOString() };
    setReview(rec);
    persistReview(result.file, result.at, rec);
    toast.success("Revisão salva neste navegador");
  };

  const open = (cat: string) => { setOpenCat(cat); setVisible(PAGE); setSearch(""); setOnlyFlagged(false); };
  const Count = ({ label, count, cat, tone }: { label: string; count: number; cat: string; tone?: string }) => (
    <button type="button" onClick={() => open(cat)} title={`Ver lista: ${label}`}
      className={`underline decoration-dotted underline-offset-4 hover:opacity-70 ${tone ?? ""} ${openCat === cat ? "font-semibold" : ""}`}>
      {count}
    </button>
  );

  return (
    <div className="space-y-4 rounded-md border bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">{result.file}</span>
        <span className="text-muted-foreground">Linhas: <Count label="Todas as linhas" count={result.total} cat="todas" /></span>
        <span>Novas: <Count label="Novas" count={result.created} cat={result.kind === "internal" ? "inserida" : "nova"} /></span>
        <span>Cancelamentos: <Count label="Cancelamentos" count={result.cancelled} cat={result.kind === "internal" ? "cancelada" : "cancelamento"} tone="text-destructive" /></span>
        <span>Atualizadas: <Count label="Atualizadas" count={result.updated} cat={result.kind === "internal" ? "complementada" : "atualizada"} /></span>
        <span>Ignoradas: <Count label="Ignoradas" count={result.skipped} cat="ignorada" /></span>
        {result.duplicates > 0 && <span>Repetidas: <Count label="Repetidas" count={result.duplicates} cat="duplicada" /></span>}
        {result.rejected > 0 && <span>Rejeitadas: <Count label="Rejeitadas" count={result.rejected} cat="rejeitada" tone="text-destructive" /></span>}
        {(result.problems ?? 0) > 0 && <span>Com problema → Pendências: <Count label="Com problema" count={result.problems!} cat="problema" tone="text-destructive" /></span>}
        <span className="text-xs text-muted-foreground">
          Novas + cancelamentos + atualizadas + ignoradas = {result.dedupedTotal} linhas dedupadas
          {result.duplicates > 0 ? ` + ${result.duplicates} repetida(s)` : ""}
          {result.rejected > 0 ? ` + ${result.rejected} rejeitada(s) por data inválida` : ""}
          {(result.duplicates > 0 || result.rejected > 0) ? ` = ${result.total} linhas` : ""}.
        </span>
        <Button variant="outline" size="sm" onClick={() => setReviewOpen((v) => !v)}>
          Revisão {review.flagged.length > 0 ? `(${review.flagged.length} marcada(s))` : ""} {reviewOpen ? "▴" : "▾"}
        </Button>
      </div>

      {reviewOpen && (
        <div className="space-y-2 rounded-md border p-3">
          <h3 className="font-medium">Revisão</h3>
          <p className="text-xs text-muted-foreground">
            Anote o que precisa ajustar ou conferir depois. A revisão fica salva neste navegador/dispositivo, não no banco — ao recarregar a página ela reaparece para este arquivo. O botão “Limpar resumo” só limpa a exibição desta sessão, não apaga as revisões salvas.
          </p>
          <Textarea rows={3} value={review.note} onChange={(e) => setReview((r) => ({ ...r, note: e.target.value }))}
            placeholder="Ex.: conferir por que 75 vendas viraram canceladas; ajustar o Total G3 da venda 20000158…" />
          <div className="flex flex-wrap items-center gap-2">
            <Select value={review.status} onValueChange={(v) => setReview((r) => ({ ...r, status: v }))}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pendente">Pendente</SelectItem>
                <SelectItem value="em-revisao">Em revisão</SelectItem>
                <SelectItem value="resolvido">Resolvido</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" onClick={saveReview}>Salvar revisão</Button>
            {review.updatedAt && <span className="text-xs text-muted-foreground">Salva em {fmtDate(review.updatedAt)}</span>}
          </div>
        </div>
      )}

      {openCat !== null && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{categoryLabel(openCat)} — {filtered.length} linha(s)</h3>
            <Input placeholder="Buscar por ID, SKU ou produto" value={search} onChange={(e) => setSearch(e.target.value)} className="w-72" />
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} />
              Só as marcadas para revisar
            </label>
            <Button variant="outline" size="sm" onClick={() => toggleFlagAll(true)}>Marcar todas como pendência</Button>
            <Button variant="ghost" size="sm" onClick={() => toggleFlagAll(false)}>Desmarcar todas</Button>
            <Button variant="ghost" size="sm" onClick={() => setOpenCat(null)}>Fechar lista</Button>
          </div>
          {filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma linha nesta categoria{onlyFlagged ? " marcada para revisar" : ""}.</p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-md border">
                <table className="tabular w-full text-sm">
                  <thead className="bg-muted text-left text-xs text-muted-foreground">
                    <tr><th className="p-2">Revisar</th><th className="p-2">ID da venda</th><th className="p-2">NF-e da venda</th><th className="p-2">SKU</th><th className="p-2">Produto</th><th className="p-2">Data</th><th className="p-2 text-right">Valor bruto</th><th className="p-2">Status</th><th className="p-2">Motivo</th><th className="p-2">Ação</th></tr>
                  </thead>
                  <tbody>{filtered.slice(0, visible).map((d) => (
                    <tr key={`${d.order_key}:${d.idx}`} className={`border-t ${review.flagged.includes(d.order_key) ? "bg-accent/40" : ""}`}>
                      <td className="p-2"><input type="checkbox" checked={review.flagged.includes(d.order_key)} onChange={() => toggleFlag(d.order_key)} title="Marcar para revisar depois" /></td>
                      <td className="whitespace-nowrap p-2 font-mono text-xs">{d.external_id}</td>
                      <td className="whitespace-nowrap p-2 font-mono text-xs">{d.invoice_number || "—"}</td>
                      <td className="p-2 font-mono text-xs">{d.sku || "—"}</td>
                      <td className="max-w-48 truncate p-2" title={d.title}>{d.title || "—"}</td>
                      <td className="whitespace-nowrap p-2">{d.sale_date ? fmtDate(d.sale_date) : "—"}</td>
                      <td className="whitespace-nowrap p-2 text-right">{fmtBRL(d.gross)}</td>
                      <td className="max-w-32 truncate p-2" title={d.status}>{d.status || "—"}</td>
                      <td className="p-2 text-xs">{d.reason}</td>
                      <td className="whitespace-nowrap p-2">
                        {(d.category === "cancelamento" || d.category === "cancelada" || d.category === "problema") && d.order_key.includes("|") && (
                          <Button variant="outline" size="sm" asChild title="Abrir a venda">
                            <a href={`/pedidos?venda=${encodeURIComponent(d.order_key)}`}>Abrir venda</a>
                          </Button>
                        )}
                        {d.category === "ignorada" && d.row && (
                          <Button variant="outline" size="sm" onClick={() => openEdit(d)} title="Corrigir os dados se preciso e salvar esta linha como venda (novo pacote)">
                            Salvar como venda
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {filtered.length > visible && (
                <Button variant="outline" size="sm" onClick={() => setVisible((v) => v + PAGE)}>
                  Mostrar mais ({filtered.length - visible} restantes)
                </Button>
              )}
            </>
          )}
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Salvar como venda</DialogTitle>
            <DialogDescription>
              Linha ignorada na importação — confira os dados, corrija se preciso e salve como um pacote novo da venda {editing?.detail.external_id}.
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="space-y-1">
                <label className="font-medium">SKU *</label>
                <Input value={editForm.sku} onChange={(e) => setEditForm((f) => ({ ...f, sku: e.target.value }))} />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Valor bruto (R$)</label>
                <Input inputMode="decimal" value={editForm.gross} onChange={(e) => setEditForm((f) => ({ ...f, gross: e.target.value }))} placeholder="0,00" />
              </div>
              <div className="space-y-1">
                <label className="font-medium">LANCE (m)</label>
                <Input inputMode="decimal" value={editForm.meters} onChange={(e) => setEditForm((f) => ({ ...f, meters: e.target.value }))} />
              </div>
              <div className="space-y-1">
                <label className="font-medium">NF-e</label>
                <Input value={editForm.invoice} onChange={(e) => setEditForm((f) => ({ ...f, invoice: e.target.value }))} />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Nº Pedido G3</label>
                <Input value={editForm.g3Order} onChange={(e) => setEditForm((f) => ({ ...f, g3Order: e.target.value }))} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
            <Button onClick={saveAsSale} disabled={savingSale}>{savingSale ? "Salvando…" : "Salvar como venda"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Recalcula recompra só em anos abertos — a RPC do banco mexeria em
 * 2024 (ano blindado) e nas vendas registradas de 2025, então o
 * cálculo roda aqui e só atualiza linhas fora dos anos blindados. */
async function recomputeRepeatCustomersOpenYears() {
  const all: RepeatOrderRow[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await supabase.from("orders")
      .select("id,channel,external_id,sale_date,is_repeat_customer")
      .order("sale_date", { ascending: true })
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  const updates = planRepeatCustomerUpdates(all);
  for (const flag of [true, false]) {
    const ids = updates.filter((u) => u.is_repeat_customer === flag).map((u) => u.id);
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from("orders").update({ is_repeat_customer: flag }).in("id", ids.slice(i, i + 200));
      if (error) throw error;
    }
  }
}

/** Limpar ano: apaga todos os pedidos de um ano aberto direto pelo app
 *  (Supabase), para subir a planilha de novo do zero. Ano blindado
 *  (2024) e ano de vendas existentes blindadas (2025) são bloqueados;
 *  a confirmação exige digitar o ano. Não apaga Custo G3 (sku_costs)
 *  nem ADS (ad_expenses) e não reseta sequência. */
function CleanYearPanel() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [years, setYears] = useState<number[]>(() => cleanYearOptions([]));
  const [year, setYear] = useState(2025);
  const [count, setCount] = useState<number | null>(null);
  const [confirm, setConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const blockReason = cleanYearBlockReason(year);

  // Anos presentes nos pedidos, para o seletor (além de 2025/2026 e do blindado).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const present = new Set<number>();
        for (let page = 0; ; page++) {
          const { data, error } = await supabase.from("orders")
            .select("sale_date").order("sale_date", { ascending: true })
            .range(page * 1000, page * 1000 + 999);
          if (error) throw error;
          for (const d of data) { const y = saleYear(d.sale_date); if (y != null) present.add(y); }
          if (data.length < 1000) break;
        }
        if (!cancelled) setYears(cleanYearOptions(present));
      } catch (e) {
        if (!cancelled) toast.error(errorMessage(e, "Erro ao listar os anos."));
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  const refreshCount = async (y: number) => {
    const { start, end } = yearRangeUtc(y);
    const { count: n, error } = await supabase.from("orders")
      .select("id", { count: "exact", head: true })
      .gte("sale_date", start).lt("sale_date", end);
    if (error) throw error;
    return n ?? 0;
  };

  // Quantas linhas serão apagadas, antes de qualquer confirmação.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCount(null);
    setConfirm("");
    setProgress(null);
    refreshCount(year)
      .then((n) => { if (!cancelled) setCount(n); })
      .catch((e) => { if (!cancelled) toast.error(errorMessage(e, "Erro ao contar os pedidos do ano.")); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, year]);

  const cleanYear = async () => {
    if (blockReason || !cleanYearConfirmed(confirm, year) || deleting) return;
    setDeleting(true);
    const { start, end } = yearRangeUtc(year);
    let done = 0;
    try {
      const total = await refreshCount(year);
      setCount(total);
      setProgress({ done: 0, total });
      // Apaga em lotes de ids dentro do intervalo do ano, com progresso.
      for (;;) {
        const { data, error } = await supabase.from("orders").select("id")
          .gte("sale_date", start).lt("sale_date", end).limit(500);
        if (error) throw error;
        if (!data.length) break;
        const { error: deleteError } = await supabase.from("orders")
          .delete().in("id", data.map((d) => d.id));
        if (deleteError) throw deleteError;
        done += data.length;
        setProgress({ done, total });
      }
      const remaining = await refreshCount(year);
      setCount(remaining);
      setConfirm("");
      qc.invalidateQueries({ queryKey: ["orders"] });
      if (remaining === 0) toast.success(`Ano ${year} limpo: ${done} pedido(s) apagado(s). Pode subir a planilha.`);
      else toast.warning(`Apagados ${done}, mas ainda restam ${remaining} pedido(s) de ${year} — confira e tente de novo.`);
    } catch (e) {
      toast.error(errorMessage(e, `Erro ao limpar ${year}.`));
      if (done > 0) {
        qc.invalidateQueries({ queryKey: ["orders"] });
        toast.warning(`${done} pedido(s) já foram apagados antes do erro.`);
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-md border border-destructive/30 bg-card p-4">
      <button type="button" onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-left text-sm font-medium">
        <span>Limpar ano</span>
        <span className="text-muted-foreground">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3 text-sm">
          <p className="text-muted-foreground">
            Apaga <strong>todos os pedidos</strong> do ano escolhido, para subir a planilha de novo do zero.
            Ano blindado não pode ser limpo. Custo G3 e ADS não são apagados.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label className="font-medium">Ano</label>
              <Select value={String(year)} onValueChange={(v) => setYear(Number(v))} disabled={deleting}>
                <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <p className="pb-2">
              {count === null
                ? "Contando pedidos…"
                : <><strong>{count}</strong> pedido(s) de {year} serão apagados.</>}
            </p>
          </div>
          {blockReason ? (
            <p className="font-medium text-destructive">{blockReason} Limpeza bloqueada.</p>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label className="font-medium">Digite {year} para confirmar</label>
                <Input value={confirm} onChange={(e) => setConfirm(e.target.value)}
                  placeholder={String(year)} inputMode="numeric" className="w-32" disabled={deleting} />
              </div>
              <Button variant="destructive" onClick={cleanYear}
                disabled={deleting || count === null || count === 0 || !cleanYearConfirmed(confirm, year)}>
                {deleting ? "Apagando…" : `Apagar pedidos de ${year}`}
              </Button>
              {progress && (
                <p className="pb-2 text-muted-foreground">
                  Apagados {progress.done} de {progress.total}…
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Importar() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [busyKind, setBusyKind] = useState<"ml" | "shopee" | "internal" | null>(null);
  const [lastFile, setLastFile] = useState<Partial<Record<"ml" | "shopee" | "internal", string>>>({});
  const [results, setResults] = useState<Result[]>([]);

  async function handle(file: File, kind: "ml" | "shopee") {
    setBusy(true);
    setBusyKind(kind);
    setLastFile((m) => ({ ...m, [kind]: file.name }));
    try {
      const buf = await file.arrayBuffer();
      const { rows, rejected } = kind === "ml" ? parseMercadoLivreWithRejections(buf) : parseShopeeWithRejections(buf);
      if (!rows.length && !rejected.length) throw new Error("Nenhuma venda encontrada. Confira se a planilha é do canal correto.");
      if (rejected.length) toast.warning(`${rejected.length} linha(s) rejeitada(s) por data ausente, sem ano ou inválida — clique em Rejeitadas no relatório para ver cada uma.`);
      const keys = [...new Set(rows.map((r) => r.order_key))];
      const existing = new Map<string, { is_cancelled: boolean; status: string; gross: number; refunds: number; discounts?: number | null; shipping_fees?: number | null; platform_fees?: number | null; bonuses?: number | null; other_fees?: number | null; reverse_shipping?: number | null; sale_date?: string | null; title?: string; buyer_name?: string; sku?: string; total_meters?: number | null; g3_cost?: number | null; g3_unit_cost?: number | null; invoice_number?: string | null; internal_order_id?: string | null; notes?: string | null }>();
      for (let i = 0; i < keys.length; i += 200) {
        const { data, error } = await supabase.from("orders").select("order_key,is_cancelled,status,gross,refunds,discounts,shipping_fees,platform_fees,bonuses,other_fees,reverse_shipping,sale_date,title,sku,total_meters,g3_cost,g3_unit_cost,invoice_number,internal_order_id,notes,quantity,doc_type,city,state,purpose,stock_source,is_ad_sale,cancel_invoice_number").in("order_key", keys.slice(i, i + 200));
        if (error) throw error;
        for (const d of data) existing.set(d.order_key, d);
      }
      // Todas as linhas já registradas com esses nºs de venda. Os
      // pré-cadastros manuais aguardando a plataforma (título e
      // cliente vazios — com preço/Custo G3 preenchidos ou não, e em
      // qualquer canal, inclusive Balcão/WhatsApp) são atualizados no
      // lugar pelo nº da venda, em vez de duplicar; linhas já
      // preenchidas a partir de um pré-cadastro (order_key de outro
      // canal) também, para a reimportação atualizar a mesma linha.
      // As demais linhas preenchidas vão junto só para a blindagem de
      // vendas existentes (2025) reconhecer a venda registrada e
      // barrar atualização/cancelamento/pacote novo. A chave é o nº
      // da venda; a lista fica na ordem dos volumes.
      // Mãe + filhas: buscar também as filhas já subidas separadas
      // para reaproveitar a linha como pacote da mãe, sem duplicar.
      const saleIds = [...new Set(rows.flatMap((r) => {
        const daughter = mlDaughterIdFromNotes(r.notes);
        return daughter ? [r.external_id, daughter] : [r.external_id];
      }))];
      const placeholders = new Map<string, PlaceholderRow[]>();
      for (let i = 0; i < saleIds.length; i += 200) {
        const { data, error } = await supabase.from("orders").select("order_key,channel,external_id,sku,title,gross,is_cancelled,status,refunds,discounts,shipping_fees,platform_fees,bonuses,other_fees,reverse_shipping,sale_date,total_meters,g3_cost,g3_unit_cost,invoice_number,internal_order_id,notes,quantity,doc_type,city,state,purpose,stock_source,is_ad_sale,cancel_invoice_number").in("external_id", saleIds.slice(i, i + 200));
        if (error) throw error;
        for (const d of data) {
          const awaiting = !d.title;
          const list = placeholders.get(d.external_id) ?? [];
          list.push({ ...d, awaiting });
          placeholders.set(d.external_id, list);
        }
      }
      for (const list of placeholders.values()) list.sort((a, b) => volumeOfOrderKey(a.order_key) - volumeOfOrderKey(b.order_key));
      const plan = planSync(rows, existing, placeholders);
      // Lotes homogêneos por formato: misturar update parcial (sem
      // state) com insert completo faz o PostgREST mandar state=NULL
      // e o banco recusar (23502). Campo opcional vazio nunca bloqueia.
      for (const group of groupOrderWritesByShape(dedupeOrderWrites(plan.toWrite) as Record<string, unknown>[])) {
        for (let i = 0; i < group.length; i += 500) {
          const chunk = group.slice(i, i + 500).map((r) => ({ ...r, updated_at: new Date().toISOString() }));
          const { error } = await supabase.from("orders").upsert(chunk as never[], { onConflict: "order_key" });
          if (error) throw error;
        }
      }
      await recomputeRepeatCustomersOpenYears();
      // Vendas que já existiam antes desta bruta (inclusive pré-
      // cadastro manual aguardando a plataforma e filha já subida):
      // completar venda existente NÃO marca problema. Só venda nova
      // sem o essencial vai para as Pendências, e campo que a
      // plataforma não traz (NF-e/Pedido G3/custo na Shopee, custo
      // no ML) nunca marca — COM PROBLEMA em Pedidos conta pelo
      // estado real, sem fila de revisão uma a uma.
      const platformChannel = kind === "ml" ? "mercadolivre" : "shopee";
      const segmentOf = (orderKey: string) => orderKey.split("|")[1] ?? "";
      const existingSegments = new Set<string>();
      for (const key of existing.keys()) {
        if (key.split("|")[0] === platformChannel) existingSegments.add(segmentOf(key));
      }
      for (const list of placeholders.values()) {
        for (const x of list) {
          const ch = x.channel ?? x.order_key.split("|")[0];
          if (ch === platformChannel || x.awaiting) existingSegments.add(segmentOf(x.order_key));
        }
      }
      // Estado final relido do banco, mãe concentrando as filhas
      // como pacotes da mesma venda.
      const finalRows: Order[] = [];
      for (let i = 0; i < saleIds.length; i += 200) {
        const { data, error } = await supabase.from("orders").select("*").in("external_id", saleIds.slice(i, i + 200));
        if (error) throw error;
        finalRows.push(...(data as Order[]));
      }
      const { data: costRows, error: costError } = await supabase.from("sku_costs").select("sku,description,unit_cost");
      if (costError) throw costError;
      const costs = buildCostMap(costRows ?? []);
      const bySale = new Map<string, Order[]>();
      for (const o of finalRows) {
        const key = saleIdentityKey(o);
        bySale.set(key, [...(bySale.get(key) ?? []), o]);
      }
      const problemDetails: ReviewDetail[] = [];
      for (const packages of bySale.values()) {
        const first = packages[0]!;
        // Venda que já existia: a bruta só completou — não marca.
        const segments = [segmentOf(first.order_key),
          ...packages.map((x) => mlDaughterIdFromNotes(x.notes)).filter((x): x is string => !!x)];
        if (segments.some((s) => existingSegments.has(s))) continue;
        const problems = essentialProblems(first.channel, saleProblems(packages, costs));
        if (!problems.length) continue;
        problemDetails.push({
          order_key: first.order_key, channel: first.channel, external_id: first.external_id,
          sku: first.sku ?? "", title: "", buyer_name: "", sale_date: first.sale_date ?? null,
          gross: packages.reduce((sum, x) => sum + (Number(x.gross) || 0), 0),
          status: first.status ?? "", category: "problema", idx: 0,
          invoice_number: packages.find((x) => x.invoice_number)?.invoice_number ?? "",
          reason: problemNoteFor(first.channel, problems),
        } as ReviewDetail);
      }
      const rejectedDetails = rejected.map(toRejectedDetail);
      const baseDetails = [...plan.details.map((d, i) => toReviewDetail(d, i)), ...rejectedDetails.map((d, i) => ({ ...d, idx: plan.details.length + i }))];
      setResults((r) => [{
        file: file.name, at: new Date().toISOString(), kind: "platform", total: rows.length + rejected.length,
        dedupedTotal: plan.dedupedTotal, duplicates: plan.duplicates, rejected: rejected.length,
        created: plan.created, cancelled: plan.cancelled, updated: plan.updated, skipped: plan.skipped,
        problems: problemDetails.length,
        details: [...baseDetails, ...problemDetails.map((d, i) => ({ ...d, idx: baseDetails.length + i }))],
      }, ...r]);
      if (problemDetails.length) toast.warning(`${problemDetails.length} venda(s) nova(s) sem o essencial — apontadas na aba Pendências.`);
      toast.success(`${file.name}: ${plan.created} novas, ${plan.cancelled} cancelamentos${rejected.length ? `, ${rejected.length} rejeitada(s)` : ""}`);
      if (plan.redundantExisting.length) toast.warning(`${plan.redundantExisting.length} linha(s) redundante(s) de venda mãe/filhas já subidas identificada(s) (${plan.redundantExisting.map((r) => r.external_id).join(", ")}) — nada foi apagado; limpeza só com backup e confirmação.`);
      qc.invalidateQueries({ queryKey: ["orders"] });
    } catch (e) {
      toast.error(errorMessage(e, "Erro ao importar"));
    } finally {
      setBusy(false);
      setBusyKind(null);
    }
  }

  async function handleInternal(file: File) {
    setBusy(true);
    setBusyKind("internal");
    setLastFile((m) => ({ ...m, internal: file.name }));
    try {
      const { rows, rejected } = parseInternalWithRejections(await file.arrayBuffer());
      if (!rows.length && !rejected.length) throw new Error("Nenhuma linha encontrada. A planilha precisa ter a coluna N.º de venda (ou VENDA) e METRAGEM, N° Pedido G3 ou SKU.");
      if (rejected.length) toast.warning(`${rejected.length} linha(s) rejeitada(s) por data inválida — clique em Rejeitadas no relatório para ver cada uma e marcar como pendência.`);
      const ids = [...new Set(rows.map((r) => r.external_id))];
      const existing: Existing[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("orders").select("order_key,external_id,sku,channel,is_cancelled,status,refunds,gross,sale_date,title,quantity,city,state,platform_fees,shipping_fees,reverse_shipping,other_fees,discounts,bonuses,total_meters,g3_cost,g3_unit_cost,invoice_number,cancel_invoice_number,internal_order_id,notes,purpose,stock_source,is_ad_sale,doc_type").in("external_id", ids.slice(i, i + 200));
        if (error) throw error;
        existing.push(...data);
      }
      const plan = planInternal(rows, existing);
      const now = new Date().toISOString();
      for (const list of [dedupeOrderWrites(plan.updates), dedupeOrderWrites(plan.inserts)] as Record<string, unknown>[][]) {
        // Mesmo cuidado do caminho de plataforma: lote homogêneo por
        // formato, senão chave ausente vira NULL no upsert (23502).
        for (const group of groupOrderWritesByShape(list)) {
          for (let i = 0; i < group.length; i += 500) {
            const chunk = group.slice(i, i + 500).map((r) => ({ ...r, updated_at: now })) as never[];
            const { error } = await supabase.from("orders").upsert(chunk, { onConflict: "order_key" });
            if (error) throw error;
          }
        }
      }
      await recomputeRepeatCustomersOpenYears();
      // Contagens disjuntas, direto dos detalhes: inserida + complementada
      // + cancelada + ignorada = total de linhas da planilha.
      const count = (cat: string) => plan.details.filter((d) => d.category === cat).length;
      const rejectedDetails = rejected.map(toRejectedDetail);
      setResults((r) => [{
        file: file.name, at: new Date().toISOString(), kind: "internal", total: rows.length + rejected.length,
        dedupedTotal: rows.length, duplicates: 0, rejected: rejected.length,
        created: count("inserida"), cancelled: count("cancelada"), updated: count("complementada"), skipped: count("ignorada"),
        details: [...plan.details.map((d, i) => toReviewDetail(d, i)), ...rejectedDetails.map((d, i) => ({ ...d, idx: plan.details.length + i }))],
      }, ...r]);
      toast.success(`${file.name}: ${plan.updates.length} complementadas, ${plan.inserts.length} novas${rejected.length ? `, ${rejected.length} rejeitada(s)` : ""}`);
      qc.invalidateQueries({ queryKey: ["orders"] });
    } catch (e) {
      toast.error(errorMessage(e, "Erro ao importar"));
    } finally {
      setBusy(false);
      setBusyKind(null);
    }
  }

  // Caixa de upload: a área inteira é clicável (não só o "Escolher
  // arquivo"), aceita arrastar o arquivo para dentro e fica verde
  // enquanto aquela planilha está sendo processada.
  const Picker = ({ kind, label, hint, accept, onFile }: {
    kind: "ml" | "shopee" | "internal"; label: string; hint: string; accept: string;
    onFile: (f: File) => void;
  }) => {
    const processing = busyKind === kind;
    const fileName = lastFile[kind];
    return (
      <div className="rounded-md border bg-card p-4">
        <h2 className="font-medium">{label}</h2>
        <p className="mb-3 text-xs text-muted-foreground">{hint}</p>
        <label
          className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed px-4 py-6 text-center text-sm transition-colors ${processing ? "border-green-600 bg-green-50 text-green-800 dark:bg-green-950/40 dark:text-green-200" : "border-muted-foreground/40 hover:border-primary hover:bg-muted/50"}`}
          onDragOver={(e) => { e.preventDefault(); }}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f && !busy) onFile(f);
          }}
        >
          <span className="font-medium">
            {processing ? "Processando…" : "Clique aqui para escolher a planilha"}
          </span>
          <span className="text-xs text-muted-foreground">
            {processing && fileName ? `Enviando ${fileName} — aguarde` : fileName ? `Último arquivo: ${fileName}` : "ou arraste o arquivo para cá (.xlsx)"}
          </span>
          <input type="file" accept={accept} disabled={busy} className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
        </label>
      </div>
    );
  };

  return (
    <div className="max-w-4xl space-y-4">
      <h1 className="text-lg font-semibold">Importar planilhas</h1>
      <p className="text-sm text-muted-foreground">
        Vendas já existentes (mesmo ID + SKU) não são duplicadas. Se uma venda passou para cancelada, reembolsada ou devolvida, o status e os estornos são atualizados. Uma planilha antiga nunca desfaz um cancelamento.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {Picker({ kind: "ml", label: "Mercado Livre", hint: "Relatório de Vendas (.xlsx), aba 'Vendas BR', cabeçalho na linha 6.", accept: ".xlsx,.xls", onFile: (f) => handle(f, "ml") })}
        {Picker({ kind: "shopee", label: "Shopee", hint: "Exportação de pedidos (.xlsx), aba 'orders', cabeçalho na linha 1.", accept: ".xlsx,.xls", onFile: (f) => handle(f, "shopee") })}
      </div>
      {Picker({ kind: "internal", label: "Planilha interna Ccabos (complemento e histórico)", hint: "Cruza pela coluna VENDA + SKU. Venda já importada: recebe NF-e, NF-e de devolução, Pedido G3, metragem, Total G3, estoque (Full/Ccabos) e recompra, e é cancelada se houver devolução. Venda que não existe no sistema é criada com os valores da planilha. Sem coluna de Full, o estoque fica como Ccabos.", accept: ".xlsx,.xls,.csv", onFile: handleInternal })}
      {busy && <p className="text-sm">Processando…</p>}
      {results.map((r) => (
        <ResultPanel key={`${r.file}:${r.at}`} result={r}
          onDetailSaved={(idx) => setResults((rs) => rs.map((x) =>
            x.file === r.file && x.at === r.at
              ? { ...x, details: x.details.filter((d) => d.idx !== idx), skipped: Math.max(0, x.skipped - 1), created: x.created + 1 }
              : x,
          ))} />
      ))}
      {results.length > 0 && (
        <div className="space-y-1">
          <Button variant="outline" size="sm" onClick={() => setResults([])}>Limpar resumo</Button>
          <p className="text-xs text-muted-foreground">Limpa só a exibição desta sessão — as revisões salvas neste navegador não são apagadas.</p>
        </div>
      )}
      <CleanYearPanel />
    </div>
  );
}
