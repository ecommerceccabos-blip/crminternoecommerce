import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Entrar — Ccabos Gestão" },
      { name: "description", content: "Acesso ao sistema interno de gestão da Ccabos." },
      { property: "og:title", content: "Entrar — Ccabos Gestão" },
      { property: "og:description", content: "Acesso ao sistema interno de gestão da Ccabos." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

/** The store login is a username; auth needs an email, so it maps to a fixed internal address. */
export function loginToEmail(login: string) {
  const u = login.trim().toLowerCase().replace(/\s+/g, ".");
  return u.includes("@") ? u : `${u}@ccabos.app`;
}

function AuthPage() {
  const navigate = useNavigate();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: "/dashboard" });
    });
  }, [navigate]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.signInWithPassword({ email: loginToEmail(login), password });
    setBusy(false);
    if (error) { setError("Usuário ou senha inválidos."); return; }
    navigate({ to: "/dashboard" });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-md border bg-card p-6">
        <div>
          <h1 className="text-lg font-semibold">Ccabos Gestão</h1>
          <p className="text-sm text-muted-foreground">Financeiro, pedidos e BI</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="login">Usuário</Label>
          <Input id="login" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Senha</Label>
          <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Entrando..." : "Entrar"}</Button>
      </form>
    </div>
  );
}
