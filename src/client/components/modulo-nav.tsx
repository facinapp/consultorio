import { MODULOS, type Modulo } from "../modulos";

/** Menu com todos os módulos do consultório, cada um com o próprio nome. */
export function ModuloNav(props: { atual: Modulo; onChange: (modulo: Modulo) => void }) {
  return (
    <div class="nav-wrap">
      <nav class="nav" aria-label="Módulos do consultório">
        {MODULOS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={props.atual === item.id ? "page" : undefined}
            onClick={() => props.onChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
