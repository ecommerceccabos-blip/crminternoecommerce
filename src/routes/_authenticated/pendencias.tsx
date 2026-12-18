import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { channelLabel, consolidateSale, fmtBRL, fmtDate, groupSales, saleIdentityKey, type Order } from "@/lib/finance";
import { OrderDrawer } from "@/components/app/OrderDrawer";
import { buildCostMap, buildSkuNameMap, KIT_SOLAR_NOTE } from "@/lib/sku-costs";
import {
  importFlagExternalId, loadImportFlags, loadPendencias, packagesForIdentity, persistPendencias,
  rejectedExternalId, removeImportFlag, resolveSaleIdentity, saleIdentityFromOrderKey, specificProblemNote,
  type ExistingSaleRef, type ImportFlag, type Pendencia, type SaleResolution,
} from "@/lib/pendencias";

export const Route = createFileRoute("/_authenticated/pendencias")({
  head: () => ({ meta: [{ title: "Pendências — Ccabos Gestão" }] }),
  component: Pendencias,
});

const CATEGORY_LABELS: Record<string, string> = {
  nova: "Nova", inserida: "Nova", cancelamento: "Cancelamento", cancelada: "Cancelamento",
  atualizada: "Atualizada", complementada: "Atualizada", ignorada: "Ignorada",
  duplicada: "Repetida", rejeitada: "Rejeitada",
};

/** Botão que abre a venda ALI MESMO, no card dentro de Pendências
 *  (2026-12-18): sem navegar para Pedidos e sem esperar carregar a
 *  lista toda — busca só os pacotes da venda clicada. */
function OpenSaleButton({ identity, onOpen, opening }: {
  identity: string; onOpen: (identity: string) => void; opening: boolean;
}) {
  return (
    <Button size="sm" disabled={opening} onClick={() => onOpen(identity)}>
      {opening ? "Abrindo…" : "Abrir venda"}
    </Button>
  );
}

/**
 * Ação de uma pendência/marca conforme a venda exista ou não no banco:
 * venda registrada abre o Drawer para consertar; linha rejeitada sem
 * venda diz isso claramente, sem clique morto.
 */
function SaleAction({ resolution, checking, reason, directIdentity, onOpen, openingIdentity }: {
  resolution: SaleResolution | null; checking: boolean; reason?: string | undefined;
  /** Identidade tirada da própria marca: abre direto, sem esperar a
   *  conferência de todas as marcas no banco. */
  directIdentity?: string | null;
  onOpen: (identity: string) => void; openingIdentity: string | null;
}) {
  if (directIdentity) {
    return <OpenSaleButton identity={directIdentity} onOpen={onOpen} opening={openingIdentity === directIdentity} />;
  }
  if (checking || !resolution) {
    return <span className="text-xs text-muted-foreground">Conferindo se a venda está registrada…</span>;
  }
  if (resolution.kind === "sale") {
    return <OpenSaleButton identity={resolution.identity} onOpen={onOpen} opening={openingIdentity === resolution.identity} />;
  }
  if (resolution.kind === "ambiguous") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          Há {resolution.identities.length} vendas registradas com o ID {resolution.external_id} — escolha qual abrir:
        </span>
        {resolution.identities.map((identity) => (
          <Button key={identity} variant="outline" size="sm" disabled={openingIdentity === identity}
            onClick={() => onOpen(identity)}>{identity}</Button>
        ))}
      </span>
    );
  }
  if (resolution.kind === "rejected-no-sale") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-destructive">
          Sem venda registrada — linha rejeitada/ignorada na importação.
          {reason ? <span className="block font-normal text-muted-foreground">Motivo: {reason}</span> : null}
        </span>
        <Button asChild size="sm">
          <Link to="/pedidos" search={{ cadastrar: resolution.external_id }}>Cadastrar/corrigir venda</Link>
        </Button>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-destructive">
        Venda {resolution.external_id} não encontrada no banco — pode ter sido removida numa limpeza.
      </span>
      <Button asChild size="sm">
        <Link to="/pedidos" search={{ cadastrar: resolution.external_id }}>Cadastrar/corrigir venda</Link>
      </Button>
    </span>
  );
}

/**
 * Aba Pendências: tudo o que foi marcado para revisar depois, num lugar só.
 * - Vendas marcadas no painel lateral (Drawer), com a caixa "Marcar como pendência".
 * - Linhas marcadas "Revisar depois" no relatório de importação.
 * Salvo em localStorage (neste navegador/dispositivo, não no banco).
 * Clicar na venda/"Abrir venda" abre o card da venda ALI MESMO, sem
 * sair de Pendências; fechar volta para a lista no mesmo ponto
 * (2024 abre somente leitura).
 */
function Pendencias() {
  const qc = useQueryClient();
  // Venda aberta ali mesmo: só a identidade clicada; a lista de
  // Pendências continua montada atrás do card, no mesmo ponto.
  const [openIdentity, setOpenIdentity] = useState<string | null>(null);
  const [items, setItems] = useState<Pendencia[]>(() => Object.values(loadPendencias()));
  const [importFlags, setImportFlags] = useState(() => loadImportFlags());
  const [filter, setFilter] = useState<"pendentes" | "resolvidas" | "todas">("pendentes");
  const [search, setSearch] = useState("");

  const refresh = () => setItems(Object.values(loadPendencias()));

  const update = (key: string, patch: Partial<Pendencia>) => {
    const map = loadPendencias();
    if (!map[key]) return;
    map[key] = { ...map[key], ...patch, updatedAt: new Date().toISOString() };
    persistPendencias(map);
    refresh();
  };

  const removeFlag = (f: ImportFlag) => {
    removeImportFlag(f);
    setImportFlags(loadImportFlags());
    toast.success("Marcação removida");
  };

  const remove = (key: string) => {
    const map = loadPendencias();
    delete map[key];
    persistPendencias(map);
    refresh();
    toast.success("Pendência removida");
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((p) => (filter === "pendentes" ? !p.resolved : filter === "resolvidas" ? p.resolved : true))
      .filter((p) => !q || p.external_id.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) || p.note.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [items, filter, search]);

  // Kit Solar antigo (kitsolar6/kitsolar4) excluído do cadastro:
  // as vendas 2026+ dele ficam pendentes pelo estado real (sem
  // marcação local) até Kah ajustar para o SKU novo. Abrir é ali
  // mesmo, pelo mesmo card. Blindados 2024/2025 não entram.
  const kitSolar = useQuery({
    queryKey: ["pendencias-kitsolar"],
    staleTime: 60_000,
    queryFn: async (): Promise<Order[]> => {
      const { data, error } = await supabase
        .from("orders").select("*")
        .or("sku.ilike.kitsolar6,sku.ilike.kitsolar4")
        .eq("is_cancelled", false)
        .gte("sale_date", "2026-01-01T03:00:00Z")
        .order("sale_date", { ascending: true })
        .range(0, 999);
      if (error) throw error;
      return (data ?? []) as Order[];
    },
  });
  const markedIdentities = new Set(items.filter((p) => !p.resolved)
    .map((p) => saleIdentityFromOrderKey(p.order_key)).filter(Boolean));
  const kitSolarSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupSales(kitSolar.data ?? [])
      .filter((pkgs) => !markedIdentities.has(saleIdentityKey(pkgs[0]!)))
      .filter((pkgs) => !q || pkgs.some((o) => o.external_id.toLowerCase().includes(q) ||
        String(o.sku ?? "").toLowerCase().includes(q) || String(o.title ?? "").toLowerCase().includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kitSolar.data, search, items]);
  const openCount = items.filter((p) => !p.resolved).length +
    (filter === "resolvidas" ? 0 : kitSolarSales.length);

  // Confere no banco quais pendências/marcas têm venda registrada, para
  // o botão abrir a venda certa — e para a linha rejeitada sem venda
  // dizer isso em vez de ser um clique morto.
  const externalIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of items) ids.add(p.external_id);
    for (const f of importFlags) {
      ids.add(f.detail?.external_id || rejectedExternalId(f.order_key) || f.order_key.split("|")[1]?.replace(/#\d+$/, "") || "");
    }
    return [...ids].filter(Boolean).sort();
  }, [items, importFlags]);
  const existing = useQuery({
    queryKey: ["pendencias-vendas-existentes", externalIds],
    enabled: externalIds.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<ExistingSaleRef[]> => {
      // Em pedaços de 100 em paralelo e paginado: com centenas de
      // marcas (brutas ML + Shopee) a consulta única estourava o
      // limite e a venda existente caía como "não encontrada".
      // notes entra para resolver filha ML para a mãe (alias).
      const chunks = Array.from({ length: Math.ceil(externalIds.length / 100) }, (_, i) =>
        externalIds.slice(i * 100, i * 100 + 100));
      const fetchChunk = async (ids: string[]): Promise<ExistingSaleRef[]> => {
        const refs: ExistingSaleRef[] = [];
        for (let page = 0; ; page++) {
          const { data, error } = await supabase
            .from("orders")
            .select("order_key,channel,external_id,notes")
            .in("external_id", ids)
            .range(page * 1000, page * 1000 + 999);
          if (error) throw error;
          refs.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
        return refs;
      };
      const [chunkRefs, mothers] = await Promise.all([
        Promise.all(chunks.map(fetchChunk)),
        supabase.from("orders").select("order_key,channel,external_id,notes")
          .ilike("notes", "%[[ml-filha:%").range(0, 999),
      ]);
      if (mothers.error) throw mothers.error;
      return [...chunkRefs.flat(), ...(mothers.data ?? [])];
    },
  });
  const checking = externalIds.length > 0 && (existing.isLoading || existing.isError);
  const refs = existing.data ?? [];
  const resolutionFor = (orderKey: string, channelHint?: string): SaleResolution | null =>
    checking ? null : resolveSaleIdentity(orderKey, refs, channelHint);

  // Busca só os pacotes da venda clicada (+ cadastro de SKU, pequeno)
  // para abrir o card na hora, sem carregar Pedidos inteiro.
  const openSale = useQuery({
    queryKey: ["pendencia-venda", openIdentity],
    enabled: !!openIdentity,
    queryFn: async (): Promise<{ packages: Order[]; costs: ReturnType<typeof buildCostMap>; names: ReturnType<typeof buildSkuNameMap> }> => {
      const bareId = openIdentity!.split("|")[1]?.replace(/#\d+$/, "") ?? openIdentity!;
      const [{ data, error }, { data: costRows, error: costError }] = await Promise.all([
        supabase.from("orders").select("*").eq("external_id", bareId),
        supabase.from("sku_costs").select("sku,description,unit_cost"),
      ]);
      if (error) throw error;
      if (costError) throw costError;
      let rows = (data ?? []) as Order[];
      let packages = packagesForIdentity(rows, openIdentity!);
      if (!packages.length) {
        // Filha ML: a venda é a mãe, achada pelo alias em notes.
        const { data: mothers, error: aliasError } = await supabase
          .from("orders").select("*").ilike("notes", `%[[ml-filha:${bareId}]]%`);
        if (aliasError) throw aliasError;
        rows = [...rows, ...((mothers ?? []) as Order[])];
        packages = packagesForIdentity(rows, openIdentity!);
      }
      return { packages, costs: buildCostMap(costRows ?? []), names: buildSkuNameMap(costRows ?? []) };
    },
  });
  useEffect(() => {
    if (!openIdentity || !openSale.isSuccess || openSale.data.packages.length) return;
    toast.error(`Venda ${openIdentity.split("|").pop() ?? openIdentity} não encontrada no banco — pode ter sido removida numa limpeza.`);
    setOpenIdentity(null);
  }, [openIdentity, openSale.isSuccess, openSale.data]);
  useEffect(() => {
    if (!openIdentity || !openSale.isError) return;
    toast.error("Não consegui abrir a venda agora — tenta de novo.");
    setOpenIdentity(null);
  }, [openIdentity, openSale.isError]);
  const openConsolidated = openSale.data?.packages.length
    ? consolidateSale(openSale.data.packages, openSale.data.costs, openSale.data.names)
    : null;

  const flagTitle = (f: ImportFlag) => {
    const d = f.detail;
    const externalId = d?.external_id || rejectedExternalId(f.order_key) || f.order_key.split("|")[1] || f.order_key;
    const channel = channelLabel(d?.channel) ? `${channelLabel(d?.channel)} · ` : "";
    const category = d?.category ? CATEGORY_LABELS[d.category] ?? d.category : rejectedExternalId(f.order_key) ? "Rejeitada" : "";
    return { externalId, channel, category };
  };

  return (
    <div className="max-w-4xl space-y-4">
      <h1 className="text-lg font-semibold">Pendências {openCount > 0 ? `(${openCount} aberta(s))` : ""}</h1>
      <p className="text-sm text-muted-foreground">
        Vendas marcadas como pendência no painel lateral e linhas marcadas para revisar no relatório de importação.
        Apertar a venda abre o card aqui mesmo, sem sair desta tela. Fica salvo neste navegador/dispositivo — ao recarregar, a lista reaparece.
      </p>

      {existing.isError && (
        <p className="text-sm text-destructive">
          Não consegui conferir as vendas no banco agora.{" "}
          <button type="button" className="underline" onClick={() => void existing.refetch()}>Tentar de novo</button>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(["pendentes", "resolvidas", "todas"] as const).map((f) => (
          <Button key={f} variant={filter === f ? "default" : "outline"} size="sm" onClick={() => setFilter(f)}>
            {f === "pendentes" ? "Pendentes" : f === "resolvidas" ? "Resolvidas" : "Todas"}
          </Button>
        ))}
        <Input placeholder="Buscar por ID, SKU, produto ou observação" value={search} onChange={(e) => setSearch(e.target.value)} className="w-80" />
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhuma pendência {filter === "pendentes" ? "aberta" : filter === "resolvidas" ? "resolvida" : ""} aqui.
          Abra uma venda em Pedidos e marque a caixa “Marcar como pendência”.
        </p>
      ) : (
        <div className="space-y-3">
          {filtered.map((p) => {
            const rejected = rejectedExternalId(p.order_key) != null;
            return (
              <div key={p.order_key} className={`space-y-1 rounded-md border p-3 ${p.resolved ? "opacity-60" : ""}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  {saleIdentityFromOrderKey(p.order_key) ? (
                    <button type="button" className="font-mono font-medium underline decoration-dotted underline-offset-4 hover:opacity-70"
                      title="Abrir a venda aqui mesmo"
                      onClick={() => setOpenIdentity(saleIdentityFromOrderKey(p.order_key))}>
                      {channelLabel(p.channel) ? `${channelLabel(p.channel)} · ` : ""}{p.external_id}
                    </button>
                  ) : (
                    <span className="font-mono font-medium">
                      {rejected ? `Linha rejeitada · ${p.external_id}` : `${channelLabel(p.channel) ? `${channelLabel(p.channel)} · ` : ""}${p.external_id}`}
                    </span>
                  )}
                  {p.packages > 1 && <span className="rounded bg-muted px-2 py-0.5 text-xs">{p.packages} pacotes</span>}
                  <span className="text-muted-foreground">{p.sale_date ? fmtDate(p.sale_date) : "—"}</span>
                  <span className="ml-auto font-medium">{fmtBRL(p.gross)}</span>
                </div>
                <p className="text-sm">{p.title || "—"} {p.sku ? <span className="font-mono text-xs text-muted-foreground">· {p.sku}</span> : null}</p>
                {p.note && <p className="text-sm"><span className="font-medium">{rejected ? "Motivo: " : "O que resolver: "}</span>{specificProblemNote(p.note, p.channel)}</p>}
                <p className="text-xs text-muted-foreground">Marcada em {fmtDate(p.createdAt)} · Status: {p.status || "—"}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <SaleAction resolution={resolutionFor(p.order_key, p.channel)} checking={checking} reason={rejected ? p.note : undefined}
                    directIdentity={saleIdentityFromOrderKey(p.order_key)} onOpen={setOpenIdentity} openingIdentity={openIdentity} />
                  {p.resolved ? (
                    <Button variant="outline" size="sm" onClick={() => update(p.order_key, { resolved: false })}>Reabrir</Button>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => update(p.order_key, { resolved: true })}>Marcar como resolvida</Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => remove(p.order_key)}>Remover</Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filter !== "resolvidas" && kitSolarSales.length > 0 && (
        <div className="space-y-2 rounded-md border border-destructive/40 p-3">
          <h2 className="font-medium">SKU Kit Solar antigo ({kitSolarSales.length})</h2>
          <p className="text-xs text-muted-foreground">
            Vendas com kitsolar6/kitsolar4: SKU excluído do cadastro, pendentes para ajustar para o SKU novo.
            Apertar a venda abre o card aqui mesmo; ao trocar o SKU e salvar, ela sai desta lista.
          </p>
          <div className="space-y-2">
            {kitSolarSales.map((pkgs) => {
              const first = pkgs[0]!;
              const identity = saleIdentityKey(first);
              return (
                <div key={identity} className="space-y-1 rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <button type="button" className="font-mono font-medium underline decoration-dotted underline-offset-4 hover:opacity-70"
                      title="Abrir a venda aqui mesmo" onClick={() => setOpenIdentity(identity)}>
                      {channelLabel(first.channel) ? `${channelLabel(first.channel)} · ` : ""}{first.external_id}
                    </button>
                    {pkgs.length > 1 && <span className="rounded bg-muted px-2 py-0.5 text-xs">{pkgs.length} pacotes</span>}
                    <span className="text-muted-foreground">{first.sale_date ? fmtDate(first.sale_date) : "—"}</span>
                    <span className="ml-auto font-medium">{fmtBRL(pkgs.reduce((sum, o) => sum + (Number(o.gross) || 0), 0))}</span>
                  </div>
                  <p className="text-sm">{first.title || "—"} <span className="font-mono text-xs text-muted-foreground">· {first.sku}</span></p>
                  <p className="text-sm"><span className="font-medium">O que resolver: </span>{KIT_SOLAR_NOTE}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <OpenSaleButton identity={identity} onOpen={setOpenIdentity} opening={openIdentity === identity} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {importFlags.length > 0 && (
        <div className="space-y-2 rounded-md border p-3">
          <h2 className="font-medium">Marcadas na importação ({importFlags.length})</h2>
          <p className="text-xs text-muted-foreground">
            Linhas marcadas “Revisar depois” no relatório de importação. Se a venda está registrada,
            “Abrir venda” abre direto para consertar; se não está, “Cadastrar/corrigir venda” abre o
            Novo Pedido já com o número para integrar, e “Remover marcação” tira a marca da lista.
          </p>
          <div className="space-y-2">
            {importFlags.slice(0, 50).map((f, i) => {
              const { externalId, channel, category } = flagTitle(f);
              const d = f.detail;
              return (
                <div key={`${f.file}:${f.at}:${f.order_key}:${i}`} className="space-y-1 rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    {saleIdentityFromOrderKey(f.order_key) ? (
                      <button type="button" className="font-mono font-medium underline decoration-dotted underline-offset-4 hover:opacity-70"
                        title="Abrir a venda aqui mesmo"
                        onClick={() => setOpenIdentity(saleIdentityFromOrderKey(f.order_key))}>{channel}{externalId}</button>
                    ) : (
                      <span className="font-mono font-medium">{channel}{externalId}</span>
                    )}
                    {category && <span className="rounded bg-muted px-2 py-0.5 text-xs">{category}</span>}
                    {d?.sale_date && <span className="text-muted-foreground">{fmtDate(d.sale_date)}</span>}
                    {d && d.gross > 0 && <span className="ml-auto font-medium">{fmtBRL(d.gross)}</span>}
                  </div>
                  {(d?.title || d?.sku) && (
                    <p className="text-sm">
                      {d.title || "—"}
                      {d.sku ? <span className="font-mono text-xs text-muted-foreground"> · {d.sku}</span> : null}
                    </p>
                  )}
                  {d?.reason && <p className="text-sm"><span className="font-medium">Motivo: </span>{specificProblemNote(d.reason, d.channel)}</p>}
                  <p className="text-xs text-muted-foreground">
                    Arquivo: {f.file}{f.at ? ` · importado em ${fmtDate(f.at)}` : ""}
                    {f.note ? ` · Revisão: ${f.note}` : ""}
                    {f.status ? ` · Status da revisão: ${f.status}` : ""}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <SaleAction
                      resolution={resolutionFor(f.order_key, d?.channel)}
                      checking={checking}
                      directIdentity={saleIdentityFromOrderKey(f.order_key)}
                      onOpen={setOpenIdentity} openingIdentity={openIdentity}
                      reason={d?.reason || "motivo não salvo nesta marcação antiga — se a venda real já entrou com outro número, remova a marcação; se falta integrar, cadastre pelo botão."}
                    />
                    <Button variant="ghost" size="sm" onClick={() => removeFlag(f)}>Remover marcação</Button>
                  </div>
                </div>
              );
            })}
          </div>
          {importFlags.length > 50 && <p className="text-xs text-muted-foreground">+ {importFlags.length - 50} marcada(s)</p>}
        </div>
      )}
      {/* Card da venda dentro de Pendências: fechar volta para a
          lista no mesmo ponto, sem navegar. */}
      <OrderDrawer
        order={openConsolidated?.representative ?? null}
        packages={openConsolidated?.packages}
        costs={openSale.data?.costs ?? {}}
        onClose={() => setOpenIdentity(null)}
        onSaved={() => {
          refresh();
          setImportFlags(loadImportFlags());
          void qc.invalidateQueries({ queryKey: ["orders"] });
          void qc.invalidateQueries({ queryKey: ["pendencias-vendas-existentes"] });
          void qc.invalidateQueries({ queryKey: ["pendencia-venda"] });
          void qc.invalidateQueries({ queryKey: ["pendencias-kitsolar"] });
        }}
      />
    </div>
  );
}
