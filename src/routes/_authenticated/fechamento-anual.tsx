import { createFileRoute } from "@tanstack/react-router";
import { ExecutiveView } from "@/components/app/ExecutiveView";

export const Route = createFileRoute("/_authenticated/fechamento-anual")({
  head: () => ({ meta: [{ title: "Fechamento Anual — Ccabos Gestão" }, { name: "description", content: "Indicadores e DRE consolidados do ano." }] }),
  component: () => <ExecutiveView mode="year" />,
});
