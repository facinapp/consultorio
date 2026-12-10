import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Agendamento } from "../api";
import { formatBRL, hojeISO } from "../lib/apresentacao";
import { formatDateInput, parseDateInput, DateInput } from "./date-input";
import type { Modulo } from "../modulos";
import { Card } from "./ui/card";
import { DataList, DataListItem } from "./ui/data-list";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";
import { ConsultaAcoes } from "./consulta-acoes";

interface Resumo {
  total: number;
  receita: number;
  proximos: Agendamento[];
}

/** O dia do consultório: quem vem, quanto entrou, o que fazer agora. */
export function HojeView(props: { ir: (modulo: Modulo) => void }) {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setCarregando(true);
    setErro("");
    try {
      const r = await api<Resumo>("GET", `/api/owner/resumo?data=${d}`);
      setResumo(r);
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  return (
    <div>
      <ScreenHeader
        titulo="Hoje"
        subtitulo="Quem chega, o que falta confirmar e o que já entrou no caixa."
      />
      <DateInput
        value={formatDateInput(data)}
        onChange={(v) => {
          const iso = parseDateInput(v);
          if (iso) setData(iso);
        }}
      />
      <div style={{ height: 16 }} />
      {carregando && <Skeleton linhas={4} />}
      {!carregando && erro && <ErrorState mensagem={erro} onTentar={() => carregar(data)} />}
      {!carregando && !erro && resumo && (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <div style={{ flex: 1 }}>
              <Card>
                <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
                <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>consultas no dia</p>
              </Card>
            </div>
            <div style={{ flex: 1 }}>
              <Card>
                <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
                <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>receita do dia</p>
              </Card>
            </div>
          </div>
          <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Próximas consultas</h2>
          {resumo.proximos.length === 0 ? (
            <EmptyState
              titulo="Nada marcado neste dia"
              texto="Quando houver consulta, ela aparece aqui com horário, profissional e o que falta fazer."
              acao="Abrir a agenda"
              onAcao={() => props.ir("agenda")}
            />
          ) : (
            <DataList rotulo="Consultas do dia">
              {resumo.proximos.map((b) => (
                <DataListItem key={b.id}>
                  <Card>
                    <ConsultaAcoes consulta={b} onMudou={() => carregar(data)} />
                  </Card>
                </DataListItem>
              ))}
            </DataList>
          )}
        </>
      )}
    </div>
  );
}
