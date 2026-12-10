import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Profissional } from "../api";
import { DIAS_CURTOS } from "../lib/apresentacao";
import { ProfissionalForm } from "./profissional-form";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

interface Folga {
  id: number;
  profissional_id: number;
  dia_semana: number;
}

/** Ficha do profissional, comissão e folgas da semana. */
export function ProfissionalDetail(props: { id: number; onVoltar: () => void }) {
  const [profissional, setProfissional] = useState<Profissional | null>(null);
  const [folgas, setFolgas] = useState<Folga[]>([]);
  const [editando, setEditando] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const lista = await api<{ profissionais: Profissional[] }>("GET", "/api/owner/profissionais");
      setProfissional(lista.profissionais.find((p) => p.id === props.id) ?? null);
      if (!lista.profissionais.some((p) => p.id === props.id)) setErro("Profissional não encontrado.");
      const f = await api<{ folgas: Folga[] }>("GET", "/api/settings/folgas");
      setFolgas(f.folgas.filter((item) => item.profissional_id === props.id));
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [props.id]);

  async function alternarFolga(dia: number) {
    const atual = folgas.find((f) => f.dia_semana === dia);
    try {
      if (atual) await api("DELETE", `/api/settings/folgas/${atual.id}`);
      else await api("POST", "/api/settings/folgas", { profissional_id: props.id, dia_semana: dia });
      const f = await api<{ folgas: Folga[] }>("GET", "/api/settings/folgas");
      setFolgas(f.folgas.filter((item) => item.profissional_id === props.id));
    } catch (e) {
      setErro(textoErro(e));
    }
  }

  async function apagar() {
    try {
      await api("DELETE", `/api/owner/profissionais/${props.id}`);
      props.onVoltar();
    } catch (e) {
      setErro(textoErro(e));
      setApagando(false);
    }
  }

  if (editando && profissional) {
    return (
      <ProfissionalForm
        inicial={profissional}
        onVoltar={() => setEditando(false)}
        onSalvo={() => { setEditando(false); carregar(); }}
      />
    );
  }

  return (
    <div>
      <ScreenHeader titulo={profissional?.name || "Profissional"} subtitulo={profissional?.title} voltar={props.onVoltar} />
      {carregando && <Skeleton linhas={3} />}
      {!carregando && erro && !profissional && <ErrorState mensagem={erro} onTentar={carregar} />}
      {profissional && (
        <>
          {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
          <Card>
            <p style={{ margin: 0 }}>{profissional.registro || "Sem registro informado"}</p>
            <p style={{ margin: "8px 0 0", color: "#57534C" }}>
              Comissão de {profissional.comissao_percent ?? 0}% sobre a consulta concluída
            </p>
          </Card>
          <button class="btn-secondary" onClick={() => setEditando(true)}>Editar dados</button>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Folgas fixas</h2>
          <p style={{ margin: "0 0 12px", color: "#57534C", fontSize: 14 }}>
            Nos dias marcados, este profissional não aparece na agenda.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
            {DIAS_CURTOS.map((dia, i) => {
              const ativo = folgas.some((f) => f.dia_semana === i);
              return (
                <button
                  key={dia}
                  type="button"
                  class="btn-secondary"
                  style={{
                    height: 48,
                    background: ativo ? "#FBF0D9" : undefined,
                    borderColor: ativo ? "#D6A146" : undefined,
                    color: ativo ? "#78440A" : undefined,
                  }}
                  onClick={() => alternarFolga(i)}
                >
                  {dia}
                </button>
              );
            })}
          </div>
          {!apagando ? (
            <button class="btn-secondary" style={{ marginTop: 20 }} onClick={() => setApagando(true)}>Apagar profissional</button>
          ) : (
            <Card>
              <p style={{ margin: 0, fontWeight: 650 }}>Apagar {profissional.name}?</p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" onClick={() => setApagando(false)}>Manter</button>
                <button class="btn-primary" style={{ background: "#8B1D1D" }} onClick={apagar}>Apagar</button>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
