/**
 * A API do dono aceita só o token do produto (conta ou PIN), assinado com o
 * segredo do tenant. Sem credencial, 401. Não existe mais Cloudflare Access.
 * O tenant do token precisa ser o tenant do pedido.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono, agendamentoNoBanco } from "./test-helpers.ts";
import { run } from "./db.ts";

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_TENANT_ID: "default", ...envExtra };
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

test("owner-strict: token de conta → rota de dono = 200", async () => {
  const { req, db } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@clinica.com",
      senha: "senha123",
      nome_consultorio: "Clínica Santa Clara",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@clinica.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  const token = login.body.token as string;
  const tenant = login.body.tenant as string;

  const tipos = await req("/api/owner/tipos", undefined, auth(token, tenant));
  assert.equal(tipos.res.status, 200, JSON.stringify(tipos.body));
  assert.ok(tipos.body.tipos.length >= 1);

  const resumo = await req("/api/owner/resumo", undefined, auth(token));
  assert.equal(resumo.res.status, 200);
});

test("owner-strict: sem token = 401; token de outro tenant = 401", async () => {
  const { req, db } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "a@clinica.com", senha: "senha123", nome_consultorio: "Clínica Alfa" }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "b@clinica.com", senha: "senha123", nome_consultorio: "Clínica Beta" }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);

  const sem = await req("/api/owner/tipos", undefined, { authorization: "" });
  assert.equal(sem.res.status, 401);

  const cruzado = await req(
    "/api/owner/tipos",
    undefined,
    auth(a.body.token as string, b.body.tenant as string),
  );
  assert.equal(cruzado.res.status, 401);

  const fake = `${(a.body.token as string).split(".").slice(0, 2).join(".")}.assinatura-falsa`;
  const bad = await req("/api/owner/tipos", undefined, auth(fake, a.body.tenant as string));
  assert.equal(bad.res.status, 401);
});

test("owner-strict: sessão por PIN do piloto = 200", async () => {
  const SUPORTE = "token-do-suporte-com-mais-de-24-caracteres";
  const { req, db } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  // O PIN do piloto é criado pelo suporte (sem token, o setup não cria).
  const setupPin = await req("/api/suporte/acesso/default", {
    method: "PUT",
    body: JSON.stringify({ pin: "432100" }),
  }, { authorization: `Bearer ${SUPORTE}` });
  assert.equal(setupPin.res.status, 200, JSON.stringify(setupPin.body));
  const login = await req("/api/owner/login", {
    method: "POST",
    body: JSON.stringify({ pin: "432100" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  const token = login.body.token as string;
  const tipos = await req("/api/owner/tipos", undefined, auth(token, "default"));
  assert.equal(tipos.res.status, 200, JSON.stringify(tipos.body));
  const me = await req("/api/owner/me", undefined, auth(token));
  assert.equal(me.res.status, 200);
  assert.equal(me.body.iss, "facin");
  assert.equal(me.body.tenant, "default");
});

test("owner-strict: ajustes devolve tenants.nome quando configuracoes.nome está vazio e salva no campo", async () => {
  const { req, db } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "nome@clinica.com",
      senha: "senha123",
      nome_consultorio: "Clínica Nome Cheio",
    }),
  });
  assert.equal(cad.res.status, 201);
  const token = cad.body.token as string;
  const tenant = cad.body.tenant as string;

  await run("UPDATE configuracoes SET nome = '' WHERE tenant_id = ?", [tenant]);

  const get = await req("/api/settings", undefined, auth(token, tenant));
  assert.equal(get.res.status, 200, JSON.stringify(get.body));
  assert.equal(get.body.nome, "Clínica Nome Cheio");

  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ ...get.body, nome: "Clínica Nome Salvo" }),
  }, auth(token, tenant));
  assert.equal(put.res.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.settings.nome, "Clínica Nome Salvo");

  const again = await req("/api/settings", undefined, auth(token, tenant));
  assert.equal(again.body.nome, "Clínica Nome Salvo");

  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.body.nome, "Clínica Nome Salvo");
});

test("owner-strict: sem credencial continua 401; públicas seguem 200", async () => {
  const { req, db } = setup();
  assert.equal((await req("/api/owner/resumo", undefined, { authorization: "" })).res.status, 401);
  assert.equal((await req("/api/owner/caixa", undefined, { authorization: "" })).res.status, 401);
  const pub = await req("/api/public/tipos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.tipos.length, 5);
});
