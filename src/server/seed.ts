/**
 * Seed do piloto consultório — dados de exemplo em PT-BR, sem dado real.
 *
 * Profissionais, tipos de consulta, produtos e pacotes de exemplo. O seed
 * só insere quando a tabela está vazia no D1 inteiro (piloto) ou quando o
 * tenant novo não tem profissionais (seedTenant, cadastro).
 * Sample data must never fail a request; retry on the next one.
 */
import { get, query, run } from "./db.ts";

/** [id, name, email, title, registro, color, comissao_percent] */
const PROFISSIONAIS: ReadonlyArray<readonly [number, string, string, string, string, string, number]> = [
  [1, "Dra. Marina Costa", "", "Clínica Geral", "CRM 15234/PE", "#12663D", 40],
  [2, "Dr. Pedro Albuquerque", "", "Pediatria", "CRM 18765/PE", "#0D4F2F", 40],
  [3, "Psic. Helena Ribeiro", "", "Psicologia", "CRP 06/45210", "#78440A", 35],
];

/** [id, name, description, duration, price, capacidade, color, category] */
const TIPOS: ReadonlyArray<readonly [number, string, string, number, number, number, string, string]> = [
  [1, "Consulta Geral", "Consulta clínica de rotina, com avaliação e conduta.", 30, 150, 1, "#12663D", "consulta"],
  [2, "Retorno", "Retorno em até 30 dias da consulta anterior.", 20, 80, 1, "#0D4F2F", "retorno"],
  [3, "Pediatria", "Consulta pediátrica com acompanhamento do crescimento.", 40, 180, 1, "#78440A", "pediatria"],
  [4, "Avaliação", "Avaliação inicial completa, com anamnese detalhada.", 50, 200, 1, "#57534C", "avaliacao"],
  [5, "Teleconsulta", "Consulta por vídeo, para quem não pode ir ao consultório.", 30, 120, 1, "#12663D", "teleconsulta"],
];

/** [id, name, email, phone] */
const PACIENTES: ReadonlyArray<readonly [number, string, string, string]> = [
  [1, "Ana Souza", "", "(81) 99911-2233"],
  [2, "Bruno Almeida", "", "(81) 98822-3344"],
  [3, "Carla Mendes", "", "(81) 97733-4455"],
  [4, "Diego Ferreira", "", "(81) 96644-5566"],
];

/** [id, name, brand, category, price, cost, stock] */
const PRODUTOS: ReadonlyArray<readonly [number, string, string, string, number, number, number]> = [
  [1, "Máscara cirúrgica (caixa 50)", "Consultório", "insumo", 24.9, 12, 20],
  [2, "Álcool em gel 70% 500ml", "Consultório", "insumo", 18.9, 9, 30],
  [3, "Luva procedimento (caixa 100)", "Consultório", "insumo", 32.9, 16, 15],
  [4, "Termômetro digital", "Consultório", "equipamento", 49.9, 25, 8],
  [5, "Atestado (bloco 50 folhas)", "Consultório", "papelaria", 14.9, 6, 25],
];

/** [id, nome, aulas_inclusas, preco, validade_dias, ativo] */
const PACOTES: ReadonlyArray<readonly [number, string, number, number, number, number]> = [
  [1, "Pacote 4 consultas", 4, 520, 60, 1],
  [2, "Pacote 8 consultas", 8, 960, 90, 1],
  [3, "Pacote 12 consultas", 12, 1320, 120, 1],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_prefix', 'AGD')");
    await seedIfEmpty(
      "profissionais",
      ["id", "name", "email", "title", "registro", "color", "comissao_percent"],
      PROFISSIONAIS,
    );
    await seedIfEmpty(
      "tipos_consulta",
      ["id", "name", "description", "duration", "price", "capacidade", "color", "category"],
      TIPOS,
    );
    await seedIfEmpty("pacientes", ["id", "name", "email", "phone"], PACIENTES);
    await seedIfEmpty("produtos", ["id", "name", "brand", "category", "price", "cost", "stock"], PRODUTOS);
    await seedIfEmpty("pacotes", ["id", "nome", "aulas_inclusas", "preco", "validade_dias", "ativo"], PACOTES);
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos profissionais, tipos,
 * produtos e pacotes de exemplo do piloto, com o tenant_id do novo tenant
 * e ids próprios (autoincremento). Idempotente: se o tenant já tem
 * profissionais, não faz nada.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM profissionais WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, email, title, registro, color, comissao] of PROFISSIONAIS) {
    await run(
      "INSERT INTO profissionais (tenant_id, name, email, title, registro, color, comissao_percent) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, email, title, registro, color, comissao],
    );
  }
  for (const [, name, description, duration, price, capacidade, color, category] of TIPOS) {
    await run(
      "INSERT INTO tipos_consulta (tenant_id, name, description, duration, price, capacidade, color, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, description, duration, price, capacidade, color, category],
    );
  }
  for (const [, name, brand, category, price, cost, stock] of PRODUTOS) {
    await run(
      "INSERT INTO produtos (tenant_id, name, brand, category, price, cost, stock) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, brand, category, price, cost, stock],
    );
  }
  for (const [, nome, aulasInclusas, preco, validadeDias, ativo] of PACOTES) {
    await run(
      "INSERT INTO pacotes (tenant_id, nome, aulas_inclusas, preco, validade_dias, ativo) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nome, aulasInclusas, preco, validadeDias, ativo],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
}

export async function listProfissionais(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM profissionais WHERE tenant_id = ? ORDER BY name", [tenant]);
}
