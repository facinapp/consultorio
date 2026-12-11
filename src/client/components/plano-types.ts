export interface PlanoVista {
  plano: "gratis" | "pago";
  estado: "ok" | "aviso" | "carencia" | "pausado" | "pago";
  mes: string;
  consultas_concluidas: number;
  teto: number;
  ilimitado: boolean;
  carencia_ate: string;
  carencia_label: string;
  mostrar_marca: boolean;
  marca: string;
  profissionais_extras: number;
  usuarios_extras: number;
  proposta: {
    plano_mensal: string;
    plano_anual_por_mes: string;
    profissional_extra: string;
    usuario_extra: string;
    nota: string;
  };
  recursos: {
    relatorios: boolean;
    caixa_periodo: boolean;
    hora_de_voltar: boolean;
    sem_marca: boolean;
  };
  mensagem: string;
}
