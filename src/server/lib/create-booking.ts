/**
 * Criação de agendamento — a regra de negócio central do consultório.
 *
 * Valida: nome, telefone com DDD, aula, profissional, data e hora, termo de
 * responsabilidade aceito. Resolve o paciente pelo telefone (cria quando não
 * existe). Verifica capacidade da consulta: turma cheia -> lista de espera.
 * O valor é o preço da consulta. Sinal via
 * Pix conforme as configurações (sem FACIN_PIX_CHAVE, o agendamento segue
 * com sinal_status=isento).
 */
import { get, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, type Settings } from "./settings.ts";
import { vagasOcupadas } from "./bookings.ts";
import { calcularSinal } from "./retencao.ts";
import { buildPixPayload } from "../core/pix.ts";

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

  let paciente = await get<{ id: number; name: string }>(
    "SELECT id, name FROM pacientes WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!paciente) {
    const res = await run(
      "INSERT INTO pacientes (tenant_id, name, email, phone) VALUES (?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone],
    );
    paciente = { id: Number(res.lastInsertRowid), name: nome };
  } else if (paciente.name !== nome) {
    await run("UPDATE pacientes SET name = ? WHERE id = ? AND tenant_id = ?", [nome, paciente.id, tenant]);
  }

  const ocupadas = await vagasOcupadas(tenant, aula.id, profissional.id, input.data, input.hora);
  const listaEspera = ocupadas >= aula.capacidade;

  const total = aula.price;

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
    `INSERT INTO agendamentos (tenant_id, identifier, paciente_id, tipo_id, profissional_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, sinal_valor, sinal_status, sinal_pix)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    [tenant, identifier, paciente.id, aula.id, profissional.id, input.data, input.hora, fimHora, status,
     input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), total,
     sinalValor, sinalStatus, sinalPix],
  );
  const bookingId = Number(res.lastInsertRowid);
  return {
    ok: true,
    bookingId,
    identifier,
    pacienteId: paciente.id,
    listaEspera,
    total,
    sinalValor,
    sinalPix,
    pixPayload,
  };
}

/** Cancela um agendamento. */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string }>(
    "SELECT id, status FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado") return false;
  await run(
    "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  return true;
}
