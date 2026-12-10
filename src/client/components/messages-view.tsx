import { useEffect, useState } from "preact/hooks";
import { api, textoErro } from "../api";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  status: string;
  envios: number;
  enviados: number;
}

interface Envio {
  id: number;
  paciente_name: string;
  paciente_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

type Tela = { tipo: "lista" } | { tipo: "nova" } | { tipo: "detalhe"; id: number; titulo: string };

/** Avisos para os pacientes, enviados um a um no WhatsApp. */
export function MessagesView() {
  const [tela, setTela] = useState<Tela>({ tipo: "lista" });
  if (tela.tipo === "nova") return <MensagemForm onVoltar={() => setTela({ tipo: "lista" })} onSalvo={() => setTela({ tipo: "lista" })} />;
  if (tela.tipo === "detalhe") {
    return <MensagemDetail id={tela.id} titulo={tela.titulo} onVoltar={() => setTela({ tipo: "lista" })} />;
  }
  return <MensagemLista onCriar={() => setTela({ tipo: "nova" })} onAbrir={(id, titulo) => setTela({ tipo: "detalhe", id, titulo })} />;
}

function MensagemLista(props: { onCriar: () => void; onAbrir: (id: number, titulo: string) => void }) {
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
      setMensagens(d.mensagens);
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
        titulo="Mensagens"
        subtitulo="Um aviso para os pacientes. Você envia, o WhatsApp abre no seu celular."
        acao={!carregando && !erro && mensagens.length > 0 ? "Nova mensagem" : undefined}
        onAcao={!carregando && !erro && mensagens.length > 0 ? props.onCriar : undefined}
      />
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && mensagens.length === 0 && (
        <EmptyState
          titulo="Nenhuma mensagem"
          texto="Escreva um aviso e ele vira uma lista, com o texto pronto para cada paciente."
          acao="Nova mensagem"
          onAcao={props.onCriar}
        />
      )}
      {!carregando && !erro && mensagens.length > 0 && (
        <DataList rotulo="Mensagens">
          {mensagens.map((m) => (
            <DataListItem key={m.id}>
              <Card onClick={() => props.onAbrir(m.id, m.titulo)}>
                <p style={{ margin: 0, fontWeight: 650 }}>{m.titulo}</p>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                  {m.enviados ?? 0} de {m.envios ?? 0} enviados
                </p>
              </Card>
            </DataListItem>
          ))}
        </DataList>
      )}
    </div>
  );
}

function MensagemForm(props: { onVoltar: () => void; onSalvo: () => void }) {
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (!titulo.trim() || !texto.trim()) {
      setErro("Informe o título e o texto.");
      return;
    }
    setSalvando(true);
    setErro("");
    try {
      await api("POST", "/api/mensagens", { titulo: titulo.trim(), mensagem: texto.trim() });
      props.onSalvo();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <ScreenHeader
        titulo="Nova mensagem"
        subtitulo="Use {nome} no lugar do primeiro nome do paciente."
        voltar={props.onVoltar}
      />
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", borderRadius: 12, padding: 12 }}>{erro}</p>}
      <label class="label" htmlFor="msg-titulo">Título</label>
      <input id="msg-titulo" class="field" placeholder="Retorno desta semana" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="msg-texto">Mensagem</label>
        <textarea id="msg-texto" class="field" placeholder="Oi, {nome}! Passando para lembrar da sua consulta." value={texto} onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} />
      </div>
      <button class="btn-primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Criando..." : "Criar mensagem"}
      </button>
    </div>
  );
}

function MensagemDetail(props: { id: number; titulo: string; onVoltar: () => void }) {
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ envios: Envio[] }>("GET", `/api/mensagens/${props.id}`);
      setEnvios(d.envios);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [props.id]);

  async function marcar(envioId: number) {
    try {
      await api("POST", `/api/mensagens/${props.id}/envios/${envioId}/enviado`);
      await carregar();
    } catch (e) {
      setErro(textoErro(e));
    }
  }

  return (
    <div>
      <ScreenHeader titulo={props.titulo} subtitulo="Um toque abre o WhatsApp com o texto certo." voltar={props.onVoltar} />
      {carregando && <Skeleton />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={carregar} />}
      {!carregando && !erro && envios.length === 0 && (
        <EmptyState titulo="Ninguém para receber" texto="Não há paciente com telefone liberado para esta mensagem." />
      )}
      {!carregando && !erro && envios.map((env) => (
        <Card key={env.id}>
          <p style={{ margin: 0, fontWeight: 650 }}>{env.paciente_name}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{env.mensagem}</p>
          {env.status === "enviado" ? (
            <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Enviado</span>
          ) : (
            <div style={{ display: "flex", gap: 8 }}>
              <a href={env.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 48, flex: 1 }}>
                Enviar no WhatsApp
              </a>
              <button class="btn-secondary" style={{ height: 48, flex: 1 }} onClick={() => marcar(env.id)}>
                Marcar enviado
              </button>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
