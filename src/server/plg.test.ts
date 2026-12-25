/**
 * Plano do consultório: a consulta só conta quando fecha, uma vez,
 * o mês zera, a carência não trava o que já existe, o pago não trava,
 * e um tenant não vê o uso do outro.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono, agendamentoNoBanco } from "./test-helpers.ts";
import { run } from "./db.ts";
import { mesSaoPaulo, registrarConsultaConcluida, vistaPlano } from "./lib/plg.ts";
import { PLG } from "./lib/plg-config.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

const SUPORTE = "segredo-do-suporte-com-24-caracteres";
const suporte = { authorization: `Bearer ${SUPORTE}` };

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_TENANT_ID: "default", FACIN_SUPORTE_TOKEN: SUPORTE };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, db };
}

const auth = (token: string, tenant?: string) => ({
  authorization: `Bearer ${token}`,
  ...(tenant ? { "x-facin-tenant": tenant } : {}),
});

async function concluir(req: Awaited<ReturnType<typeof setup>>["req"], hora: string, telefone: string) {
  const created = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Plano",
      telefone,
      tipo_id: 1,
      profissional_id: 1,
      data: nextWorkday(),
      hora,
      termo_aceito: true,
    }),
  });
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  const lista = await req("/api/owner/agendamentos");
  const id = (lista.body.agendamentos as Array<{ id: number; identifier: string }>)
    .find((a) => a.identifier === created.body.identifier)!.id;
  const ok = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "confirmado" }),
  });
  assert.equal(ok.res.status, 200);
  const done = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  assert.equal(done.res.status, 200, JSON.stringify(done.body));
  return id;
}

test("plg: mês de São Paulo vira no fuso, não em UTC", () => {
  assert.equal(mesSaoPaulo(new Date("2026-03-01T02:30:00.000Z")), "2026-02");
  assert.equal(mesSaoPaulo(new Date("2026-03-01T04:00:00.000Z")), "2026-03");
});

test("plg: contador sobe só na conclusão e uma única vez por consulta", async () => {
  const { req, db } = setup();
  const criado = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Paciente Plano", telefone: "(81) 99999-0101", tipo_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(criado.res.status, 201);
  const antes = await req("/api/owner/plano");
  assert.equal(antes.body.consultas_concluidas, 0);

  const id = await concluir(req, "09:00", "(81) 99999-0102");
  const depois = await req("/api/owner/plano");
  assert.equal(depois.body.consultas_concluidas, 1);
  assert.equal(depois.body.plano, "gratis");
  assert.equal(depois.body.mostrar_marca, true);

  const deNovo = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "concluido", forma_pagamento: "dinheiro" }),
  });
  assert.equal(deNovo.res.status, 400);
  const ainda = await req("/api/owner/plano");
  assert.equal(ainda.body.consultas_concluidas, 1);

  const vista = await registrarConsultaConcluida("default", id);
  assert.equal(vista.consultas_concluidas, 1);
});

test("plg: virada de mês zera a contagem", async () => {
  const { req, db } = setup();
  await concluir(req, "08:00", "(81) 99999-0201");
  const agora = await req("/api/owner/plano");
  assert.equal(agora.body.consultas_concluidas, 1);
  const janeiro = new Date("2026-01-20T15:00:00.000Z");
  const fevereiro = new Date("2026-02-10T15:00:00.000Z");
  await registrarConsultaConcluida("default", 9001, janeiro);
  const noJaneiro = await vistaPlano("default", janeiro);
  const noFevereiro = await vistaPlano("default", fevereiro);
  assert.equal(noJaneiro.consultas_concluidas, 1);
  assert.equal(noFevereiro.consultas_concluidas, 0);
  assert.notEqual(noJaneiro.mes, noFevereiro.mes);
});

test("plg: teto abre carência sem bloquear; depois da carência só a marcação nova para", async () => {
  const { req, db } = setup();
  await req("/api/health");
  const mes = mesSaoPaulo(new Date());
  await run(
    "INSERT INTO uso_mensal (tenant_id, mes, consultas_concluidas) VALUES ('default', ?, ?)",
    [mes, PLG.tetoConsultasMesGratis - 1],
  );
  await concluir(req, "10:00", "(81) 99999-0301");
  const noTeto = await req("/api/owner/plano");
  assert.equal(noTeto.body.consultas_concluidas, PLG.tetoConsultasMesGratis);
  assert.equal(noTeto.body.estado, "carencia");
  assert.ok(noTeto.body.carencia_ate);

  const durante = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Durante a carência", telefone: "(81) 99999-0302", tipo_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "11:00", termo_aceito: true,
    }),
  });
  assert.equal(durante.res.status, 201, JSON.stringify(durante.body));
  const idDurante = (await agendamentoNoBanco(db, durante.body.identifier)).id;

  await run(
    "UPDATE tenant_plano SET carencia_ate = '2000-01-01T00:00:00.000Z' WHERE tenant_id = 'default'",
  );
  const pausado = await req("/api/owner/plano");
  assert.equal(pausado.body.estado, "pausado");

  const novaPublica = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Não entra", telefone: "(81) 99999-0303", tipo_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "12:00", termo_aceito: true,
    }),
  });
  assert.equal(novaPublica.res.status, 403);
  const novaPainel = await req("/api/owner/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Não entra", telefone: "(81) 99999-0304", tipo_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "13:00",
    }),
  });
  assert.equal(novaPainel.res.status, 403);

  const fecha = await req(`/api/owner/agendamentos/${idDurante}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "confirmado" }),
  });
  assert.equal(fecha.res.status, 200);
  const caixa = await req(`/api/owner/agendamentos/${idDurante}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  assert.equal(caixa.res.status, 200);
  const leituraCaixa = await req("/api/owner/caixa");
  assert.equal(leituraCaixa.res.status, 200);
  const leituraPacientes = await req("/api/owner/pacientes");
  assert.equal(leituraPacientes.res.status, 200);
  const relatorio = await req(`/api/owner/relatorios?de=2026-01-01&ate=2026-12-31`);
  assert.equal(relatorio.res.status, 403);
});

test("plg: plano pago não bloqueia e tira a marca", async () => {
  const { req, db } = setup();
  await req("/api/health");
  const mes = mesSaoPaulo(new Date());
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, origem, carencia_ate, carencia_mes)
     VALUES ('default', 'gratis', 'manual', '2000-01-01T00:00:00.000Z', ?)`,
    [mes],
  );
  await run(
    "INSERT INTO uso_mensal (tenant_id, mes, consultas_concluidas) VALUES ('default', ?, ?)",
    [mes, PLG.tetoConsultasMesGratis + 5],
  );
  const bloqueado = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Pausado", telefone: "(81) 99999-0401", tipo_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(bloqueado.res.status, 403);

  // O dono não ativa o pago sozinho: só o thelinkpays ou o suporte.
  const peloDono = await req("/api/owner/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago", profissionais_extras: 1 }),
  });
  assert.equal(peloDono.res.status, 403);
  const ativou = await req("/api/suporte/plano/default", {
    method: "PUT",
    body: JSON.stringify({ plano: "pago", profissionais_extras: 1 }),
  }, suporte);
  assert.equal(ativou.res.status, 200, JSON.stringify(ativou.body));
  assert.equal(ativou.body.plano, "pago");
  assert.equal(ativou.body.ilimitado, true);
  assert.equal(ativou.body.mostrar_marca, false);
  assert.equal(ativou.body.proposta.nota.includes("Proposta"), true);

  const livre = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "No pago", telefone: "(81) 99999-0402", tipo_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "09:00", termo_aceito: true,
    }),
  });
  assert.equal(livre.res.status, 201);
  assert.equal(livre.body.mostrar_marca, false);
  assert.equal(livre.body.marca, "");

  const loja = await req("/api/public/loja");
  assert.equal(loja.body.mostrar_marca, false);
  assert.equal(loja.body.marca, "");

  const relatorio = await req(`/api/owner/relatorios?de=2026-01-01&ate=2026-12-31`);
  assert.equal(relatorio.res.status, 200);
  const periodo = await req(`/api/owner/caixa/periodo?de=2026-01-01&ate=2026-12-31`);
  assert.equal(periodo.res.status, 200);
});

test("plg: tenant A não enxerga nem altera o uso do tenant B, e a marca some só no pago", async () => {
  const { req, db } = setup();
  await req("/api/health");
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "a@plg.com", senha: "senha123", nome_consultorio: "Clínica Alfa Plano" }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "b@plg.com", senha: "senha123", nome_consultorio: "Clínica Beta Plano" }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);
  const tokenA = a.body.token as string;
  const tokenB = b.body.token as string;
  const tenantA = a.body.tenant as string;
  const tenantB = b.body.tenant as string;

  await run(
    "INSERT INTO uso_mensal (tenant_id, mes, consultas_concluidas) VALUES (?, ?, ?)",
    [tenantA, mesSaoPaulo(new Date()), 12],
  );
  const vistoA = await req("/api/owner/plano", undefined, auth(tokenA, tenantA));
  const vistoB = await req("/api/owner/plano", undefined, auth(tokenB, tenantB));
  assert.equal(vistoA.body.consultas_concluidas, 12);
  assert.equal(vistoB.body.consultas_concluidas, 0);

  const lojaA = await req(`/api/public/loja?tenant=${tenantA}`);
  assert.equal(lojaA.body.mostrar_marca, true);
  assert.equal(lojaA.body.marca, "Consulta marcada pelo facin.app");

  const pagoB = await req(`/api/suporte/plano/${tenantB}`, {
    method: "PUT",
    body: JSON.stringify({ plano: "pago" }),
  }, suporte);
  assert.equal(pagoB.res.status, 200);
  const lojaB = await req(`/api/public/loja?tenant=${tenantB}`);
  assert.equal(lojaB.body.mostrar_marca, false);
  const lojaADepois = await req(`/api/public/loja?tenant=${tenantA}`);
  assert.equal(lojaADepois.body.mostrar_marca, true);
  const usoA = await req("/api/owner/plano", undefined, auth(tokenA, tenantA));
  assert.equal(usoA.body.consultas_concluidas, 12);
  assert.equal(usoA.body.plano, "gratis");
});
