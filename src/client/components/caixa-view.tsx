import { useEffect, useState } from "preact/hooks";
import { api, textoErro } from "../api";
import { formatBRL, hojeISO, textoPagamento } from "../lib/apresentacao";
import type { Modulo } from "../modulos";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";

interface Caixa {
  total: number;
  por_forma: Record<string, number>;
  comissao_por_profissional: Array<{ profissional_id: number; profissional_name: string; comissao: number; atendimentos: number }>;
  aulas: number;
  sinais: number;
}

/** Caixa do dia: o que entrou e a comissão de cada profissional. */
export function CaixaView(props: { ir: (modulo: Modulo) => void }) {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<Caixa | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setCarregando(true);
    setErro("");
    try {
      setCaixa(await api<Caixa>("GET", `/api/owner/caixa?data=${d}`));
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  const formas = caixa ? Object.entries(caixa.por_forma) : [];

  return (
    <div>
      <ScreenHeader titulo="Caixa" subtitulo="Consultas concluídas no dia, por forma de pagamento." />
      <DateInput
        value={formatDateInput(data)}
        onChange={(v) => {
          const iso = parseDateInput(v);
          if (iso) setData(iso);
        }}
      />
      <div style={{ height: 16 }} />
      {carregando && <Skeleton linhas={3} />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={() => carregar(data)} />}
      {!carregando && !erro && caixa && (
        <>
          <Card destaque>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p style={{ margin: "4px 0 0", color: "#0D4F2F" }}>
              {caixa.aulas} {caixa.aulas === 1 ? "consulta concluída" : "consultas concluídas"}
            </p>
          </Card>
          {caixa.total === 0 && formas.length === 0 ? (
            <EmptyState
              titulo="Nada concluído neste dia"
              texto="Quando uma consulta for concluída na agenda, o valor e a comissão aparecem aqui."
              acao="Abrir a agenda"
              onAcao={() => props.ir("agenda")}
            />
          ) : (
            <>
              <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Por forma de pagamento</h2>
              {formas.map(([forma, valor]) => (
                <Card key={forma}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{textoPagamento(forma)}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
                  </div>
                </Card>
              ))}
              {caixa.sinais > 0 && (
                <Card>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>Sinais confirmados</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(caixa.sinais)}</span>
                  </div>
                </Card>
              )}
              <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Comissão</h2>
              {caixa.comissao_por_profissional.length === 0 ? (
                <p style={{ color: "#57534C" }}>Nenhuma comissão neste dia.</p>
              ) : caixa.comissao_por_profissional.map((c) => (
                <Card key={c.profissional_id}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span>{c.profissional_name} · {c.atendimentos} {c.atendimentos === 1 ? "consulta" : "consultas"}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.comissao)}</span>
                  </div>
                </Card>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
