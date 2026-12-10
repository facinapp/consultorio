import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Profissional } from "../api";
import { ProfissionalDetail } from "./profissional-detail";
import { ProfissionalForm } from "./profissional-form";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

type Tela = { tipo: "lista" } | { tipo: "novo" } | { tipo: "detalhe"; id: number };

/** Profissionais: lista, ficha e cadastro. */
export function ProfissionaisView() {
  const [tela, setTela] = useState<Tela>({ tipo: "lista" });
  if (tela.tipo === "novo") {
    return <ProfissionalForm onVoltar={() => setTela({ tipo: "lista" })} onSalvo={(id) => setTela({ tipo: "detalhe", id })} />;
  }
  if (tela.tipo === "detalhe") {
    return <ProfissionalDetail id={tela.id} onVoltar={() => setTela({ tipo: "lista" })} />;
  }
  return <Lista onAbrir={(id) => setTela({ tipo: "detalhe", id })} onCriar={() => setTela({ tipo: "novo" })} />;
}

function Lista(props: { onAbrir: (id: number) => void; onCriar: () => void }) {
  const [itens, setItens] = useState<Profissional[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ profissionais: Profissional[] }>("GET", "/api/owner/profissionais");
      setItens(d.profissionais);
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
        titulo="Profissionais"
        subtitulo="Quem atende, o registro e a comissão de cada um."
        acao={!carregando && !erro && itens.length > 0 ? "Novo profissional" : undefined}
        onAcao={!carregando && !erro && itens.length > 0 ? props.onCriar : undefined}
      />
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && itens.length === 0 && (
        <EmptyState
          titulo="Nenhum profissional"
          texto="Cadastre quem atende para a agenda ter horário e a comissão fechar no caixa."
          acao="Novo profissional"
          onAcao={props.onCriar}
        />
      )}
      {!carregando && !erro && itens.length > 0 && (
        <DataList rotulo="Profissionais">
          {itens.map((p) => (
            <DataListItem key={p.id}>
              <Card onClick={() => props.onAbrir(p.id)}>
                <p style={{ margin: 0, fontWeight: 650 }}>{p.name}</p>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                  {p.title || "Sem especialidade"}
                  {p.registro ? ` · ${p.registro}` : ""}
                  {p.comissao_percent ? ` · ${p.comissao_percent}%` : ""}
                </p>
              </Card>
            </DataListItem>
          ))}
        </DataList>
      )}
    </div>
  );
}
