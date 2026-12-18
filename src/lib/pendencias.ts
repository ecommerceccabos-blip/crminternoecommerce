import { saleIdentityKey, type Order } from "@/lib/finance";
import { mlDaughterIdFromNotes } from "@/lib/ml-pack";
import { KIT_SOLAR_NOTE, KIT_SOLAR_PROBLEM } from "@/lib/sku-costs";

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
  pruneAutoImportMarks();
  try {
    const raw = localStorage.getItem(PENDENCIAS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Partial<PendenciasMap>;
    return p && typeof p === "object" ? Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...(v as Pendencia), buyer_name: "", note: String((v as Pendencia)?.note ?? "").split("\n").filter((l) => !/^\s*(endere[çc]o|bairro)\s*:/i.test(l)).join("\n") }])) as PendenciasMap : {};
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
    buyer_name: "",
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

/**
 * Identidade da venda a partir da order_key de um pacote
 * (`canal|identidade|sku|volN` → `canal|identidade`, a mesma chave de
 * saleIdentityKey/ConsolidatedSale.key). É o valor do deep-link
 * `/pedidos?venda=<identidade>`, que abre o Drawer direto na venda.
 * Chave de linha rejeitada (`rejeitada:<id>`) não é venda: retorna null.
 */
export function saleIdentityFromOrderKey(orderKey: string): string | null {
  const parts = String(orderKey ?? "").split("|");
  if (parts.length < 3 || !parts[0] || !parts[1] || parts[0] === "rejeitada") return null;
  return `${parts[0]}|${parts[1]}`;
}

/** ID externo de uma chave de linha rejeitada (`rejeitada:<id>`), ou null. */
export function rejectedExternalId(orderKey: string): string | null {
  const key = String(orderKey ?? "");
  return key.startsWith("rejeitada:") ? key.slice("rejeitada:".length) : null;
}

export type ExistingSaleRef = { order_key: string; channel: string; external_id: string; notes?: string | null };

export type SaleResolution =
  | { kind: "sale"; identity: string }
  | { kind: "rejected-no-sale"; external_id: string }
  | { kind: "not-found"; external_id: string }
  | { kind: "ambiguous"; external_id: string; identities: string[] };

/**
 * Resolve uma pendência/marca de importação contra as vendas que
 * existem no banco (refs buscadas por external_id):
 * - order_key de pacote: abre a venda daquela identidade (mesmo que o
 *   pacote marcado tenha sumido, se outro pacote da venda existir);
 * - `rejeitada:<id>`: só abre se houver venda registrada com esse ID
 *   (uma única identidade; com canal conhecido, filtra por ele).
 *   Sem venda, é linha rejeitada sem registro — nada para abrir.
 */
export function resolveSaleIdentity(
  orderKey: string,
  existing: ExistingSaleRef[],
  channelHint?: string,
): SaleResolution {
  const rejectedId = rejectedExternalId(orderKey);
  if (rejectedId != null) {
    const matches = existing.filter(
      (o) => o.external_id === rejectedId && (!channelHint || channelHint === "manual" || o.channel === channelHint),
    );
    const identities = [...new Set(matches.map((o) => saleIdentityKey(o)))];
    if (identities.length === 1) return { kind: "sale", identity: identities[0]! };
    if (identities.length > 1) return { kind: "ambiguous", external_id: rejectedId, identities };
    return { kind: "rejected-no-sale", external_id: rejectedId };
  }
  const identity = saleIdentityFromOrderKey(orderKey);
  const externalId = orderKey.split("|")[1]?.replace(/#\d+$/, "") ?? orderKey;
  if (identity && existing.some((o) => saleIdentityKey(o) === identity)) {
    return { kind: "sale", identity };
  }
  // Fallback pelo nº da venda: a marca pode ter sido gravada com canal
  // divergente (ex.: manual) ou a venda foi reagrupada depois (mãe/
  // filhas) — se o nº existe numa única venda, abre essa venda em vez
  // de dizer "não encontrada". Filha ML resolve para a mãe pelo alias
  // em notes. ID repetido em vendas distintas continua ambíguo.
  const channel = channelHint && channelHint !== "manual" ? channelHint : orderKey.split("|")[0];
  const byId = existing.filter((o) => o.external_id === externalId &&
    (!channel || channel === "manual" || o.channel === channel));
  const alias = existing.filter((o) => mlDaughterIdFromNotes(o.notes) === externalId);
  const identities = [...new Set([...byId, ...alias].map((o) => saleIdentityKey(o)))];
  if (identities.length === 1) return { kind: "sale", identity: identities[0]! };
  if (identities.length > 1) return { kind: "ambiguous", external_id: externalId, identities };
  return { kind: "not-found", external_id: externalId };
}

/** Detalhe legível da linha marcada, salvo junto da revisão da importação. */
export type ImportFlagDetail = {
  external_id: string; channel: string; sku: string; title: string; buyer_name: string;
  sale_date: string | null; gross: number; status: string; category: string; reason: string;
  invoice_number?: string;
};

/** Linhas marcadas "Revisar depois" no relatório de importação, por arquivo. */
export type ImportFlag = {
  file: string; at: string; note: string; status: string; order_key: string;
  /** Ausente em marcações antigas, salvas antes do detalhe legível. */
  detail?: ImportFlagDetail | undefined;
};

/** `revisao-importacao:<arquivo>:<ISO>` — o ISO tem ":" dentro, então
 *  separa pelo padrão de data no fim, não pelo último ":". */
export function parseReviewKey(key: string): { file: string; at: string } | null {
  if (!key.startsWith(REVIEW_PREFIX)) return null;
  const rest = key.slice(REVIEW_PREFIX.length);
  const m = rest.match(/^(.*):(\d{4}-\d{2}-\d{2}T.*)$/);
  return m ? { file: m[1]!, at: m[2]! } : { file: rest, at: "" };
}

function sanitizeFlagDetail(v: unknown): ImportFlagDetail | undefined {
  if (!v || typeof v !== "object") return undefined;
  const d = v as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    external_id: str(d['external_id']), channel: str(d['channel']), sku: str(d['sku']),
    title: str(d['title']), buyer_name: "",
    sale_date: typeof d['sale_date'] === "string" ? d['sale_date'] : null,
    gross: Number(d['gross']) || 0, status: str(d['status']),
    category: str(d['category']), reason: str(d['reason']), invoice_number: str(d['invoice_number']),
  };
}

/** Nº da venda de uma marca de importação (detalhe, rejeitada ou order_key). */
export function importFlagExternalId(f: ImportFlag): string {
  return f.detail?.external_id || rejectedExternalId(f.order_key) ||
    f.order_key.split("|")[1]?.replace(/#\d+$/, "") || "";
}

/**
 * Remove UMA marca "Revisar depois" do registro da importação
 * (localStorage), sem tocar nas outras marcas do mesmo arquivo.
 * Registro que fica sem marca nenhuma é apagado. É a saída para
 * marca antiga que não tem venda para abrir (ex.: ID truncado de
 * leitura antiga, cuja venda real já entrou com o ID inteiro).
 */
export function removeImportFlag(flag: ImportFlag): void {
  try {
    const key = `${REVIEW_PREFIX}${flag.file}:${flag.at}`;
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const p = JSON.parse(raw) as { flagged?: string[]; flaggedDetails?: Record<string, unknown> };
    const flagged = (Array.isArray(p.flagged) ? p.flagged : []).filter((k) => k !== flag.order_key);
    if (flagged.length === 0) { localStorage.removeItem(key); return; }
    const flaggedDetails = { ...(p.flaggedDetails ?? {}) };
    delete flaggedDetails[flag.order_key];
    localStorage.setItem(key, JSON.stringify({ ...p, flagged, flaggedDetails }));
  } catch {
    /* armazenamento indisponível: a marca só não sai */
  }
}

export function loadImportFlags(): ImportFlag[] {
  pruneAutoImportMarks();
  const out: ImportFlag[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const parsed = parseReviewKey(k);
      if (!parsed) continue;
      const p = JSON.parse(localStorage.getItem(k) ?? "{}") as {
        note?: string; status?: string; flagged?: string[];
        flaggedDetails?: Record<string, unknown>;
      };
      for (const order_key of Array.isArray(p.flagged) ? p.flagged : []) {
        out.push({
          file: parsed.file, at: parsed.at,
          note: typeof p.note === "string" ? p.note : "",
          status: typeof p.status === "string" ? p.status : "pendente",
          order_key,
          detail: sanitizeFlagDetail(p.flaggedDetails?.[order_key]),
        });
      }
    }
  } catch {
    /* ignora registros corrompidos */
  }
  return out;
}

/** Detalhe mínimo para decidir se a linha da importação "deu ruim". */
export type AutoFlagDetail = ImportFlagDetail & { order_key: string };

/**
 * Marcação automática da importação (regra fechada em 2026-12-18,
 * "Concluir essas marcas Shopee"): só rejeitada de verdade e venda
 * NOVA que entrou sem o essencial (categoria "problema", montada na
 * tela só para venda nova). Bruta que só completa venda existente
 * NÃO marca problema — campo que a plataforma não traz (NF-e, Pedido
 * G3 e custo na Shopee; custo no ML) não vira fila de revisão uma a
 * uma; o COM PROBLEMA em Pedidos continua contando pelo estado real
 * da venda, sem marca persistente. Ignorada e cancelada também não
 * marcam sozinhas (marcação manual no relatório continua valendo).
 * Dedupe por order_key: subir de novo não duplica a marcação.
 */
export function autoFlagDetails<T extends AutoFlagDetail>(details: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const d of details) {
    const bad = d.category === "rejeitada" || d.category === "problema";
    if (!bad || seen.has(d.order_key)) continue;
    seen.add(d.order_key);
    out.push(d);
  }
  return out;
}

/**
 * Problemas que são só campo que a plataforma não traz na bruta e,
 * por isso, nunca marcam pendência automática: Shopee não traz NF-e,
 * Pedido G3 nem custo; Mercado Livre não traz custo. O resto (sem
 * SKU, sem LANCE, negativa e, no ML, sem NF-e/Pedido G3) é o
 * essencial que falta numa venda nova.
 */
const PLATFORM_MISSING_FIELD: Record<string, RegExp> = {
  shopee: /^(Sem Custo G3|Sem cupom fiscal \(NF-e\)|Sem Pedido G3)$/,
  mercadolivre: /^Sem Custo G3$/,
};

export function essentialProblems(channel: string, problems: string[]): string[] {
  const missing = PLATFORM_MISSING_FIELD[channel];
  return missing ? problems.filter((p) => !missing.test(p)) : problems;
}

/** Motivo automático antigo de cancelada marcada para revisão. */
const CANCELLED_MARK_NOTE =
  /^(⚠\s*)?Cancelada na planilha, estava como venda no sistema\b|^Cancelada limpa\b|^Cancelamento sem linha integrada\b|^(Pré-cadastro manual atualizado — status|Status) ".+" → "Cancelado"/;

/**
 * Motivo automático antigo de problema marcado pela bruta em venda
 * que já existia ("Continua com problema depois da planilha: …").
 * A marca nova de venda nova sem o essencial tem outro texto, então
 * não é concluída por esta limpeza.
 */
const OLD_AUTO_PROBLEM_NOTE = /^Continua com problema depois da planilha:/;

/**
 * Conclui sozinhas, ao abrir Pendências/Importar, as marcas
 * automáticas que ele mandou concluir: cancelada (ex.: as 41 da
 * bruta ML de 2026-12-18) e problema de importação Shopee em venda
 * que já existia (2026-12-18, "Concluir essas marcas Shopee" — a
 * bruta Shopee só completava a manual e marcou dezenas por campo
 * que a Shopee não traz). Tira a marca de Revisão
 * (revisao-importacao:*) e a pendência automática, sem tocar em
 * marcação manual, rejeitada ou problema de outra plataforma.
 * Só marcação localStorage: nenhuma venda/campo é apagado.
 * Idempotente.
 */
export function pruneAutoImportMarks(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) keys.push(k);
    }
    for (const k of keys) {
      if (!parseReviewKey(k)) continue;
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const p = JSON.parse(raw) as { flagged?: string[]; flaggedDetails?: Record<string, { category?: string; channel?: string; reason?: string }> };
      const flagged = Array.isArray(p.flagged) ? p.flagged : [];
      const isConcluded = (orderKey: string) => {
        const d = p.flaggedDetails?.[orderKey];
        if (d?.category === "cancelamento" || d?.category === "cancelada" ||
          CANCELLED_MARK_NOTE.test(String(d?.reason ?? ""))) return true;
        // Problema automático antigo da bruta Shopee: só com o texto
        // automático e canal Shopee — marca manual dele fica.
        return d?.category === "problema" &&
          (d?.channel === "shopee" || orderKey.startsWith("shopee|")) &&
          OLD_AUTO_PROBLEM_NOTE.test(String(d?.reason ?? ""));
      };
      const kept = flagged.filter((orderKey) => !isConcluded(orderKey));
      if (kept.length === flagged.length) continue;
      if (kept.length === 0) { localStorage.removeItem(k); continue; }
      const flaggedDetails = { ...(p.flaggedDetails ?? {}) };
      for (const orderKey of flagged) if (!kept.includes(orderKey)) delete flaggedDetails[orderKey];
      localStorage.setItem(k, JSON.stringify({ ...p, flagged: kept, flaggedDetails }));
    }
    const rawMap = localStorage.getItem(PENDENCIAS_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as PendenciasMap;
      const kept = Object.fromEntries(
        Object.entries(map).filter(([orderKey, v]) =>
          !CANCELLED_MARK_NOTE.test(String(v?.note ?? "")) &&
          !((v?.channel === "shopee" || orderKey.startsWith("shopee|")) &&
            OLD_AUTO_PROBLEM_NOTE.test(String(v?.note ?? "")))),
      );
      if (Object.keys(kept).length !== Object.keys(map).length) {
        localStorage.setItem(PENDENCIAS_KEY, JSON.stringify(kept));
      }
    }
  } catch {
    /* armazenamento indisponível/corrompido: a marca só não sai */
  }
}

/** Nome antigo da limpeza (só canceladas); hoje conclui também as
 *  marcas automáticas de problema da bruta Shopee. */
export const pruneCancelledMarks = pruneAutoImportMarks;

/**
 * Junta marcações automáticas nas Pendências sem duplicar: mesma
 * order_key reaproveita a pendência existente (mantém createdAt e o
 * resolvido que ele já marcou), só atualiza motivo/dados.
 */
export function mergeAutoPendencias(
  map: PendenciasMap,
  entries: (Omit<Pendencia, "createdAt" | "updatedAt" | "resolved" | "buyer_name"> & { buyer_name?: string })[],
  now = new Date().toISOString(),
): PendenciasMap {
  const next = { ...map };
  for (const e of entries) {
    const prev = next[e.order_key];
    next[e.order_key] = {
      ...e, buyer_name: "",
      resolved: prev?.resolved ?? false,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
  }
  return next;
}

/**
 * Acha a venda do deep-link `/pedidos?venda=...` na lista consolidada:
 * identidade `canal|id`, order_key de pacote, nº puro da venda
 * (Shopee/Amazon inclusive) e alias da filha ML (abre a mãe).
 */
export function findSaleByDeepLink<T extends {
  key: string; external_id: string;
  packages: { order_key: string; external_id: string; notes?: string | null }[];
}>(sales: T[], venda: string): T | undefined {
  const target = String(venda ?? "").trim().replace(/^#/, "");
  if (!target) return undefined;
  const bareId = target.includes("|") ? target.split("|")[1]?.replace(/#\d+$/, "") ?? target : target;
  return sales.find((g) => g.key === target) ??
    sales.find((g) => g.packages.some((p) => p.order_key === target)) ??
    sales.find((g) => g.external_id === bareId) ??
    sales.find((g) => g.packages.some((p) => mlDaughterIdFromNotes(p.notes) === bareId));
}

/**
 * Pacotes da venda clicada em Pendências, a partir das linhas
 * buscadas só pelo nº dela (sem carregar a lista inteira): identidade
 * exata `canal|segmento`; sem ela, identidade única pelo nº puro
 * (canal divergente/manual) ou mãe pelo alias da filha ML. ID
 * repetido em vendas distintas sem identidade exata não abre a
 * errada: retorna vazio.
 */
export function packagesForIdentity<T extends {
  order_key: string; channel: string; external_id: string; notes?: string | null;
}>(rows: T[], identity: string): T[] {
  const exact = rows.filter((o) => saleIdentityKey(o) === identity);
  if (exact.length) return exact;
  const bareId = identity.split("|")[1]?.replace(/#\d+$/, "") ?? identity;
  const byId = rows.filter((o) => o.external_id === bareId);
  const identities = [...new Set(byId.map((o) => saleIdentityKey(o)))];
  if (identities.length === 1) return byId;
  const alias = rows.filter((o) => mlDaughterIdFromNotes(o.notes) === bareId);
  const aliasIdentities = [...new Set(alias.map((o) => saleIdentityKey(o)))];
  if (aliasIdentities.length === 1) {
    return rows.filter((o) => saleIdentityKey(o) === aliasIdentities[0]);
  }
  return [];
}

const PROBLEM_LABEL: Record<string, string> = {
  "Sem Custo G3": "Custo G3",
  "Sem LANCE": "LANCE",
  "Sem SKU": "SKU",
  "Sem cupom fiscal (NF-e)": "NF-e",
  "Sem Pedido G3": "Pedido G3",
};

const joinPt = (items: string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`;

/**
 * Motivo real e específico da venda em "O que resolver": o que falta,
 * o que a bruta da plataforma não traz e de onde completar
 * (manual/complemento/cadastro/Novo Pedido) — sem a frase genérica
 * "Continua com problema depois da planilha… uma a uma".
 */
export function problemNoteFor(channel: string, problems: string[]): string {
  const platform = channel === "shopee" ? "Shopee" : channel === "mercadolivre" ? "Mercado Livre" : "plataforma";
  const missing = problems.filter((p) => p !== "Negativa" && p !== KIT_SOLAR_PROBLEM).map((p) => PROBLEM_LABEL[p] ?? p.replace(/^Sem /, ""));
  const parts: string[] = [];
  const fromSheet = missing.filter((m) => ["Custo G3", "LANCE", "SKU"].includes(m));
  const fiscal = missing.filter((m) => ["NF-e", "Pedido G3"].includes(m));
  const other = missing.filter((m) => !fromSheet.includes(m) && !fiscal.includes(m));
  if (fromSheet.length) {
    const brings = fromSheet.includes("Custo G3") && fromSheet.includes("LANCE")
      ? "não traz custo nem metragem"
      : fromSheet.includes("Custo G3") ? "não traz custo"
      : fromSheet.includes("LANCE") ? "não trouxe a metragem desta venda"
      : "não trouxe o SKU desta venda";
    parts.push(`Falta ${joinPt(fromSheet)}: a bruta ${platform} ${brings}; completar pela manual/complemento.`);
  }
  if (fiscal.length) {
    const from = channel === "mercadolivre" ? "do Mercado Livre" : `da ${platform}`;
    parts.push(`${joinPt(fiscal)} também não ${fiscal.length > 1 ? "vêm" : "vem"} ${from}; completar pela manual/Novo Pedido.`);
  }
  if (other.length) parts.push(`Falta ${joinPt(other)}: completar pela manual/complemento.`);
  if (problems.includes(KIT_SOLAR_PROBLEM)) parts.push(KIT_SOLAR_NOTE);
  if (problems.includes("Negativa")) {
    parts.push("Resultado negativo: conferir taxas, frete e custo dentro da venda.");
  }
  return parts.join(" ") || "Conferir a venda.";
}

const GENERIC_PROBLEM_NOTE =
  /^(?:Continua com problema depois da planilha|Venda nova sem o essencial depois da planilha): (.+?) — foi para a aba Pendências/;

/**
 * Na exibição, marca antiga com texto genérico vira o motivo
 * específico daquela venda; nota manual dele fica como está.
 */
export function specificProblemNote(note: string, channel: string): string {
  const m = String(note ?? "").match(GENERIC_PROBLEM_NOTE);
  if (!m) return note;
  return problemNoteFor(channel, m[1]!.split(";").map((x) => x.trim()).filter(Boolean));
}
