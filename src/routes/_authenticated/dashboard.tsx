import { createFileRoute } from "@tanstack/react-router";
import { ExecutiveView } from "@/components/app/ExecutiveView";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — Ccabos Gestão" }, { name: "description", content: "Indicadores e DRE por mês ou ano." }, { property: "og:title", content: "Dashboard — Ccabos Gestão" }, { property: "og:description", content: "Indicadores e DRE por mês ou ano." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: () => <ExecutiveView />,
});
