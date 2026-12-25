/** Agenda pública em 3 passos: tipo de consulta, horário, seus dados. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula, type Profissional, type Agendamento } from "../api";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatPhone(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function formatDate(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length === 0) return "";
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

function parseDateBR(value: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function formatISODateBR(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

interface Slot {
  hora: string;
  vagas_restantes: number;
  profissionais: { id: number; name: string }[];
}

export function Agendar() {
  const params = new URLSearchParams(window.location.search);
  const tenantParam = params.get("tenant") ?? "";
  const [passo, setPasso] = useState(1);
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [aulaId, setAulaId] = useState(0);
  const [profissionalId, setProfissionalId] = useState(0);
  const [data, setData] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [hora, setHora] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [termo, setTermo] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [sucesso, setSucesso] = useState<null | {
    identifier: string; lista_espera: boolean;
    total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
    mostrar_marca?: boolean; marca?: string;
  }>(null);
  const [mostrarMarca, setMostrarMarca] = useState(true);
  const [marcaTexto, setMarcaTexto] = useState("Consulta marcada pelo facin.app");

  const qs = tenantParam ? `?tenant=${encodeURIComponent(tenantParam)}` : "";

  useEffect(() => {
    api<{ tipos: Aula[] }>("GET", `/api/public/tipos${qs}`)
      .then((d) => setAulas(d.tipos))
      .catch((e) => setErro(e.message));
    api<{ profissionais: Profissional[] }>("GET", `/api/public/profissionais${qs}`)
      .then((d) => setProfissionais(d.profissionais))
      .catch(() => {});
    api<{ mostrar_marca?: boolean; marca?: string }>("GET", `/api/public/loja${qs}`)
      .then((d) => {
        setMostrarMarca(d.mostrar_marca !== false);
        if (d.marca) setMarcaTexto(d.marca);
        if (d.mostrar_marca === false) setMarcaTexto("");
      })
      .catch(() => {});
  }, []);

  async function buscarHorarios(aula: number, profissional: number, dataBR: string) {
    const iso = parseDateBR(dataBR);
    if (!iso) return;
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ horarios: Slot[] }>(
        "GET",
        `/api/public/disponibilidade?tipo_id=${aula}&profissional_id=${profissional}&data=${iso}${tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : ""}`,
      );
      setSlots(d.horarios);
    } catch (e) {
      setErro((e as Error).message);
      setSlots([]);
    } finally {
      setCarregando(false);
    }
  }

  function escolherAula(id: number) {
    setAulaId(id);
    setHora("");
    setSlots([]);
    setPasso(2);
  }

  async function confirmar() {
    setErro("");
    setCarregando(true);
    try {
      const iso = parseDateBR(data);
      if (!iso) throw new Error("Data inválida.");
      const d = await api<{
        identifier: string; lista_espera: boolean;
        total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
        mostrar_marca?: boolean; marca?: string;
      }>("POST", "/api/public/agendamentos", {
        nome, telefone, tipo_id: aulaId, profissional_id: profissionalId,
        data: iso, hora, observacoes, termo_aceito: termo,
      });
      setSucesso(d);
      if (typeof d.mostrar_marca === "boolean") setMostrarMarca(d.mostrar_marca);
      if (d.marca) setMarcaTexto(d.marca);
      if (d.mostrar_marca === false) setMarcaTexto("");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  const aula = aulas.find((a) => a.id === aulaId);
  const profissional = profissionais.find((p) => p.id === profissionalId);

  if (sucesso) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        {mostrarMarca && <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 8px" }}>facin</p>}
        <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>
          {sucesso.lista_espera ? "Você entrou na lista de espera" : "Consulta marcada"}
        </h1>
        <p style={{ color: "#4A4640", fontSize: 17 }}>
          {sucesso.lista_espera
            ? "O horário estava cheio. Assim que abrir uma vaga, o consultório te avisa."
            : "Seu horário está reservado. O consultório confirma por WhatsApp."}
        </p>
        <div class="card" style={{ marginTop: 20 }}>
          <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Seu código</p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{sucesso.identifier}</p>
          {sucesso.booking && (
            <p style={{ margin: "12px 0 0", color: "#4A4640" }}>
              {sucesso.booking.tipo_name} com {sucesso.booking.profissional_name}, {formatISODateBR(sucesso.booking.scheduled_date)} às {sucesso.booking.start_time}
            </p>
          )}
          <p style={{ margin: "8px 0 0", color: "#4A4640" }}>
            {`Total: ${formatBRL(sucesso.total)}. Pague no consultório.`}
          </p>
        </div>
        {sucesso.pix_payload && (
          <div class="card" style={{ marginTop: 12 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>Sinal via Pix: {formatBRL(sucesso.sinal_valor)}</p>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              Copie o código e pague no aplicativo do seu banco.
            </p>
            <p class="font-mono" style={{ margin: "12px 0 0", fontSize: 12, wordBreak: "break-all", color: "#57534C" }}>
              {sucesso.pix_payload}
            </p>
            <button
              class="btn-secondary"
              style={{ marginTop: 12 }}
              onClick={() => navigator.clipboard?.writeText(sucesso.pix_payload)}
            >
              Copiar código Pix
            </button>
          </div>
        )}
        <a href="/agendar" class="btn-primary" style={{ textDecoration: "none", marginTop: 20 }}>
          Agendar outra consulta
        </a>
        <p style={{ marginTop: 16, textAlign: "center" }}>
          <a href="/" style={{ color: "#12663D" }}>Voltar para a página do consultório</a>
        </p>
        {mostrarMarca && marcaTexto && (
          <p style={{ marginTop: 20, textAlign: "center", color: "#57534C", fontSize: 14 }}>{marcaTexto}</p>
        )}
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      {mostrarMarca && <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 4px" }}>facin</p>}
      <h1 style={{ fontSize: 28, margin: "0 0 4px" }}>Agende sua consulta</h1>
      <p style={{ color: "#57534C", margin: "0 0 20px" }}>
        {passo === 1 && "1 Consulta"}
        {passo === 2 && "2 Horário"}
        {passo === 3 && "3 Seus dados"}
      </p>

      {erro && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}

      {passo === 1 && (
        <div>
          <p style={{ color: "#4A4640" }}>Qual consulta você quer marcar?</p>
          {aulas.map((a) => (
            <button
              key={a.id}
              class="card"
              style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
              onClick={() => escolherAula(a.id)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{a.name}</p>
                  <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.description}</p>
                  <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                    {a.duration} min
                  </p>
                </div>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>{formatBRL(a.price)}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {passo === 2 && aula && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{aula.name}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {aula.duration} min · {formatBRL(aula.price)}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(1)}
            >
              Trocar de consulta
            </button>
          </div>

          <label class="label" htmlFor="profissional">Profissional</label>
          <select
            id="profissional"
            class="field"
            value={profissionalId}
            onChange={(e) => {
              const id = Number((e.target as HTMLSelectElement).value);
              setProfissionalId(id);
              setHora("");
              if (data) buscarHorarios(aulaId, id, data);
            }}
          >
            <option value={0}>Qualquer profissional</option>
            {profissionais.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.title}</option>
            ))}
          </select>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="data">Data</label>
            <input
              id="data"
              class="field"
              inputMode="numeric"
              placeholder="DD/MM/AAAA"
              value={data}
              onInput={(e) => {
                const v = formatDate((e.target as HTMLInputElement).value);
                setData(v);
                setHora("");
                if (v.length === 10) buscarHorarios(aulaId, profissionalId, v);
              }}
            />
          </div>

          {carregando && <p style={{ color: "#57534C" }}>Buscando horários...</p>}
          {slots.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <p class="label">Horários livres</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {slots.map((s) => (
                  <button
                    key={s.hora}
                    class="font-mono"
                    style={{
                      height: 52, minWidth: 88, borderRadius: 12, cursor: "pointer",
                      border: hora === s.hora ? "2px solid #12663D" : "1px solid #B5AEA0",
                      background: hora === s.hora ? "#E3F1EA" : "#FAF8F4",
                      fontWeight: 600, fontSize: 15,
                    }}
                    onClick={() => setHora(s.hora)}
                  >
                    {s.hora}
                    <span style={{ display: "block", fontSize: 11, fontWeight: 400, color: "#57534C" }}>
                      {s.vagas_restantes} {s.vagas_restantes === 1 ? "vaga" : "vagas"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {data.length === 10 && !carregando && slots.length === 0 && (
            <p style={{ color: "#57534C" }}>Sem horário livre neste dia. Tente outra data.</p>
          )}

          <button
            class="btn-primary"
            style={{ marginTop: 20 }}
            disabled={!hora}
            onClick={() => setPasso(3)}
          >
            Continuar
          </button>
        </div>
      )}

      {passo === 3 && aula && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{aula.name}{profissional ? ` com ${profissional.name}` : ""}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {formatISODateBR(parseDateBR(data) ?? "")} às {hora} · {formatBRL(aula.price)}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(2)}
            >
              Trocar o horário
            </button>
          </div>

          <label class="label" htmlFor="nome">Seu nome</label>
          <input
            id="nome"
            class="field"
            placeholder="Nome completo"
            value={nome}
            onInput={(e) => setNome((e.target as HTMLInputElement).value)}
          />

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="telefone">Telefone com DDD</label>
            <input
              id="telefone"
              class="field"
              inputMode="tel"
              placeholder="(00) 00000-0000"
              value={telefone}
              onInput={(e) => setTelefone(formatPhone((e.target as HTMLInputElement).value))}
            />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="obs">Observações (opcional)</label>
            <input
              id="obs"
              class="field"
              placeholder="Algo que o profissional precise saber?"
              value={observacoes}
              onInput={(e) => setObservacoes((e.target as HTMLInputElement).value)}
            />
          </div>

          <label style={{ display: "flex", gap: 10, marginTop: 20, alignItems: "flex-start", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={termo}
              onChange={(e) => setTermo((e.target as HTMLInputElement).checked)}
              style={{ width: 20, height: 20, marginTop: 2, accentColor: "#12663D" }}
            />
            <span style={{ fontSize: 14, color: "#4A4640" }}>
              Autorizo o consultório a usar meus dados, inclusive os de saúde (tipo de consulta e
              observações), para marcar e realizar o atendimento e me enviar lembretes, conforme a{" "}
              <a href="/privacidade" target="_blank" rel="noopener" style={{ color: "#12663D" }}>política de privacidade</a>.
              Posso pedir cópia ou exclusão dos meus dados ao consultório a qualquer momento.
            </span>
          </label>

          <button class="btn-primary" style={{ marginTop: 20 }} disabled={carregando || !termo} onClick={confirmar}>
            {carregando ? "Confirmando..." : "Confirmar agendamento"}
          </button>
        </div>
      )}

      <p style={{ marginTop: 24, textAlign: "center", color: "#57534C", fontSize: 14 }}>
        <a href="/" style={{ color: "#12663D" }}>Voltar para a página do consultório</a>
      </p>
    </div>
  );
}
