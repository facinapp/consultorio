/**
 * Plano do consultório e contagem de consultas concluídas no mês.
 *
 * A métrica sobe só quando a consulta fecha no caixa (status concluido),
 * uma vez por agendamento. Agendar, cancelar ou cadastrar paciente não conta.
 * Mês em America/Sao_Paulo. Plano pago não tem teto.
 *
 * Ao bater o teto do grátis abre carência de 72h: tudo segue, com aviso.
 * Depois da carência, só a marcação de consulta nova pausa. Caixa, agenda
 * já marcada, conclusão e leitura continuam.
 */
import { get, run } from "../db.ts";
import { PLG, limiteAviso, reaisDeCentavos } from "./plg-config.ts";

export type PlanoCodigo = "gratis" | "pago";
export type EstadoPlano = "ok" | "aviso" | "carencia" | "pausado" | "pago";

export interface PlanoVista {
  plano: PlanoCodigo;
  estado: EstadoPlano;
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

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  carencia_ate TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  profissionais_extras INTEGER NOT NULL DEFAULT 0,
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  consultas_concluidas INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, mes)
);
CREATE TABLE IF NOT EXISTS uso_eventos (
  tenant_id TEXT NOT NULL,
  agendamento_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, agendamento_id)
);
`;

/** Separa o DDL em comandos. O exec nativo do D1 percorre o script linha a
 * linha e lança se o CREATE ocupa mais de uma linha. prepare/run recebe
 * o comando inteiro. */
function comandosSql(sql: string): string[] {
  return sql.split(";").map((parte) => parte.trim()).filter(Boolean);
}

export async function ensurePlgSchema(): Promise<void> {
  for (const comando of comandosSql(SCHEMA)) {
    try {
      await run(comando);
    } catch {
      // Nunca derruba a requisição. Em produção as tabelas já existem;
      // num banco novo o CREATE IF NOT EXISTS segue no pedido seguinte.
    }
  }
}

/** YYYY-MM no fuso de São Paulo. */
export function mesSaoPaulo(agora = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(agora);
  const ano = parts.find((p) => p.type === "year")?.value ?? "0000";
  const mes = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${ano}-${mes}`;
}

export function labelSaoPaulo(iso: string): string {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  const texto = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(data);
  return texto.replace(",", " às").replace("  ", " ");
}

interface PlanoRow {
  plano: string;
  ativado_em: string;
  origem: string;
  carencia_ate: string;
  carencia_mes: string;
  profissionais_extras: number;
  usuarios_extras: number;
}

async function lerPlano(tenant: string): Promise<PlanoRow> {
  const row = await get<PlanoRow>(
    `SELECT plano, ativado_em, origem, carencia_ate, carencia_mes, profissionais_extras, usuarios_extras
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  ).catch(() => null);
  return row ?? {
    plano: "gratis",
    ativado_em: "",
    origem: "manual",
    carencia_ate: "",
    carencia_mes: "",
    profissionais_extras: 0,
    usuarios_extras: 0,
  };
}

async function lerContagem(tenant: string, mes: string): Promise<number> {
  const row = await get<{ consultas_concluidas: number }>(
    "SELECT consultas_concluidas FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  ).catch(() => null);
  return row?.consultas_concluidas ?? 0;
}

function pago(plano: PlanoRow): boolean {
  return plano.plano === "pago";
}

async function abrirCarencia(tenant: string, mes: string, agora: Date): Promise<void> {
  const ate = new Date(agora.getTime() + PLG.carenciaHoras * 60 * 60 * 1000).toISOString();
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, origem, carencia_ate, carencia_mes, updated_at)
     VALUES (?, 'gratis', 'manual', ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       carencia_ate = excluded.carencia_ate,
       carencia_mes = excluded.carencia_mes,
       updated_at = datetime('now')`,
    [tenant, ate, mes],
  );
}

function mensagemDe(estado: EstadoPlano, count: number, teto: number, carenciaLabel: string): string {
  if (estado === "pago") {
    return `Plano pago. ${count} consultas concluídas neste mês, sem limite.`;
  }
  if (estado === "aviso") {
    return `Você está perto do limite do mês: ${count} de ${teto} consultas concluídas. O plano pago é uma proposta, ainda sem cobrança.`;
  }
  if (estado === "carencia") {
    return `O mês chegou a ${teto} consultas concluídas. Até ${carenciaLabel} tudo continua funcionando. Depois disso, novas marcações pausam. As consultas já marcadas seguem.`;
  }
  if (estado === "pausado") {
    return "Novas consultas estão pausadas neste mês. A agenda que já existe, o caixa, a conclusão e o histórico continuam abertos.";
  }
  return `${count} de ${teto} consultas concluídas neste mês.`;
}

export async function vistaPlano(tenant: string, agora = new Date()): Promise<PlanoVista> {
  await ensurePlgSchema();
  const plano = await lerPlano(tenant);
  const mes = mesSaoPaulo(agora);
  const count = await lerContagem(tenant, mes);
  const teto = PLG.tetoConsultasMesGratis;
  const ehPago = pago(plano);
  let estado: EstadoPlano = "ok";
  if (ehPago) estado = "pago";
  else if (count >= teto && plano.carencia_mes === mes && plano.carencia_ate && new Date(plano.carencia_ate).getTime() <= agora.getTime()) {
    estado = "pausado";
  } else if (count >= teto) estado = "carencia";
  else if (count >= limiteAviso()) estado = "aviso";
  const recursosPagos = ehPago;
  const carenciaLabel = labelSaoPaulo(plano.carencia_mes === mes ? plano.carencia_ate : "");
  return {
    plano: ehPago ? "pago" : "gratis",
    estado,
    mes,
    consultas_concluidas: count,
    teto,
    ilimitado: ehPago,
    carencia_ate: plano.carencia_mes === mes ? plano.carencia_ate : "",
    carencia_label: carenciaLabel,
    mostrar_marca: !ehPago,
    marca: PLG.marca,
    profissionais_extras: plano.profissionais_extras ?? 0,
    usuarios_extras: plano.usuarios_extras ?? 0,
    proposta: {
      plano_mensal: reaisDeCentavos(PLG.propostaCentavos.planoMensal),
      plano_anual_por_mes: reaisDeCentavos(PLG.propostaCentavos.planoAnualPorMes),
      profissional_extra: reaisDeCentavos(PLG.propostaCentavos.profissionalExtra),
      usuario_extra: reaisDeCentavos(PLG.propostaCentavos.usuarioExtra),
      nota: "Proposta. Ainda não é cobrança. A ativação é manual.",
    },
    recursos: {
      relatorios: recursosPagos,
      caixa_periodo: recursosPagos,
      hora_de_voltar: recursosPagos,
      sem_marca: recursosPagos,
    },
    mensagem: mensagemDe(estado, count, teto, carenciaLabel || "o fim da carência"),
  };
}

/**
 * Conta a consulta concluída uma única vez. Não conta criação nem cancelamento.
 * Devolve a vista depois do incremento.
 */
export async function registrarConsultaConcluida(
  tenant: string,
  agendamentoId: number,
  agora = new Date(),
): Promise<PlanoVista> {
  await ensurePlgSchema();
  if (!Number.isInteger(agendamentoId) || agendamentoId <= 0) return vistaPlano(tenant, agora);
  const mes = mesSaoPaulo(agora);
  const inserted = await run(
    "INSERT OR IGNORE INTO uso_eventos (tenant_id, agendamento_id, mes) VALUES (?, ?, ?)",
    [tenant, agendamentoId, mes],
  );
  if ((inserted.changes ?? 0) > 0) {
    await run(
      `INSERT INTO uso_mensal (tenant_id, mes, consultas_concluidas, updated_at)
       VALUES (?, ?, 1, datetime('now'))
       ON CONFLICT(tenant_id, mes) DO UPDATE SET
         consultas_concluidas = consultas_concluidas + 1,
         updated_at = datetime('now')`,
      [tenant, mes],
    );
    const plano = await lerPlano(tenant);
    const count = await lerContagem(tenant, mes);
    if (!pago(plano) && count >= PLG.tetoConsultasMesGratis && plano.carencia_mes !== mes) {
      await abrirCarencia(tenant, mes, agora);
    }
  }
  return vistaPlano(tenant, agora);
}

export async function podeMarcarConsulta(
  tenant: string,
  agora = new Date(),
): Promise<{ ok: boolean; error?: string; vista: PlanoVista }> {
  const vista = await vistaPlano(tenant, agora);
  if (vista.estado !== "pausado") return { ok: true, vista };
  return {
    ok: false,
    vista,
    error: "Novas consultas estão pausadas neste mês. As que já estão na agenda seguem normalmente.",
  };
}

export async function recursoPagoLiberado(tenant: string, recurso: keyof PlanoVista["recursos"]): Promise<boolean> {
  const vista = await vistaPlano(tenant);
  return vista.recursos[recurso];
}

export async function definirPlanoManual(
  tenant: string,
  input: { plano: string; profissionais_extras?: number; usuarios_extras?: number },
  agora = new Date(),
): Promise<{ ok: boolean; error?: string; vista?: PlanoVista }> {
  await ensurePlgSchema();
  if (input.plano !== "gratis" && input.plano !== "pago") {
    return { ok: false, error: "Plano inválido. Use grátis ou pago." };
  }
  const atual = await lerPlano(tenant);
  const extrasProf = input.profissionais_extras === undefined
    ? atual.profissionais_extras
    : Math.max(0, Math.floor(Number(input.profissionais_extras)));
  const extrasUser = input.usuarios_extras === undefined
    ? atual.usuarios_extras
    : Math.max(0, Math.floor(Number(input.usuarios_extras)));
  if (!Number.isFinite(extrasProf) || !Number.isFinite(extrasUser)) {
    return { ok: false, error: "Informe os extras com um número." };
  }
  const ativado = input.plano === "pago" ? (atual.ativado_em || agora.toISOString()) : atual.ativado_em;
  await run(
    `INSERT INTO tenant_plano (
       tenant_id, plano, ativado_em, origem, carencia_ate, carencia_mes,
       profissionais_extras, usuarios_extras, updated_at
     ) VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       plano = excluded.plano,
       ativado_em = excluded.ativado_em,
       origem = 'manual',
       profissionais_extras = excluded.profissionais_extras,
       usuarios_extras = excluded.usuarios_extras,
       updated_at = datetime('now')`,
    [tenant, input.plano, ativado, atual.carencia_ate, atual.carencia_mes, extrasProf, extrasUser],
  );
  return { ok: true, vista: await vistaPlano(tenant, agora) };
}
