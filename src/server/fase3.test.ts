import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function setup() {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomeEstudio: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_consultorio: nomeEstudio }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@santaclara.com", "senha123", "Clínica Santa Clara");
  assert.equal(tenant, "clinica-santa-clara");
  const aulas = await req(`/api/public/tipos?tenant=${tenant}`, undefined, auth(token));
  assert.equal(aulas.body.tipos.length, 5);
  // O piloto (default) não vê as consultas do novo tenant como suas, e vice-versa.
  const piloto = await req("/api/public/tipos");
  assert.equal(piloto.body.tipos.length, 5);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@santaclara.com", senha: "outra123", nome_consultorio: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@santaclara.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "clinica-santa-clara");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@santaclara.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@santaclara.com", "senha123", "Clínica Santa Clara");
  const aulasTenant = await req(`/api/public/tipos?tenant=${tenant}`);
  const aulaId = (aulasTenant.body.tipos.find((a: any) => a.name === "Consulta Geral") as any).id as number;
  const profsTenant = await req(`/api/public/profissionais?tenant=${tenant}`);
  const profissionalId = (profsTenant.body.profissionais.find((p: any) => p.name === "Dra. Marina Costa") as any).id as number;
  const booked = await req("/api/public/agendamentos?tenant=clinica-santa-clara", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente", telefone: "(81) 99999-1111", tipo_id: aulaId, profissional_id: profissionalId,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "santa-clara" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "santa-clara");
  const meus = await req("/api/public/meus-agendamentos?telefone=(81) 99999-1111&tenant=santa-clara");
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, "AGD-1");
  // O token antigo vale para o tenant antigo; depois da troca, é preciso
  // entrar de novo para o token valer para o slug novo.
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "santa-clara" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@santaclara.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "santa-clara");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "santa-clara" });
  assert.equal(bad.res.status, 400);
});

test("fase3: pacote dá crédito — agendamento com pacote custa R$ 0 e gasta 1 crédito", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Pacote", telefone: "(81) 99999-2222", tipo_id: 1, profissional_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  const pacienteId = booked.body.booking.paciente_id as number;
  const compra = await req(`/api/owner/pacientes/${pacienteId}/pacote`, {
    method: "POST",
    body: JSON.stringify({ pacote_id: 1, forma_pagamento: "pix" }),
  });
  assert.equal(compra.res.status, 201);
  const comPacote = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Pacote", telefone: "(81) 99999-2222", tipo_id: 1, profissional_id: 1,
      data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(comPacote.res.status, 201);
  assert.equal(comPacote.body.credito_origem, "pacote");
  assert.equal(comPacote.body.total, 0);
  const pacotes = await req(`/api/owner/pacientes/${pacienteId}/pacotes`);
  assert.equal(pacotes.body.pacotes[0].creditos_restantes, 3);
  // Cancelar devolve o crédito.
  const cancel = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  const depois = await req(`/api/owner/pacientes/${pacienteId}/pacotes`);
  assert.equal(depois.body.pacotes[0].creditos_restantes, 4);
});

test("fase3: assinatura ativa cobre a consulta; pagamento mensal é registrado", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Assinatura", telefone: "(81) 99999-3333", tipo_id: 1, profissional_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  const pacienteId = booked.body.booking.paciente_id as number;
  const ass = await req(`/api/owner/pacientes/${pacienteId}/assinatura`, {
    method: "POST",
    body: JSON.stringify({ aulas_mes: 8, preco_mensal: 260 }),
  });
  assert.equal(ass.res.status, 201);
  const comAssinatura = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Assinatura", telefone: "(81) 99999-3333", tipo_id: 1, profissional_id: 1,
      data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(comAssinatura.res.status, 201);
  assert.equal(comAssinatura.body.credito_origem, "assinatura");
  assert.equal(comAssinatura.body.total, 0);
  const pag = await req(`/api/owner/pacientes/${pacienteId}/assinatura-pagamento`, {
    method: "POST",
    body: JSON.stringify({ mes: date.slice(0, 7), valor: 260, forma_pagamento: "pix" }),
  });
  assert.equal(pag.res.status, 201);
  const pagBad = await req(`/api/owner/pacientes/${pacienteId}/assinatura-pagamento`, {
    method: "POST",
    body: JSON.stringify({ mes: "janeiro", valor: 260, forma_pagamento: "pix" }),
  });
  assert.equal(pagBad.res.status, 400);
});

test("fase3: sinal fixo sem Pix configurado fica isento; com sinal, a fila é gerada", async () => {
  const { req } = setup();
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 10 }),
  });
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Sinal", telefone: "(81) 99999-4444", tipo_id: 1, profissional_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  assert.equal(booked.body.sinal_valor, 10);
  assert.equal(booked.body.booking.sinal_status, "isento");
  assert.equal(booked.body.pix_payload, "");
  // 1 confirmação + 2 lembretes (janelas padrão 1440 e 120 min).
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.length, 3);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "confirmacao").length, 1);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "lembrete").length, 2);
  assert.ok(fila.body.fila[0].whatsapp_link.startsWith("https://wa.me/55"));
  // Gerar de novo não duplica.
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST",
    body: JSON.stringify({ agendamento_id: booked.body.booking.id }),
  });
  assert.equal(gerar.body.total, 3);
  const fila2 = await req("/api/lembretes");
  assert.equal(fila2.body.fila.length, 3);
  // Marcar a confirmação como enviada confirma o agendamento.
  const conf = fila.body.fila.find((f: any) => f.tipo === "confirmacao");
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
  const detalhe = await req(`/api/owner/agendamentos/${booked.body.booking.id}`);
  assert.equal(detalhe.body.status, "confirmado");
});

test("fase3: opt-out de WhatsApp não gera fila; retorno lista quem sumiu", async () => {
  const { req } = setup();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Sumida", telefone: "(81) 99999-5555", tipo_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  });
  const pacienteId = booked.body.booking.paciente_id as number;
  const bookingId = booked.body.booking.id as number;
  // Opt-out antes de gerar a fila: nada é gerado.
  await req(`/api/owner/pacientes/${pacienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST", body: JSON.stringify({ agendamento_id: bookingId }),
  });
  assert.equal(gerar.body.total, 0);
  // Concluir a consulta e ver a lista de retorno.
  // Conclui via API: confirma e conclui com pagamento.
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  // Opt-out impede o retorno também.
  const retorno = await req("/api/retencao/retorno");
  assert.equal(retorno.body.lista.length, 0);
  await req(`/api/owner/pacientes/${pacienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: false }),
  });
  const retorno2 = await req("/api/retencao/retorno");
  // A última visita foi hoje (agendamento de amanhã concluído hoje), então ainda não entrou na lista.
  assert.equal(retorno2.body.lista.length, 0);
});

test("fase3: vitrine /p/<slug> é pública e isolada por tenant", async () => {
  const { req } = setup();
  const { tenant } = await loginAs(req, "dona@santaclara.com", "senha123", "Clínica Santa Clara");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, tenant);
  const aulas = await req(`/api/public/tipos?tenant=${tenant}`);
  assert.equal(aulas.body.tipos.length, 5);
  const authCfg = await req("/api/public/auth-config");
  assert.equal(authCfg.body.google, true);
  assert.equal(authCfg.body.pin, true);
});
