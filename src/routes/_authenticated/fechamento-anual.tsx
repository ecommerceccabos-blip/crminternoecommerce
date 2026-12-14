import { createFileRoute, redirect } from "@tanstack/react-router";

// Um Dashboard só: o antigo Fechamento Anual virou o modo Ano do
// Dashboard. A rota antiga redireciona para não quebrar links salvos.
export const Route = createFileRoute("/_authenticated/fechamento-anual")({
  beforeLoad: () => {
    throw redirect({ to: "/dashboard" });
  },
});
