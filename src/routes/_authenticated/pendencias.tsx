import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { channelLabel, fmtBRL, fmtDate, type Order } from "@/lib/finance";
import { loadImportFlags, loadPendencias, persistPendencias, type Pendencia } from "@/lib/pendencias";

export const Route = createFileRoute("/_authenticated/pendencias")({
  head: () => ({ meta: [{ title: "Pendências — Ccabos Gestão" }] }),
  component: Pendencias,
});

/**
 * Aba Pendências: tudo o que foi marcado para revisar depois, num lugar só.
 * - Vendas marcadas no painel lateral (Drawer), com a caixa "Marcar como pendência".
 * - Linhas marcadas "Revisar depois" no relatório de importação.
 * Salvo em localStorage (neste navegador/dispositivo, não no banco).
 */
function Pendencias() {
  const [items, setItems] = useState<Pendencia[]>(() => Object.values(loadPendencias()));
  const [importFlags] = useState(() => loadImportFlags());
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
        p.buyer_name.toLowerCase().includes(q) || p.title.toLowerCase().includes(q) || p.note.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [items, filter, search]);

  const openCount = items.filter((p) => !p.resolved).length;

  return (
    <div className="max-w-4xl space-y-4">
      <h1 className="text-lg font-semibold">Pendências {openCount > 0 ? `(${openCount} aberta(s))` : ""}</h1>
      <p className="text-sm text-muted-foreground">
        Vendas marcadas como pendência no painel lateral e linhas marcadas para revisar no relatório de importação.
        Fica salvo neste navegador/dispositivo — ao recarregar, a lista reaparece.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {(["pendentes", "resolvidas", "todas"] as const).map((f) => (
          <Button key={f} variant={filter === f ? "default" : "outline"} size="sm" onClick={() => setFilter(f)}>
            {f === "pendentes" ? "Pendentes" : f === "resolvidas" ? "Resolvidas" : "Todas"}
          </Button>
        ))}
        <Input placeholder="Buscar por ID, SKU, cliente, produto ou observação" value={search} onChange={(e) => setSearch(e.target.value)} className="w-80" />
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhuma pendência {filter === "pendentes" ? "aberta" : filter === "resolvidas" ? "resolvida" : ""} aqui.
          Abra uma venda em Pedidos e marque a caixa “Marcar como pendência”.
        </p>
      ) : (
        <div className="space-y-3">
          {filtered.map((p) => (
            <div key={p.order_key} className={`space-y-1 rounded-md border p-3 ${p.resolved ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-mono font-medium">{channelLabel(p.channel) ? `${channelLabel(p.channel)} · ` : ""}{p.external_id}</span>
                {p.packages > 1 && <span className="rounded bg-muted px-2 py-0.5 text-xs">{p.packages} pacotes</span>}
                <span className="text-muted-foreground">{p.sale_date ? fmtDate(p.sale_date) : "—"}</span>
                <span className="ml-auto font-medium">{fmtBRL(p.gross)}</span>
              </div>
              <p className="text-sm">{p.title || p.buyer_name || "—"} {p.sku ? <span className="font-mono text-xs text-muted-foreground">· {p.sku}</span> : null}</p>
              {p.note && <p className="text-sm"><span className="font-medium">O que resolver: </span>{p.note}</p>}
              <p className="text-xs text-muted-foreground">Marcada em {fmtDate(p.createdAt)} · Status: {p.status || "—"}</p>
              <div className="flex gap-2">
                {p.resolved ? (
                  <Button variant="outline" size="sm" onClick={() => update(p.order_key, { resolved: false })}>Reabrir</Button>
                ) : (
                  <Button size="sm" onClick={() => update(p.order_key, { resolved: true })}>Marcar como resolvida</Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => remove(p.order_key)}>Remover</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {importFlags.length > 0 && (
        <div className="space-y-2 rounded-md border p-3">
          <h2 className="font-medium">Marcadas na importação ({importFlags.length})</h2>
          <p className="text-xs text-muted-foreground">
            Linhas marcadas “Revisar depois” no relatório de importação, com o arquivo e a observação da revisão.
            Para ver o motivo de cada uma, abra o relatório na tela Importar.
          </p>
          <ul className="space-y-1 text-sm">
            {importFlags.slice(0, 50).map((f, i) => (
              <li key={`${f.file}:${f.order_key}:${i}`} className="flex flex-wrap gap-x-2">
                <span className="font-mono text-xs">{f.order_key}</span>
                <span className="text-muted-foreground">· {f.file}</span>
                {f.note && <span className="text-xs">· {f.note}</span>}
              </li>
            ))}
          </ul>
          {importFlags.length > 50 && <p className="text-xs text-muted-foreground">+ {importFlags.length - 50} marcada(s)</p>}
        </div>
      )}
    </div>
  );
}
