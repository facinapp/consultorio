import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type TipoConsulta } from "../api";
import { formatBRL } from "../lib/apresentacao";
import { TipoForm } from "./tipo-form";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

/** Detalhe de um tipo de consulta, com edição e exclusão. */
export function TipoDetail(props: { id: number; onVoltar: () => void }) {
  const [tipo, setTipo] = useState<TipoConsulta | null>(null);
  const [editando, setEditando] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ tipos: TipoConsulta[] }>("GET", "/api/owner/tipos");
      const achado = d.tipos.find((t) => t.id === props.id) ?? null;
      setTipo(achado);
      if (!achado) setErro("Tipo de consulta não encontrado.");
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [props.id]);

  async function apagar() {
    try {
      await api("DELETE", `/api/owner/tipos/${props.id}`);
      props.onVoltar();
    } catch (e) {
      setErro(textoErro(e));
      setApagando(false);
    }
  }

  if (editando && tipo) {
    return <TipoForm inicial={tipo} onVoltar={() => setEditando(false)} onSalvo={() => { setEditando(false); carregar(); }} />;
  }

  return (
    <div>
      <ScreenHeader titulo={tipo?.name || "Tipo de consulta"} voltar={props.onVoltar} />
      {carregando && <Skeleton linhas={2} />}
      {!carregando && erro && !tipo && <ErrorState mensagem={erro} onTentar={carregar} />}
      {tipo && (
        <>
          <Card>
            <p class="font-mono" style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>{formatBRL(tipo.price)}</p>
            <p style={{ margin: "8px 0 0", color: "#4A4640" }}>{tipo.description || "Sem descrição."}</p>
            <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
              {tipo.duration} min · {tipo.capacidade} {tipo.capacidade === 1 ? "vaga" : "vagas"} por horário
            </p>
          </Card>
          <button class="btn-secondary" onClick={() => setEditando(true)}>Editar tipo</button>
          {!apagando ? (
            <button class="btn-secondary" style={{ marginTop: 12 }} onClick={() => setApagando(true)}>Apagar tipo</button>
          ) : (
            <Card>
              <p style={{ margin: 0, fontWeight: 650 }}>Apagar {tipo.name}?</p>
              <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>Novas marcações deixam de oferecer este tipo.</p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" onClick={() => setApagando(false)}>Manter</button>
                <button class="btn-primary" style={{ background: "#8B1D1D" }} onClick={apagar}>Apagar</button>
              </div>
            </Card>
          )}
          {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
        </>
      )}
    </div>
  );
}
