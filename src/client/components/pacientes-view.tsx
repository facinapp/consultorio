import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Paciente } from "../api";
import { PacienteDetail } from "./paciente-detail";
import { PacienteForm } from "./paciente-form";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

type Tela = { tipo: "lista" } | { tipo: "novo" } | { tipo: "detalhe"; id: number };

/** Pacientes: lista, ficha e cadastro. */
export function PacientesView() {
  const [tela, setTela] = useState<Tela>({ tipo: "lista" });
  if (tela.tipo === "novo") {
    return (
      <PacienteForm
        onVoltar={() => setTela({ tipo: "lista" })}
        onSalvo={(id) => setTela({ tipo: "detalhe", id })}
      />
    );
  }
  if (tela.tipo === "detalhe") {
    return <PacienteDetail id={tela.id} onVoltar={() => setTela({ tipo: "lista" })} />;
  }
  return <PacientesLista onAbrir={(id) => setTela({ tipo: "detalhe", id })} onCriar={() => setTela({ tipo: "novo" })} />;
}

function PacientesLista(props: { onAbrir: (id: number) => void; onCriar: () => void }) {
  const [pacientes, setPacientes] = useState<Paciente[]>([]);
  const [busca, setBusca] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ pacientes: Paciente[] }>("GET", "/api/owner/pacientes");
      setPacientes(d.pacientes);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  const q = busca.trim().toLowerCase();
  const visiveis = q
    ? pacientes.filter((p) => p.name.toLowerCase().includes(q) || p.phone.includes(q))
    : pacientes;

  return (
    <div>
      <ScreenHeader
        titulo="Pacientes"
        subtitulo="Quem já passou pelo consultório e como chamar de volta."
        acao={!carregando && !erro && visiveis.length > 0 ? "Novo paciente" : undefined}
        onAcao={!carregando && !erro && visiveis.length > 0 ? props.onCriar : undefined}
      />
      <label class="label" htmlFor="busca-pac">Buscar</label>
      <input id="busca-pac" class="field" placeholder="Nome ou telefone" value={busca} onInput={(e) => setBusca((e.target as HTMLInputElement).value)} />
      <div style={{ height: 16 }} />
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && visiveis.length === 0 && (
        <EmptyState
          titulo={q ? "Ninguém com esse nome" : "Nenhum paciente ainda"}
          texto={q
            ? "Tente outro nome ou cadastre a pessoa."
            : "Cadastre o primeiro paciente para a agenda ter nome e telefone."}
          acao="Novo paciente"
          onAcao={props.onCriar}
        />
      )}
      {!carregando && !erro && visiveis.length > 0 && (
        <DataList rotulo="Pacientes">
          {visiveis.map((p) => (
            <DataListItem key={p.id}>
              <Card onClick={() => props.onAbrir(p.id)}>
                <p style={{ margin: 0, fontWeight: 650 }}>{p.name}</p>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{p.phone}</p>
              </Card>
            </DataListItem>
          ))}
        </DataList>
      )}
    </div>
  );
}
