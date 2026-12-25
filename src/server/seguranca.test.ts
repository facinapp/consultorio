import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { TABELAS_DO_TENANT } from "./routes/auth.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra
// nunca alcança os dados de outro consultório, nenhuma rota aberta devolve
// observação clínica ou nome de outro paciente, e o consentimento é sempre
// do próprio paciente (LGPD art. 11). Aqui o pedido vai SEM o token
// automático dos outros testes: cada chamada leva só o que o teste passa.

const SUPORTE = "token-do-suporte-com-mais-de-24-caracteres";

/** Próximo dia de semana (seg–sex): o consultório abre e cabe o dia todo. */
function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    const texto = await res.text();
    let json: Record<string, any> = {};
    try { json = JSON.parse(texto); } catch { /* HTML */ }
    return { status: res.status, body: json, texto, headers: res.headers };
  };
  return { req, sqlite };
}

let contas = 0;
async function criarConsultorio(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const email = `dono${n}@consultorio.com`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_consultorio: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

/** Um tipo de consulta e um profissional do consultório. */
async function primeiros(req: ReturnType<typeof setup>["req"], tenant: string) {
  const t = await req("GET", `/api/public/tipos?tenant=${tenant}`);
  const tipo = (t.body.tipos as Array<{ id: number; name: string }>).find((x) => x.name === "Consulta Geral")!.id;
  const p = await req("GET", `/api/public/profissionais?tenant=${tenant}`);
  return { tipo, profissional: p.body.profissionais[0].id as number };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail do dono não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: "qualquer@consultorio.com", email_verified: true }),
  });
  assert.equal(semId.status, 503);

  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarConsultorio(req, "Consultório da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "atacante", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(vitima.email) as { google_sub: string };
  assert.equal(conta.google_sub, "", "o google_sub da vítima foi trocado por um token forjado");
  // As rotas antigas do Access e de criar consultório com e-mail de terceiro saíram.
  assert.equal((await req("POST", "/api/auth/access/token", {})).status, 401);
  assert.equal((await req("POST", "/api/auth/tenants", { nome_consultorio: "Outro", email: "terceiro@x.com" }, vitima.auth)).status, 404);
});

test("setup: PIN de outro consultório dá 404; consultório cadastrado sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "consultorio-alheio" });
  assert.equal(naoExiste.status, 404);
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth WHERE tenant_id = 'consultorio-alheio'").get() as { n: number }).n,
    0, "o setup reservou o PIN de um consultório que ainda não existe",
  );
  const vitima = await criarConsultorio(req, "Consultório Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 401);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do consultório foi gravado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // O `default` também não cria PIN sem token (nem numa instalação nova).
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 401);
  // Logado na conta, o dono cria o PIN dele (uma vez).
  const doDono = await req("POST", "/api/owner/setup", { pin: "864200" }, vitima.auth);
  assert.equal(doDono.status, 200, JSON.stringify(doDono.body));
  assert.equal((await req("POST", "/api/owner/setup", { pin: "111111" }, vitima.auth)).status, 409);
  assert.equal((await req("POST", "/api/owner/login", { pin: "864200" }, { "x-facin-tenant": vitima.tenant })).status, 200);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outro consultório também", async () => {
  const { req } = setup({
    // Resto do ambiente antigo: não abre mais nada.
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
    FACIN_OWNER_PIN: "1234",
    FACIN_JWT_SECRET: "segredo-global-do-worker-123456",
  });
  assert.equal((await req("GET", "/api/owner/resumo")).status, 401);
  assert.equal((await req("GET", "/api/settings")).status, 401);
  assert.equal((await req("GET", "/api/mensagens")).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "1234" })).status, 401, "PIN global do Worker ainda entra");
  const { signOwnerToken } = await import("./core/cripto.ts");
  const comSegredoGlobal = await signOwnerToken("segredo-global-do-worker-123456", "default");
  assert.equal((await req("GET", "/api/owner/resumo", undefined, { authorization: `Bearer ${comSegredoGlobal}` })).status, 401);
  const a = await criarConsultorio(req, "Consultório A");
  const b = await criarConsultorio(req, "Consultório B");
  assert.equal((await req("GET", "/api/owner/pacientes", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/pacientes", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal((await req("GET", "/api/owner/pacientes", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("PUT", "/api/suporte/acesso/default", { pin: "246800" }, { authorization: `Bearer ${SUPORTE}` })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246800" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const loja = await criarConsultorio(req, "Consultório Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_consultorio: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_consultorio: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("pbkdf2: PIN e senha no hash antigo entram e são refeitos em PBKDF2", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Hash");
  const sal = "abcd";
  const legado = async (v: string) => {
    const dig = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sal}:${v}`));
    return `${sal}$${Buffer.from(dig).toString("hex")}`;
  };
  sqlite.prepare("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?").run(await legado("senha123"), loja.email);
  const r = await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const novo = sqlite.prepare("SELECT senha_hash FROM tenant_contas WHERE email = ?").get(loja.email) as { senha_hash: string };
  assert.match(novo.senha_hash, /^pbkdf2\$/);

  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await legado("4321"), loja.tenant);
  const pin = await req("POST", "/api/owner/login", { pin: "4321" }, { "x-facin-tenant": loja.tenant });
  assert.equal(pin.status, 200, JSON.stringify(pin.body));
  const pinNovo = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(loja.tenant) as { pin_hash: string };
  assert.match(pinNovo.pin_hash, /^pbkdf2\$/);
});

test("isolamento: remarcar com profissional de outro consultório é recusado e nomes alheios não vazam", async () => {
  const { req, sqlite } = setup();
  const a = await criarConsultorio(req, "Consultório Isola A");
  const b = await criarConsultorio(req, "Consultório Isola B");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  sqlite.prepare("UPDATE profissionais SET name = 'Profissional Secreto' WHERE id = ?").run(doB.profissional);
  const data = proximoDiaUtil();
  const marcado = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, {
    nome: "Paciente A", telefone: "(81) 99999-1000", tipo_id: doA.tipo, profissional_id: doA.profissional,
    data, hora: "08:00", termo_aceito: true,
  });
  assert.equal(marcado.status, 201, JSON.stringify(marcado.body));
  const remarcar = await req("POST", `/api/public/agendamentos/${marcado.body.identifier}/remarcar?tenant=${a.tenant}`, {
    telefone: "(81) 99999-1000", data, hora: "10:00", profissional_id: doB.profissional,
  });
  assert.equal(remarcar.status, 400);
  assert.ok(!remarcar.texto.includes("Profissional Secreto"));
  const salvo = sqlite.prepare("SELECT profissional_id FROM agendamentos WHERE identifier = ? AND tenant_id = ?")
    .get(marcado.body.identifier, a.tenant) as { profissional_id: number };
  assert.equal(salvo.profissional_id, doA.profissional);

  // Folga para profissional de outro consultório é recusada.
  const folga = await req("POST", "/api/settings/folgas", { profissional_id: doB.profissional, dia_semana: 1 }, a.auth);
  assert.equal(folga.status, 404);
  // Mensagem para paciente de outro consultório não gera envio.
  const pacienteB = sqlite.prepare("INSERT INTO pacientes (tenant_id, name, phone) VALUES (?, 'Paciente de B', '81900001111')").run(b.tenant);
  const msg = await req("POST", "/api/mensagens", { titulo: "Oi", mensagem: "Olá {nome}", paciente_id: Number(pacienteB.lastInsertRowid) }, a.auth);
  assert.ok(msg.status === 400 || msg.status === 404 || msg.body.envios === 0, JSON.stringify(msg.body));
  const enviosAlheios = sqlite.prepare("SELECT COUNT(*) as n FROM mensagem_envios WHERE tenant_id = ? AND paciente_id = ?")
    .get(a.tenant, Number(pacienteB.lastInsertRowid)) as { n: number };
  assert.equal(enviosAlheios.n, 0);

  // Uma linha antiga que aponte para o profissional de B não mostra o nome dele no painel de A.
  sqlite.prepare("UPDATE agendamentos SET profissional_id = ? WHERE identifier = ? AND tenant_id = ?")
    .run(doB.profissional, marcado.body.identifier, a.tenant);
  const lista = await req("GET", "/api/owner/agendamentos", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.ok(!lista.texto.includes("Profissional Secreto"), "nome do profissional de outro consultório vazou");
  const doDia = await req("GET", `/api/owner/agendamentos?data=${data}`, undefined, a.auth);
  assert.ok(!doDia.texto.includes("Profissional Secreto"), "nome vazou na agenda do dia");
  const fila = await req("GET", "/api/lembretes", undefined, a.auth);
  assert.ok(!fila.texto.includes("Profissional Secreto"), "nome vazou na fila de lembretes");
});

test("público: observações, telefone e nome do paciente nunca saem pelas rotas abertas", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Privado");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const telefone = "(81) 98888-7777";
  const primeira = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Maria Sigilo", telefone, tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true, observacoes: "suspeita-de-depressao",
  });
  assert.equal(primeira.status, 201, JSON.stringify(primeira.body));
  // O dono anota observação clínica numa consulta marcada no painel.
  const painel = await req("POST", "/api/owner/agendamentos", {
    nome: "Maria Sigilo", telefone, tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "15:00", observacoes: "diagnostico-cid-f32",
  }, loja.auth);
  assert.equal(painel.status, 201, JSON.stringify(painel.body));

  const proibidos = [
    "suspeita-de-depressao", "diagnostico-cid-f32", "observacoes", "Maria Sigilo", "81988887777",
    "paciente_id", "paciente_name", "paciente_phone", "total", "sinal_pix", "comissao",
  ];
  const semVazamento = (onde: string, texto: string, permitidos: string[] = []) => {
    for (const p of proibidos) if (!permitidos.includes(p)) assert.ok(!texto.includes(p), `${onde} vazou ${p}`);
  };

  // Só o telefone não abre a lista; telefone + código mostram só aquele agendamento, mínimo.
  const soTelefone = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(soTelefone.status, 400);
  semVazamento("meus-agendamentos sem código", soTelefone.texto);
  const codigoAlheio = await req("GET", `/api/public/meus-agendamentos?telefone=81911112222&codigo=${primeira.body.identifier}&tenant=${loja.tenant}`);
  assert.equal(codigoAlheio.body.agendamentos.length, 0);
  const meus = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&codigo=${primeira.body.identifier}&tenant=${loja.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, primeira.body.identifier);
  assert.deepEqual(Object.keys(meus.body.agendamentos[0]).sort(), ["end_time", "identifier", "profissional_name", "scheduled_date", "start_time", "status", "tipo_name"]);
  semVazamento("meus-agendamentos", meus.texto);

  const intruso = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Intruso", telefone, tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "14:00", termo_aceito: true,
  });
  assert.equal(intruso.status, 201, JSON.stringify(intruso.body));
  // Quem agenda recebe o valor e o Pix do PRÓPRIO agendamento; nada do paciente já cadastrado.
  semVazamento("agendamento público", intruso.texto, ["total", "sinal_pix"]);
  const paciente = sqlite.prepare("SELECT name FROM pacientes WHERE tenant_id = ? AND phone = '81988887777'").get(loja.tenant) as { name: string };
  assert.equal(paciente.name, "Maria Sigilo", "a agenda pública trocou o nome do paciente");

  // Conflito de horário não diz quem está no horário.
  const conflito = await req("POST", `/api/public/agendamentos/${primeira.body.identifier}/remarcar?tenant=${loja.tenant}`, {
    telefone, data: proximoDiaUtil(), hora: "15:00",
  });
  assert.equal(conflito.status, 409);
  semVazamento("conflito", conflito.texto);

  const remarcado = await req("POST", `/api/public/agendamentos/${primeira.body.identifier}/remarcar?tenant=${loja.tenant}`, {
    telefone, data: proximoDiaUtil(), hora: "11:00",
  });
  assert.equal(remarcado.status, 200, JSON.stringify(remarcado.body));
  semVazamento("remarcar", remarcado.texto);

  // Sem o código certo, o telefone sozinho não remarca nem cancela.
  const semCodigo = await req("POST", `/api/public/agendamentos/AGD-999-ABCDEF/cancelar?tenant=${loja.tenant}`, { telefone });
  assert.equal(semCodigo.status, 404);
  const outroTelefone = await req("POST", `/api/public/agendamentos/${primeira.body.identifier}/cancelar?tenant=${loja.tenant}`, {
    telefone: "(81) 91111-2222",
  });
  assert.equal(outroTelefone.status, 404);

  // Varrer telefones esbarra no limite por IP.
  let ultimo = 0;
  for (let i = 0; i < 25; i++) {
    ultimo = (await req("GET", `/api/public/meus-agendamentos?telefone=819000000${String(i).padStart(2, "0")}&codigo=AGD-${i}-ABCDEF&tenant=${loja.tenant}`, undefined, { "cf-connecting-ip": "203.0.113.77" })).status;
  }
  assert.equal(ultimo, 429);
});

test("consentimento: desmarcado não agenda; marcado grava data e versão; o painel nunca aceita pelo paciente", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Termo");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const base = { tipo_id: tipo, profissional_id: profissional, data: proximoDiaUtil() };

  const semTermo = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    ...base, nome: "Sem Termo", telefone: "(81) 97000-0001", hora: "08:00",
  });
  assert.equal(semTermo.status, 400);
  const termoTexto = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    ...base, nome: "Termo Texto", telefone: "(81) 97000-0001", hora: "08:00", termo_aceito: "true",
  });
  assert.equal(termoTexto.status, 400, "só o true do checkbox conta como aceite");

  const aceito = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    ...base, nome: "Com Termo", telefone: "(81) 97000-0002", hora: "09:00", termo_aceito: true,
  });
  assert.equal(aceito.status, 201, JSON.stringify(aceito.body));
  const ag = sqlite.prepare("SELECT termo_aceito, termo_aceito_em, termo_versao FROM agendamentos WHERE identifier = ? AND tenant_id = ?")
    .get(aceito.body.identifier, loja.tenant) as { termo_aceito: number; termo_aceito_em: string; termo_versao: string };
  assert.equal(ag.termo_aceito, 1);
  assert.match(ag.termo_aceito_em, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.ok(ag.termo_versao.length > 0);
  const pac = sqlite.prepare("SELECT consentimento_em, consentimento_versao FROM pacientes WHERE tenant_id = ? AND phone = '81970000002'")
    .get(loja.tenant) as { consentimento_em: string; consentimento_versao: string };
  assert.match(pac.consentimento_em, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

  // Pelo painel, mesmo que o corpo diga termo_aceito: true, o aceite não é gravado.
  const painel = await req("POST", "/api/owner/agendamentos", {
    ...base, nome: "Do Painel", telefone: "(81) 97000-0003", hora: "10:00", termo_aceito: true,
  }, loja.auth);
  assert.equal(painel.status, 201, JSON.stringify(painel.body));
  const agPainel = sqlite.prepare("SELECT termo_aceito, termo_aceito_em FROM agendamentos WHERE identifier = ? AND tenant_id = ?")
    .get(painel.body.identifier, loja.tenant) as { termo_aceito: number; termo_aceito_em: string };
  assert.equal(agPainel.termo_aceito, 0);
  assert.equal(agPainel.termo_aceito_em, "");
  const pacPainel = sqlite.prepare("SELECT consentimento_em FROM pacientes WHERE tenant_id = ? AND phone = '81970000003'")
    .get(loja.tenant) as { consentimento_em: string };
  assert.equal(pacPainel.consentimento_em, "");
});

test("lgpd: o dono exporta e apaga um paciente com todo o histórico; outro consultório não", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Titular");
  const outro = await criarConsultorio(req, "Consultório Vizinho");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const telefone = "(81) 96000-1234";
  const marcado = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Joana Titular", telefone, tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true, observacoes: "nota-clinica-da-joana",
  });
  assert.equal(marcado.status, 201, JSON.stringify(marcado.body));
  const paciente = sqlite.prepare("SELECT id FROM pacientes WHERE tenant_id = ? AND phone = '81960001234'").get(loja.tenant) as { id: number };
  const msg = await req("POST", "/api/mensagens", { titulo: "Aviso", mensagem: "Oi {nome}", paciente_id: paciente.id }, loja.auth);
  assert.ok(msg.status === 200 || msg.status === 201, JSON.stringify(msg.body));
  const fila = sqlite.prepare("SELECT COUNT(*) as n FROM lembretes_fila WHERE tenant_id = ?").get(loja.tenant) as { n: number };
  assert.ok(fila.n > 0, "o agendamento deveria ter gerado lembretes");

  // Exportar: só com o token do próprio consultório.
  const url = `/api/owner/pacientes/${paciente.id}/exportar`;
  assert.equal((await req("GET", url, undefined, { "x-facin-tenant": loja.tenant })).status, 401);
  assert.equal((await req("GET", url, undefined, { authorization: outro.auth.authorization, "x-facin-tenant": loja.tenant })).status, 401);
  assert.equal((await req("GET", url, undefined, outro.auth)).status, 404, "o vizinho exportou paciente de outro consultório");
  const exp = await req("GET", url, undefined, loja.auth);
  assert.equal(exp.status, 200, exp.texto);
  assert.match(String(exp.headers.get("content-disposition")), /attachment; filename="paciente-\d+\.json"/);
  assert.equal(exp.body.paciente.name, "Joana Titular");
  assert.equal(exp.body.paciente.phone, "81960001234");
  assert.equal(exp.body.agendamentos.length, 1);
  assert.equal(exp.body.agendamentos[0].observacoes, "nota-clinica-da-joana");
  assert.match(exp.body.agendamentos[0].termo_aceito_em, /^\d{4}-/);
  assert.ok(exp.body.lembretes.length > 0);
  assert.equal(exp.body.mensagens.length, 1);
  assert.equal(exp.body.controlador, "Consultório Titular");

  // Apagar: o vizinho não apaga; sem token, 401; o dono apaga tudo.
  assert.equal((await req("DELETE", `/api/owner/pacientes/${paciente.id}`, undefined, outro.auth)).status, 404);
  assert.equal((await req("DELETE", `/api/owner/pacientes/${paciente.id}`, undefined, { "x-facin-tenant": loja.tenant })).status, 401);
  const apagou = await req("DELETE", `/api/owner/pacientes/${paciente.id}`, undefined, loja.auth);
  assert.equal(apagou.status, 200, apagou.texto);
  for (const [tabela, where] of [
    ["pacientes", "id = ?"],
    ["agendamentos", "paciente_id = ?"],
    ["mensagem_envios", "paciente_id = ?"],
  ] as const) {
    const n = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE ${where}`).get(paciente.id) as { n: number };
    assert.equal(n.n, 0, `${tabela} ficou com dado do paciente apagado`);
  }
  const restoFila = sqlite.prepare("SELECT COUNT(*) as n FROM lembretes_fila WHERE tenant_id = ?").get(loja.tenant) as { n: number };
  assert.equal(restoFila.n, 0, "lembretes do paciente apagado ficaram na fila");
  const busca = sqlite.prepare("SELECT COUNT(*) as n FROM agendamentos WHERE observacoes LIKE '%nota-clinica-da-joana%'").get() as { n: number };
  assert.equal(busca.n, 0);
  assert.equal((await req("GET", url, undefined, loja.auth)).status, 404);
});

test("privacidade: consultório é controlador, facin é operador, e o titular tem contato", async () => {
  const { req } = setup();
  const r = await req("GET", "/privacidade");
  assert.equal(r.status, 200);
  assert.match(r.texto, /controlador/i);
  assert.match(r.texto, /operador/i);
  assert.match(r.texto, /titular/i);
  assert.match(r.texto, /mailto:[^"]+@/);
  assert.match(r.texto, /art\. 11/);
});

test("pix: consultório cadastrado nunca usa o Pix do Worker; usa o dele", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE", FACIN_SHOP_NAME: "Consultório Piloto" });
  const loja = await criarConsultorio(req, "Consultório Pix");
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 10 }, loja.auth)).status, 200);
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const agendar = (hora: string, telefone: string) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Paciente Pix", telefone, tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora, termo_aceito: true,
  });
  const semPix = await agendar("08:00", "(81) 97777-0001");
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);
  assert.equal(vitrine.body.nome, "Consultório Pix", "o nome do Worker apareceu na vitrine de outro consultório");

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, loja.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dono@consultoriopix.com", pix_nome: "Consultorio Pix", pix_cidade: "RECIFE" }, loja.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await agendar("10:00", "(81) 97777-0002");
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_payload).includes("dono@consultoriopix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));

  // O piloto `default` segue com o Pix do Worker até cadastrar o dele.
  const piloto = await req("POST", "/api/public/agendamentos", {
    nome: "Paciente Piloto", telefone: "(81) 97777-0003", tipo_id: 1, profissional_id: 1,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(piloto.status, 201, JSON.stringify(piloto.body));
});

test("identificador: agendamentos ao mesmo tempo não repetem o AGD-N nem dão erro", async () => {
  const { req } = setup();
  const a = await criarConsultorio(req, "Consultório Um");
  const b = await criarConsultorio(req, "Consultório Dois");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  const data = proximoDiaUtil();
  const horas = ["08:00", "10:00", "12:00", "14:00", "16:00", "18:00"];
  const pedidos = horas.flatMap((hora, i) => [a, b].map((loja, j) => {
    const ids = loja === a ? doA : doB;
    return req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Paciente ${i}${j}`, telefone: `(81) 96666-00${i}${j}`, tipo_id: ids.tipo,
      profissional_id: ids.profissional, data, hora, termo_aceito: true,
    });
  }));
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o dono não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  const loja = await criarConsultorio(req, "Consultório Plano");
  for (const metodo of ["POST", "PUT", "PATCH"]) {
    const dono = await req(metodo, "/api/owner/plano", { plano: "pago" }, loja.auth);
    assert.equal(dono.status, 403);
  }
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "gratis");
  const peloDono = await req("PUT", `/api/suporte/plano/${loja.tenant}`, { plano: "pago" }, loja.auth);
  assert.equal(peloDono.status, 401);
  const semSegredo = setup();
  assert.equal((await semSegredo.req("PUT", "/api/suporte/plano/default", { plano: "pago" }, { authorization: `Bearer ${SUPORTE}` })).status, 404);
  const suporte = await req("PUT", `/api/suporte/plano/${loja.tenant}`, { plano: "pago" }, { authorization: `Bearer ${SUPORTE}` });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "pago");
});

test("endereço: a lista de tabelas da troca cobre toda tabela com tenant_id do schema", () => {
  const { sqlite } = setup();
  const tabelas = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>)
    .map((t) => t.name)
    .filter((nome) => (sqlite.prepare(`PRAGMA table_info(${nome})`).all() as Array<{ name: string }>).some((c) => c.name === "tenant_id"));
  // `tenants` é a própria linha do endereço: a troca atualiza ela à parte.
  const faltando = tabelas.filter((t) => t !== "tenants" && !TABELAS_DO_TENANT.includes(t));
  assert.deepEqual(faltando, [], `a troca de endereço esquece: ${faltando.join(", ")}`);
});

test("endereço: troca uma vez só, leva pacientes e histórico clínico, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  const loja = await criarConsultorio(req, "Consultório Endereço");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Paciente", telefone: "(81) 95555-0000", tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true, observacoes: "historico-clinico",
  });
  assert.equal(r.status, 201);
  sqlite.prepare("INSERT INTO uso_mensal (tenant_id, mes, consultas_concluidas) VALUES (?, '2026-12', 3)").run(loja.tenant);
  sqlite.prepare("INSERT INTO uso_eventos (tenant_id, agendamento_id, mes) VALUES (?, 1, '2026-12')").run(loja.tenant);
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES (?, 'gratis')").run(loja.tenant);
  // Só linhas soltas de plano/uso do endereço novo (lidas por rota sem dono) saem na troca.
  sqlite.prepare("INSERT INTO uso_mensal (tenant_id, mes, consultas_concluidas) VALUES ('endereco-novo', '2026-12', 99)").run();
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('endereco-novo', 'gratis')").run();
  // Configurações de um endereço já são de alguém: a troca recusa e não apaga.
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome) VALUES ('endereco-com-dono', 'Fantasma')").run();
  const comDono = await req("POST", "/api/auth/slug", { slug: "endereco-com-dono" }, loja.auth);
  assert.equal(comDono.status, 409);
  assert.equal((sqlite.prepare("SELECT nome FROM configuracoes WHERE tenant_id = 'endereco-com-dono'").get() as { nome: string }).nome, "Fantasma");

  const semToken = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, { "x-facin-tenant": loja.tenant });
  assert.equal(semToken.status, 401);
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of TABELAS_DO_TENANT) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT consultas_concluidas as n FROM uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { n: number };
  assert.equal(uso.n, 3);
  const cfg = sqlite.prepare("SELECT nome FROM configuracoes WHERE tenant_id = 'endereco-novo'").get() as { nome: string };
  assert.equal(cfg.nome, "Consultório Endereço");
  const historico = sqlite.prepare("SELECT COUNT(*) as n FROM agendamentos WHERE tenant_id = 'endereco-novo' AND observacoes = 'historico-clinico'").get() as { n: number };
  assert.equal(historico.n, 1);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  const pacientes = await req("GET", "/api/owner/pacientes", undefined, novoAuth);
  assert.equal(pacientes.status, 200);
  assert.equal(pacientes.body.pacientes.length, 1);
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarConsultorio(req, "Consultório Pago");
  await req("PUT", `/api/suporte/plano/${paga.tenant}`, { plano: "pago" }, { authorization: `Bearer ${SUPORTE}` });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);

  // Tenant sem linha em `tenants` (o piloto) não troca o endereço.
  sqlite.prepare("INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 'segredo-piloto-de-teste')").run();
  const { signOwnerToken } = await import("./core/cripto.ts");
  const piloto = await req("POST", "/api/auth/slug", { slug: "piloto-novo" }, {
    authorization: `Bearer ${await signOwnerToken("segredo-piloto-de-teste", "default")}`,
  });
  assert.equal(piloto.status, 403);
});

/** Consultório antigo do setup de PIN de antes do cadastro: acesso, pacientes
 * e agendamentos, mas sem linha em `tenants`. */
async function consultorioOrfao(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)").run(slug, await hashPin("4826"), `segredo-antigo-${slug}`);
  const pac = sqlite.prepare("INSERT INTO pacientes (tenant_id, name, phone) VALUES (?, 'Paciente Antigo', '81944440000')").run(slug);
  sqlite.prepare(
    "INSERT INTO agendamentos (tenant_id, identifier, paciente_id, tipo_id, profissional_id, scheduled_date, start_time, end_time, status, observacoes) VALUES (?, 'AGD-9001', ?, 1, 1, '2027-01-04', '08:00', '08:30', 'agendado', 'observacao-clinica-antiga')",
  ).run(slug, Number(pac.lastInsertRowid));
}

function contagens(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  const n = (t: string) => (sqlite.prepare(`SELECT COUNT(*) as n FROM ${t} WHERE tenant_id = ?`).get(slug) as { n: number }).n;
  return { owner_auth: n("owner_auth"), pacientes: n("pacientes"), agendamentos: n("agendamentos") };
}

test("endereço: troca para o endereço de um consultório antigo sem linha em tenants é 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  await consultorioOrfao(sqlite, "clinica-legada");
  const antes = contagens(sqlite, "clinica-legada");
  const novo = await criarConsultorio(req, "Consultório Recém Chegado");
  const troca = await req("POST", "/api/auth/slug", { slug: "clinica-legada" }, novo.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  assert.deepEqual(contagens(sqlite, "clinica-legada"), antes, "a troca apagou dados do consultório antigo");
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'clinica-legada'").get() as { jwt_secret: string };
  assert.equal(segredo.jwt_secret, "segredo-antigo-clinica-legada");
  // O dono antigo continua entrando com o PIN dele.
  assert.equal((await req("POST", "/api/owner/login", { pin: "4826" }, { "x-facin-tenant": "clinica-legada" })).status, 200);
});

test("cadastro: nome que vira o endereço de um consultório antigo nunca recebe o acesso dele", async () => {
  const { req, sqlite } = setup();
  await consultorioOrfao(sqlite, "clinica-legada");
  const r = await req("POST", "/api/auth/cadastro", {
    email: "novo@clinica.com", senha: "senha123", nome_consultorio: "Clínica Legada",
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "clinica-legada", "o cadastro novo ficou com o endereço do consultório antigo");
  const alvo = await req("GET", "/api/owner/pacientes", undefined, {
    authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "clinica-legada",
  });
  assert.equal(alvo.status, 401);
  assert.ok(!alvo.texto.includes("observacao-clinica-antiga"));
  const proprio = await req("GET", "/api/owner/pacientes", undefined, {
    authorization: `Bearer ${r.body.token}`, "x-facin-tenant": r.body.tenant,
  });
  assert.equal(proprio.status, 200);
  assert.ok(!proprio.texto.includes("observacao-clinica-antiga"));
  assert.equal(contagens(sqlite, "clinica-legada").pacientes, 1);
});

test("migração: consultório antigo com acesso ganha a linha em tenants (o piloto não)", async () => {
  const { sqlite } = setup();
  await consultorioOrfao(sqlite, "clinica-legada");
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 'x')").run();
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("./migrations/0002_seguranca.sql", import.meta.url), "utf-8")
    .split("\n").filter((l) => l.startsWith("INSERT OR IGNORE INTO tenants"));
  assert.equal(sql.length, 5);
  for (const l of sql) sqlite.exec(l);
  for (const l of sql) sqlite.exec(l);
  const linhas = sqlite.prepare("SELECT tenant_id FROM tenants WHERE tenant_id IN ('clinica-legada', 'default')").all() as Array<{ tenant_id: string }>;
  assert.deepEqual(linhas.map((l) => l.tenant_id), ["clinica-legada"]);
});

test("limite: 30 PINs errados em paralelo, no máximo 5 conferidos; o bloqueio seguinte dobra", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Rajada");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "753100" }, loja.auth)).status, 200);
  const rajada = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(1000 + i) }, { "x-facin-tenant": loja.tenant, "cf-connecting-ip": `192.0.2.${i}` })));
  const conferidos = rajada.filter((r) => r.status !== 429).length;
  assert.ok(conferidos <= 5, `${conferidos} PINs foram conferidos na rajada`);
  assert.equal((await req("POST", "/api/owner/login", { pin: "753100" }, { "x-facin-tenant": loja.tenant })).status, 429);
  const linha = sqlite.prepare("SELECT bloqueado_ate FROM tentativas_login WHERE chave = ?").get(`pin:${loja.tenant}`) as { bloqueado_ate: number };
  assert.ok(linha.bloqueado_ate > Date.now() + 10 * 60 * 1000);
});

test("público: 30 agendamentos por hora por IP; consultório que não existe é 404 sem criar nada", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Agenda Cheia");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const status: number[] = [];
  for (let i = 0; i < 32; i++) {
    // Mesmo horário: depois da vaga, os outros entram na lista de espera (201).
    const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Robô ${i}`, telefone: `(81) 93333-00${String(i).padStart(2, "0")}`, tipo_id: tipo, profissional_id: profissional,
      data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
    }, { "cf-connecting-ip": "203.0.113.200" });
    status.push(r.status);
  }
  assert.equal(status.filter((s) => s === 201).length, 30, status.join(","));
  assert.equal(status[30], 429);
  // Outro IP segue agendando: não há teto global que trave o consultório.
  const outro = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Paciente Real", telefone: "(81) 93333-9999", tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "15:00", termo_aceito: true,
  }, { "cf-connecting-ip": "203.0.113.201" });
  assert.equal(outro.status, 201, JSON.stringify(outro.body));

  for (const [metodo, rota] of [
    ["GET", "/api/public/loja"], ["GET", "/api/public/tipos"], ["POST", "/api/public/agendamentos"],
    ["GET", "/api/public/meus-agendamentos?telefone=81999990000&codigo=AGD-1"],
  ] as const) {
    const sep = rota.includes("?") ? "&" : "?";
    const r = await req(metodo, `${rota}${sep}tenant=ninguem-aqui`, metodo === "POST" ? {
      nome: "X", telefone: "(81) 99999-0000", tipo_id: 1, profissional_id: 1, data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
    } : undefined);
    assert.equal(r.status, 404, `${rota}: ${r.status}`);
  }
  for (const tabela of TABELAS_DO_TENANT) {
    const n = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = 'ninguem-aqui'`).get() as { n: number };
    assert.equal(n.n, 0, `${tabela} ganhou linha de um consultório que não existe`);
  }
});

test("consentimento: agendar com o telefone de um paciente já cadastrado não consente por ele", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Consente");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  // Paciente cadastrado pelo dono, sem consentimento registrado.
  const painel = await req("POST", "/api/owner/agendamentos", {
    nome: "Paciente Real", telefone: "(81) 94444-1234", tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "08:00",
  }, loja.auth);
  assert.equal(painel.status, 201, JSON.stringify(painel.body));
  const anonimo = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Outra Pessoa", telefone: "(81) 94444-1234", tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "10:00", termo_aceito: true,
  });
  assert.equal(anonimo.status, 201, JSON.stringify(anonimo.body));
  const pac = sqlite.prepare("SELECT name, consentimento_em FROM pacientes WHERE tenant_id = ? AND phone = '81944441234'").get(loja.tenant) as { name: string; consentimento_em: string };
  assert.equal(pac.name, "Paciente Real");
  assert.equal(pac.consentimento_em, "", "o anônimo gravou consentimento no cadastro do paciente");
  // O aceite de quem marcou fica no agendamento dele.
  const ag = sqlite.prepare("SELECT termo_aceito FROM agendamentos WHERE identifier = ? AND tenant_id = ?").get(anonimo.body.identifier, loja.tenant) as { termo_aceito: number };
  assert.equal(ag.termo_aceito, 1);
});

test("google: e-mail cadastrado antes com senha não é ligado nem aberto pelo Google (409)", async (t) => {
  const original = globalThis.fetch;
  const CLIENTE = "cliente.apps.googleusercontent.com";
  let conta = { sub: "google-da-vitima", email: "vitima@consultorio.com" };
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: CLIENTE, iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), sub: conta.sub, email: conta.email, name: "Vítima",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: CLIENTE });
  // O atacante cadastra antes o e-mail da vítima com uma senha dele.
  const atacante = await req("POST", "/api/auth/cadastro", {
    email: "vitima@consultorio.com", senha: "senha-do-atacante", nome_consultorio: "Consultório Armadilha",
  });
  assert.equal(atacante.status, 201);
  const entrada = await req("POST", "/api/auth/google", { id_token: "token-valido" });
  assert.equal(entrada.status, 409, JSON.stringify(entrada.body));
  assert.equal(entrada.body.token, undefined);
  const linha = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = 'vitima@consultorio.com'").get() as { google_sub: string };
  assert.equal(linha.google_sub, "", "o Google foi ligado a uma conta de e-mail não confirmado");

  // Conta criada pelo Google entra de novo pelo mesmo google_sub.
  conta = { sub: "google-novo", email: "novo@consultorio.com" };
  const criada = await req("POST", "/api/auth/google", { id_token: "token-valido", nome_consultorio: "Consultório Google" });
  assert.equal(criada.status, 201, JSON.stringify(criada.body));
  const deNovo = await req("POST", "/api/auth/google", { id_token: "token-valido" });
  assert.equal(deNovo.status, 200);
  assert.equal(deNovo.body.tenant, criada.body.tenant);
});

test("piloto: numa instalação nova o primeiro visitante não cria o PIN; o suporte cria e derruba tokens antigos", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth").get() as { n: number }).n, 0);
  const anonimo = await req("POST", "/api/owner/setup", { pin: "9999" });
  assert.equal(anonimo.status, 401);
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth").get() as { n: number }).n, 0);
  assert.equal((await req("POST", "/api/owner/login", { pin: "9999" })).status, 401);

  // Só com o segredo do suporte; um dono logado não usa a rota.
  const loja = await criarConsultorio(req, "Consultório Trancado");
  assert.equal((await req("PUT", "/api/suporte/acesso/default", { pin: "2468" }, loja.auth)).status, 401);
  assert.equal((await req("PUT", "/api/suporte/acesso/ninguem-aqui", { pin: "2468" }, { authorization: `Bearer ${SUPORTE}` })).status, 404);
  assert.equal((await req("PUT", "/api/suporte/acesso/default", { pin: "2468" }, { authorization: `Bearer ${SUPORTE}` })).status, 400, "PIN novo de 4 dígitos");
  assert.equal((await req("PUT", "/api/suporte/acesso/default", { pin: "246800" }, { authorization: `Bearer ${SUPORTE}` })).status, 200);
  const login = await req("POST", "/api/owner/login", { pin: "246800" });
  assert.equal(login.status, 200);
  assert.equal((await req("GET", "/api/owner/pacientes", undefined, { authorization: `Bearer ${login.body.token}` })).status, 200);

  // Trocar o PIN pelo suporte derruba o token emitido antes.
  assert.equal((await req("PUT", `/api/suporte/acesso/${loja.tenant}`, { pin: "135700" }, { authorization: `Bearer ${SUPORTE}` })).status, 200);
  assert.equal((await req("GET", "/api/owner/pacientes", undefined, loja.auth)).status, 401, "o token antigo continuou valendo");
  const novo = await req("POST", "/api/owner/login", { pin: "135700" }, { "x-facin-tenant": loja.tenant });
  assert.equal(novo.status, 200);
  assert.equal((await req("GET", "/api/owner/pacientes", undefined, { authorization: `Bearer ${novo.body.token}`, "x-facin-tenant": loja.tenant })).status, 200);
});

test("endereço: com o thelinkpays ligado, quem já pagou lá não troca o endereço", async (t) => {
  const original = globalThis.fetch;
  let plano = "paid";
  globalThis.fetch = (async () => new Response(JSON.stringify({ plan: plano, account: "x" }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ THELINKPAYS_SECRET: "tlp_sk_teste_123", THELINKPAYS_URL: "https://thelinkpays.test" });
  const loja = await criarConsultorio(req, "Consultório Pagou Lá");
  // O plano local ainda diz grátis: o dono pagou e não voltou ao painel.
  const troca = await req("POST", "/api/auth/slug", { slug: "fugiu-do-pago" }, loja.auth);
  assert.equal(troca.status, 403, JSON.stringify(troca.body));
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM tenants WHERE tenant_id = 'fugiu-do-pago'").get() as { n: number }).n, 0);
  plano = "free";
  const outra = await criarConsultorio(req, "Consultório Grátis Lá");
  assert.equal((await req("POST", "/api/auth/slug", { slug: "gratis-novo" }, outra.auth)).status, 200);
});

/* ---------- Rodada 3 da revisão independente ---------- */

/** O mesmo banco, com 0 a 4 ms de espera em cada instrução (como o D1 de
 * verdade): sem isso, o SQLite em memória nunca mostra corrida. */
function setupLento(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const espera = () => new Promise((r) => setTimeout(r, Math.random() * 4));
  const lento = {
    all: async (s: string, p?: unknown[]) => { await espera(); return db.all(s, p); },
    get: async (s: string, p?: unknown[]) => { await espera(); return db.get(s, p); },
    run: async (s: string, p?: unknown[]) => { await espera(); return db.run(s, p); },
    exec: async (s: string) => { await espera(); return db.exec(s); },
    batch: async (i: Array<[string, unknown[]?]>) => { await espera(); return db.batch(i); },
  };
  const app = createApp();
  const env = { DB: lento as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    const texto = await res.text();
    let json: Record<string, any> = {};
    try { json = JSON.parse(texto); } catch { /* HTML */ }
    return { status: res.status, body: json, texto };
  };
  return { req, sqlite };
}

test("google: id plantado na conta da vítima não abre com o token verdadeiro do atacante (outro e-mail)", async (t) => {
  const original = globalThis.fetch;
  const CLIENTE = "cliente.apps.googleusercontent.com";
  let conta = { sub: "id-do-atacante", email: "atacante@gmail.com" };
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: CLIENTE, iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), sub: conta.sub, email: conta.email, name: "Alguém",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: CLIENTE });
  const vitima = await criarConsultorio(req, "Consultório Plantado");
  // O código antigo gravava o google_sub de um token sem assinatura.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'id-do-atacante' WHERE tenant_id = ?").run(vitima.tenant);
  const ataque = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(ataque.status, 409, JSON.stringify(ataque.body));
  assert.equal(ataque.body.token, undefined);
  // E-mail igual (maiúsculas não importam): é o dono, entra.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'id-do-dono' WHERE tenant_id = ?").run(vitima.tenant);
  conta = { sub: "id-do-dono", email: vitima.email.toUpperCase() };
  const dono = await req("POST", "/api/auth/google", { id_token: "token-do-dono" });
  assert.equal(dono.status, 200, JSON.stringify(dono.body));
  assert.equal(dono.body.tenant, vitima.tenant);
});

test("pin: novo tem 6 a 8 dígitos; trocar pede o PIN atual ou a senha, e derruba os tokens antigos", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Troca PIN");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1234" }, loja.auth)).status, 400);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "12345" }, loja.auth)).status, 400);
  // Sem PIN ainda: o dono logado cria.
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "246813" }, loja.auth)).status, 200);
  // Já tem PIN: só o token (vazado, ou de um PIN plantado) não troca.
  const tokenAntigo = (await req("POST", "/api/owner/login", { pin: "246813" }, { "x-facin-tenant": loja.tenant })).body.token as string;
  const comAntigo = { authorization: `Bearer ${tokenAntigo}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "999999" }, comAntigo)).status, 401);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "999999", pin_atual: "000000" }, comAntigo)).status, 401);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "999999", senha: "errada99" }, comAntigo)).status, 401);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999" }, comAntigo)).status, 409);
  const troca = await req("PUT", "/api/owner/pin", { pin: "975310", pin_atual: "246813" }, comAntigo);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  assert.equal((await req("GET", "/api/owner/pacientes", undefined, comAntigo)).status, 401, "o token antigo continuou valendo");
  const novo = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/owner/pacientes", undefined, novo)).status, 200);
  // Com a senha da conta também troca.
  const pelaSenha = await req("PUT", "/api/owner/pin", { pin: "11223344", senha: "senha123" }, novo);
  assert.equal(pelaSenha.status, 200, JSON.stringify(pelaSenha.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "11223344" }, { "x-facin-tenant": loja.tenant })).status, 200);
  // PIN antigo de 4 dígitos (de antes) continua entrando.
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4826"), loja.tenant);
  assert.equal((await req("POST", "/api/owner/login", { pin: "4826" }, { "x-facin-tenant": loja.tenant })).status, 200);
});

test("limite público: erro de formulário não conta, IPv6 conta pelo /64, e a consulta é por consultório", async () => {
  const { req } = setup();
  const loja = await criarConsultorio(req, "Consultório Limite Novo");
  const outra = await criarConsultorio(req, "Consultório Vizinho");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const corpo = (i: number, extra: Record<string, unknown> = {}) => ({
    nome: `Paciente ${i}`, telefone: `(81) 97777-${String(1000 + i)}`, tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true, ...extra,
  });
  const wifi = { "cf-connecting-ip": "203.0.113.150" };
  for (let i = 0; i < 40; i++) {
    const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, corpo(i, { termo_aceito: false }), wifi);
    assert.equal(r.status, 400);
  }
  assert.equal((await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, corpo(99), wifi)).status, 201,
    "erros de formulário travaram quem está no mesmo Wi-Fi");

  const status: number[] = [];
  for (let i = 0; i < 31; i++) {
    const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, corpo(i), {
      "cf-connecting-ip": `2001:db8:abcd:12::${(i + 1).toString(16)}`,
    });
    status.push(r.status);
  }
  assert.equal(status.filter((s) => s === 201).length, 30, status.join(","));
  assert.equal(status[30], 429, "variar o endereço dentro do mesmo /64 passou do limite");

  const ip = { "cf-connecting-ip": "203.0.113.160" };
  let ultimo = 0;
  for (let i = 0; i < 21; i++) {
    ultimo = (await req("GET", `/api/public/meus-agendamentos?telefone=81977770000&codigo=AGD-${i}-ABCDEF&tenant=${loja.tenant}`, undefined, ip)).status;
  }
  assert.equal(ultimo, 429);
  // O mesmo IP continua consultando no outro consultório.
  assert.equal((await req("GET", `/api/public/meus-agendamentos?telefone=81977770000&codigo=AGD-1-ABCDEF&tenant=${outra.tenant}`, undefined, ip)).status, 200);
});

test("código: o formato antigo AGD-N não abre nem cancela pela agenda pública; o vizinho não é adivinhado", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Consultório Códigos");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const pac = sqlite.prepare("INSERT INTO pacientes (tenant_id, name, phone) VALUES (?, 'Paciente Antigo', '81966660000')").run(loja.tenant);
  sqlite.prepare(
    "INSERT INTO agendamentos (tenant_id, identifier, paciente_id, tipo_id, profissional_id, scheduled_date, start_time, end_time, status) VALUES (?, 'AGD-137', ?, ?, ?, ?, '08:00', '08:30', 'agendado')",
  ).run(loja.tenant, Number(pac.lastInsertRowid), tipo, profissional, proximoDiaUtil());
  const ver = await req("GET", `/api/public/meus-agendamentos?telefone=81966660000&codigo=AGD-137&tenant=${loja.tenant}`);
  assert.equal(ver.status, 400);
  assert.ok(String(ver.body.error).includes("fale com o consultório"));
  const cancelar = await req("POST", `/api/public/agendamentos/AGD-137/cancelar?tenant=${loja.tenant}`, { telefone: "81966660000" });
  assert.equal(cancelar.status, 400);
  const remarcar = await req("POST", `/api/public/agendamentos/agd-137/remarcar?tenant=${loja.tenant}`, {
    telefone: "81966660000", data: proximoDiaUtil(), hora: "10:00",
  });
  assert.equal(remarcar.status, 400);
  const linha = sqlite.prepare("SELECT status, start_time FROM agendamentos WHERE identifier = 'AGD-137'").get() as { status: string; start_time: string };
  assert.deepEqual({ ...linha }, { status: "agendado", start_time: "08:00" });
  // O dono continua vendo no painel.
  const painel = await req("GET", `/api/owner/agendamentos?data=${proximoDiaUtil()}`, undefined, loja.auth);
  assert.ok(painel.texto.includes("AGD-137"));

  // Enumeração: quem sabe o telefone da vizinha e tem um código próprio não acha o dela.
  const telVizinha = "(81) 96666-1111";
  const vizinha = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Vizinha", telefone: telVizinha, tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true,
  });
  const meu = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Curioso", telefone: "(81) 96666-2222", tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "10:00", termo_aceito: true,
  });
  const [prefixo, numero, sufixo] = String(meu.body.identifier).split("-");
  const palpites = [`${prefixo}-${Number(numero) - 1}`, `${prefixo}-${Number(numero) - 1}-${sufixo}`, `${prefixo}-${Number(numero) - 1}-AAAAAA`];
  for (const palpite of palpites) {
    const r = await req("GET", `/api/public/meus-agendamentos?telefone=81966661111&codigo=${palpite}&tenant=${loja.tenant}`);
    assert.ok(r.status === 400 || r.body.agendamentos?.length === 0, `${palpite} abriu o agendamento da vizinha`);
  }
  const certo = await req("GET", `/api/public/meus-agendamentos?telefone=81966661111&codigo=${vizinha.body.identifier}&tenant=${loja.tenant}`);
  assert.equal(certo.body.agendamentos.length, 1);
});

test("endereço: o antigo fica reservado depois da troca; cadastro e troca não pegam, e a agenda nele não cria nada", async () => {
  const { req, sqlite } = setup();
  const loja = await criarConsultorio(req, "Clinica Boa");
  assert.equal(loja.tenant, "clinica-boa");
  const troca = await req("POST", "/api/auth/slug", { slug: "clinica-nova" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  const cadastro = await req("POST", "/api/auth/cadastro", { email: "outro@clinica.com", senha: "senha123", nome_consultorio: "Clinica Boa" });
  assert.equal(cadastro.status, 201);
  assert.notEqual(cadastro.body.tenant, "clinica-boa", "o cadastro novo pegou o endereço antigo");
  const outro = { authorization: `Bearer ${cadastro.body.token}`, "x-facin-tenant": cadastro.body.tenant };
  assert.equal((await req("POST", "/api/auth/slug", { slug: "clinica-boa" }, outro)).status, 409);
  const vitrine = await req("GET", "/api/public/loja?tenant=clinica-boa");
  assert.equal(vitrine.status, 404);
  assert.equal(vitrine.body.tenant_novo, "clinica-nova");
  const agendar = await req("POST", "/api/public/agendamentos?tenant=clinica-boa", {
    nome: "Paciente", telefone: "(81) 95555-1212", tipo_id: 1, profissional_id: 1,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(agendar.status, 404);
  for (const tabela of TABELAS_DO_TENANT) {
    const n = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = 'clinica-boa'`).get() as { n: number };
    assert.equal(n.n, 0, `${tabela} ganhou linha no endereço antigo`);
  }
});

test("endereço: duas trocas ao mesmo tempo não partem o consultório em dois", async () => {
  const { req, sqlite } = setupLento();
  const loja = await criarConsultorio(req, "Consultório Duplo Clique");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  assert.equal((await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Paciente", telefone: "(81) 95555-3434", tipo_id: tipo, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  })).status, 201);
  const [x, y] = await Promise.all([
    req("POST", "/api/auth/slug", { slug: "destino-x" }, loja.auth),
    req("POST", "/api/auth/slug", { slug: "destino-y" }, loja.auth),
  ]);
  const ok = [x, y].filter((r) => r.status === 200);
  assert.equal(ok.length, 1, `${x.status} ${y.status}`);
  const destino = ok[0].body.tenant as string;
  const perdido = destino === "destino-x" ? "destino-y" : "destino-x";
  for (const tabela of ["tenants", ...TABELAS_DO_TENANT]) {
    const resto = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id IN (?, ?)`).get(loja.tenant, perdido) as { n: number };
    assert.equal(resto.n, 0, `${tabela} ficou fora de ${destino}`);
  }
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM pacientes WHERE tenant_id = ?").get(destino) as { n: number }).n, 1);
});

test("agenda: pedidos ao mesmo tempo para a última vaga não marcam dois no mesmo horário", async () => {
  const { req, sqlite } = setupLento();
  const loja = await criarConsultorio(req, "Consultório Vaga Única");
  const { tipo, profissional } = await primeiros(req, loja.tenant);
  const respostas = await Promise.all(Array.from({ length: 6 }, (_, i) =>
    req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Paciente ${i}`, telefone: `(81) 95555-50${String(i).padStart(2, "0")}`, tipo_id: tipo, profissional_id: profissional,
      data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
    }, { "cf-connecting-ip": `198.18.0.${i}` })));
  assert.ok(respostas.every((r) => r.status === 201), respostas.map((r) => r.status).join(","));
  const marcados = sqlite.prepare("SELECT COUNT(*) as n FROM agendamentos WHERE tenant_id = ? AND status = 'agendado'").get(loja.tenant) as { n: number };
  assert.equal(marcados.n, 1, "dois pacientes ficaram no mesmo horário");
  assert.equal(respostas.filter((r) => r.body.lista_espera === false).length, 1);
});

test("cadastro: o mesmo e-mail ao mesmo tempo dá um 201 e 409 nos outros, sem consultório pela metade", async () => {
  const { req, sqlite } = setupLento();
  const respostas = await Promise.all(Array.from({ length: 5 }, (_, i) =>
    req("POST", "/api/auth/cadastro", { email: "corrida@consultorio.com", senha: "senha123", nome_consultorio: "Corrida" }, {
      "cf-connecting-ip": `198.19.0.${i}`,
    })));
  assert.deepEqual(respostas.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
  const tenants = sqlite.prepare("SELECT COUNT(*) as n FROM tenants").get() as { n: number };
  const acessos = sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth").get() as { n: number };
  assert.equal(tenants.n, 1, "sobrou tenants sem conta ocupando endereço");
  assert.equal(acessos.n, 1);
});

test("login por PIN num consultório que não existe não grava tentativa", async () => {
  const { req, sqlite } = setup();
  for (let i = 0; i < 3; i++) {
    assert.equal((await req("POST", "/api/owner/login", { pin: "123456" }, { "x-facin-tenant": `fantasma-${i}` })).status, 401);
  }
  const n = sqlite.prepare("SELECT COUNT(*) as n FROM tentativas_login WHERE chave LIKE 'pin:fantasma-%'").get() as { n: number };
  assert.equal(n.n, 0);
});

test("migração: consultório antigo só com dados (configurações e pacientes) ganha a linha em tenants, com o nome", async () => {
  const { sqlite } = setup();
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome, whatsapp) VALUES ('leg-b', 'Clínica Leg B', '81999990000')").run();
  sqlite.prepare("INSERT INTO pacientes (tenant_id, name, phone) VALUES ('leg-c', 'Paciente', '81911110000')").run();
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('leg-d', ?, 'x')").run(await hashPin("4826"));
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome) VALUES ('leg-d', 'Clínica Leg D')").run();
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("./migrations/0002_seguranca.sql", import.meta.url), "utf-8")
    .split("\n").filter((l) => l.startsWith("INSERT OR IGNORE INTO tenants") || l.startsWith("CREATE TABLE IF NOT EXISTS slugs_antigos"));
  for (const l of sql) sqlite.exec(l);
  const linhas = sqlite.prepare("SELECT tenant_id, nome FROM tenants WHERE tenant_id LIKE 'leg-%' ORDER BY tenant_id").all() as Array<{ tenant_id: string; nome: string }>;
  assert.deepEqual(linhas.map((l) => [l.tenant_id, l.nome]), [["leg-b", "Clínica Leg B"], ["leg-c", ""], ["leg-d", "Clínica Leg D"]]);
});

test("migração: o aceite gravado pelo painel no código antigo é zerado; o do paciente fica", () => {
  const { sqlite } = setup();
  sqlite.prepare("INSERT INTO agendamentos (tenant_id, identifier, paciente_id, tipo_id, profissional_id, scheduled_date, start_time, end_time, status, origem, termo_aceito) VALUES ('t', 'AGD-1', 1, 1, 1, '2027-01-04', '08:00', '08:30', 'agendado', 'painel', 1)").run();
  sqlite.prepare("INSERT INTO agendamentos (tenant_id, identifier, paciente_id, tipo_id, profissional_id, scheduled_date, start_time, end_time, status, origem, termo_aceito, termo_aceito_em) VALUES ('t', 'AGD-2', 1, 1, 1, '2027-01-04', '09:00', '09:30', 'agendado', 'agendamento_publico', 1, '2026-12-01 10:00:00')").run();
  return import("node:fs").then(({ readFileSync }) => {
    const sql = readFileSync(new URL("./migrations/0002_seguranca.sql", import.meta.url), "utf-8")
      .split("\n").filter((l) => l.startsWith("UPDATE agendamentos SET termo_aceito"));
    assert.equal(sql.length, 1);
    sqlite.exec(sql[0]);
    const linhas = sqlite.prepare("SELECT identifier, termo_aceito FROM agendamentos ORDER BY identifier").all() as Array<{ identifier: string; termo_aceito: number }>;
    assert.deepEqual(linhas.map((l) => [l.identifier, l.termo_aceito]), [["AGD-1", 0], ["AGD-2", 1]]);
  });
});
