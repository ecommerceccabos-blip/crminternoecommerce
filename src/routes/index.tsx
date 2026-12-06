import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Ccabos Gestão — Financeiro, Pedidos e BI" },
      { name: "description", content: "Sistema interno de gestão financeira, pedidos e BI da Ccabos." },
      { property: "og:title", content: "Ccabos Gestão — Financeiro, Pedidos e BI" },
      { property: "og:description", content: "Sistema interno de gestão financeira, pedidos e BI da Ccabos." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  beforeLoad: () => {
    throw redirect({ to: "/dashboard" });
  },
});
