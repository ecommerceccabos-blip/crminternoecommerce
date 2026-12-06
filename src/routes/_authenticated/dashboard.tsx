import { createFileRoute } from "@tanstack/react-router";
import { ExecutiveView } from "@/components/app/ExecutiveView";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Prévia Executiva do Mês — Ccabos Gestão" }, { name: "description", content: "Indicadores e DRE do mês." }, { property: "og:title", content: "Prévia Executiva do Mês — Ccabos Gestão" }, { property: "og:description", content: "Indicadores e DRE do mês." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: () => <ExecutiveView mode="month" />,
});
