import type { Order } from "@/lib/finance";

/**
 * Pendências marcadas pelo usuário.
 *
 * Salvo em localStorage (neste navegador/dispositivo, não no banco),
 * mesmo padrão do bloco de Revisão da importação — não há migração de
 * banco envolvida, então nenhuma coluna nova é criada em `orders`.
 * A chave é a order_key do pacote representativo da venda; vendas com
 * vários pacotes aparecem uma vez só, com o nº de pacotes.
 */
export const PENDENCIAS_KEY = "pendencias-vendas:v1";
export const REVIEW_PREFIX = "revisao-importacao:";

export type Pendencia = {
  order_key: string;
  external_id: string;
  channel: string;
  sku: string;
  title: string;
  buyer_name: string;
  sale_date: string | null;
  gross: number;
  status: string;
  packages: number;
  note: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PendenciasMap = Record<string, Pendencia>;

export function loadPendencias(): PendenciasMap {
  try {
    const raw = localStorage.getItem(PENDENCIAS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Partial<PendenciasMap>;
    return p && typeof p === "object" ? (p as PendenciasMap) : {};
  } catch {
    return {};
  }
}

export function persistPendencias(map: PendenciasMap) {
  try {
    localStorage.setItem(PENDENCIAS_KEY, JSON.stringify(map));
  } catch {
    /* armazenamento indisponível: a pendência só não persiste */
  }
}

export function pendenciaFromOrder(order: Order, packages: number, note: string, prev?: Pendencia): Pendencia {
  const now = new Date().toISOString();
  return {
    order_key: order.order_key,
    external_id: order.external_id,
    channel: order.channel,
    sku: order.sku ?? "",
    title: order.title ?? "",
    buyer_name: order.buyer_name ?? "",
    sale_date: order.sale_date ?? null,
    gross: Number(order.gross) || 0,
    status: order.status ?? "",
    packages,
    note: note.trim(),
    resolved: prev?.resolved ?? false,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };
}

/** Linhas marcadas "Revisar depois" no relatório de importação, por arquivo. */
export type ImportFlag = { file: string; at: string; note: string; status: string; order_key: string };

export function loadImportFlags(): ImportFlag[] {
  const out: ImportFlag[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(REVIEW_PREFIX)) continue;
      const rest = k.slice(REVIEW_PREFIX.length);
      const sep = rest.lastIndexOf(":");
      const file = sep > 0 ? rest.slice(0, sep) : rest;
      const at = sep > 0 ? rest.slice(sep + 1) : "";
      const p = JSON.parse(localStorage.getItem(k) ?? "{}") as { note?: string; status?: string; flagged?: string[] };
      for (const order_key of Array.isArray(p.flagged) ? p.flagged : []) {
        out.push({ file, at, note: typeof p.note === "string" ? p.note : "", status: typeof p.status === "string" ? p.status : "pendente", order_key });
      }
    }
  } catch {
    /* ignora registros corrompidos */
  }
  return out;
}
