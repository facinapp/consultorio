/** Textos e formatos da tela. Nada de status cru em inglês. */

export function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function hojeISO(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const STATUS: Record<string, string> = {
  agendado: "Agendado",
  confirmado: "Confirmado",
  concluido: "Concluído",
  cancelado: "Cancelado",
  lista_espera: "Lista de espera",
  pendente: "Pendente",
  enviado: "Enviado",
};

export function textoStatus(status: string): string {
  return STATUS[status] ?? "Situação não informada";
}

const PAGAMENTO: Record<string, string> = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
  "não informado": "Não informado",
};

export function textoPagamento(forma: string): string {
  return PAGAMENTO[forma] ?? "Outra forma";
}

export const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function corStatus(status: string): { bg: string; color: string } {
  switch (status) {
    case "agendado":
    case "pendente":
      return { bg: "#FBF0D9", color: "#78440A" };
    case "confirmado":
    case "concluido":
    case "enviado":
      return { bg: "#E3F1EA", color: "#0D4F2F" };
    case "cancelado":
      return { bg: "#FBE6E4", color: "#8B1D1D" };
    default:
      return { bg: "#E7E2D7", color: "#4A4640" };
  }
}
