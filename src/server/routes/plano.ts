/**
 * Plano do consultório: leitura, ativação manual, relatórios e caixa do período.
 * Sem gateway. O preço na resposta é proposta, não cobrança.
 */
import { Hono } from "hono";
import { query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { definirPlanoManual, recursoPagoLiberado, vistaPlano } from "../lib/plg.ts";

export const planoRoutes = new Hono();

planoRoutes.get("/api/owner/plano", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const vista = await vistaPlano(tenantId(c));
  return c.json(vista);
});

planoRoutes.post("/api/owner/plano", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as {
    plano?: string;
    profissionais_extras?: number;
    usuarios_extras?: number;
  } | null;
  if (!body?.plano) return c.json({ error: "Informe o plano." }, 400);
  const result = await definirPlanoManual(tenantId(c), {
    plano: body.plano,
    profissionais_extras: body.profissionais_extras,
    usuarios_extras: body.usuarios_extras,
  });
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, ...result.vista });
});

function periodo(c: { req: { query: (name: string) => string | undefined } }): { de: string; ate: string } | null {
  const de = c.req.query("de") ?? "";
  const ate = c.req.query("ate") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) return null;
  return { de, ate };
}

planoRoutes.get("/api/owner/relatorios", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  if (!(await recursoPagoLiberado(tenant, "relatorios"))) {
    return c.json({ error: "Relatórios fazem parte do plano pago. A ativação é manual e o valor ainda é proposta." }, 403);
  }
  const janela = periodo(c);
  if (!janela) return c.json({ error: "Informe o período com datas válidas." }, 400);
  const porProfissional = await query(
    `SELECT COALESCE(st.name, 'Sem profissional') as profissional,
            SUM(CASE WHEN b.status = 'concluido' THEN 1 ELSE 0 END) as concluidas,
            SUM(CASE WHEN b.status = 'cancelado' THEN 1 ELSE 0 END) as canceladas,
            SUM(CASE WHEN b.status = 'concluido' THEN b.total ELSE 0 END) as receita
     FROM agendamentos b
     LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.scheduled_date >= ? AND b.scheduled_date <= ?
     GROUP BY profissional
     ORDER BY receita DESC`,
    [tenant, janela.de, janela.ate],
  );
  const porTipo = await query(
    `SELECT COALESCE(s.name, 'Sem tipo') as tipo,
            SUM(CASE WHEN b.status = 'concluido' THEN 1 ELSE 0 END) as concluidas,
            SUM(CASE WHEN b.status = 'cancelado' THEN 1 ELSE 0 END) as canceladas,
            SUM(CASE WHEN b.status = 'concluido' THEN b.total ELSE 0 END) as receita
     FROM agendamentos b
     LEFT JOIN tipos_consulta s ON s.id = b.tipo_id AND s.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.scheduled_date >= ? AND b.scheduled_date <= ?
     GROUP BY tipo
     ORDER BY concluidas DESC`,
    [tenant, janela.de, janela.ate],
  );
  const totais = await query<{ concluidas: number; canceladas: number; receita: number }>(
    `SELECT
       SUM(CASE WHEN status = 'concluido' THEN 1 ELSE 0 END) as concluidas,
       SUM(CASE WHEN status = 'cancelado' THEN 1 ELSE 0 END) as canceladas,
       SUM(CASE WHEN status = 'concluido' THEN total ELSE 0 END) as receita
     FROM agendamentos
     WHERE tenant_id = ? AND scheduled_date >= ? AND scheduled_date <= ?`,
    [tenant, janela.de, janela.ate],
  );
  const linha = totais[0] ?? { concluidas: 0, canceladas: 0, receita: 0 };
  const base = (linha.concluidas ?? 0) + (linha.canceladas ?? 0);
  const taxa = base === 0 ? 0 : Math.round(((linha.canceladas ?? 0) / base) * 1000) / 10;
  return c.json({
    de: janela.de,
    ate: janela.ate,
    concluidas: linha.concluidas ?? 0,
    canceladas: linha.canceladas ?? 0,
    receita: linha.receita ?? 0,
    taxa_cancelamento: taxa,
    por_profissional: porProfissional,
    por_tipo: porTipo,
  });
});

planoRoutes.get("/api/owner/caixa/periodo", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  if (!(await recursoPagoLiberado(tenant, "caixa_periodo"))) {
    return c.json({ error: "O fechamento por período faz parte do plano pago. A ativação é manual e o valor ainda é proposta." }, 403);
  }
  const janela = periodo(c);
  if (!janela) return c.json({ error: "Informe o período com datas válidas." }, 400);
  const lancamentos = await query(
    `SELECT b.id, b.identifier, b.scheduled_date, b.start_time, b.total, b.forma_pagamento,
            COALESCE(c.name, '') as paciente_name,
            COALESCE(st.name, '') as profissional_name,
            COALESCE(s.name, '') as tipo_name
     FROM agendamentos b
     LEFT JOIN pacientes c ON c.id = b.paciente_id AND c.tenant_id = b.tenant_id
     LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
     LEFT JOIN tipos_consulta s ON s.id = b.tipo_id AND s.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.status = 'concluido'
       AND b.scheduled_date >= ? AND b.scheduled_date <= ?
     ORDER BY b.scheduled_date, b.start_time`,
    [tenant, janela.de, janela.ate],
  );
  const porProfissional = await query(
    `SELECT COALESCE(st.name, 'Sem profissional') as profissional,
            COUNT(*) as atendimentos,
            SUM(b.total) as receita,
            SUM(b.comissao_valor) as comissao
     FROM agendamentos b
     LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.status = 'concluido'
       AND b.scheduled_date >= ? AND b.scheduled_date <= ?
     GROUP BY profissional
     ORDER BY receita DESC`,
    [tenant, janela.de, janela.ate],
  );
  let total = 0;
  for (const linha of lancamentos as Array<{ total: number }>) total += linha.total ?? 0;
  return c.json({
    de: janela.de,
    ate: janela.ate,
    total: Math.round(total * 100) / 100,
    lancamentos,
    por_profissional: porProfissional,
  });
});
