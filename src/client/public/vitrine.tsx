/** Página pública de um consultório: /p/<slug>. */
import { PaginaPublica } from "./pagina";

export function Vitrine() {
  const slug = window.location.pathname.split("/p/")[1]?.split("/")[0] ?? "";
  return <PaginaPublica tenant={slug} />;
}
