import { useState } from "preact/hooks";
import { api, textoErro, type Profissional } from "../api";
import { ScreenHeader } from "./ui/screen";

/** Cria ou edita um profissional. */
export function ProfissionalForm(props: {
  inicial?: Profissional | null;
  onVoltar: () => void;
  onSalvo: (id: number) => void;
}) {
  const editando = Boolean(props.inicial?.id);
  const [nome, setNome] = useState(props.inicial?.name ?? "");
  const [titulo, setTitulo] = useState(props.inicial?.title ?? "");
  const [registro, setRegistro] = useState(props.inicial?.registro ?? "");
  const [email, setEmail] = useState(props.inicial?.email ?? "");
  const [comissao, setComissao] = useState(String(props.inicial?.comissao_percent ?? 0));
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (nome.trim().length < 2) {
      setErro("Informe o nome do profissional.");
      return;
    }
    setSalvando(true);
    setErro("");
    try {
      const body = {
        name: nome.trim(),
        title: titulo.trim(),
        registro: registro.trim(),
        email: email.trim(),
        comissao_percent: Number(comissao) || 0,
        color: "#12663D",
      };
      if (editando && props.inicial) {
        await api("PUT", `/api/owner/profissionais/${props.inicial.id}`, body);
        props.onSalvo(props.inicial.id);
      } else {
        const d = await api<{ id: number }>("POST", "/api/owner/profissionais", body);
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
        titulo={editando ? "Editar profissional" : "Novo profissional"}
        subtitulo="Especialidade, registro e a comissão de cada consulta concluída."
        voltar={props.onVoltar}
      />
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", borderRadius: 12, padding: 12 }}>{erro}</p>}
      <label class="label" htmlFor="pro-nome">Nome</label>
      <input id="pro-nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="pro-titulo">Especialidade</label>
        <input id="pro-titulo" class="field" placeholder="Clínica geral" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="pro-reg">Registro</label>
        <input id="pro-reg" class="field" placeholder="CRM 00000/UF" value={registro} onInput={(e) => setRegistro((e.target as HTMLInputElement).value)} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="pro-email">E-mail (opcional)</label>
        <input id="pro-email" class="field" inputMode="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="pro-com">Comissão (%)</label>
        <input id="pro-com" class="field" inputMode="numeric" type="number" min={0} max={100} value={comissao} onInput={(e) => setComissao((e.target as HTMLInputElement).value)} />
      </div>
      <button class="btn-primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar profissional"}
      </button>
    </div>
  );
}
