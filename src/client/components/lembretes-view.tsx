import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type FilaItem } from "../api";
import { textoStatus } from "../lib/apresentacao";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";
import { StatusPill } from "./ui/status-pill";

/** Fila de WhatsApp: confirmação e lembrete, enviados por você. */
export function LembretesView() {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [aberto, setAberto] = useState<number | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(d.fila);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function marcar(id: number) {
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      await carregar();
    } catch (e) {
      setErro(textoErro(e));
    }
  }

  const pendentes = fila.filter((f) => f.status === "pendente");
  const enviados = fila.filter((f) => f.status !== "pendente");

  return (
    <div>
      <ScreenHeader
        titulo="Lembretes"
        subtitulo="Nada sai sozinho. Você abre o WhatsApp, envia e marca aqui."
      />
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && pendentes.length === 0 && (
        <EmptyState
          titulo="Nenhum lembrete pendente"
          texto="Quando uma consulta é marcada, a confirmação e o lembrete aparecem aqui, prontos para o WhatsApp."
        />
      )}
      {!carregando && !erro && pendentes.length > 0 && (
        <DataList rotulo="Lembretes pendentes">
          {pendentes.map((f) => (
            <DataListItem key={f.id}>
              <Card onClick={() => setAberto(aberto === f.id ? null : f.id)}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <p style={{ margin: 0, fontWeight: 650 }}>{f.paciente_name}</p>
                  <StatusPill status={f.tipo === "confirmacao" ? "pendente" : "agendado"} />
                </div>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                  {f.tipo === "confirmacao" ? "Confirmação" : "Lembrete"} · {f.identifier} · {f.start_time}
                </p>
                {aberto === f.id && (
                  <div style={{ marginTop: 10 }} onClick={(e) => e.stopPropagation()}>
                    <p style={{ margin: 0, color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
                    <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                      <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 48, flex: 1 }}>
                        Enviar no WhatsApp
                      </a>
                      <button class="btn-secondary" style={{ height: 48, flex: 1 }} onClick={(e) => { e.stopPropagation(); marcar(f.id); }}>
                        Marcar enviado
                      </button>
                    </div>
                  </div>
                )}
              </Card>
            </DataListItem>
          ))}
        </DataList>
      )}
      {!carregando && enviados.length > 0 && (
        <>
          <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Já enviados</h2>
          {enviados.map((f) => (
            <Card key={f.id}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span>{f.paciente_name} · {f.identifier}</span>
                <span style={{ color: "#0D4F2F", fontWeight: 650 }}>{textoStatus(f.status)}</span>
              </div>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
