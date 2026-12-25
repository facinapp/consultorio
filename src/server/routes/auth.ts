/**
 * Auth de tenants — cadastro de consultórios, login e Google (Fase 3).
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta do consultório (e-mail + senha),
 *     o tenant com slug único e o seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta pelo google_sub; e-mail já cadastrado com senha e sem Google
 *     responde 409 (entre com a senha); senão cria o consultório.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Limites (core/limite.ts, `tentar`, contados antes de conferir): login com
 * 5 tentativas por e-mail ou 20 por IP em 15 min bloqueia, e cada bloqueio
 * seguido dobra; cadastro (e-mail ou Google) no máximo 5 por IP por hora.
 *
 * O token é um JWT HMAC com o segredo do tenant (`owner_auth.jwt_secret`),
 * criado junto com a conta. O login por conta nunca depende do PIN. Não há
 * mais entrada pelo Cloudflare Access nem /api/auth/tenants (que criava
 * consultório com e-mail de terceiros e devolvia o tenant de qualquer e-mail).
 */
import { Hono } from "hono";
import { get, run, batch } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { requireOwner } from "../lib/auth.ts";
import { vistaPlano } from "../lib/plg.ts";
import { thelinkpaysLigado, sincronizarPlano, planoThelinkpays } from "../lib/thelinkpays.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Tabelas com `tenant_id` que a troca de endereço move. Precisa listar
 * TODAS, inclusive os pacientes e o histórico clínico (agendamentos com
 * observações), plano, uso do mês, fila de lembretes e o acesso
 * (owner_auth), senão o consultório perde dado ou o plano na troca. O teste
 * de segurança confere esta lista contra o schema.sql.
 */
export const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "profissionais", "folgas_profissional",
  "tipos_consulta", "pacientes", "agendamentos", "lembretes_fila",
  "mensagens_agendadas", "mensagem_envios", "tenant_plano", "uso_mensal", "uso_eventos",
  "slugs_antigos",
];

/**
 * Tabelas que uma rota sem dono pode ter criado para um endereço que ainda
 * não é de ninguém (plano e uso do mês lidos com ?tenant=). São as ÚNICAS
 * que a troca de endereço pode apagar no destino, e só quando nenhuma outra
 * tabela tem linha dele.
 */
const TABELAS_SOLTAS = ["tenant_plano", "uso_mensal"];

/**
 * O endereço está em uso? "ocupado" quando QUALQUER tabela do tenant tem
 * linha dele (tenants, owner_auth, conta, configurações, pacientes,
 * agendamentos...): um consultório antigo pode ter dados e acesso sem linha
 * em `tenants` (setup de PIN de antes do cadastro). "soltas" quando só há
 * linhas de TABELAS_SOLTAS (e nenhum plano pago). Erro ao ler conta como
 * ocupado: na dúvida, nunca entrega o endereço.
 */
export async function usoDoEndereco(slug: string): Promise<"livre" | "soltas" | "ocupado"> {
  if (slug === DEFAULT_TENANT) return "ocupado";
  const temLinha = async (tabela: string): Promise<boolean> => {
    const row = await get<{ n: number }>(`SELECT 1 as n FROM ${tabela} WHERE tenant_id = ? LIMIT 1`, [slug])
      .catch(() => ({ n: 1 }));
    return !!row;
  };
  if (await temLinha("tenants")) return "ocupado";
  // Endereço que um consultório já usou fica reservado para sempre: os links,
  // o QR e o Pix do sinal que os pacientes têm apontam para ele.
  const antigo = await get<{ n: number }>("SELECT 1 as n FROM slugs_antigos WHERE slug = ?", [slug])
    .catch(() => ({ n: 1 }));
  if (antigo) return "ocupado";
  let soltas = false;
  for (const tabela of TABELAS_DO_TENANT) {
    if (!(await temLinha(tabela))) continue;
    if (!TABELAS_SOLTAS.includes(tabela)) return "ocupado";
    soltas = true;
  }
  if (!soltas) return "livre";
  const pago = await get<{ n: number }>("SELECT 1 as n FROM tenant_plano WHERE tenant_id = ? AND plano = 'pago'", [slug])
    .catch(() => ({ n: 1 }));
  return pago ? "ocupado" : "soltas";
}

/** Segredo do token de um tenant que JÁ tem conta (login). */
async function tenantSecret(tenant: string): Promise<string> {
  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (row?.jwt_secret) return row.jwt_secret;
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
  // Relê: se outro pedido criou a linha no meio, vale o segredo gravado.
  const again = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  );
  if (!again?.jwt_secret) throw new Error("Não foi possível criar a autenticação do consultório.");
  return again.jwt_secret;
}

/** Token da conta: assina só com o jwt_secret da linha owner_auth do tenant. */
async function issueToken(tenant: string): Promise<string> {
  return signOwnerToken(await tenantSecret(tenant), tenant, 24 * 60 * 60);
}

/** Endereço já é de alguém: o cadastro não cria nada e responde 409. */
export class EnderecoEmUso extends Error {}

/** E-mail já tem conta (dois cadastros ao mesmo tempo): 409, nada fica criado. */
export class EmailEmUso extends Error {}

/**
 * Cria o consultório de um cadastro novo (e-mail ou Google). Nunca entra num
 * endereço em uso (`usoDoEndereco`) nem reaproveita uma linha de
 * `owner_auth` que já existe: o token do cadastro novo nunca sai assinado
 * com o segredo de outro consultório.
 */
async function criarConsultorio(
  email: string, nomeConsultorio: string, googleSub?: string, senhaHash = "",
): Promise<string> {
  let slug = slugifyTenant(nomeConsultorio) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `consultorio-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  for (;;) {
    if ((await usoDoEndereco(candidate)) === "livre") {
      const res = await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeConsultorio]);
      if (res.changes) break;
    }
    candidate = `${slug}-${n++}`;
    if (n > 200) throw new EnderecoEmUso("Não consegui criar um endereço para este nome.");
  }
  // Acesso, conta e configurações numa transação só. A linha de acesso é
  // sempre nova (INSERT sem OR IGNORE): se outro pedido criou uma no meio,
  // ou se o mesmo e-mail se cadastrou ao mesmo tempo, nada fica gravado e a
  // linha de `tenants` reservada acima é desfeita (sem consultório pela metade
  // ocupando o endereço para sempre).
  try {
    await batch([
      ["INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)", [candidate, generateJwtSecret()]],
      ["INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, ?)",
        [candidate, email, nomeConsultorio, senhaHash, googleSub ?? ""]],
      ["INSERT OR IGNORE INTO configuracoes (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeConsultorio]],
    ]);
  } catch {
    await run("DELETE FROM tenants WHERE tenant_id = ? AND slug_trocado_em = ''", [candidate]);
    const dupe = await get<{ n: number }>("SELECT 1 as n FROM tenant_contas WHERE email = ?", [email]).catch(() => null);
    if (dupe) throw new EmailEmUso("Este e-mail já tem conta.");
    throw new EnderecoEmUso("Este endereço já está em uso.");
  }
  await seedTenant(candidate);
  return candidate;
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_consultorio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeConsultorio = String(body?.nome_consultorio ?? body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nomeConsultorio.length < 2) return c.json({ error: "Informe o nome do consultório." }, 400);
  // Conta ANTES de olhar o e-mail: o 409 "já tem conta" também gasta
  // tentativa, senão dá para listar e-mails de donos sem limite.
  const chaveIp = `comecar:${ipDoPedido(c)}`;
  const espera = await tentar([[chaveIp, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  let tenant: string;
  try {
    tenant = await criarConsultorio(email, nomeConsultorio, undefined, await hashPin(senha));
  } catch (err) {
    if (err instanceof EmailEmUso) return c.json({ error: "Este e-mail já tem conta." }, 409);
    if (err instanceof EnderecoEmUso) return c.json({ error: "Não consegui criar a conta com este nome — tente outro nome." }, 409);
    throw err;
  }
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  // Conta a tentativa ANTES de conferir (numa instrução só): uma rajada de
  // pedidos em paralelo não passa do limite.
  const chaveConta = `senha:${email}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as {
    id_token?: string; nome_consultorio?: string;
  } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Entra só pela conta já ligada a ESTE google_sub. O e-mail sozinho não
  // liga nada: o cadastro por e-mail não confirma o e-mail, então alguém
  // pode ter criado antes uma conta com o e-mail da vítima e uma senha dele;
  // ligar o Google a ela poria a vítima dentro do consultório do atacante.
  //
  // O id ligado também precisa bater com o e-mail: o código antigo gravava o
  // `google_sub` de um token sem assinatura em qualquer conta, então um id
  // pode ter sido plantado pelo atacante na conta da vítima. Com o token
  // verdadeiro dele (outro e-mail), a conta da vítima não abre.
  const conta = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  ).catch(() => null);
  if (conta && String(conta.email ?? "").trim().toLowerCase() !== String(claims.email ?? "").trim().toLowerCase()) {
    return c.json({ error: "Esta conta Google não é a do e-mail deste consultório — entre com e-mail e senha ou fale com o suporte." }, 409);
  }
  if (conta) {
    const token = await issueToken(conta.tenant_id);
    return c.json({ ok: true, token, tenant: conta.tenant_id });
  }
  const mesmoEmail = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [claims.email],
  ).catch(() => null);
  if (mesmoEmail) {
    return c.json({ error: "Este e-mail já tem conta com senha — entre com e-mail e senha." }, 409);
  }
  // Primeira entrada pelo Google cria o consultório: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeConsultorio = String(body?.nome_consultorio ?? claims.nome ?? "").trim() || "Meu consultório";
  let tenant: string;
  try {
    tenant = await criarConsultorio(claims.email, nomeConsultorio, claims.sub);
  } catch (err) {
    if (err instanceof EmailEmUso) return c.json({ error: "Este e-mail já tem conta com senha — entre com e-mail e senha." }, 409);
    if (err instanceof EnderecoEmUso) return c.json({ error: "Não consegui criar a conta com este nome — tente outro nome." }, 409);
    throw err;
  }
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant, created: true }, 201);
});

/**
 * Troca o endereço (slug) do consultório. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte. Move TODAS as
 * tabelas do tenant, inclusive pacientes, histórico, plano, uso do mês e
 * configurações.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço do consultório." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  // A conta no thelinkpays é o tenant_id. Quem pagou e ainda não voltou ao
  // painel tem o plano local ainda grátis: confere lá antes, senão o
  // endereço antigo (com a assinatura) ficaria livre para outro cadastro.
  if (thelinkpaysLigado()) {
    await sincronizarPlano(tenant, true);
    if (!(await planoThelinkpays(tenant))) {
      return c.json({ error: "Não consegui conferir o plano agora — tente de novo em alguns minutos." }, 503);
    }
  }
  if ((await vistaPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  // "Em uso" olha TODAS as tabelas do tenant, não só `tenants`: um
  // consultório antigo sem linha em `tenants` continua sendo de alguém, e
  // nada dele é apagado. Só linhas soltas de plano/uso (lidas por uma rota
  // sem dono) saem, para não bater na chave primária no meio da troca.
  const uso = await usoDoEndereco(slug);
  if (uso === "ocupado") return c.json({ error: "Este endereço já está em uso." }, 409);
  if (uso === "soltas") {
    for (const table of TABELAS_SOLTAS) {
      await run(`DELETE FROM ${table} WHERE tenant_id = ?`, [slug]);
    }
  }
  // Uma troca só, mesmo com dois pedidos ao mesmo tempo (duplo clique, nova
  // tentativa do navegador): o primeiro UPDATE só passa enquanto o endereço
  // ainda não foi trocado, e o segundo pedido recebe 409 sem mover nada.
  // Antes, dois pedidos para destinos diferentes partiam o consultório em dois.
  const reserva = await run(
    "UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
    [slug, tenant],
  ).catch(() => null);
  if (!reserva?.changes) {
    return c.json({ error: "Este endereço já está em uso ou a troca já foi feita." }, 409);
  }
  // O resto vai numa transação só: ou o consultório inteiro muda, ou nada.
  // O endereço antigo fica reservado (slugs_antigos). Plano e uso do mês
  // trocam com OR REPLACE: uma rota aberta pode ter lido o endereço novo no
  // meio e criado uma linha vazia dele.
  try {
    await batch([
      ["INSERT INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug]],
      ...TABELAS_DO_TENANT.map((table): [string, unknown[]] => [
        `UPDATE${TABELAS_SOLTAS.includes(table) ? " OR REPLACE" : ""} ${table} SET tenant_id = ? WHERE tenant_id = ?`,
        [slug, tenant],
      ]),
    ]);
  } catch (err) {
    await run("UPDATE tenants SET tenant_id = ?, slug_trocado_em = '' WHERE tenant_id = ?", [tenant, slug]);
    throw err;
  }
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
