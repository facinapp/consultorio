/** Ajustes do consultório: nome, horários, lembretes e sinal. */
import { useEffect, useState } from "preact/hooks";
import { api, textoErro } from "../api";
import { DIAS } from "../lib/apresentacao";
import type { PlanoVista } from "./plano-types";
import { ErrorState } from "./ui/error-state";
import { ScreenHeader } from "./ui/screen";
import { Skeleton } from "./ui/skeleton";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  dias_semana?: string[];
}

export function SettingsView(props: { plano?: PlanoVista | null; onPlano?: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setCarregando(true);
    setErro("");
    try {
      setSettings(await api<Settings>("GET", "/api/settings"));
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function salvar() {
    if (!settings) return;
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", "/api/settings", settings);
      setOk("Ajustes salvos.");
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <ScreenHeader
        titulo="Ajustes"
        subtitulo="O nome, o endereço e os horários que a página do consultório mostra."
      />
      {props.plano && <PlanoPainel plano={props.plano} onPlano={props.onPlano} />}
      {carregando && <Skeleton linhas={4} />}
      {!carregando && erro && !settings && <ErrorState mensagem={erro} onTentar={carregar} />}
      {settings && (
        <div>
          {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
          {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

          <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>O consultório</h2>
          <label class="label" htmlFor="cfg-nome">Nome</label>
          <input id="cfg-nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
          <p style={{ margin: "6px 0 0", color: "#57534C", fontSize: 13 }}>Este nome aparece para quem agenda.</p>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cfg-wa">Telefone / WhatsApp</label>
            <input id="cfg-wa" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cfg-end">Endereço</label>
            <input id="cfg-end" class="field" placeholder="Rua, número, bairro" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
          </div>

          <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Horários</h2>
          {DIAS.map((dia, i) => {
            const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "21:00" };
            return (
              <div key={dia} class="card" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: "pointer", minHeight: 48 }}>
                  <input
                    type="checkbox"
                    checked={h.aberto}
                    onChange={(e) => setSettings({
                      ...settings,
                      horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                    })}
                    style={{ width: 20, height: 20, accentColor: "#12663D" }}
                  />
                  <span style={{ fontWeight: 600 }}>{dia}</span>
                </label>
                {h.aberto && (
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      class="field"
                      aria-label={`${dia} abre`}
                      style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                      value={h.inicio}
                      onInput={(e) => setSettings({
                        ...settings,
                        horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                      })}
                    />
                    <span style={{ color: "#57534C" }}>às</span>
                    <input
                      class="field"
                      aria-label={`${dia} fecha`}
                      style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                      value={h.fim}
                      onInput={(e) => setSettings({
                        ...settings,
                        horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                      })}
                    />
                  </span>
                )}
              </div>
            );
          })}

          <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="cfg-ant">Antecedência mínima (min)</label>
              <input id="cfg-ant" class="field" inputMode="numeric" type="number" min={0} value={settings.antecedencia_minima_min} onInput={(e) => setSettings({ ...settings, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="cfg-int">Intervalo entre consultas (min)</label>
              <input id="cfg-int" class="field" inputMode="numeric" type="number" min={15} value={settings.intervalo_min} onInput={(e) => setSettings({ ...settings, intervalo_min: Number((e.target as HTMLInputElement).value) })} />
            </div>
          </div>

          <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Lembretes e retorno</h2>
          <label class="label" htmlFor="cfg-jan">Minutos antes da consulta, separados por vírgula</label>
          <input
            id="cfg-jan"
            class="field"
            placeholder="1440, 120"
            value={settings.lembrete_janelas.join(", ")}
            onInput={(e) => {
              const nums = (e.target as HTMLInputElement).value.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n) && n > 0);
              setSettings({ ...settings, lembrete_janelas: nums });
            }}
          />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cfg-ret">Dias sem visita para entrar em Hora de voltar</label>
            <input id="cfg-ret" class="field" inputMode="numeric" type="number" min={1} value={settings.retorno_dias} onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })} />
          </div>

          <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Sinal via Pix</h2>
          <label class="label" htmlFor="cfg-sinal-tipo">Tipo de sinal</label>
          <select id="cfg-sinal-tipo" class="field" value={settings.sinal_tipo} onChange={(e) => setSettings({ ...settings, sinal_tipo: (e.target as HTMLSelectElement).value })}>
            <option value="nenhum">Sem sinal</option>
            <option value="fixo">Valor fixo (R$)</option>
            <option value="percentual">Percentual do total (%)</option>
          </select>
          {settings.sinal_tipo !== "nenhum" && (
            <div style={{ marginTop: 12 }}>
              <label class="label" htmlFor="cfg-sinal-v">Valor do sinal</label>
              <input id="cfg-sinal-v" class="field" inputMode="decimal" type="number" min={0} step="0.01" value={settings.sinal_valor} onInput={(e) => setSettings({ ...settings, sinal_valor: Number((e.target as HTMLInputElement).value) })} />
            </div>
          )}

          <button class="btn-primary" style={{ marginTop: 24 }} disabled={salvando} onClick={salvar}>
            {salvando ? "Salvando..." : "Salvar ajustes"}
          </button>
        </div>
      )}
    </div>
  );
}

function PlanoPainel(props: { plano: PlanoVista; onPlano?: () => void }) {
  const tlp = useThelinkpays();
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const plano = props.plano;

  async function definir(codigo: "gratis" | "pago") {
    setOcupado(true);
    setErro("");
    setOk("");
    try {
      await api("POST", "/api/owner/plano", { plano: codigo });
      setOk(codigo === "pago" ? "Plano pago ativado manualmente." : "Voltou para o grátis.");
      props.onPlano?.();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div class="card" style={{ marginBottom: 20, background: "#E3F1EA", border: "none" }}>
      <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>
        {plano.plano === "pago" ? "Plano pago" : "Plano grátis"}
      </p>
      <p style={{ margin: "6px 0 0", color: "#4A4640", lineHeight: 1.45 }}>
        {plano.ilimitado
          ? `${plano.consultas_concluidas} consultas concluídas neste mês, sem limite.`
          : `${plano.consultas_concluidas} de ${plano.teto} consultas concluídas neste mês.`}
      </p>
      {!tlp?.ligado && (<>
      <p style={{ margin: "6px 0 0", color: "#4A4640", lineHeight: 1.45 }}>{plano.proposta.nota}</p>
      <p style={{ margin: "6px 0 0", color: "#4A4640", lineHeight: 1.45 }}>
        Proposta do plano: {plano.proposta.plano_mensal} por mês, ou {plano.proposta.plano_anual_por_mes} por mês no anual.
        Profissional extra: {plano.proposta.profissional_extra} por mês.
        Usuário extra, a partir do segundo: {plano.proposta.usuario_extra} por mês.
      </p>
      </>)}
<p style={{ margin: "6px 0 0", color: "#4A4640", lineHeight: 1.45 }}>
        O grátis inclui você e uma pessoa na recepção. Pacientes e o histórico nunca entram nessa conta.
      </p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", fontWeight: 700 }}>{ok}</p>}
      <AssinarThelinkpays estado={tlp} />
      {!tlp?.ligado && (<>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        {plano.plano === "gratis" ? (
          <button class="btn-primary" disabled={ocupado} onClick={() => definir("pago")}>Ativar plano pago</button>
        ) : (
          <button class="btn-secondary" disabled={ocupado} onClick={() => definir("gratis")}>Voltar ao grátis</button>
        )}
      </div>
      </>)}
    </div>
  );
}
