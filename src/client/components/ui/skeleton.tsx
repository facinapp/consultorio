/** Esqueleto de carregamento. */
export function Skeleton(props: { linhas?: number }) {
  const n = props.linhas ?? 3;
  return (
    <div aria-busy="true" aria-live="polite">
      <p class="sr-only" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>Carregando</p>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} class="skeleton" style={{ height: i === 0 ? 28 : 76, marginBottom: 12 }} />
      ))}
    </div>
  );
}
