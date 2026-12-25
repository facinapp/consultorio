import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Agendamento, type Paciente } from "../api";
import { formatBRL } from "../lib/apresentacao";
import { formatDateInput } from "./date-input";
import { PacienteForm } from "./paciente-form";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";
import { StatusPill } from "./ui/status-pill";

/** Ficha do paciente: dados, WhatsApp e consultas. */
export function PacienteDetail(props: { id: number; onVoltar: () => void }) {
  const [paciente, setPaciente] = useState<Paciente | null>(null);
  const [consultas, setConsultas] = useState<Agendamento[]>([]);
  const [editando, setEditando] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const lista = await api<{ pacientes: Paciente[] }>("GET", "/api/owner/pacientes");
      const achado = lista.pacientes.find((p) => p.id === props.id) ?? null;
      if (!achado) {
        setErro("Paciente não encontrado.");
        setPaciente(null);
      } else {
        setPaciente(achado);
      }
      const ag = await api<{ agendamentos: Agendamento[] }>("GET", `/api/owner/agendamentos?paciente_id=${props.id}`);
      setConsultas(ag.agendamentos);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [props.id]);

  async function optOut(valor: boolean) {
    try {
      await api("POST", `/api/owner/pacientes/${props.id}/opt-out`, { nao_receber_whatsapp: valor });
      await carregar();
    } catch (e) {
      setErro(textoErro(e));
    }
  }

  /** LGPD: tudo o que o consultório guarda do paciente, num arquivo JSON. */
  async function exportar() {
    setErro("");
    try {
      const dados = await api<unknown>("GET", `/api/owner/pacientes/${props.id}/exportar`);
      const blob = new Blob([JSON.stringify(dados, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `paciente-${props.id}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setErro(textoErro(e));
    }
  }

  async function apagar() {
    try {
      await api("DELETE", `/api/owner/pacientes/${props.id}`);
      props.onVoltar();
    } catch (e) {
      setErro(textoErro(e));
      setApagando(false);
    }
  }

  if (editando && paciente) {
    return (
      <PacienteForm
        inicial={paciente}
        onVoltar={() => setEditando(false)}
        onSalvo={() => { setEditando(false); carregar(); }}
      />
    );
  }

  return (
    <div>
      <ScreenHeader titulo={paciente?.name || "Paciente"} subtitulo={paciente?.phone} voltar={props.onVoltar} />
      {carregando && <Skeleton linhas={3} />}
      {!carregando && erro && !paciente && <ErrorState mensagem={erro} onTentar={carregar} />}
      {paciente && (
        <>
          {erro && <p style={{ color: "#8B1D1D", marginTop: 0 }}>{erro}</p>}
          <Card>
            <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>{paciente.email || "Sem e-mail"}</p>
            <label style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12, minHeight: 48, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={Boolean(paciente.nao_receber_whatsapp)}
                onChange={(e) => optOut((e.target as HTMLInputElement).checked)}
                style={{ width: 20, height: 20, accentColor: "#12663D" }}
              />
              <span>Não receber WhatsApp</span>
            </label>
          </Card>
          <button class="btn-secondary" onClick={() => setEditando(true)}>Editar dados</button>
          <button class="btn-secondary" style={{ marginTop: 8 }} onClick={exportar}>Exportar dados do paciente (LGPD)</button>
          <p style={{ margin: "6px 0 0", color: "#57534C", fontSize: 13 }}>
            {paciente.consentimento_em
              ? `Consentimento dado pelo paciente em ${formatDateInput(paciente.consentimento_em.slice(0, 10))}.`
              : "Sem consentimento registrado: o paciente aceita o termo ao agendar pela agenda on-line."}
          </p>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Consultas</h2>
          {consultas.length === 0 ? (
            <EmptyState
              titulo="Nenhuma consulta ainda"
              texto="Quando este paciente for marcado, o histórico aparece aqui."
            />
          ) : (
            <DataList rotulo="Consultas do paciente">
              {consultas.map((b) => (
                <DataListItem key={b.id}>
                  <Card>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <p style={{ margin: 0, fontWeight: 650 }}>{b.tipo_name || "Consulta"}</p>
                      <StatusPill status={b.status} />
                    </div>
                    <p style={{ margin: "6px 0 0", color: "#57534C", fontSize: 14 }}>
                      {formatDateInput(b.scheduled_date)} às {b.start_time} · {formatBRL(b.total)}
                    </p>
                  </Card>
                </DataListItem>
              ))}
            </DataList>
          )}
          {!apagando ? (
            <button class="btn-secondary" style={{ marginTop: 8 }} onClick={() => setApagando(true)}>Apagar paciente</button>
          ) : (
            <Card>
              <p style={{ margin: 0, fontWeight: 650 }}>Apagar {paciente.name}?</p>
              <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>Apaga a ficha e todo o histórico: consultas, observações, lembretes e mensagens. Não dá para desfazer. Se precisar entregar uma cópia ao paciente, exporte antes.</p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" onClick={() => setApagando(false)}>Manter</button>
                <button class="btn-primary" style={{ background: "#8B1D1D" }} onClick={apagar}>Apagar tudo</button>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
