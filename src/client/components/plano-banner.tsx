import type { PlanoVista } from "./plano-types";

/** Uso do mês, teto e estado do plano, na linguagem do consultório. */
export function PlanoBanner(props: { plano: PlanoVista | null; onAbrir: () => void }) {
  const plano = props.plano;
  if (!plano) return null;
  const fundo = plano.estado === "pausado"
    ? { background: "#FBE6E4", border: "1px solid #C8524B", color: "#8B1D1D" }
    : plano.estado === "carencia" || plano.estado === "aviso"
      ? { background: "#FBF0D9", border: "1px solid #D6A146", color: "#78440A" }
      : { background: "#E3F1EA", border: "1px solid #D4CEC2", color: "#0D4F2F" };
  const titulo = plano.ilimitado
    ? `${plano.consultas_concluidas} consultas concluídas neste mês`
    : `${plano.consultas_concluidas} de ${plano.teto} consultas concluídas neste mês`;
  return (
    <button
      type="button"
      onClick={props.onAbrir}
      style={{
        ...fundo,
        width: "100%",
        textAlign: "left",
        borderRadius: 12,
        padding: "12px 14px",
        marginBottom: 16,
        cursor: "pointer",
        fontFamily: "inherit",
        minHeight: 48,
      }}
    >
      <p style={{ margin: 0, fontWeight: 700 }}>{titulo}</p>
      <p style={{ margin: "4px 0 0", fontSize: 14, lineHeight: 1.4 }}>{plano.mensagem}</p>
    </button>
  );
}
