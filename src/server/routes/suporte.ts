/**
 * Ativação manual do plano pelo suporte do facin.
 *
 * O plano pago vem da assinatura no thelinkpays. Sem a chave do
 * thelinkpays (ou para um ajuste pontual), quem ativa ou volta o plano é o
 * suporte, por aqui. O dono do consultório nunca marca o pago sozinho.
 *
 * Guarda própria: `Authorization: Bearer <FACIN_SUPORTE_TOKEN>` (segredo
 * do Worker, `wrangler secret put FACIN_SUPORTE_TOKEN`). Sem o segredo
 * configurado, a rota não existe (404). O login do consultório nunca abre
 * esta rota, então nenhum consultório ativa o próprio plano nem lê o de outro.
 *
 * Também é o suporte quem cria o PIN do piloto `default` e destranca um
 * consultório sem acesso (PUT /api/suporte/acesso/:tenant).
 */
import { Hono, type Context, type Next } from "hono";
import { get } from "../db.ts";
import { DEFAULT_TENANT } from "../lib/tenancy.ts";
import { definirPlanoManual, vistaPlano } from "../lib/plg.ts";
import { definirAcessoPeloSuporte } from "../lib/auth.ts";

export const suporteRoutes = new Hono();

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const TOKEN_MIN = 24;

function iguaisEmTempoConstante(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export async function guardaSuporte(c: Context, next: Next) {
  const segredo = String((c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN ?? "");
  if (segredo.length < TOKEN_MIN) return c.json({ error: "Não encontrado." }, 404);
  const auth = c.req.header("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !iguaisEmTempoConstante(token, segredo)) return c.json({ error: "Acesso negado." }, 401);
  await next();
}

async function tenantExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  const row = await get<{ n: number }>("SELECT 1 as n FROM tenants WHERE tenant_id = ?", [tenant]);
  return !!row;
}

suporteRoutes.use("/api/suporte/*", guardaSuporte);

suporteRoutes.get("/api/suporte/plano/:tenant", async (c) => {
  const tenant = c.req.param("tenant");
  if (!TENANT_RE.test(tenant) || !(await tenantExiste(tenant))) {
    return c.json({ error: "Consultório não encontrado." }, 404);
  }
  return c.json(await vistaPlano(tenant));
});

suporteRoutes.put("/api/suporte/plano/:tenant", async (c) => {
  const tenant = c.req.param("tenant");
  if (!TENANT_RE.test(tenant) || !(await tenantExiste(tenant))) {
    return c.json({ error: "Consultório não encontrado." }, 404);
  }
  const body = await c.req.json().catch(() => null) as {
    plano?: string; profissionais_extras?: number; usuarios_extras?: number;
  } | null;
  const result = await definirPlanoManual(tenant, {
    plano: String(body?.plano ?? ""),
    profissionais_extras: body?.profissionais_extras,
    usuarios_extras: body?.usuarios_extras,
  });
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, ...result.vista });
});

/**
 * Cria ou troca o PIN do dono (o piloto `default`, ou um consultório que
 * ficou sem entrar). Derruba todo token antigo do consultório.
 */
suporteRoutes.put("/api/suporte/acesso/:tenant", async (c) => {
  const tenant = c.req.param("tenant");
  if (!TENANT_RE.test(tenant) || !(await tenantExiste(tenant))) {
    return c.json({ error: "Consultório não encontrado." }, 404);
  }
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const result = await definirAcessoPeloSuporte(tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true, tenant });
});
