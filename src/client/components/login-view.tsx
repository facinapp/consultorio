/** Entrada do dono: conta do consultório ou PIN. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken } from "../api";

export function LoginView(props: { onLogin: (tenant: string) => void }) {
  const [modo, setModo] = useState<"pin" | "conta">("conta");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeEstudio, setNomeEstudio] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [recuperar, setRecuperar] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [criarPin, setCriarPin] = useState(false);
  const [negocio, setNegocio] = useState("Consultório");

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((d) => { if (d.nome) setNegocio(d.nome); })
      .catch(() => {});
  }, []);

  async function entrarPin() {
    setErro("");
    setCarregando(true);
    try {
      if (criarPin) await api("POST", "/api/owner/setup", { pin });
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Nenhum PIN criado")) {
        setCriarPin(true);
        setErro("Crie o PIN de acesso (4 a 8 dígitos). Só a primeira vez.");
      } else {
        setErro(msg);
      }
    } finally {
      setCarregando(false);
    }
  }

  async function entrarConta() {
    setErro("");
    setCarregando(true);
    try {
      const path = cadastro ? "/api/auth/cadastro" : "/api/auth/login";
      const body = cadastro ? { email, senha, nome_consultorio: nomeEstudio } : { email, senha };
      const d = await api<{ token: string; tenant: string }>("POST", path, body);
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 40px", minHeight: "100vh" }}>
      <p style={{ fontWeight: 700, fontSize: 22, color: "#12663D", margin: "28px 0 0", letterSpacing: "-0.03em" }}>facin</p>
      <p style={{ margin: "10px 0 0", color: "#57534C", fontSize: 14, fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase" }}>Consultório</p>
      <h1 style={{ fontSize: 32, margin: "8px 0 0", letterSpacing: "-0.03em", lineHeight: 1.1 }}>{negocio}</h1>
      <p style={{ color: "#4A4640", margin: "10px 0 20px", fontSize: 16 }}>
        Entre com a conta do consultório ou com o PIN.
      </p>

      <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
        <button
          type="button"
          class="btn-secondary"
          style={{ background: modo === "conta" ? "#E3F1EA" : undefined, borderColor: modo === "conta" ? "#12663D" : undefined, color: modo === "conta" ? "#12663D" : undefined }}
          onClick={() => { setModo("conta"); setErro(""); }}
        >
          Conta
        </button>
        <button
          type="button"
          class="btn-secondary"
          style={{ background: modo === "pin" ? "#E3F1EA" : undefined, borderColor: modo === "pin" ? "#12663D" : undefined, color: modo === "pin" ? "#12663D" : undefined }}
          onClick={() => { setModo("pin"); setErro(""); }}
        >
          PIN
        </button>
      </div>

      {erro && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}

      {modo === "conta" && (
        <div>
          {cadastro && (
            <div style={{ marginBottom: 16 }}>
              <label class="label" htmlFor="nome-consultorio">Nome do consultório</label>
              <input id="nome-consultorio" class="field" placeholder="Clínica Santa Clara" value={nomeEstudio} onInput={(e) => setNomeEstudio((e.target as HTMLInputElement).value)} />
            </div>
          )}
          <label class="label" htmlFor="email">E-mail</label>
          <input id="email" class="field" inputMode="email" autoComplete="username" placeholder="voce@exemplo.com" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="senha">Senha</label>
            <input
              id="senha"
              class="field"
              type="password"
              autoComplete={cadastro ? "new-password" : "current-password"}
              placeholder="Sua senha"
              value={senha}
              onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === "Enter") entrarConta(); }}
            />
          </div>
          <button class="btn-primary" style={{ marginTop: 20 }} disabled={carregando} onClick={entrarConta}>
            {carregando ? "Entrando..." : cadastro ? "Criar conta e entrar" : "Entrar"}
          </button>
          <button
            type="button"
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 700, marginTop: 8, cursor: "pointer", width: "100%", minHeight: 48, fontFamily: "inherit", fontSize: 15 }}
            onClick={() => { setRecuperar((v) => !v); setErro(""); }}
          >
            Esqueci a senha
          </button>
          {recuperar && (
            <div class="card" style={{ background: "#E3F1EA", border: "none" }}>
              <p style={{ margin: 0, fontWeight: 700 }}>Como entrar sem a senha</p>
              <p style={{ margin: "8px 0 0", color: "#4A4640", fontSize: 15, lineHeight: 1.5 }}>
                Use a aba PIN. O PIN do consultório abre o painel mesmo quando você não lembra a senha.
                Se o PIN ainda não existe, crie um de 4 a 8 dígitos nessa aba. A senha da conta continua sendo a do cadastro.
              </p>
            </div>
          )}
          <button
            type="button"
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, marginTop: 4, cursor: "pointer", width: "100%", minHeight: 48, fontFamily: "inherit", fontSize: 15 }}
            onClick={() => { setCadastro(!cadastro); setErro(""); }}
          >
            {cadastro ? "Já tenho conta" : "Criar conta do consultório"}
          </button>
        </div>
      )}

      {modo === "pin" && (
        <div>
          <label class="label" htmlFor="pin">{criarPin ? "Crie o PIN de acesso" : "PIN de acesso"}</label>
          <input
            id="pin"
            class="field"
            inputMode="numeric"
            autoComplete="off"
            placeholder="••••"
            maxLength={8}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
            onKeyDown={(e) => { if (e.key === "Enter") entrarPin(); }}
          />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 12 }}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
              <button key={n} type="button" class="btn-secondary" onClick={() => setPin((p) => (p + String(n)).slice(0, 8))}>{n}</button>
            ))}
            <button type="button" class="btn-secondary" onClick={() => setPin("")}>Limpar</button>
            <button type="button" class="btn-secondary" onClick={() => setPin((p) => (p + "0").slice(0, 8))}>0</button>
            <button type="button" class="btn-secondary" onClick={() => setPin((p) => p.slice(0, -1))}>Apagar</button>
          </div>
          <button class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || pin.length < 4} onClick={entrarPin}>
            {carregando ? "Entrando..." : criarPin ? "Criar PIN e entrar" : "Entrar com PIN"}
          </button>
        </div>
      )}

      <p style={{ marginTop: 24, textAlign: "center" }}>
        <a href="/" style={{ color: "#12663D", fontWeight: 600 }}>Voltar para a página do consultório</a>
      </p>
    </div>
  );
}
