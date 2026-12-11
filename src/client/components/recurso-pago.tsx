import type { PlanoVista } from "./plano-types";
import { ScreenHeader } from "./ui/screen";

/** Recurso do plano pago, sem prometer cobrança. */
export function RecursoPago(props: {
  titulo: string;
  texto: string;
  plano: PlanoVista | null;
  onVerPlano: () => void;
}) {
  const preco = props.plano?.proposta.plano_mensal ?? "";
  return (
    <div>
      <ScreenHeader titulo={props.titulo} subtitulo="Faz parte do plano pago." />
      <div class="card" style={{ background: "#E3F1EA", border: "none" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{props.texto}</p>
        <p style={{ margin: "8px 0 0", color: "#4A4640", lineHeight: 1.5 }}>
          {preco
            ? `Proposta de ${preco} por mês, ou ${props.plano?.proposta.plano_anual_por_mes} por mês no anual. Ainda não é cobrança. A ativação é manual.`
            : "O valor ainda é uma proposta. A ativação é manual."}
        </p>
        <p style={{ margin: "8px 0 0", color: "#4A4640", lineHeight: 1.5 }}>
          O grátis inclui o dono e uma pessoa na recepção. Profissional extra: {props.plano?.proposta.profissional_extra ?? ""} por mês. Usuário extra, a partir do segundo: {props.plano?.proposta.usuario_extra ?? ""} por mês.
        </p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={props.onVerPlano}>
          Ver o plano
        </button>
      </div>
    </div>
  );
}
