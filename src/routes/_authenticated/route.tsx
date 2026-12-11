import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/auth" });
  },
  component: Layout,
});

const NAV = [
  { to: "/dashboard", label: "Prévia do Mês" },
  { to: "/pedidos", label: "Pedidos" },
  { to: "/importar", label: "Importar" },
  { to: "/pendencias", label: "Pendências" },
  { to: "/custos", label: "Custo G3" },
  { to: "/ads", label: "ADS" },
  { to: "/fechamento-anual", label: "Fechamento Anual" },
] as const;

function Layout() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b-4 border-primary bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-1 px-4 py-2">
          <span className="mr-4 text-sm font-bold uppercase tracking-wider"><span className="text-primary">■</span> Ccabos Gestão</span>
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} className="rounded px-3 py-1.5 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
              activeProps={{ className: "rounded px-3 py-1.5 text-sm bg-primary text-primary-foreground font-medium" }}>
              {n.label}
            </Link>
          ))}
          <Button variant="ghost" size="sm" className="ml-auto text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground" onClick={async () => { await supabase.auth.signOut(); navigate({ to: "/auth" }); }}>
            Sair
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] px-4 py-5">
        <Outlet />
      </main>
    </div>
  );
}
