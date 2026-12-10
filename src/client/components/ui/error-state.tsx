/** Erro em português, com tentar de novo. */
export function ErrorState(props: { mensagem: string; onTentar: () => void }) {
  return (
    <div class="card" style={{ background: "#FBE6E4", borderColor: "#C8524B" }}>
      <p style={{ margin: 0, color: "#8B1D1D", fontWeight: 600, lineHeight: 1.45 }}>{props.mensagem}</p>
      <button class="btn-secondary" style={{ marginTop: 12 }} onClick={props.onTentar}>
        Tentar de novo
      </button>
    </div>
  );
}
