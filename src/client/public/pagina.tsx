/** Página pública do consultório: só o que o negócio realmente tem. */
import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Profissional, type TipoConsulta } from "../api";
import { DIAS } from "../lib/apresentacao";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Loja {
  nome: string;
  whatsapp: string;
  endereco: string;
  mostrar_marca?: boolean;
  marca?: string;
  horarios?: Record<string, DiaHorario>;
}

function linhasHorario(horarios: Record<string, DiaHorario> | undefined): string[] {
  if (!horarios) return [];
  return DIAS.flatMap((nome, i) => {
    const h = horarios[String(i)];
    if (!h?.aberto || !h.inicio || !h.fim) return [];
    return [`${nome}, ${h.inicio} às ${h.fim}`];
  });
}

function digitos(valor: string): string {
  return valor.replace(/\D/g, "");
}

export function PaginaPublica(props: { tenant?: string }) {
  const qs = props.tenant ? `?tenant=${encodeURIComponent(props.tenant)}` : "";
  const [loja, setLoja] = useState<Loja | null>(null);
  const [tipos, setTipos] = useState<TipoConsulta[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const [l, t, p] = await Promise.all([
        api<Loja>("GET", `/api/public/loja${qs}`),
        api<{ tipos: TipoConsulta[] }>("GET", `/api/public/tipos${qs}`),
        api<{ profissionais: Profissional[] }>("GET", `/api/public/profissionais${qs}`),
      ]);
      setLoja(l);
      setTipos(t.tipos);
      setProfissionais(p.profissionais);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [props.tenant]);

  const nome = loja?.nome?.trim() || "";
  const telefone = loja?.whatsapp?.trim() || "";
  const endereco = loja?.endereco?.trim() || "";
  const horarios = linhasHorario(loja?.horarios);
  const telDigits = digitos(telefone);
  const agendaHref = props.tenant ? `/agendar?tenant=${encodeURIComponent(props.tenant)}` : "/agendar";

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        {(loja?.mostrar_marca !== false) && (
          <p style={{ margin: 0, fontWeight: 700, fontSize: 22, color: "#12663D", letterSpacing: "-0.03em" }}>facin</p>
        )}
        {nome && (
          <h1 style={{ margin: "12px 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.03em" }}>{nome}</h1>
        )}
        <p style={{ margin: nome ? 0 : "12px 0 0", color: "#4A4640", fontSize: 17 }}>
          Escolha a consulta, o profissional e o horário.
        </p>
      </header>

      <a href={agendaHref} class="btn-primary" style={{ textDecoration: "none", margin: "20px 0" }}>
        Agendar consulta
      </a>

      {carregando && <p style={{ color: "#57534C" }}>Carregando o consultório...</p>}
      {!carregando && erro && (
        <div class="card" style={{ background: "#FBE6E4", borderColor: "#C8524B" }}>
          <p style={{ margin: 0, color: "#8B1D1D" }}>{erro}</p>
          <button class="btn-secondary" style={{ marginTop: 12 }} onClick={carregar}>Tentar de novo</button>
        </div>
      )}

      {!carregando && !erro && tipos.length > 0 && (
        <section>
          <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Consultas</h2>
          {tipos.map((tipo) => (
            <div key={tipo.id} class="card" style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{tipo.name}</p>
                  {tipo.description ? <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{tipo.description}</p> : null}
                  <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>{tipo.duration} min</p>
                </div>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>{formatBRL(tipo.price)}</p>
              </div>
            </div>
          ))}
        </section>
      )}

      {!carregando && !erro && profissionais.length > 0 && (
        <section>
          <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Profissionais</h2>
          {profissionais.map((prof) => (
            <div key={prof.id} class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{prof.name}</p>
              {(prof.title || prof.registro) && (
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                  {prof.title}{prof.registro ? ` · ${prof.registro}` : ""}
                </p>
              )}
            </div>
          ))}
        </section>
      )}

      {!carregando && !erro && endereco && (
        <section>
          <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Endereço</h2>
          <div class="card"><p style={{ margin: 0 }}>{endereco}</p></div>
        </section>
      )}

      {!carregando && !erro && telefone && (
        <section>
          <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Telefone</h2>
          <div class="card">
            <a href={telDigits ? `tel:+55${telDigits}` : undefined} style={{ color: "#12663D", fontWeight: 650, fontSize: 17 }}>
              {telefone}
            </a>
          </div>
        </section>
      )}

      {!carregando && !erro && horarios.length > 0 && (
        <section>
          <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Horários</h2>
          <div class="card">
            {horarios.map((linha) => (
              <p key={linha} style={{ margin: "0 0 6px" }}>{linha}</p>
            ))}
          </div>
        </section>
      )}

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <p style={{ margin: 0 }}>{nome ? `${nome}. ` : ""}Agendamento de consultas.</p>
        {loja?.mostrar_marca !== false && loja?.marca && (
          <p style={{ margin: "8px 0 0" }}>{loja.marca}</p>
        )}
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
          {" · "}
          <a href="/painel" style={{ color: "#12663D" }}>Painel</a>
        </p>
      </footer>
    </div>
  );
}
