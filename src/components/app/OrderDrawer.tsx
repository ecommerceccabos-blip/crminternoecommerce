import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { channelLabel, docType, formatInvoiceNumber, invoiceSeries, isCleanCancelled, lineBonuses, lineRefunds, saleIdentitySegment, stockSourceLabel, fmtBRL, lineCmv, lineProfit, packageMeters, fmtNum, sortPackages, type CostMap, type Order } from "@/lib/finance";
import { loadPendencias, pendenciaFromOrder, persistPendencias } from "@/lib/pendencias";
import { existingLockedBanner, existingLockedYearOf, immutableSaleYearOf, lockedYearOf, lockedYearReason } from "@/lib/locked-years";
import { saleFinancialSummary } from "@/lib/platform-account";
import { buildNewPackageRow, buildSaleDate, cancelledGeneralMoney, distributeGeneralMoney, g3TotalFromMeter, grossTotalFromPerPackage, meterFromG3Total, meterInputValue, moneyInputValue, nextPackageOrderKey, orderKeyWithSku, parseDecimalInput, parseMoneyInput, perPackageGrossFromTotal, saleDateParts, sumGeneralMoney, totalPackageQuantity, type GeneralMoney } from "@/lib/order-edit";
import { errorMessage } from "@/lib/error-message";
import { fiscalCouponFromPackages, notesWithoutFiscalCoupon } from "@/lib/fiscal-coupon";

/** Destaque dos campos editáveis do Drawer: borda laranja + fundo leve. */
const editableClass =
  "border-orange-400 bg-orange-50 focus-visible:ring-orange-400 dark:border-orange-500/60 dark:bg-orange-950/30";

/** Campos monetários GERAIS da venda (taxas únicas, corpo da venda):
 *  chave do estado, coluna e rótulo. Não ficam por pacote. */
const MONEY_FIELDS = [
  { key: "gross", column: "gross", label: "Bruto (R$)" },
  { key: "platformFees", column: "platform_fees", label: "Taxas da plataforma (R$)" },
  { key: "shippingFees", column: "shipping_fees", label: "Frete (R$)" },
  { key: "reverseShipping", column: "reverse_shipping", label: "Frete reverso (R$)" },
  { key: "otherFees", column: "other_fees", label: "Outras taxas (R$)" },
  { key: "discounts", column: "discounts", label: "Cupons/descontos (R$)" },
  { key: "bonuses", column: "bonuses", label: "Bônus (R$)" },
  { key: "refunds", column: "refunds", label: "Estorno (R$)" },
] as const;
type MoneyKey = (typeof MONEY_FIELDS)[number]["key"];
/** Campos monetários que aparecem na tela (resumo simplificado):
 *  bruto, taxas, frete, cupom, bônus, estorno e frete reverso
 *  (algumas devoluções têm frete reverso, não é regra — no resumo
 *  os dois só aparecem/descontam quando têm valor). Outras taxas
 *  continua no estado e grava como está, fora da tela/resumo. */
const VISIBLE_MONEY_FIELDS = MONEY_FIELDS.filter((f) =>
  ["gross", "platformFees", "shippingFees", "discounts", "bonuses", "refunds", "reverseShipping"].includes(f.key));

/** Edição de um pacote: tudo como texto do input, convertido ao salvar.
 *  meter = METRO G3 (R$/m); g3 = Custo G3 total. Os dois se recalculam:
 *  total = metro × LANCE × qtd e metro = total / (LANCE × qtd). */
type PkgEdit = { sku: string; title: string; quantity: string; meters: string; meter: string; g3: string };
/** Edição dos valores gerais da venda, como texto dos inputs. */
type GeneralEdit = Record<MoneyKey, string>;
const emptyGeneral: GeneralEdit = { gross: "0,00", platformFees: "0,00", shippingFees: "0,00", reverseShipping: "0,00", otherFees: "0,00", discounts: "0,00", bonuses: "0,00", refunds: "0,00" };
function generalEditFrom(pkgs: Order[]): GeneralEdit {
  const rows = pkgs.map((p) => Object.fromEntries(MONEY_FIELDS.map((f) => [f.key, Number(p[f.column]) || 0])) as Partial<GeneralMoney>);
  const total = sumGeneralMoney(rows);
  // Venda manual: o campo Bruto é o bruto de 1 pacote — abre com o
  // total gravado dividido pela quantidade total de pacotes, para
  // salvar de novo não multiplicar duas vezes. Venda de plataforma
  // abre com o bruto TOTAL da planilha, sem dividir nem multiplicar.
  const isManual = pkgs.some((p) => p.channel === "manual");
  if (isManual) total.gross = perPackageGrossFromTotal(total.gross, pkgs.map((p) => Number(p.quantity) || 0));
  return Object.fromEntries(MONEY_FIELDS.map((f) => [f.key, moneyInputValue(total[f.key])])) as GeneralEdit;
}

/** Edição dos campos da venda (valem para todos os pacotes). */
type SaleEdit = {
  date: string; time: string; buyer: string; document: string;
  city: string; state: string; cancelled: boolean; invoice: string; g3Order: string;
};

const emptySale: SaleEdit = { date: "", time: "", buyer: "", document: "", city: "", state: "", cancelled: false, invoice: "", g3Order: "" };

/** Pacote NOVO incluído nesta edição (kit solar com 2 cabos, por
 *  exemplo): ainda não existe no banco, só entra ao salvar. Pode ser
 *  removido antes de salvar; pacote já gravado nunca é apagado aqui.
 *  meterAuto = METRO G3 veio do preço cadastrado do SKU (sugestão);
 *  digitar metro/total na mão desliga a sugestão. */
type NewPkg = { tempId: string; edit: PkgEdit; meterAuto: boolean };

function emptyPkgEdit(): PkgEdit {
  return { sku: "", title: "", quantity: "1", meters: "", meter: "", g3: "" };
}

function pkgEditFrom(p: Order, costs: CostMap = {}): PkgEdit {
  // METRO G3 inicial: o gravado; sem ele, o derivado do total gravado
  // (ex.: total 2,42 em 30 m mostra 0,0807/m para corrigir); sem
  // total, o preço do metro cadastrado do SKU.
  const meter = p.g3_unit_cost ?? meterFromG3Total(p.g3_cost ?? null, Number(p.total_meters) || null, Number(p.quantity) || null) ?? costs[p.sku ?? ""] ?? null;
  return {
    sku: p.sku ?? "",
    title: p.title ?? "",
    quantity: String(Number(p.quantity) || 0),
    meters: Number(p.total_meters) ? String(Number(p.total_meters)).replace(".", ",") : "",
    meter: meterInputValue(meter),
    g3: moneyInputValue(p.g3_cost ?? null),
  };
}

export function OrderDrawer({ order, packages: packagesProp, costs, onClose, onSaved }: { order: Order | null; packages?: Order[]; costs: CostMap; onClose: () => void; onSaved?: () => void }) {
  // Fluxo dele: abrir centralizado → editar → salvar → fechar
  // automaticamente e voltar à tela principal; a tela limpa a
  // pesquisa no onSaved. Fechar sem salvar (X/Esc/fora) não limpa.
  const finishSaved = () => { onSaved?.(); onClose(); };
  const qc = useQueryClient();
  const [notes, setNotes] = useState("");
  // Campos da venda (data, cliente, status, cupom fiscal (NF-e), Pedido G3…).
  const [sale, setSale] = useState<SaleEdit>(emptySale);
  // Campos por pacote, por id do pacote.
  const [pkgEdits, setPkgEdits] = useState<Record<string, PkgEdit>>({});
  const [general, setGeneral] = useState<GeneralEdit>(emptyGeneral);
  // Bruto mexido na mão nesta edição: passa a ser bruto de 1 pacote
  // (multiplica pela quantidade total de pacotes ao salvar). Sem
  // mexer, venda de plataforma mantém o bruto total da planilha.
  const [grossEdited, setGrossEdited] = useState(false);
  // Pacotes novos incluídos nesta edição (ainda não salvos).
  const [newPkgs, setNewPkgs] = useState<NewPkg[]>([]);
  // Pacotes gravados marcados para excluir nesta edição (errou e não
  // consegue retornar): só saem do banco ao salvar; antes disso dá
  // para desfazer. Blindados nunca excluem.
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  // Pendência desta venda: caixa + o que precisa resolver. Salva em
  // localStorage junto com "Salvar alterações" e aparece na aba Pendências.
  const [isPendencia, setIsPendencia] = useState(false);
  const [pendenciaNote, setPendenciaNote] = useState("");
  useEffect(() => {
    // Observação exibida sem o marcador transitório antigo do cupom.
    setNotes(notesWithoutFiscalCoupon(order?.notes));
    const parts = saleDateParts(order?.sale_date);
    setSale(order ? {
      date: parts.date, time: parts.time,
      buyer: order.buyer_name ?? "", document: order.document ?? "",
      city: order.city ?? "", state: order.state ?? "",
      cancelled: Boolean(order.is_cancelled),
      // Cupom fiscal É a NF-e: invoice_number; marcador antigo em
      // notes só entra se a NF-e estiver vazia (migra ao salvar).
      invoice: order.invoice_number?.trim() || fiscalCouponFromPackages(packagesProp?.length ? packagesProp : [order]),
      g3Order: order.internal_order_id ?? "",
    } : emptySale);
    const prev = order ? loadPendencias()[order.order_key] : undefined;
    setIsPendencia(Boolean(prev && !prev.resolved));
    setPendenciaNote(prev?.note ?? "");
    const pkgs = sortPackages(packagesProp?.length ? packagesProp : order ? [order] : []);
    const next: Record<string, PkgEdit> = {};
    for (const p of pkgs) next[p.id] = pkgEditFrom(p, costs);
    setPkgEdits(next);
    setGeneral(generalEditFrom(pkgs));
    setGrossEdited(false);
    setNewPkgs([]);
    setRemovedIds(new Set());
  }, [order, packagesProp]); // eslint-disable-line react-hooks/exhaustive-deps -- costs só pré-preenche o METRO ao abrir
  if (!order) return null;
  // Pacotes da venda, na ordem de importação (vol1, vol2, …). Sem a prop,
  // cai para a venda de pacote único (o próprio pedido representativo).
  const allPackages = sortPackages(packagesProp?.length ? packagesProp : [order]);
  const packages = allPackages.filter((p) => !removedIds.has(p.id));
  // Ano blindado (2024) e vendas existentes blindadas (2025): venda
  // registrada somente leitura — nenhum campo salva. Pendência
  // (localStorage) continua liberada.
  const lockedYear = immutableSaleYearOf(order.sale_date) ?? packages.map((x) => immutableSaleYearOf(x.sale_date)).find((y) => y != null) ?? null;
  const locked = lockedYear != null;
  const existingLocked = lockedYear != null && lockedYearOf(order.sale_date) == null &&
    packages.every((x) => lockedYearOf(x.sale_date) == null);
  const fieldClass = locked ? "" : editableClass;
  // Pacotes com as edições aplicadas, para o resultado financeiro recalcular
  // na tela enquanto o usuário digita (o valor salvo só muda ao clicar em
  // "Salvar alterações"). Valor inválido mantém o gravado na prévia.
  const generalValues = Object.fromEntries(MONEY_FIELDS.map((f) => { const n = parseMoneyInput(general[f.key]); return [f.key, n == null || Number.isNaN(n) ? 0 : n]; })) as GeneralMoney;
  // Bruto de 1 pacote × quantidade total de pacotes = bruto total lá
  // em cima (668,85 × 2 = 1.337,70), independente do LANCE de cada
  // rolo — rolos do mesmo SKU com LANCE diferente multiplicam igual;
  // só o Custo G3 soma metro × LANCE × qtd de cada pacote. Vale para
  // venda manual ou bruto editado na mão nesta tela; bruto de
  // planilha de plataforma sem edição NÃO multiplica (já é o total).
  // Taxas/frete/cupom/bônus continuam uma vez só.
  const isManualSale = packages.some((p) => p.channel === "manual");
  const grossPerPackage = !locked && (isManualSale || grossEdited);
  const packageQuantities = [
    ...packages.map((p) => { const q = parseDecimalInput(pkgEdits[p.id]?.quantity ?? ""); return q == null || Number.isNaN(q) ? Number(p.quantity) || 0 : q; }),
    ...(locked ? [] : newPkgs.map((np) => { const q = parseDecimalInput(np.edit.quantity); return q == null || Number.isNaN(q) ? 0 : q; })),
  ];
  const totalQty = totalPackageQuantity(packageQuantities);
  const grossTotal = grossPerPackage ? grossTotalFromPerPackage(generalValues.gross, packageQuantities) : generalValues.gross;
  const effectiveGeneral: GeneralMoney = { ...generalValues, gross: grossTotal, refunds: sale.cancelled ? grossTotal : generalValues.refunds };
  const effectiveExisting = packages.map((p, idx) => {
    if (locked) return p;
    const e = pkgEdits[p.id];
    if (!e) return p;
    const num = (v: string, fallback: number) => {
      const n = parseMoneyInput(v);
      return n == null ? 0 : Number.isNaN(n) ? fallback : n;
    };
    const m = parseDecimalInput(e.meters);
    const g = parseMoneyInput(e.g3);
    const meter = parseMoneyInput(e.meter);
    const q = parseDecimalInput(e.quantity);
    const eff: Order = {
      ...p,
      sku: e.sku.trim(), title: e.title,
      quantity: q == null ? 0 : Number.isNaN(q) ? Number(p.quantity) || 0 : q,
      total_meters: m == null ? 0 : Number.isNaN(m) ? Number(p.total_meters) || 0 : m,
      g3_cost: g == null ? null : Number.isNaN(g) ? (p.g3_cost ?? null) : g,
      g3_unit_cost: meter == null ? null : Number.isNaN(meter) ? (p.g3_unit_cost ?? null) : meter,
      is_cancelled: sale.cancelled,
    };
    // Geral mora no primeiro pacote na prévia; demais zerados.
    for (const f of MONEY_FIELDS) eff[f.column] = idx === 0 ? effectiveGeneral[f.key] : 0;
    return eff;
  });
  // Pacotes novos entram na prévia do resultado unificado enquanto
  // digita, como se já fizessem parte da venda.
  const effectiveNew: Order[] = locked ? [] : newPkgs.map((np) => {
    const e = np.edit;
    const num = (v: string) => { const n = parseMoneyInput(v); return n == null || Number.isNaN(n) ? 0 : n; };
    const m = parseDecimalInput(e.meters);
    const g = parseMoneyInput(e.g3);
    const meter = parseMoneyInput(e.meter);
    const q = parseDecimalInput(e.quantity);
    const eff: Order = {
      ...order,
      id: np.tempId,
      order_key: `${order.channel}|${saleIdentitySegment(order)}|${e.sku.trim()}|volNovo`,
      sku: e.sku.trim(), title: e.title,
      quantity: q == null || Number.isNaN(q) ? 0 : q,
      total_meters: m == null || Number.isNaN(m) ? 0 : m,
      g3_cost: g == null || Number.isNaN(g) ? null : g,
      g3_unit_cost: meter == null || Number.isNaN(meter) ? null : meter,
      is_cancelled: sale.cancelled,
    };
    for (const f of MONEY_FIELDS) eff[f.column] = 0;
    return eff;
  });
  const effective = [...effectiveExisting, ...effectiveNew];
  const totalPackages = packages.length + (locked ? 0 : newPkgs.length);
  const sum = (f: (o: Order) => number) => effective.reduce((s, o) => s + f(o), 0);
  const net = sum((o) => Number(o.gross)) - sum((o) => lineRefunds(o));
  // Metragem total da venda: soma dos pacotes (LANCE × quantidade de
  // cada um) — qtd 2 de lance 100 m aparece como 200 m no total.
  const totalMeters = sum((o) => (isCleanCancelled(o) ? 0 : packageMeters(o)));
  // Resultado financeiro unificado: somas de todos os pacotes. Taxas de
  // nível de pedido da Shopee já vêm só no primeiro pacote, então a soma
  // não duplica nada.
  const rows: [string, number, string?][] = [
    ["Receita bruta", sum((o) => Number(o.gross))],
    ["Cancelamentos / reembolsos", -sum((o) => lineRefunds(o))],
    ["Faturamento líquido", net, "b"],
    ["Comissões e taxas da plataforma", -sum((o) => isCleanCancelled(o) ? 0 : Number(o.platform_fees))],
    ["Frete", -sum((o) => isCleanCancelled(o) ? 0 : Number(o.shipping_fees))],
    ["Descontos", -sum((o) => isCleanCancelled(o) ? 0 : Number(o.discounts ?? 0))],
    ["Bonificações", sum((o) => lineBonuses(o))],
    ["Custo G3 total (soma dos pacotes)", -sum((o) => lineCmv(o, costs))],
    ["Lucro da venda", sum((o) => lineProfit(o, costs)), "b"],
  ];
  // Resumo financeiro simplificado, só dois blocos (só dentro do
  // pedido): TOTAL LÍQUIDO = Bruto + Bônus - Taxas - Frete - Cupom
  // (- Estorno e - Frete reverso só quando têm valor);
  // SOBRA = Total líquido - Custo total G3. Publicidade deduz 10%
  // do bruto em linha separada dentro da sobra — dashboard/DRE
  // 2026+ usa o total da aba ADS, sem misturar. Cancelada limpa
  // não mostra o resumo (resultado R$ 0 pela regra da cancelada).
  const summary = saleFinancialSummary({
    gross: sum((o) => Number(o.gross)),
    bonuses: sum((o) => lineBonuses(o)),
    platformFees: sum((o) => isCleanCancelled(o) ? 0 : Number(o.platform_fees)),
    shippingFees: sum((o) => isCleanCancelled(o) ? 0 : Number(o.shipping_fees)),
    coupon: sum((o) => isCleanCancelled(o) ? 0 : Number(o.discounts ?? 0)),
    refunds: sum((o) => lineRefunds(o)),
    reverseShipping: sum((o) => isCleanCancelled(o) ? 0 : Number(o.reverse_shipping ?? 0)),
    packageCosts: effective.map((o) => lineCmv(o, costs)),
    isAdSale: Boolean(order.is_ad_sale) && !sale.cancelled,
  });
  // METRO G3 × LANCE × quantidade = Custo G3 do pacote,
  // recalculando ao digitar: mexer no metro, no LANCE ou na
  // quantidade refaz o total; mexer no total refaz o metro. Metro
  // vazio limpa o total (volta ao preço do metro cadastrado do
  // SKU, se houver). Taxas/bruto são uma vez só na venda geral;
  // Custo G3 é por pacote e o total da venda soma os pacotes.
  const setPkgEdit = (id: string, patch: Partial<PkgEdit>) =>
    setPkgEdits((prev) => {
      const cur = prev[id] ?? pkgEditFrom(packages.find((p) => p.id === id) ?? order, costs);
      const next = { ...cur, ...patch };
      if ("meter" in patch || "meters" in patch || "quantity" in patch) {
        const total = g3TotalFromMeter(parseMoneyInput(next.meter), parseDecimalInput(next.meters), parseDecimalInput(next.quantity));
        if (total != null) next.g3 = moneyInputValue(total);
        else if ("meter" in patch && !next.meter.trim()) next.g3 = "";
      } else if ("g3" in patch) {
        const meter = meterFromG3Total(parseMoneyInput(next.g3), parseDecimalInput(next.meters), parseDecimalInput(next.quantity));
        if (meter != null) next.meter = meterInputValue(meter);
        else if (!next.g3.trim()) next.meter = "";
      }
      return { ...prev, [id]: next };
    });
  // Edição do pacote novo: mesma conta metro × LANCE × qtd dos gravados,
  // mais a sugestão do preço do metro cadastrado ao trocar o SKU
  // (enquanto o usuário não digitar metro/total na mão).
  const setNewPkgEdit = (tempId: string, patch: Partial<PkgEdit>) =>
    setNewPkgs((prev) => prev.map((np) => {
      if (np.tempId !== tempId) return np;
      const next = { ...np.edit, ...patch };
      let meterAuto = np.meterAuto;
      if ("meter" in patch || "g3" in patch) meterAuto = false;
      if (("sku" in patch || "meters" in patch || "quantity" in patch) && meterAuto) {
        const price = costs[next.sku.trim()];
        if (price != null) {
          next.meter = meterInputValue(price);
          const total = g3TotalFromMeter(price, parseDecimalInput(next.meters), parseDecimalInput(next.quantity));
          next.g3 = total != null ? moneyInputValue(total) : "";
        } else if ("sku" in patch) {
          next.meter = "";
          next.g3 = "";
        }
      } else if ("meter" in patch || "meters" in patch || "quantity" in patch) {
        const total = g3TotalFromMeter(parseMoneyInput(next.meter), parseDecimalInput(next.meters), parseDecimalInput(next.quantity));
        if (total != null) next.g3 = moneyInputValue(total);
        else if ("meter" in patch && !next.meter.trim()) next.g3 = "";
      } else if ("g3" in patch) {
        const meter = meterFromG3Total(parseMoneyInput(next.g3), parseDecimalInput(next.meters), parseDecimalInput(next.quantity));
        if (meter != null) next.meter = meterInputValue(meter);
        else if (!next.g3.trim()) next.meter = "";
      }
      return { ...np, edit: next, meterAuto };
    }));
  const addPackage = () =>
    setNewPkgs((prev) => [...prev, { tempId: `novo-${Date.now()}-${prev.length}`, edit: emptyPkgEdit(), meterAuto: true }]);
  const removeNewPackage = (tempId: string) =>
    setNewPkgs((prev) => prev.filter((np) => np.tempId !== tempId));
  const removePackage = (p: Order, index: number) => {
    const isLast = packages.length + newPkgs.length <= 1;
    const msg = isLast
      ? `Excluir o Pacote ${index + 1}? É o último pacote — ao salvar, a venda inteira será excluída.`
      : `Excluir o Pacote ${index + 1} (SKU ${p.sku || "sem SKU"})? Ao salvar, ele sai do banco. Antes de salvar dá para desfazer.`;
    if (!window.confirm(msg)) return;
    setRemovedIds((prev) => new Set(prev).add(p.id));
  };
  const setSaleField = (patch: Partial<SaleEdit>) => {
    setSale((prev) => ({ ...prev, ...patch }));
    // Marcar Cancelada limpa os campos financeiros na hora: bruto
    // fica, estorno vira o bruto e o resto zera (resultado R$ 0).
    // Reativar não inventa valores de volta — ficam como estão.
    if (patch.cancelled === true) {
      const cleanEdit = (e: PkgEdit): PkgEdit => ({ ...e, meter: "", g3: "0,00" });
      setGeneral((prev) => ({ ...emptyGeneral, gross: prev.gross, refunds: prev.gross }));
      setPkgEdits((prev) => Object.fromEntries(Object.entries(prev).map(([id, e]) => [id, cleanEdit(e)])));
      setNewPkgs((prev) => prev.map((np) => ({ ...np, edit: cleanEdit(np.edit), meterAuto: false })));
    }
  };
  // Botão "Cancelar venda": confirma, marca cancelada limpa e salva
  // na hora (fecha e limpa a pesquisa, igual ao Salvar alterações).
  // Blindados não têm o botão; venda já cancelada também não.
  const cancelSale = () => {
    if (locked || sale.cancelled) return;
    const msg = `Cancelar a venda ${order.external_id}? O bruto (${fmtBRL(grossTotal)}) fica mantido, o estorno vira o bruto e taxas, frete, cupons, bônus e Custo G3 zeram — resultado R$ 0.`;
    if (!window.confirm(msg)) return;
    setSaleField({ cancelled: true });
    void save(true);
  };
  async function save(cancelNow = false) {
    if (!order) return;
    const cancelled = cancelNow || cancelled;
    if (locked) {
      const prevPend = loadPendencias()[order.order_key];
      const pendChanged = isPendencia !== Boolean(prevPend && !prevPend.resolved) ||
        (isPendencia && pendenciaNote.trim() !== (prevPend?.note ?? ""));
      if (pendChanged) {
        const map = loadPendencias();
        if (isPendencia) {
          map[order.order_key] = pendenciaFromOrder(order, packages.length, pendenciaNote, prevPend ? { ...prevPend, resolved: false } : undefined);
        } else {
          delete map[order.order_key];
        }
        persistPendencias(map);
        toast.success("Pendência salva — venda de ano blindado não foi alterada");
        finishSaved();
      } else {
        toast.error(existingLocked ? existingLockedBanner(lockedYear!) : lockedYearReason(lockedYear!));
      }
      return;
    }
    // Data da venda: obrigatória e nunca para ano blindado (mover uma
    // venda aberta para 2024 ou para 2025 furaria a blindagem — em
    // 2025 só entram vendas novas, não vendas movidas).
    const newSaleDate = buildSaleDate(sale.date, sale.time);
    if (!newSaleDate) {
      toast.error("Data da venda inválida — informe dia, mês e ano");
      return;
    }
    const targetLocked = lockedYearOf(newSaleDate);
    if (targetLocked != null) {
      toast.error(lockedYearReason(targetLocked));
      return;
    }
    const targetExistingLocked = existingLockedYearOf(newSaleDate);
    if (targetExistingLocked != null) {
      toast.error(existingLockedBanner(targetExistingLocked));
      return;
    }
    // Validação numérica por pacote: quantidade, LANCE e valores >= 0.
    // Vazio é válido e vira 0 (Custo G3 vazio vira null = preço do metro do SKU × LANCE × qtd).
    const allEdits: (PkgEdit | undefined)[] = [
      ...packages.map((p) => pkgEdits[p.id]),
      ...newPkgs.map((np) => np.edit),
    ];
    for (let i = 0; i < allEdits.length; i++) {
      const e = allEdits[i];
      if (!e) continue;
      const checks: [string, number | null][] = [
        ["Quantidade", parseDecimalInput(e.quantity)],
        ["LANCE", parseDecimalInput(e.meters)],
        ["METRO G3", parseMoneyInput(e.meter)],
        ["Custo G3", parseMoneyInput(e.g3)],
      ];
      for (const [label, n] of checks) {
        if (Number.isNaN(n) || (n ?? 0) < 0) {
          toast.error(`${label} inválido no Pacote ${i + 1} — informe um número maior ou igual a 0`);
          return;
        }
      }
    }
    for (const f of MONEY_FIELDS) {
      const n = parseMoneyInput(general[f.key]);
      if (Number.isNaN(n) || (n ?? 0) < 0) {
        toast.error(`${f.label.replace(" (R$)", "")} inválido na venda (geral) — informe um número maior ou igual a 0`);
        return;
      }
    }
    // Chaves que já existem no banco para esta venda: o Drawer pode
    // estar com a lista de pacotes desatualizada (pacote incluído num
    // salvamento anterior, linha de outra identidade #2, chave antiga
    // sem volN). Sem conferir o banco, o próximo volume gerado a
    // partir só dos pacotes da tela colide (23505 orders_order_key).
    const identitySegment = saleIdentitySegment(order);
    const fetchDbKeys = async (): Promise<{ id: string; order_key: string }[]> => {
      const byId = new Map<string, { id: string; order_key: string }>();
      const { data } = await supabase.from("orders").select("id,order_key").eq("external_id", order.external_id);
      for (const r of data ?? []) byId.set(r.id, r);
      const { data: byKey } = await supabase.from("orders").select("id,order_key")
        .like("order_key", `${order.channel}|${identitySegment}|%`);
      for (const r of byKey ?? []) byId.set(r.id, r);
      return [...byId.values()];
    };
    let dbRows = await fetchDbKeys();
    // SKU alterado troca também o segmento da order_key. Se a chave nova
    // colidir com outro pacote da mesma venda, esse pacote não salva
    // (os demais salvam) e o usuário é avisado.
    const finalKeys = packages.map((p) => {
      const e = pkgEdits[p.id];
      if (!e || e.sku.trim() === (p.sku ?? "")) return p.order_key;
      return orderKeyWithSku(p.order_key, e.sku) ?? p.order_key;
    });
    const blocked = new Set<string>();
    packages.forEach((p, i) => {
      const skuChanged = (pkgEdits[p.id]?.sku.trim() ?? p.sku) !== (p.sku ?? "");
      if (skuChanged && finalKeys.some((k, j) => j !== i && k === finalKeys[i])) blocked.add(p.id);
    });
    // Chave nova de SKU alterado que já existe no banco em OUTRA linha
    // (fora da tela): sobe para o próximo volume livre em vez de 23505.
    packages.forEach((p, i) => {
      if (blocked.has(p.id) || finalKeys[i] === p.order_key) return;
      if (dbRows.some((r) => r.id !== p.id && r.order_key === finalKeys[i])) {
        finalKeys[i] = nextPackageOrderKey(
          [...dbRows.map((r) => r.order_key), ...finalKeys],
          order.channel, identitySegment, pkgEdits[p.id]?.sku.trim() ?? p.sku ?? "",
        );
      }
    });
    const now = new Date().toISOString();
    const patches = new Map<string, Record<string, unknown>>();
    const patchFor = (id: string) => {
      if (!patches.has(id)) patches.set(id, { updated_at: now });
      return patches.get(id)!;
    };
    // Campos da venda: só os que mudaram em relação ao representativo,
    // aplicados em todos os pacotes (menos o bloqueado por colisão).
    const origParts = saleDateParts(order.sale_date);
    const dateChanged = sale.date !== origParts.date || (sale.time || "00:00") !== origParts.time;
    // UF de 2 letras sobe maiúscula; região ("Sul", "Centro-Oeste") fica
    // como digitada, pois destinos só com região moram no campo state.
    const stateValue = sale.state.trim().length <= 2 ? sale.state.trim().toUpperCase() : sale.state.trim();
    const salePatch: Record<string, unknown> = {};
    if (dateChanged) salePatch.sale_date = newSaleDate;
    if (sale.buyer.trim() !== (order.buyer_name ?? "")) salePatch.buyer_name = sale.buyer.trim();
    if (sale.document.trim() !== (order.document ?? "")) {
      salePatch.document = sale.document.trim();
      salePatch.doc_type = docType(sale.document);
    }
    if (sale.city.trim() !== (order.city ?? "")) salePatch.city = sale.city.trim();
    if (stateValue !== (order.state ?? "")) salePatch.state = stateValue;
    if (cancelled !== Boolean(order.is_cancelled)) {
      // Cancelar limpa cada pacote abaixo (estorno = bruto, resto
      // zero); reativar não inventa valores de volta.
      salePatch.is_cancelled = cancelled;
      salePatch.status = cancelled ? "Cancelada" : "Concluída";
    }
    if (sale.invoice.trim() !== (order.invoice_number ?? "")) salePatch.invoice_number = sale.invoice.trim();
    if (sale.g3Order.trim() !== (order.internal_order_id ?? "")) salePatch.internal_order_id = sale.g3Order.trim();
    const notesToSave = notesWithoutFiscalCoupon(notes);
    if (notesToSave !== (order.notes ?? "")) salePatch.notes = notesToSave;
    if (Object.keys(salePatch).length) {
      for (const p of packages) {
        if (blocked.has(p.id)) continue;
        Object.assign(patchFor(p.id), salePatch);
      }
    }
    // Campos de cada pacote: só o que mudou naquele pacote.
    packages.forEach((p, i) => {
      if (blocked.has(p.id)) return;
      const e = pkgEdits[p.id];
      if (!e) return;
      const diff: Record<string, unknown> = {};
      const sku = e.sku.trim();
      if (sku !== (p.sku ?? "")) {
        diff.sku = sku;
        if (finalKeys[i] !== p.order_key) diff.order_key = finalKeys[i];
      }
      if (e.title.trim() !== (p.title ?? "")) diff.title = e.title.trim();
      const quantity = parseDecimalInput(e.quantity) ?? 0;
      if (quantity !== (Number(p.quantity) || 0)) diff.quantity = quantity;
      const meters = parseDecimalInput(e.meters) ?? 0;
      if (meters !== (Number(p.total_meters) || 0)) diff.total_meters = meters;
      const g3 = parseMoneyInput(e.g3);
      if (g3 !== (p.g3_cost ?? null)) diff.g3_cost = g3;
      // METRO G3: grava junto quando o usuário mexeu no metro ou no
      // total (o inicial pode vir derivado/cadastrado — sem mexer,
      // não grava nada).
      const initial = pkgEditFrom(p, costs);
      const meter = parseMoneyInput(e.meter);
      if ((e.meter !== initial.meter || e.g3 !== initial.g3) && meter !== (p.g3_unit_cost ?? null)) {
        diff.g3_unit_cost = meter;
      }
      // Valores gerais: tudo no primeiro pacote, zero nos demais.
      const target = distributeGeneralMoney(
        cancelled ? cancelledGeneralMoney(grossTotal) : effectiveGeneral,
        packages.length,
      )[i]!;
      for (const f of MONEY_FIELDS) {
        if (target[f.key] !== (Number(p[f.column]) || 0)) diff[f.column] = target[f.key];
      }
      if (cancelled) diff.g3_cost = 0, diff.g3_unit_cost = null;
      if (Object.keys(diff).length) Object.assign(patchFor(p.id), diff);
    });
    // Pendência: salva (ou remove) junto com as demais alterações.
    const prevPend = loadPendencias()[order.order_key];
    const pendChanged = isPendencia !== Boolean(prevPend && !prevPend.resolved) ||
      (isPendencia && pendenciaNote.trim() !== (prevPend?.note ?? ""));
    if (pendChanged) {
      const map = loadPendencias();
      if (isPendencia) {
        map[order.order_key] = pendenciaFromOrder(order, packages.length, pendenciaNote, prevPend ? { ...prevPend, resolved: false } : undefined);
      } else {
        delete map[order.order_key];
      }
      persistPendencias(map);
    }
    if (blocked.size) {
      const names = packages.map((p, i) => (blocked.has(p.id) ? `Pacote ${i + 1}` : null)).filter(Boolean).join(", ");
      toast.error(`${names} não foi salvo: o SKU novo gera a mesma chave de outro pacote desta venda. Troque o SKU ou confira os pacotes.`);
    }
    // Pacotes novos: uma linha por pacote, mesma venda, próximo
    // volume livre considerando os pacotes da tela, os outros
    // pacotes novos E todas as chaves já gravadas no banco.
    const buildNewRows = (dbKeys: string[]) => {
    const plannedKeys = [...finalKeys, ...dbKeys];
    return newPkgs.map((np) => {
      const e = np.edit;
      const row = buildNewPackageRow({
        channel: order.channel,
        externalId: order.external_id,
        identitySegment,
        saleDate: newSaleDate,
        status: cancelled !== Boolean(order.is_cancelled)
          ? (cancelled ? "Cancelada" : "Concluída")
          : (order.status ?? (cancelled ? "Cancelada" : "Concluída")),
        isCancelled: cancelled,
        buyerName: sale.buyer.trim(),
        document: sale.document.trim(),
        docType: docType(sale.document),
        city: sale.city.trim(),
        state: stateValue,
        cep: order.cep ?? "",
        invoiceNumber: sale.invoice.trim(),
        cancelInvoiceNumber: order.cancel_invoice_number ?? "",
        internalOrderId: sale.g3Order.trim(),
        notes: notesWithoutFiscalCoupon(notes),
        stockSource: order.stock_source ?? "",
        isAdSale: Boolean(order.is_ad_sale),
        isRepeatCustomer: Boolean(order.is_repeat_customer),
        purpose: order.purpose ?? "",
      }, {
        sku: e.sku.trim(),
        title: e.title.trim(),
        quantity: parseDecimalInput(e.quantity) ?? 0,
        totalMeters: parseDecimalInput(e.meters) ?? 0,
        g3Cost: parseMoneyInput(e.g3),
        g3UnitCost: parseMoneyInput(e.meter),
        gross: 0,
        platformFees: 0,
        shippingFees: 0,
        reverseShipping: 0,
        otherFees: 0,
        discounts: 0,
        bonuses: 0,
        refunds: 0,
      }, plannedKeys);
      plannedKeys.push(row.order_key);
      return row;
    });
    };
    let newRows = buildNewRows(dbRows.map((r) => r.order_key));
    if (patches.size === 0 && newRows.length === 0 && !pendChanged && removedIds.size === 0) {
      if (!blocked.size) { toast("Nenhuma alteração para salvar"); finishSaved(); }
      return;
    }
    for (const [id, patch] of patches) {
      const { error } = await supabase.from("orders").update(patch).eq("id", id);
      if (error) {
        toast.error(errorMessage(error, "Erro ao salvar alterações"));
        return;
      }
    }
    if (newRows.length) {
      // Se mesmo assim colidir (outro salvamento entrou no meio),
      // relê as chaves do banco, regenera os volumes e tenta de novo.
      for (let attempt = 0; ; attempt++) {
        const { error } = await supabase.from("orders").insert(newRows);
        if (!error) { setNewPkgs([]); break; }
        if (error.code !== "23505" || attempt >= 4) {
          toast.error(errorMessage(error, "Erro ao incluir o pacote novo"));
          return;
        }
        dbRows = await fetchDbKeys();
        newRows = buildNewRows(dbRows.map((r) => r.order_key));
      }
    }
    if (removedIds.size) {
      const { error } = await supabase.from("orders").delete().in("id", [...removedIds]);
      if (error) {
        toast.error(errorMessage(error, "Erro ao excluir o pacote"));
        return;
      }
    }
    toast.success(cancelNow ? "Venda cancelada — resultado R$ 0" : removedIds.size ? "Pacote excluído e alterações salvas" : isPendencia ? "Alterações salvas — venda marcada como pendência" : "Alterações salvas");
    qc.invalidateQueries({ queryKey: ["orders"] });
    // Salvar fecha e volta à tela principal (inclusive excluindo o
    // último pacote/venda inteira). Pacote bloqueado por colisão de
    // chave mantém o card aberto para ele corrigir o SKU.
    if (!blocked.size) finishSaved();
  }
  const g3OrderNumber = sale.g3Order.trim() || order.internal_order_id?.trim() ||
    packages.map((x) => x.internal_order_id?.trim()).find(Boolean) || "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="inset-0 m-auto flex h-fit max-h-[92vh] w-[calc(100vw-2rem)] translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" style={{ animation: "none" }}>
        <DialogHeader className="px-6 pt-6">
          <DialogTitle className="pr-8 font-mono text-base">{channelLabel(order.channel) ? `${channelLabel(order.channel)} · ` : ""}{order.external_id}{totalPackages > 1 ? ` · ${totalPackages} pacotes` : ""}</DialogTitle>
          <p className="text-left text-sm">
            <span className="text-muted-foreground">Pedido G3: </span>
            <strong className="font-mono text-base">{g3OrderNumber || "—"}</strong>
            <span className="text-muted-foreground"> · Cupom fiscal (NF-e): </span>
            <strong className="font-mono text-base">{formatInvoiceNumber(sale.invoice, order.channel) || "—"}</strong>
          </p>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4 pt-4 text-sm">
          {!locked && (
            <p className="rounded-md border border-orange-300 bg-orange-50 px-3 py-2 text-orange-900 dark:border-orange-500/50 dark:bg-orange-950/30 dark:text-orange-100">
              Campos destacados são editáveis — altere e clique em Salvar alterações.
            </p>
          )}
          {locked && (
            <div className="rounded-md border border-amber-500/50 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              {existingLocked ? (
                <><strong>{existingLockedBanner(lockedYear!)}</strong> Somente leitura: preços, custos e dados desta venda não podem ser alterados. A pendência abaixo continua liberada.</>
              ) : (
                <><strong>{lockedYear} blindado</strong> — ano fechado, somente leitura. Preços, custos e dados desta venda não podem ser alterados. A pendência abaixo continua liberada.</>
              )}
            </div>
          )}
          <dl className="grid grid-cols-[120px_1fr] items-center gap-y-2">
            <dt className="text-muted-foreground">Data e hora</dt>
            <dd className="grid grid-cols-[1fr_110px] gap-2">
              <Input type="date" disabled={locked} value={sale.date} onChange={(e) => setSaleField({ date: e.target.value })} className={`h-8 ${fieldClass}`} />
              <Input type="time" disabled={locked} value={sale.time} onChange={(e) => setSaleField({ time: e.target.value })} className={`h-8 ${fieldClass}`} />
            </dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <select disabled={locked} value={sale.cancelled ? "cancelada" : "concluida"}
                onChange={(e) => setSaleField({ cancelled: e.target.value === "cancelada" })}
                className={`h-8 w-full rounded-md border bg-transparent px-2 text-sm ${locked ? "border-input" : editableClass}`}>
                <option value="concluida">Concluída</option>
                <option value="cancelada">Cancelada</option>
              </select>
            </dd>
            <dt className="text-muted-foreground">Cliente</dt>
            <dd><Input disabled={locked} value={sale.buyer} onChange={(e) => setSaleField({ buyer: e.target.value })} placeholder="Nome do cliente" className={`h-8 ${fieldClass}`} /></dd>
            <dt className="text-muted-foreground">{docType(sale.document) || "Documento"}</dt>
            <dd><Input disabled={locked} value={sale.document} onChange={(e) => setSaleField({ document: e.target.value })} placeholder="CPF ou CNPJ" className={`h-8 font-mono ${fieldClass}`} /></dd>
            <dt className="text-muted-foreground">Cidade</dt>
            <dd><Input disabled={locked} value={sale.city} onChange={(e) => setSaleField({ city: e.target.value })} placeholder="Cidade" className={`h-8 ${fieldClass}`} /></dd>
            <dt className="text-muted-foreground">UF / Região</dt>
            <dd><Input disabled={locked} value={sale.state} onChange={(e) => setSaleField({ state: e.target.value })} placeholder="UF ou região" className={`h-8 ${fieldClass}`} /></dd>
            <dt className="text-muted-foreground">Cupom fiscal (NF-e)</dt>
            <dd>
              <Input disabled={locked} value={sale.invoice} onChange={(e) => setSaleField({ invoice: e.target.value })} placeholder="Nº do cupom fiscal / NF-e" className={`h-8 ${fieldClass}`} />
              {invoiceSeries(order.channel)
                ? <p className="mt-1 text-xs text-muted-foreground">Série {invoiceSeries(order.channel)} automática ({channelLabel(order.channel)}){sale.invoice.trim() ? `: ${formatInvoiceNumber(sale.invoice, order.channel)}` : ""}</p>
                : <p className="mt-1 text-xs text-muted-foreground">Série automática entra quando a planilha completar a plataforma (Mercado Livre 02 · Shopee 04).</p>}
            </dd>
            <dt className="text-muted-foreground">Pedido G3</dt>
            <dd><Input disabled={locked} value={sale.g3Order} onChange={(e) => setSaleField({ g3Order: e.target.value })} placeholder="Nº Pedido G3" className={`h-8 ${fieldClass}`} /></dd>
            <dt className="text-muted-foreground">Publicidade</dt><dd>{order.is_ad_sale ? "Sim" : "Não"}</dd>
            <dt className="text-muted-foreground">NF-e devolução</dt><dd className="font-mono">{formatInvoiceNumber(order.cancel_invoice_number, order.channel) || "—"}</dd>
            <dt className="text-muted-foreground">Estoque</dt><dd>{stockSourceLabel(order.stock_source) || "—"}</dd>
            <dt className="text-muted-foreground">Cliente</dt><dd>{order.is_repeat_customer ? "Recompra" : order.buyer_name?.trim() || order.document?.trim() ? "1º pedido" : "—"}</dd>
            {order.purpose && <><dt className="text-muted-foreground">Finalidade</dt><dd>{order.purpose}</dd></>}
          </dl>
          <div className="space-y-2 rounded-md border p-3">
            <h3 className="font-medium">Venda (geral)</h3>
            <p className="text-xs text-muted-foreground">{grossPerPackage
              ? "Bruto digitado é de 1 pacote: o total lá em cima é bruto × quantidade total de pacotes, independente do LANCE de cada rolo. Taxas são uma vez só; Custo G3 soma cada pacote."
              : "Bruto e taxas são únicos para a venda inteira, mesmo com vários produtos. Se editar o bruto, ele passa a ser o bruto de 1 pacote e multiplica pela quantidade total de pacotes. Nos pacotes fica só o básico de cada produto e o Custo G3."}</p>
            <div className="grid grid-cols-2 gap-2">
              {VISIBLE_MONEY_FIELDS.map((f) => (
                <div key={f.key} className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">{f.key === "gross" && grossPerPackage ? "Bruto por pacote (R$)" : f.label}</label>
                  <Input inputMode="decimal" disabled={locked} value={general[f.key]} onChange={(ev) => { if (f.key === "gross") setGrossEdited(true); setGeneral((prev) => ({ ...prev, [f.key]: ev.target.value })); }} placeholder="0,00" className={`h-8 ${fieldClass}`} />
                </div>
              ))}
            </div>
            {grossPerPackage && (
              <p className="text-xs font-medium">
                Conta do bruto: {fmtBRL(generalValues.gross)} × {fmtNum(totalQty)} pacote(s) = {fmtBRL(grossTotal)} no total lá em cima (taxas uma vez só)
              </p>
            )}
          </div>
          <div className="space-y-2">
            <h3 className="font-medium">Pacotes ({totalPackages})</h3>
            {packages.map((p, i) => {
              const eff = effective[i]!;
              const e = pkgEdits[p.id] ?? pkgEditFrom(p, costs);
              return (
                <div key={p.id} className="space-y-2 rounded-md border p-3">
                  <div className="flex items-baseline justify-between">
                    <span className="font-medium">Pacote {i + 1}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">{fmtNum(packageMeters(eff))} m · Custo G3 efetivo: {fmtBRL(lineCmv(eff, costs))}</span>
                      {!locked && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-destructive" onClick={() => removePackage(p, i)}>Excluir pacote</Button>}
                    </span>
                  </div>
                  <div className="grid grid-cols-[110px_1fr] gap-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">SKU</label>
                      <Input disabled={locked} value={e.sku} onChange={(ev) => setPkgEdit(p.id, { sku: ev.target.value })} placeholder="SKU" className={`h-8 font-mono ${fieldClass}`} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">Produto / título</label>
                      <Input disabled={locked} value={e.title} onChange={(ev) => setPkgEdit(p.id, { title: ev.target.value })} placeholder="Produto" className={`h-8 ${fieldClass}`} />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">Quantidade</label>
                      <Input inputMode="decimal" disabled={locked} value={e.quantity} onChange={(ev) => setPkgEdit(p.id, { quantity: ev.target.value })} placeholder="0" className={`h-8 ${fieldClass}`} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">LANCE (m)</label>
                      <Input inputMode="decimal" disabled={locked} value={e.meters} onChange={(ev) => setPkgEdit(p.id, { meters: ev.target.value })} placeholder="0" className={`h-8 ${fieldClass}`} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">METRO G3 (R$/m)</label>
                      <Input inputMode="decimal" disabled={locked} value={e.meter} onChange={(ev) => setPkgEdit(p.id, { meter: ev.target.value })} placeholder="preço do metro" className={`h-8 ${fieldClass}`} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Custo G3 total (R$)</label>
                    <Input inputMode="decimal" disabled={locked} value={e.g3} onChange={(ev) => setPkgEdit(p.id, { g3: ev.target.value })} placeholder={locked ? "custo gravado na venda" : "vazio = preço do metro × LANCE × qtd"} className={`h-8 ${fieldClass}`} />
                    {parseMoneyInput(e.meter) != null && parseDecimalInput(e.meters) != null && (
                      <p className="text-xs text-muted-foreground">
                        Conta: {fmtBRL(parseMoneyInput(e.meter) ?? 0)}/m × {e.meters} m × {e.quantity || 1} ({fmtNum(packageMeters(eff))} m) = {fmtBRL(g3TotalFromMeter(parseMoneyInput(e.meter), parseDecimalInput(e.meters), parseDecimalInput(e.quantity)) ?? 0)}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
            {!locked && newPkgs.map((np, j) => {
              const i = packages.length + j;
              const eff = effective[i]!;
              const e = np.edit;
              return (
                <div key={np.tempId} className="space-y-2 rounded-md border border-orange-300 p-3 dark:border-orange-500/50">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">Pacote {i + 1} <span className="text-xs font-normal text-orange-700 dark:text-orange-300">(novo, ainda não salvo)</span></span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">{fmtNum(packageMeters(eff))} m · Custo G3 efetivo: {fmtBRL(lineCmv(eff, costs))}</span>
                      <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-destructive" onClick={() => { if (window.confirm(`Excluir o Pacote ${i + 1} (novo, ainda não salvo)?`)) removeNewPackage(np.tempId); }}>Excluir pacote</Button>
                    </span>
                  </div>
                  <div className="grid grid-cols-[110px_1fr] gap-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">SKU</label>
                      <Input value={e.sku} onChange={(ev) => setNewPkgEdit(np.tempId, { sku: ev.target.value })} placeholder="SKU" className={`h-8 font-mono ${fieldClass}`} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">Produto / título</label>
                      <Input value={e.title} onChange={(ev) => setNewPkgEdit(np.tempId, { title: ev.target.value })} placeholder="Produto" className={`h-8 ${fieldClass}`} />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">Quantidade</label>
                      <Input inputMode="decimal" value={e.quantity} onChange={(ev) => setNewPkgEdit(np.tempId, { quantity: ev.target.value })} placeholder="0" className={`h-8 ${fieldClass}`} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">LANCE (m)</label>
                      <Input inputMode="decimal" value={e.meters} onChange={(ev) => setNewPkgEdit(np.tempId, { meters: ev.target.value })} placeholder="0" className={`h-8 ${fieldClass}`} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-foreground">METRO G3 (R$/m)</label>
                      <Input inputMode="decimal" value={e.meter} onChange={(ev) => setNewPkgEdit(np.tempId, { meter: ev.target.value })} placeholder="preço do metro" className={`h-8 ${fieldClass}`} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Custo G3 total (R$)</label>
                    <Input inputMode="decimal" value={e.g3} onChange={(ev) => setNewPkgEdit(np.tempId, { g3: ev.target.value })} placeholder="vazio = preço do metro × LANCE × qtd" className={`h-8 ${fieldClass}`} />
                    {parseMoneyInput(e.meter) != null && parseDecimalInput(e.meters) != null && (
                      <p className="text-xs text-muted-foreground">
                        Conta: {fmtBRL(parseMoneyInput(e.meter) ?? 0)}/m × {e.meters} m × {e.quantity || 1} ({fmtNum(packageMeters(eff))} m) = {fmtBRL(g3TotalFromMeter(parseMoneyInput(e.meter), parseDecimalInput(e.meters), parseDecimalInput(e.quantity)) ?? 0)}
                        {np.meterAuto && costs[e.sku.trim()] != null ? " (preço do metro cadastrado do SKU)" : ""}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
            {!locked && removedIds.size > 0 && (
              <div className="flex items-center justify-between rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
                <span>{removedIds.size} pacote(s) marcado(s) para excluir — sai do banco ao salvar.</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => setRemovedIds(new Set())}>Desfazer</Button>
              </div>
            )}
            {!locked && (
              <Button type="button" variant="outline" className="w-full border-orange-400 text-orange-700 hover:bg-orange-50 dark:border-orange-500/60 dark:text-orange-300 dark:hover:bg-orange-950/30" onClick={addPackage}>
                + Adicionar pacote
              </Button>
            )}
          </div>
          <table className="tabular w-full">
            <tbody>
              <tr className="border-t font-semibold"><td className="py-1.5">Metragem total (LANCE × quantidade, soma dos pacotes)</td>
                <td className="text-right">{fmtNum(totalMeters)} m</td></tr>
              {rows.map(([l, v, b]) => (
              <tr key={l} className={`border-t ${b ? "font-semibold" : ""}`}><td className="py-1.5">{l}</td>
                <td className={`text-right ${v < 0 ? "text-destructive" : ""}`}>{fmtBRL(v)}</td></tr>
            ))}</tbody>
          </table>
          {(order.channel === "mercadolivre" || order.channel === "manual") && !sale.cancelled && (
            <>
              <div className="rounded-md border p-3">
                <p className="font-medium">1. TOTAL LÍQUIDO DA VENDA</p>
                <dl className="mt-2 space-y-1">
                  <div className="flex justify-between"><dt>Bruto (+)</dt><dd>{fmtBRL(summary.gross)}</dd></div>
                  <div className="flex justify-between"><dt>Bônus (+)</dt><dd>{fmtBRL(summary.bonuses)}</dd></div>
                  <div className="flex justify-between"><dt>Taxas (−)</dt><dd>- {fmtBRL(summary.platformFees)}</dd></div>
                  <div className="flex justify-between"><dt>Frete (−)</dt><dd>- {fmtBRL(summary.shippingFees)}</dd></div>
                  <div className="flex justify-between"><dt>Cupom/desconto (−)</dt><dd>- {fmtBRL(summary.coupon)}</dd></div>
                  {summary.refunds > 0 && <div className="flex justify-between"><dt>Estorno (−)</dt><dd>- {fmtBRL(summary.refunds)}</dd></div>}
                  {summary.reverseShipping > 0 && <div className="flex justify-between"><dt>Frete reverso (−)</dt><dd>- {fmtBRL(summary.reverseShipping)}</dd></div>}
                  <div className="flex justify-between border-t pt-1"><dt className="font-medium">TOTAL LÍQUIDO</dt><dd><strong>{fmtBRL(summary.netTotal)}</strong></dd></div>
                </dl>
              </div>
              <div className={`rounded-md border p-3 ${summary.remainder < 0 ? "border-destructive bg-destructive/5" : summary.remainder > 0 ? "border-green-600 bg-green-600/5" : ""}`}>
                <p className="font-medium">2. SOBRA DA VENDA</p>
                <dl className="mt-2 space-y-1">
                  <div className="flex justify-between"><dt>Total líquido da venda</dt><dd>{fmtBRL(summary.netTotal)}</dd></div>
                  {summary.adFee > 0 && <div className="flex justify-between"><dt>Taxa de publicidade (10%) (−)</dt><dd>- {fmtBRL(summary.adFee)}</dd></div>}
                  <div className="flex justify-between"><dt>Custo total G3 (−)</dt><dd>- {fmtBRL(summary.g3Total)}</dd></div>
                  <div className="flex justify-between border-t pt-1"><dt className="font-medium">SOBRA DA VENDA</dt><dd><strong className={summary.remainder < 0 ? "text-destructive" : summary.remainder > 0 ? "text-green-700" : ""}>{fmtBRL(summary.remainder)}{summary.remainder < 0 ? " (prejuízo)" : ""}</strong></dd></div>
                </dl>
                {summary.adFee > 0 && <p className="mt-1 text-xs text-muted-foreground">Taxa de publicidade de 10% só aqui dentro do pedido; no dashboard vale o total lançado na aba ADS.</p>}
              </div>
            </>
          )}
          <div className="space-y-2 rounded-md border p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={isPendencia} onChange={(e) => setIsPendencia(e.target.checked)} />
              Marcar como pendência
            </label>
            {isPendencia && (
              <Textarea rows={3} value={pendenciaNote} onChange={(e) => setPendenciaNote(e.target.value)}
                placeholder="O que precisa resolver nesta venda? Ex.: conferir o Total G3, pedir a NF-e, confirmar o cancelamento…" />
            )}
            <p className="text-xs text-muted-foreground">Marcada, a venda aparece na aba Pendências. Salva junto com “Salvar alterações”, neste navegador.</p>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">Observação</label>
            <Textarea rows={4} value={notes} disabled={locked} onChange={(e) => setNotes(e.target.value)} placeholder="Motivo de cancelamento, nota fiscal, pedido interno…" className={fieldClass} />
          </div>
        </div>
        {/* Rodapé fixo: salvar sempre visível, sem rolar até o fim. Em ano
            blindado o botão só salva a pendência (localStorage), como antes. */}
        <div className="sticky bottom-0 space-y-2 border-t bg-background px-6 py-3">
          {locked && <p className="text-center text-sm font-medium text-amber-700 dark:text-amber-300">{lockedYear} blindado — somente leitura</p>}
          <div className="flex gap-2">
            {!locked && !sale.cancelled && (
              <Button size="lg" variant="outline" onClick={cancelSale} className="border-destructive text-base text-destructive hover:bg-destructive/10">Cancelar venda</Button>
            )}
            <Button size="lg" onClick={() => void save()} className="flex-1 bg-orange-600 text-base text-white hover:bg-orange-700">Salvar alterações</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
