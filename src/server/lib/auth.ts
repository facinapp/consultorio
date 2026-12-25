/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que o consultório ainda não tenha PIN. Também
 * não existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todos os consultórios, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` deste tenant e traz
 * este tenant no claim. O tenant do pedido é o de `?tenant=`/`x-facin-tenant`;
 * sem eles, o middleware (index.ts) usa o tenant do próprio token, e a
 * assinatura é conferida com o segredo DESSE tenant.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret } from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

/** PIN novo (criar ou trocar): 6 a 8 dígitos. O login aceita os antigos de 4. */
const ERRO_PIN_NOVO = "PIN inválido. Use de 6 a 8 dígitos.";

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

type OwnerCtx = {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  get?: (key: string) => unknown;
};

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * Sem token, ninguém cria PIN: nem o piloto `default`. Antes, numa
 * instalação sem nenhuma linha em `owner_auth`, o primeiro visitante criava
 * o PIN do piloto e lia os pacientes dele; e, com outra conta já criada, o
 * dono do piloto ficava trancado para sempre. O acesso do piloto (e de
 * quem ficou sem entrar) é criado pelo suporte (`definirAcessoPeloSuporte`).
 * `status` 404 quando o consultório não existe, 401 quando existe.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  _pin: string,
): Promise<{ ok: boolean; status?: 401 | 404; error?: string }> {
  if (tenant !== DEFAULT_TENANT) {
    const existe = await get<{ n: number }>("SELECT 1 as n FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
    if (!existe) {
      return { ok: false, status: 404, error: "Consultório não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." };
    }
  }
  return { ok: false, status: 401, error: "Entre com a conta do consultório para criar o PIN. Sem conta, fale com o suporte." };
}

/**
 * O suporte cria ou troca o PIN de um consultório (o piloto, ou quem ficou
 * sem entrar). Troca também o `jwt_secret`: todo token emitido antes para
 * este consultório deixa de valer.
 */
export async function definirAcessoPeloSuporte(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400; error?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, jwt_secret = excluded.jwt_secret, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  return { ok: true };
}

/**
 * PIN de um consultório que entrou pela conta (e-mail/Google): só com o
 * token do dono, e só quando ainda não há PIN. Trocar um PIN existente pede
 * o PIN atual ou a senha da conta (`trocarPinDoDono`).
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para este consultório." };
  return { ok: true };
}

/**
 * Cria ou troca o PIN do dono já logado. Quando já existe PIN, pede o PIN
 * atual ou a senha da conta do consultório: só o token (que pode ter vazado
 * ou ter saído de um PIN plantado pelas falhas antigas) não troca. Troca
 * também o `jwt_secret`: todo token anterior deixa de valer, e devolve um
 * token novo para quem trocou.
 */
export async function trocarPinDoDono(
  tenant: string,
  pinNovo: string,
  comprovante: { pinAtual?: string; senha?: string },
): Promise<{ ok: boolean; status?: 400 | 401; error?: string; token?: string }> {
  if (!isValidPinNovo(pinNovo)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  if (row.pin_hash) {
    const pinAtual = String(comprovante.pinAtual ?? "");
    const senha = String(comprovante.senha ?? "");
    let confere = false;
    if (pinAtual && isValidPin(pinAtual)) confere = await verifyPin(pinAtual, row.pin_hash);
    if (!confere && senha) {
      const conta = await get<{ senha_hash: string }>(
        "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> '' LIMIT 1", [tenant],
      ).catch(() => null);
      confere = !!conta && await verifyPin(senha, conta.senha_hash);
    }
    if (!confere) return { ok: false, status: 401, error: "Informe o PIN atual ou a senha da conta." };
  }
  const segredo = generateJwtSecret();
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ?",
    [await hashPin(pinNovo), segredo, tenant, row.pin_hash],
  );
  // Outro pedido trocou no meio: este não vale.
  if (!res.changes) return { ok: false, status: 401, error: "O PIN mudou enquanto você trocava — entre de novo." };
  return { ok: true, token: await signOwnerToken(segredo, tenant, 24 * 60 * 60) };
}

/** O consultório tem PIN para conferir? (Sem PIN, o login nem conta tentativa.) */
export async function temPinParaConferir(tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return !!row?.pin_hash;
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este consultório." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do pedido, e com esse
 * tenant no claim, passa.
 */
export async function verifyOwner(c: OwnerCtx): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  return { tenant, iss: "facin" };
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(c: OwnerCtx): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(c: OwnerCtx): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Decodifica o token (sem verificar) só para ler o tenant do claim. O
 * middleware usa isso para achar o tenant do pedido; quem decide se o token
 * vale é `verifyOwner`, que confere a assinatura com o segredo desse tenant. */
export function parseOwnerToken(token: string): { tenant?: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
      ),
    ) as { tenant?: string };
    return payload;
  } catch {
    return null;
  }
}
