import type { ComponentChildren } from "preact";

/** Cartão do painel. Fundo elevado, nunca branco clínico. */
export function Card(props: {
  children: ComponentChildren;
  onClick?: () => void;
  destaque?: boolean;
}) {
  const estilo = {
    display: "block",
    width: "100%",
    textAlign: "left" as const,
    marginBottom: 12,
    cursor: props.onClick ? "pointer" : undefined,
    background: props.destaque ? "#E3F1EA" : undefined,
    border: props.destaque ? "none" : undefined,
  };
  if (props.onClick) {
    return (
      <div
        class="card tap"
        role="button"
        tabIndex={0}
        style={estilo}
        onClick={props.onClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            props.onClick?.();
          }
        }}
      >
        {props.children}
      </div>
    );
  }
  return (
    <div class="card" style={estilo}>
      {props.children}
    </div>
  );
}
