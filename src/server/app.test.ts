import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono, agendamentoNoBanco } from "./test-helpers.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia útil (seg–sáb) a partir de amanhã. */
function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

/** Próximo domingo. */
function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req, db };
}

const BOOKING = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Paciente", telefone: "(81) 99999-8888",
  tipo_id: 1, profissional_id: 1, data: nextWorkday(), hora: "08:00",
  termo_aceito: true, ...over,
});

test("API: seed do piloto carrega consultas e profissionais", async () => {
  const { req, db } = setup();
  const { res, body } = await req("/api/public/tipos");
  assert.equal(res.status, 200);
  assert.equal(body.tipos.length, 5);
  const geral = body.tipos.find((a: any) => a.name === "Consulta Geral");
  assert.equal(geral.price, 150);
  assert.equal(geral.capacidade, 1);
  assert.equal(geral.duration, 30);
  const prof = await req("/api/public/profissionais");
  assert.equal(prof.body.profissionais.length, 3);
  assert.ok(prof.body.profissionais.some((p: any) => p.name === "Dra. Marina Costa"));
  assert.ok(prof.body.profissionais.some((p: any) => String(p.registro || "").includes("CRM")));
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
});

test("API: agendamento público cria AGD-N com termo e código", async () => {
  const { req, db } = setup();
  const { res, body } = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(res.status, 201);
  // Número sequencial + final aleatório: o código público não é adivinhável.
  assert.match(body.identifier, /^AGD-1-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(body.booking.status, "agendado");
  assert.equal(body.total, 150);
  assert.equal(body.booking.start_time, "08:00");
  assert.equal(body.booking.end_time, "08:30");
  assert.equal(body.sinal_valor, 0);
  assert.equal(body.pix_payload, "");
  const meus = await req(`/api/public/meus-agendamentos?telefone=(81) 99999-8888&codigo=${body.identifier}`);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, body.identifier);
  // Só o número (o formato antigo, sequencial) é recusado: fale com o consultório.
  const soNumero = await req("/api/public/meus-agendamentos?telefone=(81) 99999-8888&codigo=AGD-1");
  assert.equal(soNumero.res.status, 400);
  assert.ok(String(soNumero.body.error).includes("fale com o consultório"));
});

test("API: agendamento rejeita telefone sem DDD, termo não aceito e domingo fechado", async () => {
  const { req, db } = setup();
  const noDdd = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noTermo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ termo_aceito: false }) });
  assert.equal(noTermo.res.status, 400);
  const domingo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: nextSunday() }) });
  assert.equal(domingo.res.status, 400);
  assert.ok(String(domingo.body.error).includes("não abre"));
  const noTipo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ tipo_id: 99 }) });
  assert.equal(noTipo.res.status, 400);
});

test("API: disponibilidade lista horários com vagas; domingo vem vazio", async () => {
  const { req, db } = setup();
  // Segunda a sexta abre 07:00. Sábado começa às 08:00, então o dia útil
  // seguinte a uma sexta não serve para este teste.
  const date = (() => {
    const d = new Date();
    do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
    return isoOf(d);
  })();
  const { res, body } = await req(`/api/public/disponibilidade?tipo_id=1&profissional_id=1&data=${date}`);
  assert.equal(res.status, 200);
  assert.ok(body.horarios.some((h: any) => h.hora === "08:00"));
  assert.ok(body.horarios.some((h: any) => h.hora === "07:00"));
  assert.equal(body.horarios.find((h: any) => h.hora === "08:00").vagas_restantes, 1);
  // Consulta Geral dura 30 min: 20:30 cabe, 20:45 não existe no passo de 30.
  assert.ok(body.horarios.some((h: any) => h.hora === "20:30"));
  assert.ok(!body.horarios.some((h: any) => h.hora === "20:45"));
  const sunday = await req(`/api/public/disponibilidade?tipo_id=1&profissional_id=1&data=${nextSunday()}`);
  assert.deepEqual(sunday.body.horarios, []);
});

test("API: capacidade 1 — 2ª reserva no mesmo horário cai na lista de espera; cancelar promove", async () => {
  const { req, db } = setup();
  const date = nextWorkday();
  const payload = (i: number) => JSON.stringify({
    nome: `Paciente ${i}`, telefone: `(81) 99999-00${String(i).padStart(2, "0")}`,
    tipo_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
  });
  const primeira = await req("/api/public/agendamentos", { method: "POST", body: payload(1) });
  assert.equal(primeira.res.status, 201);
  assert.equal(primeira.body.lista_espera, false);
  const segunda = await req("/api/public/agendamentos", { method: "POST", body: payload(2) });
  assert.equal(segunda.res.status, 201);
  assert.equal(segunda.body.lista_espera, true);
  assert.match(segunda.body.identifier, /^AGD-2-/);
  const cancel = await req(`/api/public/agendamentos/${primeira.body.identifier}/cancelar`, {
    method: "POST", body: JSON.stringify({ telefone: "(81) 99999-0001" }),
  });
  assert.equal(cancel.res.status, 200);
  const lista = await req(`/api/owner/agendamentos?data=${date}`);
  const promovida = lista.body.agendamentos.find((b: any) => b.identifier === segunda.body.identifier);
  assert.equal(promovida.status, "agendado");
  const cancelada = lista.body.agendamentos.find((b: any) => b.identifier === primeira.body.identifier);
  assert.equal(cancelada.status, "cancelado");
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req, db } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/agendamentos");
  assert.equal(mine.body.agendamentos.length, 1);
  const other = await req("/api/owner/agendamentos", undefined, { "x-facin-tenant": "outro-consultorio" });
  assert.equal(other.body.agendamentos.length, 0);
  const svc = await req("/api/owner/tipos", {
    method: "POST",
    body: JSON.stringify({ name: "Consulta da outra", duration: 30, price: 10, capacidade: 1 }),
  }, { "x-facin-tenant": "outro-consultorio" });
  assert.equal(svc.res.status, 201);
  const mineTipos = await req("/api/public/tipos");
  assert.ok(!mineTipos.body.tipos.some((a: any) => a.name === "Consulta da outra"));
});

test("API: transições de status e conclusão com comissão travada", async () => {
  const { req, db } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = (await agendamentoNoBanco(db, created.body.identifier)).id;
  const skip = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(skip.res.status, 400);
  const confirm = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(confirm.res.status, 200);
  const noPay = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido" }) });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(done.res.status, 200);
  assert.equal(done.body.booking.status, "concluido");
  // Dra. Marina tem 40% de comissão sobre R$ 150 = R$ 60.
  assert.equal(done.body.booking.comissao_valor, 60);
  assert.equal(done.body.booking.forma_pagamento, "pix");
  const back = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(back.res.status, 400);
});

test("API: caixa do dia soma consultas concluídas por forma de pagamento", async () => {
  const { req, db } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: date }) });
  const id = (await agendamentoNoBanco(db, created.body.identifier)).id;
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.total, 0);
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.total, 150);
  assert.equal(after.body.por_forma.pix, 150);
  assert.equal(after.body.comissao_por_profissional[0].comissao, 60);
  assert.equal(after.body.comissao_por_profissional[0].profissional_name, "Dra. Marina Costa");
  const resumo = await req(`/api/owner/resumo?data=${date}`);
  assert.equal(resumo.body.total, 1);
  assert.equal(resumo.body.receita, 150);
});

test("API: privacidade e health respondem", async () => {
  const { req, db } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-consultorio");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: sem token, /api/owner/* é 401 mesmo sem PIN; rotas públicas seguem 200", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo", undefined, { authorization: "" });
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa", undefined, { authorization: "" });
  assert.equal(caixa.res.status, 401);
  const pacientes = await req("/api/owner/pacientes", undefined, { authorization: "" });
  assert.equal(pacientes.res.status, 401);
  const settings = await req("/api/settings", undefined, { authorization: "" });
  assert.equal(settings.res.status, 401);
  const pub = await req("/api/public/tipos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.tipos.length, 5);
  const health = await req("/api/health");
  assert.equal(health.res.status, 200);
});

test("guarda: com o token do dono, as rotas do dono respondem 200", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const pacientes = await req("/api/owner/pacientes");
  assert.equal(pacientes.res.status, 200);
});
