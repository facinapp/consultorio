/**
 * Criação de agendamento — a regra de negócio central do consultório.
 *
 * Valida: nome, telefone com DDD, aula, profissional, data e hora e, na
 * agenda pública, o termo de consentimento marcado PELO PACIENTE. Resolve o
 * paciente pelo telefone (cria quando não existe). Verifica capacidade da
 * consulta: turma cheia -> lista de espera. O valor é o preço da consulta.
 * Sinal via Pix conforme as configurações, na chave Pix do próprio
 * consultório (sem chave, o agendamento segue com sinal_status=isento).
 * FACIN_PIX_* do Worker só vale para o tenant piloto.
 *
 * Consentimento (LGPD art. 11): o aceite fica gravado com data/hora e a
 * versão do termo no agendamento, e no paciente só quando ele nasceu deste
 * agendamento (um anônimo com o telefone de outra pessoa não consente por
 * ela). Agendamento feito pelo painel NUNCA grava o aceite: o consultório
 * não consente pelo paciente.
 */
import { get, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, pixDaLoja, nomeDaLoja, type Settings } from "./settings.ts";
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
  /** O paciente marcou o termo agora (agenda pública). O painel passa false. */
  termoAceito: boolean;
  origem?: string;
  /** Chamado depois de toda a validação e antes de gravar qualquer coisa
   * (a agenda pública conta o limite aqui). Texto = bloqueado (429). */
  antesDeGravar?: () => Promise<string | null>;
}

/** Versão do termo de consentimento mostrado na agenda pública. */
export const TERMO_VERSAO = "2026-12";

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  /** `antesDeGravar` barrou (limite): a rota responde 429. */
  bloqueado?: boolean;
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
  const doPainel = input.origem === "painel";
  if (!doPainel && !input.termoAceito) return { ok: false, error: "É preciso aceitar o termo de consentimento." };
  // O consentimento é do paciente: o painel nunca grava aceite por ele.
  const aceitou = !doPainel && input.termoAceito === true;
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

  if (input.antesDeGravar) {
    const bloqueio = await input.antesDeGravar();
    if (bloqueio) return { ok: false, error: bloqueio, bloqueado: true };
  }

  let paciente = await get<{ id: number; name: string }>(
    "SELECT id, name FROM pacientes WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  const pacienteNovo = !paciente;
  if (!paciente) {
    const res = await run(
      "INSERT INTO pacientes (tenant_id, name, email, phone) VALUES (?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone],
    );
    paciente = { id: Number(res.lastInsertRowid), name: nome };
  } else if (paciente.name !== nome && doPainel) {
    // Só o dono corrige o nome de um paciente já cadastrado. Pela agenda
    // pública, quem digita o telefone de outra pessoa não troca o nome dela.
    await run("UPDATE pacientes SET name = ? WHERE id = ? AND tenant_id = ?", [nome, paciente.id, tenant]);
  }
  // No cadastro do paciente, o aceite só entra quando é ele quem acabou de
  // ser criado por este agendamento. Quem digita o telefone de um paciente
  // já cadastrado não consente em nome dele: o aceite fica só no agendamento.
  if (aceitou && pacienteNovo) {
    await run(
      "UPDATE pacientes SET consentimento_em = datetime('now'), consentimento_versao = ? WHERE id = ? AND tenant_id = ?",
      [TERMO_VERSAO, paciente.id, tenant],
    );
  }


  const total = aula.price;

  const sinalValor = total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
  const pix = sinalValor > 0 ? pixDaLoja(settings, tenant, env, nomeDaLoja(tenant, settings, env)) : null;
  let sinalPix = "";
  let pixPayload = "";
  if (pix) {
    pixPayload = buildPixPayload({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  // Vaga ou lista de espera decidida na própria instrução que grava: dois
  // pedidos ao mesmo tempo para a última vaga não entram os dois como
  // "agendado" (antes, contar e gravar eram dois passos).
  const gravado = await get<{ id: number; status: string }>(
    `INSERT INTO agendamentos (tenant_id, identifier, paciente_id, tipo_id, profissional_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, termo_aceito_em, termo_versao, total, sinal_valor, sinal_status, sinal_pix)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?,
       CASE WHEN (SELECT COUNT(*) FROM agendamentos WHERE tenant_id = ? AND tipo_id = ? AND profissional_id = ? AND scheduled_date = ? AND start_time = ?
                  AND status IN ('agendado', 'confirmado', 'concluido')) >= ? THEN 'lista_espera' ELSE 'agendado' END,
       ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE '' END, ?, ?, ?, ?, ?)
     RETURNING id, status`,
    [tenant, identifier, paciente.id, aula.id, profissional.id, input.data, input.hora, fimHora,
     tenant, aula.id, profissional.id, input.data, input.hora, aula.capacidade,
     input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(),
     aceitou ? 1 : 0, aceitou ? 1 : 0, aceitou ? TERMO_VERSAO : "", total,
     sinalValor, sinalStatus, sinalPix],
  );
  if (!gravado) return { ok: false, error: "Não consegui gravar o agendamento — tente de novo." };
  const bookingId = Number(gravado.id);
  const listaEspera = gravado.status === "lista_espera";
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
