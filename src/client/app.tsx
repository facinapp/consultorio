/** Casca do painel: entrada e o menu dos módulos do consultório. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken } from "./api";
import { AgendaView } from "./components/agenda-view";
import { CaixaView } from "./components/caixa-view";
import { HojeView } from "./components/hoje-view";
import { LembretesView } from "./components/lembretes-view";
import { LoginView } from "./components/login-view";
import { MessagesView } from "./components/messages-view";
import { ModuloNav } from "./components/modulo-nav";
import { PacientesView } from "./components/pacientes-view";
import { ProfissionaisView } from "./components/profissionais-view";
import { RetornoView } from "./components/retorno-view";
import { SettingsView } from "./components/settings-view";
import { TiposView } from "./components/tipos-view";
import { Skeleton } from "./components/ui/skeleton";
import type { Modulo } from "./modulos";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [modulo, setModulo] = useState<Modulo>("hoje");
  const [nome, setNome] = useState("");

  useEffect(() => {
    const token = getToken();
    if (!token) {
      api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status")
        .then((s) => {
          if (!s.hasPin && !s.accessConfigured) setLogado(true);
          setChecando(false);
        })
        .catch(() => setChecando(false));
    } else {
      setLogado(true);
      setChecando(false);
    }
  }, []);

  useEffect(() => {
    if (!logado) return;
    api<{ shopName?: string }>("GET", "/api/auth/me")
      .then((d) => setNome(d.shopName || ""))
      .catch(() => {});
  }, [logado]);

  if (checando) {
    return (
      <div class="shell">
        <Skeleton linhas={3} />
      </div>
    );
  }
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div class="shell">
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "8px 0 12px" }}>
        <div>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18, color: "#12663D", letterSpacing: "-0.03em" }}>facin</p>
          <p style={{ margin: "2px 0 0", fontWeight: 650, fontSize: 16 }}>{nome || "Consultório"}</p>
        </div>
        <button
          type="button"
          class="btn-secondary"
          style={{ width: "auto", height: 48, padding: "0 16px" }}
          onClick={() => { setToken(null); setLogado(false); setModulo("hoje"); }}
        >
          Sair
        </button>
      </header>

      {modulo === "hoje" && <HojeView ir={setModulo} />}
      {modulo === "agenda" && <AgendaView />}
      {modulo === "pacientes" && <PacientesView />}
      {modulo === "profissionais" && <ProfissionaisView />}
      {modulo === "tipos" && <TiposView />}
      {modulo === "caixa" && <CaixaView ir={setModulo} />}
      {modulo === "lembretes" && <LembretesView />}
      {modulo === "retorno" && <RetornoView />}
      {modulo === "mensagens" && <MessagesView />}
      {modulo === "ajustes" && <SettingsView />}

      <ModuloNav atual={modulo} onChange={setModulo} />
    </div>
  );
}
