import { useState } from "preact/hooks";
import { api, textoErro } from "../api";
import { formatBRL } from "../lib/apresentacao";
import type { PlanoVista } from "./plano-types";
import { RecursoPago } from "./recurso-pago";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";

interface Linha {
  profissional?: string;
  tipo?: string;
  concluidas: number;
  canceladas: number;
  receita: number;
}

interface Relatorio {
  concluidas: number;
  canceladas: number;
  receita: number;
  taxa_cancelamento: number;
  por_profissional: Linha[];
  por_tipo: Linha[];
}

function inicioDoMes(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
}

function hoje(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Consultas e receita do período. Só no plano pago. */
export function RelatoriosView(props: { plano: PlanoVista | null; onVerPlano: () => void }) {
  const [de, setDe] = useState(formatDateInput(inicioDoMes()));
  const [ate, setAte] = useState(formatDateInput(hoje()));
  const [dados, setDados] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);

  if (!props.plano?.recursos.relatorios) {
    return (
      <RecursoPago
        titulo="Relatórios"
        texto="Consultas e receita por profissional, por tipo e por período, com a taxa de cancelamento."
        plano={props.plano}
        onVerPlano={props.onVerPlano}
      />
    );
  }

  async function buscar() {
    const inicio = parseDateInput(de);
    const fim = parseDateInput(ate);
    if (!inicio || !fim) {
      setErro("Informe as duas datas.");
      return;
    }
    setCarregando(true);
    setErro("");
    try {
      setDados(await api<Relatorio>("GET", `/api/owner/relatorios?de=${inicio}&ate=${fim}`));
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div>
      <ScreenHeader titulo="Relatórios" subtitulo="O que foi concluído no período, por profissional e por tipo." />
      <label class="label" htmlFor="rel-de">De</label>
      <DateInput id="rel-de" value={de} onChange={setDe} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="rel-ate">Até</label>
        <DateInput id="rel-ate" value={ate} onChange={setAte} />
      </div>
      <button class="btn-primary" style={{ marginTop: 16 }} disabled={carregando} onClick={buscar}>
        {carregando ? "Buscando..." : "Ver o período"}
      </button>
      {erro && <div style={{ marginTop: 12 }}><ErrorState mensagem={erro} onTentar={buscar} /></div>}
      {dados && (
        <div style={{ marginTop: 16 }}>
          <Card destaque>
            <p class="font-mono" style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>{formatBRL(dados.receita)}</p>
            <p style={{ margin: "4px 0 0" }}>{dados.concluidas} concluídas · {dados.canceladas} canceladas</p>
            <p style={{ margin: "4px 0 0", color: "#0D4F2F" }}>Taxa de cancelamento: {dados.taxa_cancelamento}%</p>
          </Card>
          <h2 style={{ fontSize: 18 }}>Por profissional</h2>
          {dados.por_profissional.map((linha) => (
            <Card key={linha.profissional}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span>{linha.profissional}</span>
                <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(linha.receita)}</span>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{linha.concluidas} concluídas</p>
            </Card>
          ))}
          <h2 style={{ fontSize: 18 }}>Por tipo de consulta</h2>
          {dados.por_tipo.map((linha) => (
            <Card key={linha.tipo}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span>{linha.tipo}</span>
                <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(linha.receita)}</span>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{linha.concluidas} concluídas</p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
