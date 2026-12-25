/**
 * O exec nativo do D1 não roda um script de várias linhas: processa cada
 * linha como um comando e lança. A garantia de schema da PLG não pode usar
 * esse caminho, senão toda rota /api/* volta 500.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import type { Database } from "./db.ts";

function bancoComoD1(): { db: Database; tabelas: () => string[] } {
  const { db, sqlite } = makeTestDb();
  sqlite.exec(`
    DROP TABLE IF EXISTS uso_eventos;
    DROP TABLE IF EXISTS uso_mensal;
    DROP TABLE IF EXISTS tenant_plano;
  `);
  const adaptado: Database = {
    all: (sql, params) => db.all(sql, params),
    get: (sql, params) => db.get(sql, params),
    run: (sql, params) => db.run(sql, params),
    batch: (instrucoes) => db.batch(instrucoes),
    async exec(sql: string) {
      const comandos = sql.split(";").map((parte) => parte.trim()).filter(Boolean);
      if (comandos.length > 1 || sql.includes("\n")) {
        throw new Error("D1 exec processa o script linha a linha e falha em DDL multilinha");
      }
      await db.exec(sql);
    },
  };
  return {
    db: adaptado,
    tabelas: () => sqlite.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('tenant_plano', 'uso_mensal', 'uso_eventos') ORDER BY name",
    ).all().map((row) => (row as { name: string }).name),
  };
}

test("plg schema: D1 sem exec multilinha responde health, pública e dono sem 500", async () => {
  const { db, tabelas } = bancoComoD1();
  assert.deepEqual(tabelas(), []);
  const app = createApp();
  const env = {
    DB: db as never,
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  };
  const pedir = async (path: string) => {
    const res = await app.request(path, { headers: { "content-type": "application/json" } }, env);
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };

  const health = await pedir("/api/health");
  assert.equal(health.status, 200);
  assert.equal((health.body as { ok?: boolean }).ok, true);

  const publica = await pedir("/api/public/tipos");
  assert.equal(publica.status, 200);
  assert.ok(Array.isArray((publica.body as { tipos?: unknown[] }).tipos));

  const dono = await pedir("/api/owner/resumo");
  assert.equal(dono.status, 401);
  assert.notEqual(dono.status, 500);

  assert.deepEqual(tabelas(), ["tenant_plano", "uso_eventos", "uso_mensal"]);
});
