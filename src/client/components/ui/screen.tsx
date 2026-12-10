/** Cabeçalho de uma tela do painel. */
export function ScreenHeader(props: {
  titulo: string;
  subtitulo?: string;
  voltar?: () => void;
  acao?: string;
  onAcao?: () => void;
}) {
  return (
    <header style={{ margin: "4px 0 16px" }}>
      {props.voltar && (
        <button
          class="tap"
          style={{
            background: "none", border: "none", color: "#12663D", fontWeight: 700,
            padding: "4px 0 8px", cursor: "pointer", fontFamily: "inherit", fontSize: 15,
          }}
          onClick={props.voltar}
        >
          Voltar
        </button>
      )}
      <h1 style={{ fontSize: 26, margin: 0, letterSpacing: "-0.02em", lineHeight: 1.15 }}>{props.titulo}</h1>
      {props.subtitulo && (
        <p style={{ margin: "6px 0 0", color: "#57534C", fontSize: 15, lineHeight: 1.45 }}>{props.subtitulo}</p>
      )}
      {props.acao && props.onAcao && (
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={props.onAcao}>
          {props.acao}
        </button>
      )}
    </header>
  );
}
