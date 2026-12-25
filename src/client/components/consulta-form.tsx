import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Profissional, type TipoConsulta } from "../api";
import { DateInput, parseDateInput } from "./date-input";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

/** Marca uma consulta a partir do painel. */
export function ConsultaForm(props: { onVoltar: () => void; onSalvo: () => void }) {
  const [tipos, setTipos] = useState<TipoConsulta[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [tipoId, setTipoId] = useState(0);
  const [profissionalId, setProfissionalId] = useState(0);
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const t = await api<{ tipos: TipoConsulta[] }>("GET", "/api/owner/tipos");
      const p = await api<{ profissionais: Profissional[] }>("GET", "/api/owner/profissionais");
      setTipos(t.tipos);
      setProfissionais(p.profissionais);
      if (t.tipos[0]) setTipoId(t.tipos[0].id);
      if (p.profissionais[0]) setProfissionalId(p.profissionais[0].id);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function salvar() {
    const iso = parseDateInput(data);
    if (!nome.trim() || telefone.replace(/\D/g, "").length < 10 || !iso || !/^\d{2}:\d{2}$/.test(hora)) {
      setErro("Preencha nome, telefone com DDD, data e horário (HH:MM).");
      return;
    }
    setSalvando(true);
    setErro("");
    try {
      await api("POST", "/api/owner/agendamentos", {
        nome: nome.trim(),
        telefone,
        tipo_id: tipoId,
        profissional_id: profissionalId,
        data: iso,
        hora,
        observacoes,
      });
      props.onSalvo();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <ScreenHeader titulo="Nova consulta" subtitulo="O paciente entra na agenda e o lembrete fica pronto para você enviar." voltar={props.onVoltar} />
      {carregando && <Skeleton />}
      {!carregando && erro && tipos.length === 0 && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && tipos.length > 0 && (
        <div>
          {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", borderRadius: 12, padding: 12 }}>{erro}</p>}
          <label class="label" htmlFor="nova-tipo">Tipo de consulta</label>
          <select id="nova-tipo" class="field" value={tipoId} onChange={(e) => setTipoId(Number((e.target as HTMLSelectElement).value))}>
            {tipos.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="nova-prof">Profissional</label>
            <select id="nova-prof" class="field" value={profissionalId} onChange={(e) => setProfissionalId(Number((e.target as HTMLSelectElement).value))}>
              {profissionais.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="nova-nome">Nome do paciente</label>
            <input id="nova-nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="nova-tel">Telefone com DDD</label>
            <input id="nova-tel" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={telefone} onInput={(e) => setTelefone((e.target as HTMLInputElement).value)} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="nova-data">Data</label>
            <DateInput id="nova-data" value={data} onChange={setData} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="nova-hora">Horário</label>
            <input id="nova-hora" class="field" inputMode="numeric" placeholder="08:00" value={hora} onInput={(e) => setHora((e.target as HTMLInputElement).value)} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="nova-obs">Observações</label>
            <input id="nova-obs" class="field" value={observacoes} onInput={(e) => setObservacoes((e.target as HTMLInputElement).value)} />
          </div>
          <p style={{ margin: "12px 0 0", color: "#57534C", fontSize: 13 }}>
            O consentimento é do paciente: a consulta marcada aqui fica sem aceite do termo até ele agendar pela agenda on-line.
          </p>
          <button class="btn-primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvar}>
            {salvando ? "Salvando..." : "Marcar consulta"}
          </button>
        </div>
      )}
    </div>
  );
}
