import { corStatus, textoStatus } from "../../lib/apresentacao";

export function StatusPill(props: { status: string }) {
  const cor = corStatus(props.status);
  return (
    <span class="pill" style={{ background: cor.bg, color: cor.color }}>
      {textoStatus(props.status)}
    </span>
  );
}
