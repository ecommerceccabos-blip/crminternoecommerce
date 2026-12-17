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
import { g3PrintPreview, hasG3PrintFields, parseG3PrintText } from "@/lib/g3-print";
import { hasMlPrintFields, looksLikePlatformPrint, mlPrintPreview, parseMlPrintText } from "@/lib/ml-print";
import { joinPdfTextItems, joinSalePdfPages, saleFileKind, salePdfPageNumbers, type PdfTextItem } from "@/lib/sale-file";
import { missingReadingFields, readingChecklist, type ReadingChecklistKey } from "@/lib/reading-checklist";
import { saleFinancialSummary } from "@/lib/platform-account";

/** OCR leve no navegador (tesseract.js via CDN, sem chave): a
 *  imagem enviada não sai do aparelho. Carrega só ao subir um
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

/** Leitor de PDF no navegador (pdf.js via CDN, sem chave): lê as
 *  DUAS primeiras páginas do arquivo da venda — a 1ª é a venda e
 *  a 2ª traz as Observações com o Pedido G3. Carrega só ao subir
 *  um PDF, igual ao OCR. */
type PdfPageLike = {
  getTextContent: () => Promise<{ items: PdfTextItem[] }>;
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }) => { promise: Promise<void> };
};
type PdfJsLike = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (o: { data: ArrayBuffer }) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<PdfPageLike> }> };
};
let pdfJsPromise: Promise<PdfJsLike> | null = null;
function loadPdfJs(): Promise<PdfJsLike> {
  const w = window as unknown as { pdfjsLib?: PdfJsLike };
  if (w.pdfjsLib) return Promise.resolve(w.pdfjsLib);
  pdfJsPromise ??= new Promise<PdfJsLike>((resolve, reject) => {
    const base = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build";
    const s = document.createElement("script");
    s.src = `${base}/pdf.min.js`;
    s.onload = () => {
      if (!w.pdfjsLib) { reject(new Error("pdf")); return; }
      w.pdfjsLib.GlobalWorkerOptions.workerSrc = `${base}/pdf.worker.min.js`;
      resolve(w.pdfjsLib);
    };
    s.onerror = () => { pdfJsPromise = null; reject(new Error("pdf")); };
    document.head.appendChild(s);
  });
  return pdfJsPromise;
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
  // Print da plataforma (ML/Shopee): dinheiro total da venda,
  // editável para conferir; grava uma vez só ao salvar. Título
  // nunca sobe: nome é o cadastrado por SKU (sku_costs.description).
  gross: "",
  platformFees: "",
  shippingFees: "",
  coupon: "",
  bonuses: "",
  refunds: "",
  otherFees: "",
  reverseShipping: "",
  // Total do documento lido do arquivo: fica guardado na leitura,
  // fora da tela e fora do resumo financeiro simplificado.
  documentTotal: "",
  // Publicidade lida no arquivo: só para a Taxa de publicidade
  // (10% do bruto) dentro da sobra do pedido; não grava is_ad_sale
  // (planilha completa; dashboard usa total da aba ADS).
  isAdSale: false,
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
  const skuNames = costsQuery.data?.names ?? {};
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
      setPrintPreviews({});
      setPrintError("");
      setReadKeys(new Set());
      setManualKeys(new Set());
    }
  }, [open]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Print do G3: prévia do que o OCR reconheceu, para conferir
  // antes de salvar — nunca salva sozinho.
  type PrintSource = "g3" | "plataforma";
  const [printPreviews, setPrintPreviews] = useState<Partial<Record<PrintSource, { url?: string; rows: { label: string; value: string }[] }>>>({});
  const [printError, setPrintError] = useState("");
  const [readingPrint, setReadingPrint] = useState(false);
  // Conferência da leitura: campos reconhecidos no arquivo e
  // campos de data/quantidade mexidos na mão (os dois já vêm
  // pré-preenchidos, então só contam se lidos ou editados).
  const [readKeys, setReadKeys] = useState<Set<ReadingChecklistKey>>(new Set());
  const [manualKeys, setManualKeys] = useState<Set<ReadingChecklistKey>>(new Set());
  const markManual = (key: ReadingChecklistKey) => setManualKeys((prev) => new Set(prev).add(key));

  function applySaleText(text: string, url?: string) {
    setPrintError("");
    try {
      const moneyStr = (n?: number) => (n != null ? n.toFixed(2).replace(".", ",") : undefined);
      // Arquivo da venda: detecta G3 e/ou plataforma e mescla
      // no mesmo pedido para conferir.
      const g3Fields = parseG3PrintText(text);
      const mlFields = parseMlPrintText(text);
      const isG3 = /espelho\s+do\s+pedido|venda\s+n[úu]mero|pedido\s+g3|data\s+entrada/i.test(text) && hasG3PrintFields(g3Fields);
      const isPlatform = looksLikePlatformPrint(text) && hasMlPrintFields(mlFields);
      const sources: PrintSource[] = [
        ...(isG3 ? ["g3" as const] : []),
        ...(isPlatform ? ["plataforma" as const] : []),
      ];
      if (!sources.length) {
        // Sem cara clara, tenta o leitor que reconhecer algo.
        if (hasG3PrintFields(g3Fields) && (g3Fields.g3Order || g3Fields.invoice || g3Fields.meters != null)) sources.push("g3");
        else if (hasMlPrintFields(mlFields)) sources.push("plataforma");
        else if (hasG3PrintFields(g3Fields)) sources.push("g3");
      }
      if (!sources.length) throw new Error("empty");
      const recognized = new Set<ReadingChecklistKey>();
      const mark = (key: ReadingChecklistKey, value: unknown) => { if (value != null && value !== "") recognized.add(key); };
      if (sources.includes("g3")) {
        mark("saleNumber", g3Fields.saleNumber); mark("date", g3Fields.date);
        mark("sku", g3Fields.sku); mark("quantity", g3Fields.quantity);
        mark("meters", g3Fields.meters); mark("g3Order", g3Fields.g3Order);
        mark("invoice", g3Fields.invoice); mark("customerName", g3Fields.customerName);
        mark("document", g3Fields.document); mark("address", g3Fields.address);
        mark("neighborhood", g3Fields.neighborhood); mark("city", g3Fields.city);
        mark("state", g3Fields.state); mark("cep", g3Fields.cep);
      }
      if (sources.includes("plataforma")) {
        mark("saleNumber", mlFields.saleNumber); mark("date", mlFields.date);
        mark("sku", mlFields.sku); mark("quantity", mlFields.quantity);
        mark("meters", mlFields.meters); mark("g3Order", mlFields.g3Order);
        mark("invoice", mlFields.invoice); mark("customerName", mlFields.customerName);
        mark("document", mlFields.document); mark("address", mlFields.address);
        mark("neighborhood", mlFields.neighborhood); mark("city", mlFields.city);
        mark("state", mlFields.state); mark("cep", mlFields.cep);
        mark("gross", mlFields.gross); mark("platformFees", mlFields.platformFees);
        mark("shippingFees", mlFields.shippingFees); mark("coupon", mlFields.coupon);
        mark("bonuses", mlFields.bonuses);
      }
      setReadKeys((prev) => new Set([...prev, ...recognized]));
      for (const resolved of sources) {
      let rows: { label: string; value: string }[];
      if (resolved === "g3") {
        const fields = g3Fields;
        rows = g3PrintPreview(fields);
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
      } else {
        const fields = mlFields;
        rows = mlPrintPreview(fields);
        setForm((prev) => ({
          ...prev,
          ...(fields.saleNumber ? { orderNumber: fields.saleNumber } : {}),
          ...(fields.date ? { date: fields.date } : {}),
          ...(fields.time ? { time: fields.time } : {}),
          ...(fields.invoice ? { invoice: fields.invoice } : {}),
          ...(fields.g3Order ? { g3Order: fields.g3Order } : {}),
          ...(fields.customerName ? { customerName: fields.customerName } : {}),
          ...(fields.document ? { document: fields.document } : {}),
          ...(fields.address ? { address: fields.address } : {}),
          ...(fields.neighborhood ? { neighborhood: fields.neighborhood } : {}),
          ...(fields.city ? { city: fields.city } : {}),
          ...(fields.state ? { state: fields.state } : {}),
          ...(fields.cep ? { cep: fields.cep } : {}),
          ...(moneyStr(fields.gross) ? { gross: moneyStr(fields.gross)! } : {}),
          ...(moneyStr(fields.platformFees) ? { platformFees: moneyStr(fields.platformFees)! } : {}),
          ...(moneyStr(fields.shippingFees) ? { shippingFees: moneyStr(fields.shippingFees)! } : {}),
          ...(moneyStr(fields.coupon) ? { coupon: moneyStr(fields.coupon)! } : {}),
          ...(moneyStr(fields.bonuses) ? { bonuses: moneyStr(fields.bonuses)! } : {}),
          ...(moneyStr(fields.refunds) ? { refunds: moneyStr(fields.refunds)! } : {}),
          ...(moneyStr(fields.otherFees) ? { otherFees: moneyStr(fields.otherFees)! } : {}),
          ...(moneyStr(fields.reverseShipping) ? { reverseShipping: moneyStr(fields.reverseShipping)! } : {}),
          ...(moneyStr(fields.totalToReceive) ? { documentTotal: moneyStr(fields.totalToReceive)! } : {}),
          ...(fields.isAdSale ? { isAdSale: true } : {}),
        }));
        setPkgFields((prev) => prev.map((p, j) => (j === 0
          ? withG3Suggestion(p, {
              ...(fields.sku ? { sku: fields.sku } : {}),
              ...(fields.quantity != null ? { quantity: String(fields.quantity) } : {}),
              ...(fields.meters != null ? { meters: String(fields.meters).replace(".", ",") } : {}),
            }, costs)
          : p)));
      }
      setPrintPreviews((prev) => {
        if (prev[resolved]?.url) URL.revokeObjectURL(prev[resolved]!.url!);
        return { ...prev, [resolved]: { url, rows } };
      });
      }
      toast.success("Pedido preenchido — confira ou edite antes de finalizar.");
      return true;
    } catch (e) {
      if (url) URL.revokeObjectURL(url);
      const msg = e instanceof Error && e.message === "empty"
        ? "Não consegui reconhecer dados nesse arquivo. Suba o arquivo de novo ou preencha manualmente."
        : "Não consegui ler esse arquivo agora. Preencha manualmente ou tente de novo.";
      setPrintError(msg); toast.error(msg);
      return false;
    }
  }

  async function readSaleImage(file: File) {
    setPrintError("");
    setReadingPrint(true);
    const url = URL.createObjectURL(file);
    try {
      const Tesseract = await loadTesseract();
      const { data } = await Tesseract.recognize(file, "por+eng");
      applySaleText(data.text ?? "", url);
    } catch {
      URL.revokeObjectURL(url);
      const msg = "Não consegui ler essa imagem agora. Suba de novo ou preencha manualmente.";
      setPrintError(msg); toast.error(msg);
    } finally {
      setReadingPrint(false);
    }
  }

  // Subir arquivo da venda (único jeito): imagem vai direto ao
  // OCR; PDF lê as duas primeiras páginas (1ª venda, 2ª
  // Observações/Pedido G3; sem texto legível ou sem reconhecer
  // nada, renderiza as páginas e cai no OCR). Os dados vão para
  // a prévia/campos conferir — nada salva sozinho.
  const saleFileRef = useRef<HTMLInputElement>(null);
  async function readSaleFile(file: File) {
    if (readingPrint) return;
    const kind = saleFileKind(file);
    if (!kind) {
      const msg = "Arquivo não reconhecido — suba o PDF da venda ou uma imagem (print).";
      setPrintError(msg); toast.error(msg);
      return;
    }
    if (kind === "image") { void readSaleImage(file); return; }
    setPrintError("");
    setReadingPrint(true);
    try {
      const pdfjs = await loadPdfJs();
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const pages = await Promise.all(salePdfPageNumbers(doc.numPages).map((n) => doc.getPage(n)));
      let text = joinSalePdfPages(await Promise.all(pages.map(async (page) => joinPdfTextItems((await page.getTextContent()).items))));
      const recognized = hasG3PrintFields(parseG3PrintText(text)) || hasMlPrintFields(parseMlPrintText(text));
      // Texto da 1ª página legível mas Pedido G3 não veio (a
      // anotação fica nas Observações da 2ª página e o texto dela
      // pode vir quebrado): renderiza SÓ a 2ª página e lê no OCR,
      // juntando ao texto antes de preencher — sem isso o G3 fica
      // vazio mesmo com o resto todo lido.
      if (text.length >= 40 && recognized && pages.length > 1 && !parseMlPrintText(text).g3Order) {
        try {
          const page = pages[1]!;
          const viewport = page.getViewport({ scale: 2 });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport }).promise;
            const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
            if (blob) {
              const Tesseract = await loadTesseract();
              const { data } = await Tesseract.recognize(new File([blob], "venda-pagina-2.png", { type: "image/png" }), "por+eng");
              if (data.text?.trim()) text = joinSalePdfPages([text, data.text]);
            }
          }
        } catch { /* OCR da 2ª página é reserva: segue com o texto */ }
      }
      if (text.length >= 40 && recognized && applySaleText(text)) return;
      // Sem texto legível (PDF escaneado/print): renderiza as
      // páginas lidas e lê com o mesmo OCR da imagem.
      const Tesseract = await loadTesseract();
      const ocrTexts: string[] = [];
      let previewUrl = "";
      for (const [index, page] of pages.entries()) {
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("pdf");
        await page.render({ canvasContext: ctx, viewport }).promise;
        const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
        if (!blob) throw new Error("pdf");
        if (index === 0) previewUrl = canvas.toDataURL("image/png");
        const { data } = await Tesseract.recognize(new File([blob], `venda-pagina-${index + 1}.png`, { type: "image/png" }), "por+eng");
        ocrTexts.push(data.text ?? "");
      }
      applySaleText(joinSalePdfPages(ocrTexts), previewUrl);
    } catch {
      const msg = "Não consegui ler esse PDF agora. Suba de novo ou preencha manualmente.";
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
    setPrintPreviews((prev) => { Object.values(prev).forEach((v) => v?.url && URL.revokeObjectURL(v.url)); return {}; });
    setPrintError("");
    setReadKeys(new Set());
    setManualKeys(new Set());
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
      packages.push({ sku: f.sku.trim(), quantity: qty, totalMeters: meters ?? 0, g3Cost: g3, g3UnitCost: f.g3Auto ? (costs[f.sku.trim()] ?? null) : null, });
    }
    const moneyFields = [
      ["Bruto", form.gross], ["Taxas da plataforma", form.platformFees], ["Frete", form.shippingFees],
      ["Cupom", form.coupon], ["Bônus", form.bonuses], ["Estorno", form.refunds],
      ["Outras taxas", form.otherFees], ["Envio reverso", form.reverseShipping],
    ] as const;
    const money: Record<string, number> = {};
    for (const [label, v] of moneyFields) {
      const n = parseMoney(v);
      if (Number.isNaN(n) || (n ?? 0) < 0) {
        const msg = `${label} inválido — informe um valor maior ou igual a 0.`;
        setError(msg); toast.error(msg); return;
      }
      money[label] = n ?? 0;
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
        gross: money["Bruto"],
        platformFees: money["Taxas da plataforma"],
        shippingFees: money["Frete"],
        discounts: money["Cupom"],
        bonuses: money["Bônus"],
        refunds: money["Estorno"],
        otherFees: money["Outras taxas"],
        reverseShipping: money["Envio reverso"],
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

  // Conferência campo a campo de qualquer leitura (G3/plataforma):
  // o que está faltando fica destacado em vermelho antes de
  // finalizar; preencher/editar o campo tira ele dos faltantes.
  const hasReading = Object.keys(printPreviews).length > 0;
  const checklistValues = {
    saleNumber: form.orderNumber,
    date: !!form.date && (readKeys.has("date") || manualKeys.has("date")),
    sku: pkgFields[0]?.sku,
    quantity: (readKeys.has("quantity") || manualKeys.has("quantity")) ? pkgFields[0]?.quantity : "",
    meters: pkgFields[0]?.meters,
    g3Order: form.g3Order,
    invoice: form.invoice,
    customerName: form.customerName,
    document: form.document,
    address: form.address,
    neighborhood: form.neighborhood,
    city: form.city,
    state: form.state,
    cep: form.cep,
    gross: form.gross,
    platformFees: form.platformFees,
    shippingFees: form.shippingFees,
    coupon: form.coupon,
    bonuses: form.bonuses,
  };
  const checklist = readingChecklist(checklistValues);
  const missing = missingReadingFields(checklistValues);
  // Resumo financeiro simplificado, só dois blocos:
  // TOTAL LÍQUIDO = Bruto + Bônus - Taxas - Frete - Cupom;
  // SOBRA = Total líquido - Custo total G3 (publicidade deduz
  // 10% do bruto em linha separada, só dentro do pedido).
  // Outras taxas/envio reverso/estorno/total do documento lidos
  // do arquivo continuam gravando, mas fora da tela e do resumo.
  const accountMoney = {
    gross: parseMoney(form.gross), platformFees: parseMoney(form.platformFees),
    shippingFees: parseMoney(form.shippingFees), coupon: parseMoney(form.coupon),
    bonuses: parseMoney(form.bonuses),
  };
  const accountInvalid = Object.values(accountMoney).some((v) => Number.isNaN(v) || (v ?? 0) < 0);
  // Custo de cada pacote = digitado/sugerido no campo; vazio,
  // tenta preço do metro × LANCE × qtd do SKU cadastrado; sem
  // isso, pacote fica como faltante na sobra.
  const packageCosts = pkgFields.slice(0, pkgCount).map((p) => {
    const typed = parseMoney(p.g3);
    if (typed != null && !Number.isNaN(typed) && typed >= 0) return typed;
    const meters = parseDecimal(p.meters);
    const qty = parseDecimal(p.quantity);
    return meters != null && !Number.isNaN(meters)
      ? suggestedManualG3(p.sku, meters, costs, qty)
      : null;
  });
  const summary = saleFinancialSummary({ ...accountMoney, packageCosts, isAdSale: form.isAdSale });

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>NOVO PEDIDO</DialogTitle>
          <DialogDescription>Suba o arquivo da venda (PDF ou imagem). Confira ou edite os campos antes de finalizar — nada é salvo automaticamente.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); if (!saving) void save(); }}>
          <div className="col-span-2 space-y-2">
            <div className="space-y-1">
              <label className="font-medium">NOVO PEDIDO — suba o arquivo da venda</label>
              <input ref={saleFileRef} type="file" accept=".pdf,application/pdf,image/*" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readSaleFile(f); }} />
              <div>
                <Button type="button" variant="outline" disabled={readingPrint} onClick={() => saleFileRef.current?.click()}>
                  {readingPrint ? "Lendo arquivo…" : "Subir arquivo da venda (PDF ou imagem)"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Do PDF eu leio as duas primeiras páginas: a venda e as Observações (Pedido G3). Depois confira ou edite os campos e finalize quando estiver certo.</p>
              <div className="space-y-1 pt-1">
                <label className="font-medium">Observação</label>
                <Textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Observação (opcional)" />
              </div>
            </div>
            {printError && <p className="text-sm text-destructive">{printError}</p>}
            {(["g3", "plataforma"] as const).map((src) => printPreviews[src] && (
              <div key={src} className="flex gap-3">
                {printPreviews[src]!.url && <img src={printPreviews[src]!.url} alt="Arquivo da venda" className="max-h-28 rounded border object-contain" />}
                <div className="text-xs">
                  <p className="font-medium">Dados identificados — confira ou edite nos campos abaixo:</p>
                  <ul className="mt-1 space-y-0.5">
                    {printPreviews[src]!.rows.map((r) => (
                      <li key={r.label}>{r.label}: <strong>{r.value}</strong></li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}
            {hasReading && (
              <div className={`rounded-md border p-3 ${missing.length ? "border-destructive bg-destructive/5" : "border-green-600 bg-green-600/5"}`}>
                <p className={`font-medium ${missing.length ? "text-destructive" : "text-green-700"}`}>
                  {missing.length
                    ? `Conferência da leitura — FALTANDO ${missing.length}: ${missing.map((f) => f.label).join(", ")}`
                    : "Conferência da leitura — todos os campos preenchidos"}
                </p>
                <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  {checklist.map((f) => (
                    <li key={f.key} className={f.present
                      ? "rounded-full border border-green-600/40 bg-green-600/10 px-2 py-0.5 text-green-800"
                      : "rounded-full border border-destructive bg-destructive px-2 py-0.5 font-bold text-destructive-foreground"}>
                      {f.present ? `✓ ${f.label}` : `⚠ FALTA ${f.label}`}
                    </li>
                  ))}
                </ul>
                {missing.length > 0 && (
                  <p className="mt-2 text-xs text-destructive">Confira os faltantes em vermelho e preencha/edite nos campos abaixo antes de finalizar.</p>
                )}
              </div>
            )}
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Nº do Pedido *</label>
            <Input value={form.orderNumber} onChange={(e) => set({ orderNumber: e.target.value })} placeholder="#200001... ou só o número" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Pacotes</label>
            <Input type="number" min={1} max={9} step={1} value={form.packages} onChange={(e) => set({ packages: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Data</label>
            <Input type="date" value={form.date} onChange={(e) => { markManual("date"); set({ date: e.target.value }); }} />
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
                {skuNames[pkgFields[0]!.sku.trim()] && <p className="text-xs text-muted-foreground">{skuNames[pkgFields[0]!.sku.trim()]}</p>}
              </div>
              <div className="space-y-1">
                <label className="font-medium">Quantidade</label>
                <Input type="number" min={1} step={1} value={pkgFields[0]!.quantity} onChange={(e) => { markManual("quantity"); setPackage(0, { quantity: e.target.value }); }} />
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
                      {skuNames[pkgFields[i]!.sku.trim()] && <p className="text-xs text-muted-foreground">{skuNames[pkgFields[i]!.sku.trim()]}</p>}
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium">Quantidade</label>
                      <Input type="number" min={1} step={1} value={pkgFields[i]!.quantity} onChange={(e) => { if (i === 0) markManual("quantity"); setPackage(i, { quantity: e.target.value }); }} />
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
          {/* Ao lado do Custo G3 fica o Nº Pedido G3; embaixo, o cupom fiscal (NF-e)
              (pedido dele pelo print em 2026-12-16). */}
          <div className="space-y-1">
            <label className="font-medium">Nº Pedido G3</label>
            <Input value={form.g3Order} onChange={(e) => set({ g3Order: e.target.value })} placeholder="Pedido G3 (opcional)" />
          </div>
          <div className="col-span-2 space-y-1">
            <label className="font-medium">Cupom fiscal (NF-e)</label>
            <Input value={form.invoice} onChange={(e) => set({ invoice: e.target.value })} placeholder="Nº do cupom fiscal / NF-e (opcional)" />
            <p className="text-xs text-muted-foreground">Série automática quando a planilha completar: Mercado Livre série 02 · Shopee série 04.</p>
          </div>
          {/* Dados do cliente vindos do print do G3: só aparecem
              quando o print reconheceu algum, editáveis para
              conferir/corrigir antes de salvar. Endereço/bairro
              gravam na observação (sem campo próprio no pedido). */}
          {(form.customerName || form.document || form.address || form.neighborhood || form.city || form.state || form.cep) && (
            <fieldset className="col-span-2 space-y-2 rounded-md border p-3">
              <legend className="px-1 font-medium">Cliente — confira ou edite</legend>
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
          {(form.gross || form.platformFees || form.shippingFees || form.coupon || form.bonuses) && (
            <fieldset className="col-span-2 space-y-2 rounded-md border p-3">
              <legend className="px-1 font-medium">Plataforma — confira ou edite</legend>
              <div className="grid grid-cols-2 gap-3">
                {([
                  ["Bruto total (R$)", "gross"], ["Taxas plataforma (R$)", "platformFees"],
                  ["Frete (R$)", "shippingFees"], ["Cupom/desconto (R$)", "coupon"],
                  ["Bônus (R$)", "bonuses"],
                ] as const).map(([label, key]) => (
                  <div key={key} className="space-y-1">
                    <label className="font-medium">{label}</label>
                    <Input inputMode="decimal" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} placeholder="0,00" />
                  </div>
                ))}
              </div>
              {accountInvalid ? (
                <p className="text-destructive">Confira os valores: algum está inválido ou negativo.</p>
              ) : (
                <>
                  <div className="rounded-md border p-3">
                    <p className="font-medium">1. TOTAL LÍQUIDO DA VENDA</p>
                    <dl className="mt-2 space-y-1">
                      <div className="flex justify-between"><dt>Bruto (+)</dt><dd>{fmtBRL(summary.gross)}</dd></div>
                      <div className="flex justify-between"><dt>Bônus (+)</dt><dd>{fmtBRL(summary.bonuses)}</dd></div>
                      <div className="flex justify-between"><dt>Taxas (−)</dt><dd>- {fmtBRL(summary.platformFees)}</dd></div>
                      <div className="flex justify-between"><dt>Frete (−)</dt><dd>- {fmtBRL(summary.shippingFees)}</dd></div>
                      <div className="flex justify-between"><dt>Cupom/desconto (−)</dt><dd>- {fmtBRL(summary.coupon)}</dd></div>
                      <div className="flex justify-between border-t pt-1"><dt className="font-medium">TOTAL LÍQUIDO</dt><dd><strong>{fmtBRL(summary.netTotal)}</strong></dd></div>
                    </dl>
                  </div>
                  <div className={`rounded-md border p-3 ${summary.remainder < 0 ? "border-destructive bg-destructive/5" : summary.remainder > 0 ? "border-green-600 bg-green-600/5" : ""}`}>
                    <p className="font-medium">2. SOBRA DA VENDA</p>
                    <dl className="mt-2 space-y-1">
                      <div className="flex justify-between"><dt>Total líquido da venda</dt><dd>{fmtBRL(summary.netTotal)}</dd></div>
                      {form.isAdSale && <div className="flex justify-between"><dt>Taxa de publicidade (10%) (−)</dt><dd>- {fmtBRL(summary.adFee)}</dd></div>}
                      <div className="flex justify-between"><dt>Custo total G3 (−){pkgCount > 1 ? ` (${packageCosts.map((c, i) => `Pacote ${i + 1}: ${c != null ? fmtBRL(c) : "sem custo"}`).join(" + ")})` : ""}</dt><dd>- {fmtBRL(summary.g3Total)}</dd></div>
                      <div className="flex justify-between border-t pt-1"><dt className="font-medium">SOBRA DA VENDA</dt><dd><strong className={summary.remainder < 0 ? "text-destructive" : summary.remainder > 0 ? "text-green-700" : ""}>{fmtBRL(summary.remainder)}{summary.remainder < 0 ? " (prejuízo)" : ""}</strong></dd></div>
                    </dl>
                    {summary.missingPackages > 0 && (
                      <p className="mt-1 font-medium text-destructive">⚠ {summary.missingPackages} pacote(s) sem Custo G3 — a sobra acima ainda não desconta esse custo.</p>
                    )}
                    {form.isAdSale && <p className="mt-1 text-xs text-muted-foreground">Taxa de publicidade de 10% só aqui dentro do pedido; no dashboard vale o total lançado na aba ADS.</p>}
                  </div>
                </>
              )}
              <p className="text-xs text-muted-foreground">Valores totais da venda, gravam uma vez só ao salvar. A planilha depois só completa o que estiver vazio.</p>
            </fieldset>
          )}
        </form>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Finalizando…" : "Finalizar cadastro"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
