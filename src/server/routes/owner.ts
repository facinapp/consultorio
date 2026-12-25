/**
 * Rotas do dono — painel, PIN, agendamentos, cadastros e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio consultório.
 * O login por PIN tem limite de tentativas por tenant e por IP.
 *
 * LGPD: o dono exporta todos os dados de um paciente (JSON) e apaga o
 * paciente com todo o histórico dele (agendamentos, lembretes, envios).
 */
import { Hono } from "hono";
import { get, query, run, batch } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, criarPinDaConta, trocarPinDoDono, temPinParaConferir } from "../lib/auth.ts";
import { LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio } from "../core/limite.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking } from "../lib/create-booking.ts";
import {
  getBooking, listBookingsForDate, caixaDoDia, resumoDoDia,
  canTransition, calcularComissao, promoverListaEspera,
} from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente } from "../lib/lembretes.ts";
import { ensureSeeded } from "../seed.ts";
import { podeMarcarConsulta, registrarConsultaConcluida } from "../lib/plg.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  const owner = await requireOwner(c);
  if (!owner) return null;
  return owner;
}

/* ---------- PIN do dono ---------- */

// Sem token, o setup não cria PIN (nem o do piloto): um consultório cria o
// PIN já logado na conta, e o piloto recebe o acesso pelo suporte.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const pin = String(body?.pin ?? "");
  if (await requireOwner(c)) {
    const result = await criarPinDaConta(tenant, pin);
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    return c.json({ ok: true });
  }
  if (await ownerHasPin(c, tenant)) {
    return c.json({ error: "PIN já criado para este consultório — entre com o PIN." }, 409);
  }
  const result = await setupOwnerPin(c, tenant, pin);
  return c.json({ error: result.error }, result.status ?? 401);
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  // Sem PIN para conferir (consultório que não existe ou só com conta), não
  // há o que adivinhar: responde sem gravar linha de tentativa.
  if (!(await temPinParaConferir(tenant))) {
    return c.json({ error: "Nenhum PIN criado para este consultório." }, 401);
  }
  // Conta ANTES de conferir o PIN, numa instrução só (core/limite.ts):
  // pedidos em paralelo não passam do limite, e cada bloqueio seguido dobra.
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

// Criar ou trocar o PIN, já logado. Com PIN existente, pede o PIN atual ou a
// senha da conta (com o mesmo limite do login: conferir um é adivinhar). O
// token novo volta na resposta; os antigos deixam de valer.
ownerRoutes.put("/api/owner/pin", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { pin?: string; pin_atual?: string; senha?: string } | null;
  const temPin = await temPinParaConferir(tenant);
  const chaveConta = `pin:${tenant}`;
  if (temPin) {
    const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  }
  const result = await trocarPinDoDono(tenant, String(body?.pin ?? ""), {
    pinAtual: body?.pin_atual, senha: body?.senha,
  });
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  if (temPin) await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Resumo e caixa ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const caixa = await caixaDoDia(tenant, data);
  return c.json(caixa);
});

/* ---------- Agendamentos ---------- */

ownerRoutes.get("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status");
  const pacienteId = Number(c.req.query("paciente_id") ?? 0);
  let rows;
  if (data) {
    rows = await listBookingsForDate(tenant, data);
  } else if (pacienteId > 0) {
    rows = await query(
      `SELECT b.*, c.name as paciente_name, c.phone as paciente_phone, s.name as tipo_name, st.name as profissional_name
       FROM agendamentos b LEFT JOIN pacientes c ON c.id = b.paciente_id AND c.tenant_id = b.tenant_id
       LEFT JOIN tipos_consulta s ON s.id = b.tipo_id AND s.tenant_id = b.tenant_id
       LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? AND b.paciente_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC`,
      [tenant, pacienteId],
    );
  } else {
    rows = await query(
      `SELECT b.*, c.name as paciente_name, c.phone as paciente_phone, s.name as tipo_name, st.name as profissional_name
       FROM agendamentos b LEFT JOIN pacientes c ON c.id = b.paciente_id AND c.tenant_id = b.tenant_id
       LEFT JOIN tipos_consulta s ON s.id = b.tipo_id AND s.tenant_id = b.tenant_id
       LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC LIMIT 200`,
      [tenant],
    );
  }
  if (status) rows = rows.filter((r: { status: string }) => r.status === status);
  return c.json({ agendamentos: rows });
});

ownerRoutes.get("/api/owner/agendamentos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const booking = await getBooking(tenant, Number(c.req.param("id")));
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  return c.json({ ...booking });
});

ownerRoutes.post("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; tipo_id?: number;
    profissional_id?: number; data?: string; hora?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const marca = await podeMarcarConsulta(tenant);
  if (!marca.ok) return c.json({ error: marca.error }, 403);
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      aulaId: Number(body.tipo_id ?? 0),
      profissionalId: Number(body.profissional_id ?? 0),
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      // O consentimento é do paciente: o painel nunca marca o termo por ele.
      termoAceito: false,
      origem: "painel",
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) return c.json({ error: result.error }, 400);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  return c.json({ ok: true, identifier: result.identifier, lista_espera: result.listaEspera }, 201);
});

ownerRoutes.patch("/api/owner/agendamentos/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { status?: string; forma_pagamento?: string } | null;
  const to = String(body?.status ?? "");
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (!canTransition(booking.status, to)) {
    return c.json({ error: `Não dá para mudar de ${booking.status} para ${to}.` }, 400);
  }
  if (to === "concluido") {
    const forma = String(body?.forma_pagamento ?? "").trim();
    if (!forma) return c.json({ error: "Informe a forma de pagamento para concluir." }, 400);
    const profissional = await get<{ comissao_percent: number }>(
      "SELECT comissao_percent FROM profissionais WHERE id = ? AND tenant_id = ?",
      [booking.profissional_id, tenant],
    );
    const comissao = calcularComissao(booking.total, profissional?.comissao_percent ?? 0);
    await run(
      "UPDATE agendamentos SET status = 'concluido', forma_pagamento = ?, comissao_valor = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [forma, comissao, id, tenant],
    );
    await registrarConsultaConcluida(tenant, id);
    await cancelarFilaPendente(tenant, id);
  } else if (to === "cancelado") {
    await cancelBooking(tenant, id);
    await cancelarFilaPendente(tenant, id);
    await promoverListaEspera(tenant, booking.tipo_id, booking.profissional_id, booking.scheduled_date, booking.start_time);
  } else {
    await run(
      "UPDATE agendamentos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [to, id, tenant],
    );
  }
  const updated = await getBooking(tenant, id);
  return c.json({ ok: true, booking: updated });
});

ownerRoutes.post("/api/owner/agendamentos/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (booking.sinal_status !== "pendente") {
    return c.json({ error: "Este agendamento não tem sinal pendente." }, 400);
  }
  await run(
    "UPDATE agendamentos SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ ok: true });
});

/* ---------- Cadastros ---------- */

function crud(
  table: string,
  cols: string[],
  required: string[],
  defaults: Record<string, unknown> = {},
  responseKey?: string,
) {
  const key = responseKey ?? table;
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenant]);
    return c.json({ [key]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    const values = cols.map((col) => body[col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
    if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
    await run(
      `UPDATE ${table} SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...values, Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
    return c.json({ ok: true });
  });
  return r;
}

/* ---------- LGPD: dados do paciente ---------- */

/** Tabelas com dado de UM paciente, além da própria linha em `pacientes`. */
async function dadosDoPaciente(tenant: string, pacienteId: number) {
  const paciente = await get<Record<string, unknown>>(
    "SELECT * FROM pacientes WHERE id = ? AND tenant_id = ?", [pacienteId, tenant],
  );
  if (!paciente) return null;
  const agendamentos = await query<Record<string, unknown>>(
    `SELECT b.id, b.identifier, b.scheduled_date, b.start_time, b.end_time, b.status, b.origem,
            b.observacoes, b.termo_aceito, b.termo_aceito_em, b.termo_versao, b.total,
            b.forma_pagamento, b.sinal_valor, b.sinal_status, b.created_at, b.updated_at,
            s.name as tipo_name, st.name as profissional_name
     FROM agendamentos b
     LEFT JOIN tipos_consulta s ON s.id = b.tipo_id AND s.tenant_id = b.tenant_id
     LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.paciente_id = ?
     ORDER BY b.scheduled_date, b.start_time`,
    [tenant, pacienteId],
  );
  const lembretes = await query<Record<string, unknown>>(
    `SELECT f.agendamento_id, f.tipo, f.mensagem, f.enviar_apos, f.status, f.enviado_em, f.created_at
     FROM lembretes_fila f
     JOIN agendamentos a ON a.id = f.agendamento_id AND a.tenant_id = f.tenant_id
     WHERE f.tenant_id = ? AND a.paciente_id = ?
     ORDER BY f.id`,
    [tenant, pacienteId],
  );
  const mensagens = await query<Record<string, unknown>>(
    `SELECT m.titulo, m.mensagem, e.status, e.enviado_em, e.created_at
     FROM mensagem_envios e
     JOIN mensagens_agendadas m ON m.id = e.mensagem_id AND m.tenant_id = e.tenant_id
     WHERE e.tenant_id = ? AND e.paciente_id = ?
     ORDER BY e.id`,
    [tenant, pacienteId],
  );
  return { paciente, agendamentos, lembretes, mensagens };
}

// Portabilidade/acesso (LGPD art. 18): tudo o que o consultório guarda do
// paciente, num arquivo JSON para entregar ao titular.
ownerRoutes.get("/api/owner/pacientes/:id/exportar", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const pacienteId = Number(c.req.param("id"));
  const dados = Number.isInteger(pacienteId) && pacienteId > 0 ? await dadosDoPaciente(tenant, pacienteId) : null;
  if (!dados) return c.json({ error: "Paciente não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const corpo = {
    gerado_em: new Date().toISOString(),
    controlador: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
    operador: "facin.app",
    ...dados,
  };
  c.header("content-disposition", `attachment; filename="paciente-${pacienteId}.json"`);
  c.header("cache-control", "no-store");
  return c.json(corpo);
});

// Eliminação (LGPD art. 18, VI): apaga o paciente e TODO o histórico dele no
// consultório. Sem volta. O uso do mês (contagem do plano) fica, sem dado pessoal.
ownerRoutes.delete("/api/owner/pacientes/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const pacienteId = Number(c.req.param("id"));
  const paciente = Number.isInteger(pacienteId) && pacienteId > 0
    ? await get<{ id: number }>("SELECT id FROM pacientes WHERE id = ? AND tenant_id = ?", [pacienteId, tenant])
    : null;
  if (!paciente) return c.json({ error: "Paciente não encontrado." }, 404);
  // Numa transação só: uma falha no meio não deixa histórico sem paciente.
  await batch([
    [`DELETE FROM lembretes_fila WHERE tenant_id = ? AND agendamento_id IN
       (SELECT id FROM agendamentos WHERE tenant_id = ? AND paciente_id = ?)`, [tenant, tenant, pacienteId]],
    ["DELETE FROM mensagem_envios WHERE tenant_id = ? AND paciente_id = ?", [tenant, pacienteId]],
    ["DELETE FROM agendamentos WHERE tenant_id = ? AND paciente_id = ?", [tenant, pacienteId]],
    ["DELETE FROM pacientes WHERE id = ? AND tenant_id = ?", [pacienteId, tenant]],
  ]);
  return c.json({ ok: true });
});

ownerRoutes.route("/api/owner/pacientes", crud("pacientes", ["name", "email", "phone", "nao_receber_whatsapp"], ["name", "phone"], { email: "", nao_receber_whatsapp: 0 }));
ownerRoutes.route("/api/owner/profissionais", crud("profissionais", ["name", "email", "title", "registro", "color", "comissao_percent"], ["name"], { email: "", title: "", registro: "", color: "#12663D", comissao_percent: 0 }));
ownerRoutes.route("/api/owner/tipos", crud("tipos_consulta", ["name", "description", "duration", "price", "capacidade", "color", "category"], ["name"], { description: "", color: "#12663D", category: "consulta", capacidade: 1 }, "tipos"));

ownerRoutes.post("/api/owner/pacientes/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const pacienteId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  await run(
    "UPDATE pacientes SET nao_receber_whatsapp = ? WHERE id = ? AND tenant_id = ?",
    [body?.nao_receber_whatsapp ? 1 : 0, pacienteId, tenant],
  );
  return c.json({ ok: true });
});
