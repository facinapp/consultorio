/**
 * Um único lugar para teto e preços do consultório.
 * Preços são PROPOSTA até a decisão do Tales. Não são cobrança.
 *
 * O radar de mercado pede teto entre 25 e 30 consultas concluídas.
 * O valor abaixo é o que vale hoje e troca em uma linha.
 */
export const PLG = {
  tetoConsultasMesGratis: 30,
  /** Aviso no painel a partir desta fração do teto. A carência só abre no teto. */
  avisoAPartirDe: 0.8,
  carenciaHoras: 72,
  marca: "Consulta marcada pelo facin.app",
  /** Centavos, para não depender de ponto flutuante. */
  propostaCentavos: {
    planoMensal: 5990,
    planoAnualPorMes: 4990,
    profissionalExtra: 2990,
    usuarioExtra: 990,
  },
} as const;

export function reaisDeCentavos(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function limiteAviso(): number {
  return Math.ceil(PLG.tetoConsultasMesGratis * PLG.avisoAPartirDe);
}
