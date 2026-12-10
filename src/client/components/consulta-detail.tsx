import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Agendamento } from "../api";
import { formatDateInput } from "./date-input";
import { ConsultaAcoes } from "./consulta-acoes";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

/** Detalhe de uma consulta, com as ações do dia. */
export function ConsultaDetail(props: { id: number; onVoltar: () => void }) {
  const [consulta, setConsulta] = useState<Agendamento | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<Agendamento>("GET", `/api/owner/agendamentos/${props.id}`);
      setConsulta(d);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [props.id]);

  return (
    <div>
      <ScreenHeader
        titulo="Consulta"
        subtitulo={consulta ? `${formatDateInput(consulta.scheduled_date)} · código ${consulta.identifier}` : "O que está marcado e o que falta fazer."}
        voltar={props.onVoltar}
      />
      {carregando && <Skeleton linhas={2} />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && consulta && (
        <Card>
          <ConsultaAcoes consulta={consulta} onMudou={carregar} />
          {consulta.observacoes ? (
            <p style={{ margin: "12px 0 0", color: "#4A4640", fontSize: 14 }}>{consulta.observacoes}</p>
          ) : null}
          {consulta.paciente_phone ? (
            <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>{consulta.paciente_phone}</p>
          ) : null}
        </Card>
      )}
    </div>
  );
}
