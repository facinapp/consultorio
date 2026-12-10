/** Estado vazio com orientação e, quando cabe, uma ação. */
export function EmptyState(props: {
  titulo: string;
  texto: string;
  acao?: string;
  onAcao?: () => void;
}) {
  return (
    <div class="card" style={{ textAlign: "center", padding: "28px 20px" }}>
      <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{props.titulo}</p>
      <p style={{ margin: "8px 0 0", color: "#4A4640", fontSize: 15, lineHeight: 1.5 }}>{props.texto}</p>
      {props.acao && props.onAcao && (
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={props.onAcao}>
          {props.acao}
        </button>
      )}
    </div>
  );
}
