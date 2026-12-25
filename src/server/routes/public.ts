/**
 * Rotas públicas — agendamento de consultas, sem login.
 *
 * Tudo aqui é público por natureza: tipos de consulta, profissionais,
 * horários e o agendamento em si. O tenant vem de `?tenant=` (vitrine) ou do host.
 * Nada aqui toca dado do dono.
 *
 * Dado clínico (observações), telefone, nome e valores do paciente NUNCA
 * saem por aqui. Quem sabe o telefone E o código do agendamento vê só data,
 * hora, tipo de consulta, profissional e status (`agendamentoPublico`); só o
 * telefone não abre nada, e só códigos novos (com o final aleatório) abrem:
 * os antigos `AGD-N` eram sequenciais e adivinháveis. As buscas têm limite
 * por consultório e IP, o agendamento também (contado só depois de o pedido
 * passar na validação), e um consultório que não existe (ou um endereço
 * antigo, já trocado) responde 404 em todas as rotas daqui.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, horarioDoDia, isFolga, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking } from "../lib/create-booking.ts";
import { getBookingByIdentifier, vagasOcupadas, promoverListaEspera, type BookingRow } from "../lib/bookings.ts";
import { codigoPublicoValido } from "../lib/identifiers.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, limparFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR, isValidDateBR, isValidTimeBR, minutesToTime } from "../../shared/format.ts";
import { LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio } from "../core/limite.ts";
import { DEFAULT_TENANT } from "../lib/tenancy.ts";
import { ensureSeeded } from "../seed.ts";
import { podeMarcarConsulta, vistaPlano } from "../lib/plg.ts";

export const publicRoutes = new Hono();

/** O que uma rota aberta pode mostrar de um agendamento: data, hora, tipo
 * de consulta, profissional, status e o código. Nada de observações,
 * telefone, nome ou valores do paciente. */
export function agendamentoPublico(b: BookingRow | null) {
  if (!b) return null;
  return {
    identifier: String(b.identifier ?? ""),
    scheduled_date: String(b.scheduled_date ?? ""),
    start_time: String(b.start_time ?? ""),
    end_time: String(b.end_time ?? ""),
    status: String(b.status ?? ""),
    tipo_name: String(b.tipo_name ?? ""),
    profissional_name: String(b.profissional_name ?? ""),
  };
}

/**
 * IP para as chaves de limite público. IPv6 conta pelo bloco /64: uma casa
 * ou um celular recebe o /64 inteiro, e trocar de endereço dentro dele não
 * pode valer como outra pessoa.
 */
export function ipParaLimite(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [cabeca, cauda = ""] = ip.toLowerCase().split("%")[0].split("::");
  const a = cabeca ? cabeca.split(":") : [];
  const b = ip.includes("::") && cauda ? cauda.split(":") : [];
  const meio = ip.includes("::") ? Array(Math.max(0, 8 - a.length - b.length)).fill("0") : [];
  const grupos = [...a, ...meio, ...b].slice(0, 4).map((g) => (g || "0").replace(/^0+(?=.)/, ""));
  return `${grupos.join(":")}::/64`;
}

/**
 * Limite das rotas que procuram, cancelam ou remarcam por código e
 * telefone: por consultório e IP (20 em 15 min, sem dobrar). Não conta por
 * telefone: com o código novo (30 bits aleatórios) adivinhar é inviável, e
 * uma chave por telefone deixava qualquer um travar a consulta de um
 * paciente mandando pedidos com o telefone dele.
 */
async function limiteConsulta(c: Parameters<typeof ipDoPedido>[0], tenant: string): Promise<string | null> {
  const espera = await tentar([[`consulta:${tenant}:${ipParaLimite(ipDoPedido(c))}`, LIMITE_CONSULTA]]);
  return espera > 0 ? mensagemBloqueio(espera) : null;
}

/** Código antigo (só número) não abre nada pela agenda pública. */
const ERRO_CODIGO_ANTIGO = "Este código é de um agendamento antigo. Para consultar, cancelar ou remarcar, fale com o consultório.";

/**
 * Rotas públicas de um consultório que não existe (sem linha em `tenants`
 * e que não é o piloto) respondem 404 antes de ler plano, uso ou criar
 * qualquer linha: ninguém "reserva" dados num endereço sem dono.
 */
publicRoutes.use("/api/public/*", async (c, next) => {
  const tenant = tenantId(c);
  if (tenant !== DEFAULT_TENANT) {
    const existe = await get<{ n: number }>("SELECT 1 as n FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
    if (!existe) {
      // Endereço antigo de um consultório que trocou: nada é criado nele;
      // a resposta aponta o endereço novo para a vitrine poder mandar para lá.
      const antigo = await get<{ tenant_id: string }>("SELECT tenant_id FROM slugs_antigos WHERE slug = ?", [tenant]).catch(() => null);
      if (antigo) return c.json({ error: "Este consultório mudou de endereço.", tenant_novo: antigo.tenant_id }, 404);
      return c.json({ error: "Consultório não encontrado." }, 404);
    }
  }
  await next();
});

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const plano = await vistaPlano(tenant);
  return c.json({
    tenant,
    nome: shopName,
    whatsapp: settings.whatsapp,
    endereco: settings.endereco,
    horarios: settings.horarios,
    mostrar_marca: plano.mostrar_marca,
    marca: plano.mostrar_marca ? plano.marca : "",
    pix: {
      configurado: pixDaLoja(settings, tenant, c.env as Record<string, unknown> | undefined, shopName) !== null,
    },
  });
});

publicRoutes.get("/api/public/tipos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, description, duration, price, capacidade, color, category FROM tipos_consulta WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ tipos: rows });
});

publicRoutes.get("/api/public/profissionais", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, title, registro, color FROM profissionais WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ profissionais: rows });
});

/**
 * Horários livres de um dia, para uma consulta e um profissional.
 * `profissional_id=0` = qualquer profissional: o slot vale quando algum
 * profissional tem vaga. Cada slot traz vagas_restantes e profissionais livres.
 */
publicRoutes.get("/api/public/disponibilidade", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const aulaId = Number(c.req.query("tipo_id") ?? 0);
  const profissionalId = Number(c.req.query("profissional_id") ?? 0);
  const data = c.req.query("data") ?? "";
  if (!Number.isInteger(aulaId) || aulaId <= 0) return c.json({ error: "Escolha o tipo de consulta." }, 400);
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const aula = await get<{ id: number; name: string; duration: number; price: number; capacidade: number }>(
    "SELECT id, name, duration, price, capacidade FROM tipos_consulta WHERE id = ? AND tenant_id = ?",
    [aulaId, tenant],
  );
  if (!aula) return c.json({ error: "Tipo de consulta não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, data);
  if (!dia) return c.json({ aula, data, horarios: [] });
  const profissionais = profissionalId > 0
    ? await query<{ id: number; name: string }>(
        "SELECT id, name FROM profissionais WHERE id = ? AND tenant_id = ?", [profissionalId, tenant],
      )
    : await query<{ id: number; name: string }>(
        "SELECT id, name FROM profissionais WHERE tenant_id = ? ORDER BY name", [tenant],
      );
  if (profissionais.length === 0) return c.json({ error: "Profissional não encontrado." }, 404);
  const now = new Date();
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const inicioMin = Number(dia.inicio.slice(0, 2)) * 60 + Number(dia.inicio.slice(3, 5));
  const fimMin = Number(dia.fim.slice(0, 2)) * 60 + Number(dia.fim.slice(3, 5));
  const passo = Math.max(15, settings.intervalo_min);
  const horarios: Array<{ hora: string; vagas_restantes: number; profissionais: Array<{ id: number; name: string }> }> = [];
  for (let start = inicioMin; start + aula.duration <= fimMin; start += passo) {
    const hora = minutesToTime(start);
    const [y, m, d] = data.split("-").map(Number);
    const [hh, mm] = hora.split(":").map(Number);
    const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (slot.getTime() - now.getTime() < antecedenciaMs) continue;
    const livres: Array<{ id: number; name: string }> = [];
    let vagas = 0;
    for (const prof of profissionais) {
      if (await isFolga(tenant, prof.id, data)) continue;
      const ocupadas = await vagasOcupadas(tenant, aula.id, prof.id, data, hora);
      if (ocupadas < aula.capacidade) {
        livres.push(prof);
        vagas = Math.max(vagas, aula.capacidade - ocupadas);
      }
    }
    if (livres.length > 0) horarios.push({ hora, vagas_restantes: vagas, profissionais: livres });
  }
  return c.json({ aula, data, horarios });
});

publicRoutes.post("/api/public/agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; tipo_id?: number;
    profissional_id?: number; data?: string; hora?: string; observacoes?: string;
    termo_aceito?: boolean;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  // Limite por consultório e IP (IPv6 pelo /64), contado só depois de o
  // pedido passar na validação (createBooking chama `antesDeGravar`): erro
  // de formulário não trava quem está atrás do mesmo IP. Sem teto global
  // por consultório, que deixaria qualquer um de fora travar a agenda dele.
  const antesDeGravar = async () => {
    const espera = await tentar([[`pub:${tenant}:${ipParaLimite(ipDoPedido(c))}`, LIMITE_PUBLICO]]);
    return espera > 0 ? mensagemBloqueio(espera) : null;
  };
  const marcaNova = await podeMarcarConsulta(tenant);
  if (!marcaNova.ok) {
    return c.json({ error: "Este consultório não está abrindo horário novo agora. Se você já tem consulta marcada, ela continua valendo." }, 403);
  }
  let profissionalId = Number(body.profissional_id ?? 0);
  if (profissionalId === 0) {
    const aula = await get<{ capacidade: number }>(
      "SELECT capacidade FROM tipos_consulta WHERE id = ? AND tenant_id = ?", [Number(body.tipo_id ?? 0), tenant],
    );
    if (!aula) return c.json({ error: "Escolha o tipo de consulta." }, 400);
    const profissionais = await query<{ id: number }>(
      "SELECT id FROM profissionais WHERE tenant_id = ? ORDER BY id", [tenant],
    );
    let escolhido = 0;
    for (const prof of profissionais) {
      if (await isFolga(tenant, prof.id, String(body.data ?? ""))) continue;
      const ocupadas = await vagasOcupadas(tenant, Number(body.tipo_id), prof.id, String(body.data ?? ""), String(body.hora ?? ""));
      if (ocupadas < aula.capacidade) { escolhido = prof.id; break; }
    }
    if (!escolhido) return c.json({ error: "Sem vaga neste horário." }, 409);
    profissionalId = escolhido;
  }
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      aulaId: Number(body.tipo_id ?? 0),
      profissionalId,
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: body.termo_aceito === true,
      origem: "agendamento_publico",
      antesDeGravar,
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) return c.json({ error: result.error }, result.bloqueado ? 429 : 400);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  const booking = await getBookingByIdentifier(tenant, result.identifier!);
  const plano = await vistaPlano(tenant);
  return c.json({
    ok: true,
    identifier: result.identifier,
    lista_espera: result.listaEspera,
    total: result.total,
    sinal_valor: result.sinalValor,
    sinal_pix: result.sinalPix ?? "",
    pix_payload: result.pixPayload ?? "",
    mostrar_marca: plano.mostrar_marca,
    marca: plano.mostrar_marca ? plano.marca : "",
    booking: agendamentoPublico(booking),
  }, 201);
});

/**
 * Consulta de um agendamento pelo próprio paciente: exige o telefone E o
 * código novo (AGD-N-XXXXXX, com final aleatório). Só o telefone não basta: telefone é enumerável, e saber
 * que alguém é paciente de um consultório (e de qual tipo de consulta) já é
 * dado de saúde. Resposta mínima (`agendamentoPublico`).
 */
publicRoutes.get("/api/public/meus-agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = digitsOnly(c.req.query("telefone") ?? "");
  const codigo = String(c.req.query("codigo") ?? "").trim().toUpperCase();
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!codigo) return c.json({ error: "Informe o código do agendamento." }, 400);
  if (!codigoPublicoValido(codigo)) return c.json({ error: ERRO_CODIGO_ANTIGO }, 400);
  const bloqueio = await limiteConsulta(c, tenant);
  if (bloqueio) return c.json({ error: bloqueio }, 429);
  const booking = await getBookingByIdentifier(tenant, codigo);
  if (!booking || booking.paciente_phone !== telefone) return c.json({ agendamentos: [] });
  return c.json({ agendamentos: [agendamentoPublico(booking)] });
});

publicRoutes.post("/api/public/agendamentos/:id/cancelar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = String(c.req.param("id") ?? "").trim().toUpperCase();
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!codigoPublicoValido(identifier)) return c.json({ error: ERRO_CODIGO_ANTIGO }, 400);
  const bloqueio = await limiteConsulta(c, tenant);
  if (bloqueio) return c.json({ error: bloqueio }, 429);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.paciente_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser cancelado." }, 400);
  }
  await cancelBooking(tenant, booking.id);
  await promoverListaEspera(tenant, booking.tipo_id, booking.profissional_id, booking.scheduled_date, booking.start_time);
  return c.json({ ok: true });
});

publicRoutes.post("/api/public/agendamentos/:id/remarcar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = String(c.req.param("id") ?? "").trim().toUpperCase();
  const body = await c.req.json().catch(() => null) as {
    telefone?: string; data?: string; hora?: string; profissional_id?: number;
  } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!isValidDateBR(String(body?.data ?? ""))) return c.json({ error: "Data inválida." }, 400);
  if (!codigoPublicoValido(identifier)) return c.json({ error: ERRO_CODIGO_ANTIGO }, 400);
  const bloqueio = await limiteConsulta(c, tenant);
  if (bloqueio) return c.json({ error: bloqueio }, 429);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.paciente_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser remarcado." }, 400);
  }
  const profissionalId = Number(body?.profissional_id ?? booking.profissional_id);
  // O profissional do corpo tem de ser deste consultório.
  const profissional = await get<{ id: number }>(
    "SELECT id FROM profissionais WHERE id = ? AND tenant_id = ?", [profissionalId, tenant],
  );
  if (!profissional) return c.json({ error: "Profissional não encontrado." }, 400);
  if (!isValidTimeBR(String(body?.hora ?? ""))) return c.json({ error: "Hora inválida." }, 400);
  const aula = await get<{ duration: number; capacidade: number }>(
    "SELECT duration, capacidade FROM tipos_consulta WHERE id = ? AND tenant_id = ?", [booking.tipo_id, tenant],
  );
  if (!aula) return c.json({ error: "Tipo de consulta não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, String(body!.data));
  if (!dia) return c.json({ error: "O consultório não abre neste dia." }, 400);
  const hora = String(body!.hora ?? "");
  if (hora < dia.inicio || hora >= dia.fim) return c.json({ error: "Horário fora do funcionamento." }, 400);
  const fimHora = minutesToTime(Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + aula.duration);
  if (fimHora > dia.fim) return c.json({ error: "A consulta termina depois do fechamento." }, 400);
  if (await isFolga(tenant, profissionalId, String(body!.data))) {
    return c.json({ error: "O profissional não atende neste dia." }, 400);
  }
  const ocupadas = await vagasOcupadas(tenant, booking.tipo_id, profissionalId, String(body!.data), hora);
  if (ocupadas >= aula.capacidade) return c.json({ error: "Sem vaga neste horário." }, 409);
  const old = { tipo_id: booking.tipo_id, profissional_id: booking.profissional_id, date: booking.scheduled_date, time: booking.start_time };
  await run(
    "UPDATE agendamentos SET scheduled_date = ?, start_time = ?, end_time = ?, profissional_id = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [String(body!.data), hora, fimHora, profissionalId, booking.id, tenant],
  );
  await limparFilaPendente(tenant, booking.id);
  const apt = await carregarAgendamentoFila(tenant, booking.id);
  if (apt) await gerarFilaParaAgendamento(tenant, nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined), apt, settings.lembrete_janelas);
  await promoverListaEspera(tenant, old.tipo_id, old.profissional_id, old.date, old.time);
  const updated = await getBookingByIdentifier(tenant, identifier);
  return c.json({ ok: true, booking: agendamentoPublico(updated) });
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    // Só oferece o Google quando o Worker tem o GOOGLE_CLIENT_ID.
    google: typeof (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID === "string"
      && Boolean((c.env as Record<string, unknown>).GOOGLE_CLIENT_ID),
    emailSenha: true,
    pin: true,
    shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});
