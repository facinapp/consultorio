/**
 * Auth do dono — conta (e-mail/senha), PIN e Cloudflare Access.
 *
 * O Access é o portão das PÁGINAS do painel (/painel*). Quem autoriza as
 * APIs do dono é o login do próprio produto: JWT do Access válido OU
 * token de conta/PIN assinado com o `jwt_secret` da linha `owner_auth`
 * daquele tenant. Sem credencial válida, 401. Com o Access configurado,
 * nunca há modo piloto aberto. Sem Access e sem PIN, o piloto histórico
 * (fases 1 e 2) segue aberto — é o que a suíte já cobre.
 *
 * O token de sessão é um JWT HMAC. Conta e PIN usam o `jwt_secret` da
 * linha do tenant; se `FACIN_JWT_SECRET` existir, o PIN de ambiente
 * também é aceito. O tenant do token precisa ser o tenant resolvido
 * (header `x-facin-tenant` ou `?tenant=`). Sem tenant explícito, vale o
 * tenant do próprio token, para o painel funcionar depois do cadastro.
 *
 * Com CF_ACCESS_AUD="PREENCHER_APOS_ACCESS" o Access conta como desligado.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, isValidPin } from "./owner-crypto.ts";
import { verifyAccessRequest } from "./access.ts";
import { tenantId } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  email?: string;
  iss?: string;
}

export interface OwnerAuth {
  token: string;
  tenant: string;
  email?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

function envSecret(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_JWT_SECRET;
  return typeof env === "string" && env.length >= 16 ? env : null;
}

function envPin(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_OWNER_PIN;
  return typeof env === "string" && isValidPin(env) ? env : null;
}

/** O tenant já tem PIN (no D1 ou na env)? Uma linha de owner_auth com
 * pin_hash vazio (criada só para guardar o segredo da conta do tenant)
 * NÃO conta como PIN. */
export async function ownerHasPin(c: { env?: Record<string, unknown> }, tenant: string): Promise<boolean> {
  if (envPin(c)) return true;
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

export function accessConfigured(c: { env?: Record<string, unknown> }): boolean {
  const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
  const aud = c.env?.CF_ACCESS_AUD;
  return (
    typeof team === "string" && team.length > 0 &&
    typeof aud === "string" && aud.length > 0 && !aud.startsWith("PREENCHER_")
  );
}

/** Cria o PIN do dono (só a primeira vez; segunda tentativa dá 409). */
export async function setupOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const existing = await getOwnerAuth(tenant);
  if (existing?.pin_hash) return { ok: false, error: "PIN já criado para este consultório." };
  if (envPin(c)) return { ok: false, error: "PIN já criado para este consultório." };
  const secret = crypto.randomUUID() + crypto.randomUUID();
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), secret],
  );
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). */
export async function loginOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const env = envPin(c);
  if (env) {
    if (pin !== env) return { ok: false, error: "PIN incorreto." };
    const secret = envSecret(c) ?? `facin:${tenant}:${env}`;
    return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
  }
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este consultório." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  const secret = envSecret(c) ?? row.jwt_secret;
  return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
}

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

type OwnerCtx = {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  set?: (key: string, value: unknown) => void;
};

function readBearer(c: OwnerCtx): string {
  const auth = c.req?.header?.("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return "";
  return auth.slice(7).trim();
}

/** Tenant explícito na URL (`?tenant=`) ou no header `x-facin-tenant`. */
function explicitRequestTenant(c: OwnerCtx): string | null {
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && TENANT_RE.test(fromQuery)) return fromQuery;
  } catch { /* sem query */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  return null;
}

/**
 * Valida o Bearer do dono (conta ou PIN) contra o `jwt_secret` da linha
 * `owner_auth` do tenant do token. Se o pedido nomeia outro tenant, recusa.
 */
async function verifyOwnerBearer(c: OwnerCtx): Promise<OwnerClaims | null> {
  const token = readBearer(c);
  if (!token) return null;
  const payload = parseOwnerToken(token);
  const tenant = payload?.tenant ?? "";
  if (!TENANT_RE.test(tenant)) return null;
  const explicit = explicitRequestTenant(c);
  if (explicit && explicit !== tenant) return null;
  const row = await getOwnerAuth(tenant);
  const secrets: string[] = [];
  if (row?.jwt_secret) secrets.push(row.jwt_secret);
  const env = envSecret(c);
  if (env && !secrets.includes(env)) secrets.push(env);
  const pin = envPin(c);
  if (pin) {
    const derived = `facin:${tenant}:${pin}`;
    if (!secrets.includes(derived)) secrets.push(derived);
  }
  for (const secret of secrets) {
    if (await verifyOwnerToken(token, secret, tenant)) {
      try { c.set?.("tenantId", tenant); } catch { /* contexto sem Variables */ }
      return { tenant, iss: "pin" };
    }
  }
  return null;
}

/**
 * Autoriza uma rota do dono.
 * Ordem: JWT do Access válido, token de conta/PIN válido, e só então o
 * piloto aberto (sem Access configurado e sem PIN). Token presente e
 * inválido é sempre 401, mesmo no piloto.
 */
async function authorizeOwner(c: OwnerCtx): Promise<OwnerClaims | null> {
  const access = await verifyAccessRequest(c);
  if (access) {
    const tenant = tenantId(c);
    return { tenant, email: access.email, iss: access.iss };
  }
  const bearer = await verifyOwnerBearer(c);
  if (bearer) return bearer;
  if (readBearer(c)) return null;
  if (accessConfigured(c)) return null;
  const tenant = tenantId(c);
  if (await ownerHasPin(c, tenant)) return null;
  return { tenant };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Access válido OU token de conta/PIN. Sem credencial, piloto aberto só
 * quando o Access não está configurado e o tenant não tem PIN.
 */
export async function verifyOwner(c: OwnerCtx): Promise<OwnerClaims | null> {
  return authorizeOwner(c);
}

/** Guarda de rota do dono: sem login válido, 401. */
export async function requireOwner(c: OwnerCtx): Promise<OwnerClaims | null> {
  return authorizeOwner(c);
}

/**
 * Guarda de `/api/owner/*`. Mesma regra de `requireOwner`: Access JWT
 * válido OU token do dono (conta ou PIN) validado com o `jwt_secret` do
 * tenant. Com o Access configurado, ausência de credencial é 401.
 * Nunca aceita só o header do Access quando ele é inválido, e nunca abre
 * o piloto nesse caso.
 */
export async function requireOwnerStrict(c: OwnerCtx): Promise<OwnerClaims | null> {
  return authorizeOwner(c);
}

/** Decodifica o token (sem verificar) para ler o tenant — usado no login Google. */
export function parseOwnerToken(token: string): { tenant?: string; email?: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
      ),
    ) as { tenant?: string; email?: string };
    return payload;
  } catch {
    return null;
  }
}
