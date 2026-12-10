import { useState } from "preact/hooks";
import { api, textoErro, type TipoConsulta } from "../api";
import { ScreenHeader } from "./ui/screen";

/** Cria ou edita um tipo de consulta. */
export function TipoForm(props: {
  inicial?: TipoConsulta | null;
  onVoltar: () => void;
  onSalvo: (id: number) => void;
}) {
  const editando = Boolean(props.inicial?.id);
  const [nome, setNome] = useState(props.inicial?.name ?? "");
  const [descricao, setDescricao] = useState(props.inicial?.description ?? "");
  const [duracao, setDuracao] = useState(String(props.inicial?.duration ?? 30));
  const [preco, setPreco] = useState(String(props.inicial?.price ?? 150));
  const [vagas, setVagas] = useState(String(props.inicial?.capacidade ?? 1));
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (nome.trim().length < 2) {
      setErro("Informe o nome da consulta.");
      return;
    }
    setSalvando(true);
    setErro("");
    try {
      const body = {
        name: nome.trim(),
        description: descricao.trim(),
        duration: Number(duracao) || 30,
        price: Number(preco) || 0,
        capacidade: Number(vagas) || 1,
        color: "#12663D",
        category: props.inicial?.category || "consulta",
      };
      if (editando && props.inicial) {
        await api("PUT", `/api/owner/tipos/${props.inicial.id}`, body);
        props.onSalvo(props.inicial.id);
      } else {
        const d = await api<{ id: number }>("POST", "/api/owner/tipos", body);
        props.onSalvo(d.id);
      }
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <ScreenHeader
        titulo={editando ? "Editar tipo" : "Novo tipo de consulta"}
        subtitulo="Duração, preço e vagas. É o que a pessoa vê antes de marcar."
        voltar={props.onVoltar}
      />
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", borderRadius: 12, padding: 12 }}>{erro}</p>}
      <label class="label" htmlFor="tipo-nome">Nome</label>
      <input id="tipo-nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="tipo-desc">Descrição</label>
        <input id="tipo-desc" class="field" value={descricao} onInput={(e) => setDescricao((e.target as HTMLInputElement).value)} />
      </div>
      <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="tipo-dur">Duração (min)</label>
          <input id="tipo-dur" class="field" inputMode="numeric" type="number" value={duracao} onInput={(e) => setDuracao((e.target as HTMLInputElement).value)} />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="tipo-preco">Preço (R$)</label>
          <input id="tipo-preco" class="field" inputMode="decimal" type="number" value={preco} onInput={(e) => setPreco((e.target as HTMLInputElement).value)} />
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="tipo-vagas">Vagas no mesmo horário</label>
        <input id="tipo-vagas" class="field" inputMode="numeric" type="number" min={1} value={vagas} onInput={(e) => setVagas((e.target as HTMLInputElement).value)} />
      </div>
      <button class="btn-primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar tipo"}
      </button>
    </div>
  );
}
