/**
 * Criação de agendamento — a regra de negócio central do consultório.
 *
 * Valida: nome, telefone com DDD, aula, profissional, data e hora, termo de
 * responsabilidade aceito. Resolve o paciente pelo telefone (cria quando não
 * existe). Verifica capacidade da consulta: turma cheia -> lista de espera.
 * Resolve o pagamento da consulta, nesta ordem: crédito de pacote válido ->
 * assinatura ativa com aulas no mês -> avulso (preço da consulta). Sinal via
 * Pix conforme as configurações (sem FACIN_PIX_CHAVE, o agendamento segue
 * com sinal_status=isento).
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, type Settings } from "./settings.ts";
import { vagasOcupadas } from "./bookings.ts";
import { calcularSinal, mesDe } from "./retencao.ts";
import { buildPixPayload } from "./pix.ts";

export interface CreateBookingInput {
  tenant: string;
  nome: string;
  telefone: string;
  email?: string;
  aulaId: number;
  profissionalId: number;
  data: string;
  hora: string;
  observacoes?: string;
  termoAceito: boolean;
  origem?: string;
}

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  bookingId?: number;
  identifier?: string;
  pacienteId?: number;
  listaEspera?: boolean;
  creditoOrigem?: string;
  total?: number;
  sinalValor?: number;
  sinalPix?: string;
  pixPayload?: string;
}

interface AulaRow {
  id: number;
  name: string;
  duration: number;
  price: number;
  capacidade: number;
}

interface ProfissionalRow {
  id: number;
  name: string;
  comissao_percent: number;
}

export function isPastDateTime(dateISO: string, timeHHMM: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = timeHHMM.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  return slot.getTime() < now.getTime();
}

/** Quantas consultas o paciente já usou da assinatura neste mês. */
async function assinaturaUsoNoMes(tenant: string, pacienteId: number, mes: string): Promise<number> {
  const row = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND paciente_id = ? AND credito_origem = 'assinatura'
       AND status IN ('agendado', 'confirmado', 'concluido') AND substr(scheduled_date, 1, 7) = ?`,
    [tenant, pacienteId, mes],
  );
  return row?.count ?? 0;
}

/** Pacote válido do paciente com créditos (o mais antigo primeiro). */
async function pacoteComCredito(tenant: string, pacienteId: number, hojeISO: string): Promise<{ id: number; creditos_restantes: number } | null> {
  const rows = await query<{ id: number; creditos_restantes: number }>(
    `SELECT id, creditos_restantes FROM pacotes_pacientes
     WHERE tenant_id = ? AND paciente_id = ? AND creditos_restantes > 0 AND valido_ate >= ?
     ORDER BY comprado_em ASC, id ASC LIMIT 1`,
    [tenant, pacienteId, hojeISO],
  );
  return rows[0] ?? null;
}

/** Assinatura ativa do paciente com aulas restantes no mês. */
async function assinaturaComAulas(tenant: string, pacienteId: number, mes: string): Promise<{ id: number; aulas_mes: number } | null> {
  const rows = await query<{ id: number; aulas_mes: number }>(
    `SELECT id, aulas_mes FROM assinaturas
     WHERE tenant_id = ? AND paciente_id = ? AND ativa = 1 ORDER BY inicio DESC LIMIT 1`,
    [tenant, pacienteId],
  );
  const assinatura = rows[0];
  if (!assinatura) return null;
  if (assinatura.aulas_mes === 0) return assinatura;
  const usados = await assinaturaUsoNoMes(tenant, pacienteId, mes);
  return usados < assinatura.aulas_mes ? assinatura : null;
}

export async function createBooking(
  input: CreateBookingInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateBookingResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (!input.termoAceito) return { ok: false, error: "É preciso aceitar o termo de consentimento." };
  if (!Number.isInteger(input.aulaId) || input.aulaId <= 0) return { ok: false, error: "Escolha o tipo de consulta." };
  if (!Number.isInteger(input.profissionalId) || input.profissionalId <= 0) return { ok: false, error: "Escolha o profissional." };
  if (!isValidDateBR(input.data)) return { ok: false, error: "Data inválida." };
  if (!isValidTimeBR(input.hora)) return { ok: false, error: "Hora inválida." };

  const aula = await get<AulaRow>(
    "SELECT id, name, duration, price, capacidade FROM tipos_consulta WHERE id = ? AND tenant_id = ?",
    [input.aulaId, tenant],
  );
  if (!aula) return { ok: false, error: "Tipo de consulta não encontrado." };
  const profissional = await get<ProfissionalRow>(
    "SELECT id, name, comissao_percent FROM profissionais WHERE id = ? AND tenant_id = ?",
    [input.profissionalId, tenant],
  );
  if (!profissional) return { ok: false, error: "Profissional não encontrado." };

  const settings: Settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.data);
  if (!dia) return { ok: false, error: "O consultório não abre neste dia." };
  if (input.hora < dia.inicio || input.hora >= dia.fim) {
    return { ok: false, error: `Horário fora do funcionamento (${dia.inicio} às ${dia.fim}).` };
  }
  const fimHora = minutesToTime(
    Number(input.hora.slice(0, 2)) * 60 + Number(input.hora.slice(3, 5)) + aula.duration,
  );
  if (fimHora > dia.fim) return { ok: false, error: "A consulta termina depois do fechamento." };
  if (await isFolga(tenant, profissional.id, input.data)) {
    return { ok: false, error: "O profissional não atende neste dia." };
  }
  if (isPastDateTime(input.data, input.hora, now)) {
    return { ok: false, error: "Escolha um horário no futuro." };
  }
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const [y, m, d] = input.data.split("-").map(Number);
  const [hh, mm] = input.hora.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (slot.getTime() - now.getTime() < antecedenciaMs) {
    return { ok: false, error: `Agende com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` };
  }

  let paciente = await get<{ id: number; name: string; assinante: number }>(
    "SELECT id, name, assinante FROM pacientes WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!paciente) {
    const res = await run(
      "INSERT INTO pacientes (tenant_id, name, email, phone) VALUES (?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone],
    );
    paciente = { id: Number(res.lastInsertRowid), name: nome, assinante: 0 };
  } else if (paciente.name !== nome) {
    await run("UPDATE pacientes SET name = ? WHERE id = ? AND tenant_id = ?", [nome, paciente.id, tenant]);
  }

  const ocupadas = await vagasOcupadas(tenant, aula.id, profissional.id, input.data, input.hora);
  const listaEspera = ocupadas >= aula.capacidade;

  const hojeISO = now.toISOString().slice(0, 10);
  const mes = mesDe(input.data);
  let creditoOrigem = "avulso";
  let total = aula.price;
  let pacoteUsado: { id: number; creditos_restantes: number } | null = null;
  if (!listaEspera) {
    pacoteUsado = await pacoteComCredito(tenant, paciente.id, hojeISO);
    if (pacoteUsado) {
      creditoOrigem = "pacote";
      total = 0;
    } else {
      const assinatura = await assinaturaComAulas(tenant, paciente.id, mes);
      if (assinatura) {
        creditoOrigem = "assinatura";
        total = 0;
      }
    }
  }

  const sinalValor = total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
  const pixChave = typeof env.FACIN_PIX_CHAVE === "string" ? env.FACIN_PIX_CHAVE : "";
  const pixNome = typeof env.FACIN_PIX_NOME === "string" ? env.FACIN_PIX_NOME : "";
  const pixCidade = typeof env.FACIN_PIX_CIDADE === "string" ? env.FACIN_PIX_CIDADE : "";
  let sinalPix = "";
  let pixPayload = "";
  if (sinalValor > 0 && pixChave && pixNome && pixCidade) {
    pixPayload = buildPixPayload({ chave: pixChave, nome: pixNome, cidade: pixCidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  const status = listaEspera ? "lista_espera" : "agendado";
  const res = await run(
    `INSERT INTO agendamentos (tenant_id, identifier, paciente_id, tipo_id, profissional_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, credito_origem, sinal_valor, sinal_status, sinal_pix)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    [tenant, identifier, paciente.id, aula.id, profissional.id, input.data, input.hora, fimHora, status,
     input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), total, creditoOrigem,
     sinalValor, sinalStatus, sinalPix],
  );
  const bookingId = Number(res.lastInsertRowid);
  if (pacoteUsado) {
    await run(
      "UPDATE pacotes_pacientes SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ?",
      [pacoteUsado.id, tenant],
    );
  }
  return {
    ok: true,
    bookingId,
    identifier,
    pacienteId: paciente.id,
    listaEspera,
    creditoOrigem,
    total,
    sinalValor,
    sinalPix,
    pixPayload,
  };
}

/** Cancela um agendamento e devolve o crédito (pacote ou assinatura). */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string; credito_origem: string; paciente_id: number; tipo_id: number; profissional_id: number; scheduled_date: string; start_time: string }>(
    "SELECT id, status, credito_origem, paciente_id, tipo_id, profissional_id, scheduled_date, start_time FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado") return false;
  await run(
    "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (booking.credito_origem === "pacote") {
    const pacote = await get<{ id: number }>(
      `SELECT id FROM pacotes_pacientes WHERE tenant_id = ? AND paciente_id = ?
       ORDER BY comprado_em DESC, id DESC LIMIT 1`,
      [tenant, booking.paciente_id],
    );
    if (pacote) {
      await run(
        "UPDATE pacotes_pacientes SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
        [pacote.id, tenant],
      );
    }
  }
  return true;
}
