import type { ComponentChildren } from "preact";

/** Lista de itens do painel. */
export function DataList(props: { children: ComponentChildren; rotulo: string }) {
  return (
    <div role="list" aria-label={props.rotulo}>
      {props.children}
    </div>
  );
}

export function DataListItem(props: { children: ComponentChildren }) {
  return <div role="listitem">{props.children}</div>;
}
