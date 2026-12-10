import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type TipoConsulta } from "../api";
import { formatBRL } from "../lib/apresentacao";
import { TipoDetail } from "./tipo-detail";
import { TipoForm } from "./tipo-form";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

type Tela = { tipo: "lista" } | { tipo: "novo" } | { tipo: "detalhe"; id: number };

/** Tipos de consulta: o que se oferece, por quanto e por quanto tempo. */
export function TiposView() {
  const [tela, setTela] = useState<Tela>({ tipo: "lista" });
  if (tela.tipo === "novo") {
    return <TipoForm onVoltar={() => setTela({ tipo: "lista" })} onSalvo={(id) => setTela({ tipo: "detalhe", id })} />;
  }
  if (tela.tipo === "detalhe") {
    return <TipoDetail id={tela.id} onVoltar={() => setTela({ tipo: "lista" })} />;
  }
  return <Lista onAbrir={(id) => setTela({ tipo: "detalhe", id })} onCriar={() => setTela({ tipo: "novo" })} />;
}

function Lista(props: { onAbrir: (id: number) => void; onCriar: () => void }) {
  const [itens, setItens] = useState<TipoConsulta[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ tipos: TipoConsulta[] }>("GET", "/api/owner/tipos");
      setItens(d.tipos);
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
        titulo="Tipos de consulta"
        subtitulo="O que a pessoa escolhe na hora de marcar, com duração e preço."
        acao={!carregando && !erro && itens.length > 0 ? "Novo tipo" : undefined}
        onAcao={!carregando && !erro && itens.length > 0 ? props.onCriar : undefined}
      />
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && itens.length === 0 && (
        <EmptyState
          titulo="Nenhum tipo cadastrado"
          texto="Crie a primeira consulta para a página do consultório mostrar o que você atende e por quanto."
          acao="Novo tipo"
          onAcao={props.onCriar}
        />
      )}
      {!carregando && !erro && itens.length > 0 && (
        <DataList rotulo="Tipos de consulta">
          {itens.map((t) => (
            <DataListItem key={t.id}>
              <Card onClick={() => props.onAbrir(t.id)}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <p style={{ margin: 0, fontWeight: 650 }}>{t.name}</p>
                  <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(t.price)}</p>
                </div>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{t.duration} min</p>
              </Card>
            </DataListItem>
          ))}
        </DataList>
      )}
    </div>
  );
}
