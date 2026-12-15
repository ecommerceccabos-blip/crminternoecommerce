import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchAds } from "@/lib/data";
import { ADS_MONTH_NAMES, adsMonthLabel, adsYearOptions, buildAdsMonth, defaultAdsPeriod, parseAdsEntry } from "@/lib/ads-entry";
import { errorMessage } from "@/lib/error-message";
import { CHANNEL_LABEL, channelLabel, fmtBRL } from "@/lib/finance";
import { isLockedSaleDate, lockedYearOf, lockedYearReason } from "@/lib/locked-years";

export const Route = createFileRoute("/_authenticated/ads")({
  head: () => ({ meta: [{ title: "ADS — Ccabos Gestão" }, { name: "description", content: "Investimento em publicidade por mês e canal." }, { property: "og:title", content: "ADS — Ccabos Gestão" }, { property: "og:description", content: "Investimento em publicidade por mês e canal." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: Ads,
});

function Ads() {
  const qc = useQueryClient();
  const ads = useQuery({ queryKey: ["ads", "all"], queryFn: () => fetchAds() });
  const [period, setPeriod] = useState(defaultAdsPeriod);
  const [ad, setAd] = useState({ channel: "mercadolivre", amount: "", description: "" });
  const month = buildAdsMonth(period.year, period.month);
  async function addAd() {
    const parsed = parseAdsEntry(month, ad.amount);
    if (!parsed.ok) { toast.error(parsed.message); return; }
    const lockedYear = lockedYearOf(parsed.entry.month);
    if (lockedYear != null) { toast.error(lockedYearReason(lockedYear)); return; }
    const { error } = await supabase.from("ad_expenses").insert({ month: parsed.entry.month, channel: ad.channel, amount: parsed.entry.amount, description: ad.description.trim() });
    if (error) { toast.error(errorMessage(error, "Erro ao salvar o ADS")); return; }
    toast.success(`ADS de ${fmtBRL(parsed.entry.amount)} lançado em ${adsMonthLabel(month)}`);
    setAd({ ...ad, amount: "", description: "" });
    qc.invalidateQueries({ queryKey: ["ads"] });
  }
  async function delAd(id: string, month: string) {
    if (isLockedSaleDate(month)) { toast.error(lockedYearReason(lockedYearOf(month)!)); return; }
    const { error } = await supabase.from("ad_expenses").delete().eq("id", id);
    if (error) { toast.error(errorMessage(error, "Erro ao apagar o ADS")); return; }
    qc.invalidateQueries({ queryKey: ["ads"] });
  }
  const total = (ads.data ?? []).reduce((s, a) => s + Number(a.amount), 0);
  return (
    <div className="max-w-3xl space-y-3">
      <h1 className="text-lg font-semibold">Investimento em Publicidade (ADS)</h1>
      <div className="grid grid-cols-2 gap-2 rounded-md border bg-card p-3 sm:grid-cols-6">
        <Select value={period.month} onValueChange={(v) => setPeriod({ ...period, month: v })}>
          <SelectTrigger aria-label="Mês"><SelectValue /></SelectTrigger>
          <SelectContent>{ADS_MONTH_NAMES.map((name, i) => <SelectItem key={name} value={String(i + 1).padStart(2, "0")}>{name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={period.year} onValueChange={(v) => setPeriod({ ...period, year: v })}>
          <SelectTrigger aria-label="Ano"><SelectValue /></SelectTrigger>
          <SelectContent>{adsYearOptions().map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={ad.channel} onValueChange={(v) => setAd({ ...ad, channel: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(CHANNEL_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
        </Select>
        <Input placeholder="Valor (ex.: 1.234,56)" inputMode="decimal" value={ad.amount} onChange={(e) => setAd({ ...ad, amount: e.target.value })} />
        <Input placeholder="Descrição" value={ad.description} onChange={(e) => setAd({ ...ad, description: e.target.value })} />
        <Button size="sm" className="col-span-2 sm:col-span-1" onClick={addAd}>Lançar ADS</Button>
      </div>
      <p className="text-xs text-muted-foreground">De 2026 em diante, o valor bruto lançado aqui (campanhas de página e tudo mais) é descontado no painel — sem os 10% por venda.</p>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="tabular w-full text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground"><tr><th className="p-2">Mês</th><th>Canal</th><th>Descrição</th><th className="text-right">Valor</th><th /></tr></thead>
          <tbody>{(ads.data ?? []).map((a) => (
            <tr key={a.id} className="border-t"><td className="p-2">{adsMonthLabel(a.month)}</td><td>{channelLabel(a.channel) ?? ""}</td><td className="truncate">{a.description}</td>
              <td className="text-right">{fmtBRL(Number(a.amount))}</td><td className="w-10 text-right"><Button variant="ghost" size="sm" onClick={() => delAd(a.id, a.month)}>×</Button></td></tr>
          ))}</tbody>
          <tfoot><tr className="border-t font-semibold"><td className="p-2" colSpan={3}>Total</td><td className="text-right">{fmtBRL(total)}</td><td /></tr></tfoot>
        </table>
      </div>
    </div>
  );
}
