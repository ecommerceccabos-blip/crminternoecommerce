import { createFileRoute } from "@tanstack/react-router";
import { ExecutiveView } from "@/components/app/ExecutiveView";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Prévia Executiva do Mês — Ccabos Gestão" }, { name: "description", content: "Indicadores e DRE do mês." }] }),
  component: () => <ExecutiveView mode="month" />,
});
