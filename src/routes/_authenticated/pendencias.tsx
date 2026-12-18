import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { channelLabel, fmtBRL, fmtDate, type Order } from "@/lib/finance";
import {
  importFlagExternalId, loadImportFlags, loadPendencias, persistPendencias,
  rejectedExternalId, removeImportFlag, resolveSaleIdentity,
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

/** Botão que abre a venda registrada direto no Drawer de Pedidos. */
function OpenSaleButton({ identity }: { identity: string }) {
  return (
    <Button asChild size="sm">
      <Link to="/pedidos" search={{ venda: identity }}>Abrir venda</Link>
    </Button>
  );
}

/**
 * Ação de uma pendência/marca conforme a venda exista ou não no banco:
 * venda registrada abre o Drawer para consertar; linha rejeitada sem
 * venda diz isso claramente, sem clique morto.
 */
function SaleAction({ resolution, checking, reason }: {
  resolution: SaleResolution | null; checking: boolean; reason?: string | undefined;
}) {
  if (checking || !resolution) {
    return <span className="text-xs text-muted-foreground">Conferindo se a venda está registrada…</span>;
  }
  if (resolution.kind === "sale") return <OpenSaleButton identity={resolution.identity} />;
  if (resolution.kind === "ambiguous") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          Há {resolution.identities.length} vendas registradas com o ID {resolution.external_id} — escolha qual abrir:
        </span>
        {resolution.identities.map((identity) => (
          <Button key={identity} asChild variant="outline" size="sm">
            <Link to="/pedidos" search={{ venda: identity }}>{identity}</Link>
          </Button>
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
 * Clicar em "Abrir venda" leva a Pedidos e abre o Drawer da venda
 * direto, para consertar e salvar (2024 abre somente leitura).
 */
function Pendencias() {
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

  const openCount = items.filter((p) => !p.resolved).length;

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
    queryFn: async (): Promise<ExistingSaleRef[]> => {
      // Em pedaços e paginado: com centenas de marcas (brutas ML +
      // Shopee) a consulta única estourava o limite de linhas/URL e
      // a venda existente caía como "não encontrada" — o clique não
      // abria. notes entra para resolver filha ML para a mãe (alias).
      const refs: ExistingSaleRef[] = [];
      for (let i = 0; i < externalIds.length; i += 100) {
        for (let page = 0; ; page++) {
          const { data, error } = await supabase
            .from("orders")
            .select("order_key,channel,external_id,notes")
            .in("external_id", externalIds.slice(i, i + 100))
            .range(page * 1000, page * 1000 + 999);
          if (error) throw error;
          refs.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
      }
      const { data: mothers, error: aliasError } = await supabase
        .from("orders")
        .select("order_key,channel,external_id,notes")
        .ilike("notes", "%[[ml-filha:%")
        .range(0, 999);
      if (aliasError) throw aliasError;
      refs.push(...(mothers ?? []));
      return refs;
    },
  });
  const checking = externalIds.length > 0 && (existing.isLoading || existing.isError);
  const refs = existing.data ?? [];
  const resolutionFor = (orderKey: string, channelHint?: string): SaleResolution | null =>
    checking ? null : resolveSaleIdentity(orderKey, refs, channelHint);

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
        “Abrir venda” abre a venda registrada direto para consertar. Fica salvo neste navegador/dispositivo — ao recarregar, a lista reaparece.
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
                  <span className="font-mono font-medium">
                    {rejected ? `Linha rejeitada · ${p.external_id}` : `${channelLabel(p.channel) ? `${channelLabel(p.channel)} · ` : ""}${p.external_id}`}
                  </span>
                  {p.packages > 1 && <span className="rounded bg-muted px-2 py-0.5 text-xs">{p.packages} pacotes</span>}
                  <span className="text-muted-foreground">{p.sale_date ? fmtDate(p.sale_date) : "—"}</span>
                  <span className="ml-auto font-medium">{fmtBRL(p.gross)}</span>
                </div>
                <p className="text-sm">{p.title || "—"} {p.sku ? <span className="font-mono text-xs text-muted-foreground">· {p.sku}</span> : null}</p>
                {p.note && <p className="text-sm"><span className="font-medium">{rejected ? "Motivo: " : "O que resolver: "}</span>{p.note}</p>}
                <p className="text-xs text-muted-foreground">Marcada em {fmtDate(p.createdAt)} · Status: {p.status || "—"}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <SaleAction resolution={resolutionFor(p.order_key, p.channel)} checking={checking} reason={rejected ? p.note : undefined} />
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
                    <span className="font-mono font-medium">{channel}{externalId}</span>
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
                  {d?.reason && <p className="text-sm"><span className="font-medium">Motivo: </span>{d.reason}</p>}
                  <p className="text-xs text-muted-foreground">
                    Arquivo: {f.file}{f.at ? ` · importado em ${fmtDate(f.at)}` : ""}
                    {f.note ? ` · Revisão: ${f.note}` : ""}
                    {f.status ? ` · Status da revisão: ${f.status}` : ""}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <SaleAction
                      resolution={resolutionFor(f.order_key, d?.channel)}
                      checking={checking}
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
    </div>
  );
}
