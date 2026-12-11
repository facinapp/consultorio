/** Módulos do consultório. Cada um tem nome próprio no menu. */
export const MODULOS = [
  { id: "hoje", label: "Hoje" },
  { id: "agenda", label: "Agenda" },
  { id: "pacientes", label: "Pacientes" },
  { id: "profissionais", label: "Profissionais" },
  { id: "tipos", label: "Tipos" },
  { id: "caixa", label: "Caixa" },
  { id: "relatorios", label: "Relatórios" },
  { id: "lembretes", label: "Lembretes" },
  { id: "retorno", label: "Retorno" },
  { id: "mensagens", label: "Mensagens" },
  { id: "ajustes", label: "Ajustes" },
] as const;

export type Modulo = (typeof MODULOS)[number]["id"];
