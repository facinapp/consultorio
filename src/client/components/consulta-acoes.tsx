import { useState } from "preact/hooks";
import { api, textoErro, type Agendamento } from "../api";
import { formatBRL } from "../lib/apresentacao";
import { StatusPill } from "./ui/status-pill";

/** Ações de uma consulta: confirmar, concluir, cancelar, sinal. */
export function ConsultaAcoes(props: { consulta: Agendamento; onMudou: () => void }) {
  const b = props.consulta;
  const [forma, setForma] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  async function mudar(status: string) {
    setErro("");
    if (status === "concluido" && !forma) {
      setErro("Escolha a forma de pagamento para concluir.");
      return;
    }
    setOcupado(true);
    try {
      const body: Record<string, unknown> = { status };
      if (status === "concluido") body.forma_pagamento = forma;
      await api("PATCH", `/api/owner/agendamentos/${b.id}/status`, body);
      props.onMudou();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setOcupado(false);
    }
  }

  async function confirmarSinal() {
    setErro("");
    setOcupado(true);
    try {
      await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
      props.onMudou();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
        <p style={{ margin: 0, fontWeight: 650, fontSize: 16 }}>{b.paciente_name || "Paciente"}</p>
        <StatusPill status={b.status} />
      </div>
      <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
        {b.tipo_name || "Consulta"}{b.profissional_name ? ` com ${b.profissional_name}` : ""}
      </p>
      <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
        {b.start_time} às {b.end_time} · {formatBRL(b.total)}
      </p>
      <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>Código {b.identifier}</p>
      {b.sinal_status === "pendente" && (
        <p style={{ margin: "10px 0 0", color: "#78440A", background: "#FBF0D9", borderRadius: 8, padding: "10px 12px", fontSize: 14 }}>
          Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
          <button
            type="button"
            disabled={ocupado}
            style={{ background: "none", border: "none", color: "#78440A", fontWeight: 700, marginLeft: 8, cursor: "pointer", minHeight: 48, fontFamily: "inherit" }}
            onClick={confirmarSinal}
          >
            Confirmar recebimento
          </button>
        </p>
      )}
      {erro && <p style={{ color: "#8B1D1D", margin: "10px 0 0", fontSize: 14 }}>{erro}</p>}
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        {b.status === "agendado" && (
          <button class="btn-secondary" style={{ height: 48, flex: 1 }} disabled={ocupado} onClick={() => mudar("confirmado")}>
            Confirmar
          </button>
        )}
        {b.status === "confirmado" && (
          <>
            <select
              class="field"
              style={{ height: 48, flex: 1 }}
              aria-label="Forma de pagamento"
              value={forma}
              onChange={(e) => setForma((e.target as HTMLSelectElement).value)}
            >
              <option value="">Pagamento</option>
              <option value="pix">Pix</option>
              <option value="dinheiro">Dinheiro</option>
              <option value="cartao">Cartão</option>
            </select>
            <button class="btn-primary" style={{ height: 48, flex: 1 }} disabled={ocupado} onClick={() => mudar("concluido")}>
              Concluir
            </button>
          </>
        )}
        {(b.status === "agendado" || b.status === "confirmado" || b.status === "lista_espera") && (
          <button class="btn-secondary" style={{ height: 48, flex: 1 }} disabled={ocupado} onClick={() => mudar("cancelado")}>
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}
