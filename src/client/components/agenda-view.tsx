import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Agendamento } from "../api";
import { formatBRL } from "../lib/apresentacao";
import { formatDateInput } from "./date-input";
import { ConsultaDetail } from "./consulta-detail";
import { ConsultaForm } from "./consulta-form";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";
import { StatusPill } from "./ui/status-pill";

type Tela = { tipo: "lista" } | { tipo: "nova" } | { tipo: "detalhe"; id: number };

const FILTROS = [
  { id: "", label: "Todas" },
  { id: "agendado", label: "Agendadas" },
  { id: "confirmado", label: "Confirmadas" },
  { id: "concluido", label: "Concluídas" },
  { id: "cancelado", label: "Canceladas" },
  { id: "lista_espera", label: "Espera" },
];

/** Agenda: lista, detalhe e nova consulta. */
export function AgendaView() {
  const [tela, setTela] = useState<Tela>({ tipo: "lista" });
  if (tela.tipo === "nova") {
    return <ConsultaForm onVoltar={() => setTela({ tipo: "lista" })} onSalvo={() => setTela({ tipo: "lista" })} />;
  }
  if (tela.tipo === "detalhe") {
    return <ConsultaDetail id={tela.id} onVoltar={() => setTela({ tipo: "lista" })} />;
  }
  return <AgendaLista onAbrir={(id) => setTela({ tipo: "detalhe", id })} onCriar={() => setTela({ tipo: "nova" })} />;
}

function AgendaLista(props: { onAbrir: (id: number) => void; onCriar: () => void }) {
  const [itens, setItens] = useState<Agendamento[]>([]);
  const [filtro, setFiltro] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ agendamentos: Agendamento[] }>("GET", "/api/owner/agendamentos");
      setItens(d.agendamentos);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  const visiveis = filtro ? itens.filter((b) => b.status === filtro) : itens;

  return (
    <div>
      <ScreenHeader
        titulo="Agenda"
        subtitulo="Todas as consultas do consultório, da mais recente para a mais antiga."
        acao={!carregando && !erro && visiveis.length > 0 ? "Nova consulta" : undefined}
        onAcao={!carregando && !erro && visiveis.length > 0 ? props.onCriar : undefined}
      />
      <div style={{ display: "flex", gap: 8, overflowX: "auto", marginBottom: 16, paddingBottom: 4 }}>
        {FILTROS.map((f) => (
          <button
            key={f.id || "todas"}
            type="button"
            class="btn-secondary"
            style={{
              width: "auto", height: 48, padding: "0 14px", flex: "0 0 auto",
              background: filtro === f.id ? "#E3F1EA" : undefined,
              borderColor: filtro === f.id ? "#12663D" : undefined,
              color: filtro === f.id ? "#12663D" : undefined,
            }}
            onClick={() => setFiltro(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && visiveis.length === 0 && (
        <EmptyState
          titulo={filtro ? "Nada neste filtro" : "A agenda ainda está vazia"}
          texto={filtro
            ? "Troque o filtro ou marque uma consulta nova."
            : "Marque a primeira consulta para o dia começar com horário, profissional e paciente."}
          acao="Nova consulta"
          onAcao={props.onCriar}
        />
      )}
      {!carregando && !erro && visiveis.length > 0 && (
        <DataList rotulo="Consultas">
          {visiveis.map((b) => (
            <DataListItem key={b.id}>
              <Card onClick={() => props.onAbrir(b.id)}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <p style={{ margin: 0, fontWeight: 650 }}>{b.paciente_name || "Paciente"}</p>
                  <StatusPill status={b.status} />
                </div>
                <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
                  {b.tipo_name} · {formatDateInput(b.scheduled_date)} às {b.start_time}
                </p>
                <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{formatBRL(b.total)}</p>
              </Card>
            </DataListItem>
          ))}
        </DataList>
      )}
    </div>
  );
}
