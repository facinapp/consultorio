import { useState } from "preact/hooks";
import { api, textoErro, type Paciente } from "../api";
import { ScreenHeader } from "./ui/screen";

/** Cria ou edita um paciente. */
export function PacienteForm(props: {
  inicial?: Paciente | null;
  onVoltar: () => void;
  onSalvo: (id: number) => void;
}) {
  const editando = Boolean(props.inicial?.id);
  const [nome, setNome] = useState(props.inicial?.name ?? "");
  const [telefone, setTelefone] = useState(props.inicial?.phone ?? "");
  const [email, setEmail] = useState(props.inicial?.email ?? "");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (nome.trim().length < 2 || telefone.replace(/\D/g, "").length < 10) {
      setErro("Informe o nome e o telefone com DDD.");
      return;
    }
    setSalvando(true);
    setErro("");
    try {
      const body = { name: nome.trim(), phone: telefone.trim(), email: email.trim() };
      if (editando && props.inicial) {
        await api("PUT", `/api/owner/pacientes/${props.inicial.id}`, body);
        props.onSalvo(props.inicial.id);
      } else {
        const d = await api<{ id: number }>("POST", "/api/owner/pacientes", body);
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
        titulo={editando ? "Editar paciente" : "Novo paciente"}
        subtitulo="Nome e telefone bastam para a agenda e para o WhatsApp."
        voltar={props.onVoltar}
      />
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", borderRadius: 12, padding: 12 }}>{erro}</p>}
      <label class="label" htmlFor="pac-nome">Nome</label>
      <input id="pac-nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="pac-tel">Telefone com DDD</label>
        <input id="pac-tel" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={telefone} onInput={(e) => setTelefone((e.target as HTMLInputElement).value)} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="pac-email">E-mail (opcional)</label>
        <input id="pac-email" class="field" inputMode="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
      </div>
      <button class="btn-primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar paciente"}
      </button>
    </div>
  );
}
