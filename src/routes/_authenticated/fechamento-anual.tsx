import { createFileRoute } from "@tanstack/react-router";
import { ExecutiveView } from "@/components/app/ExecutiveView";

export const Route = createFileRoute("/_authenticated/fechamento-anual")({
  head: () => ({ meta: [{ title: "Fechamento Anual — Ccabos Gestão" }, { name: "description", content: "Indicadores e DRE consolidados do ano." }, { property: "og:title", content: "Fechamento Anual — Ccabos Gestão" }, { property: "og:description", content: "Indicadores e DRE consolidados do ano." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: () => <ExecutiveView mode="year" />,
});
