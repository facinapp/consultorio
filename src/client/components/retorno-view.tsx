import { useEffect, useState } from "preact/hooks";
import { api, textoErro } from "../api";
import { formatDateInput } from "./date-input";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import type { PlanoVista } from "./plano-types";
import { RecursoPago } from "./recurso-pago";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

interface RetornoItem {
  paciente_id: number;
  paciente_name: string;
  paciente_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
  mensagem: string;
  whatsapp_link: string;
}

/** Quem passou do prazo sem voltar. */
export function RetornoView(props: { plano: PlanoVista | null; onVerPlano: () => void }) {
  if (props.plano && !props.plano.recursos.hora_de_voltar) {
    return (
      <RecursoPago
        titulo="Hora de voltar"
        texto="A lista de quem passou do prazo sem nova consulta, com a mensagem pronta para o seu WhatsApp."
        plano={props.plano}
        onVerPlano={props.onVerPlano}
      />
    );
  }
  return <RetornoLista />;
}

function RetornoLista() {
  const [lista, setLista] = useState<RetornoItem[]>([]);
  const [dias, setDias] = useState(30);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [aberto, setAberto] = useState<number | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ lista: RetornoItem[]; retorno_dias: number }>("GET", "/api/retencao/retorno");
      setLista(d.lista);
      setDias(d.retorno_dias);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  return (
    <div>
      <ScreenHeader
        titulo="Hora de voltar"
        subtitulo={`Pacientes sem consulta há mais de ${dias} dias. A mensagem já vai pronta.`}
      />
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && lista.length === 0 && (
        <EmptyState
          titulo="Ninguém para chamar agora"
          texto="Quando um paciente passar do prazo sem nova consulta, o nome e a mensagem aparecem aqui."
        />
      )}
      {!carregando && !erro && lista.length > 0 && (
        <DataList rotulo="Pacientes para retorno">
          {lista.map((r) => (
            <DataListItem key={r.paciente_id}>
              <Card onClick={() => setAberto(aberto === r.paciente_id ? null : r.paciente_id)}>
                <p style={{ margin: 0, fontWeight: 650 }}>{r.paciente_name}</p>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                  Última visita {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias
                </p>
                {aberto === r.paciente_id && (
                  <div style={{ marginTop: 10 }} onClick={(e) => e.stopPropagation()}>
                    <p style={{ margin: 0, color: "#4A4640", fontSize: 14 }}>{r.mensagem}</p>
                    <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 48, marginTop: 12 }}>
                      Chamar no WhatsApp
                    </a>
                  </div>
                )}
              </Card>
            </DataListItem>
          ))}
        </DataList>
      )}
    </div>
  );
}
