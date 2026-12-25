-- Segurança e LGPD antes da venda no thelinkpays (25/12/2026).
-- Em bancos novos, schema.sql já traz tudo. Em bancos existentes, aplicar
-- ANTES do deploy (o código novo lê estas colunas):
--   npx wrangler d1 migrations apply db-consultorio --remote
-- ou, instrução por instrução:
--   npx wrangler d1 execute db-consultorio --remote --file=src/server/migrations/0002_seguranca.sql
-- O erro "duplicate column name" num ALTER significa que ele já foi
-- aplicado; a tabela usa IF NOT EXISTS.
--
-- O que muda:
--  - Pix por consultório (antes vinha de FACIN_PIX_* do Worker, igual para
--    todos). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; os outros cadastram o deles em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Consentimento do paciente com data/hora e versão do termo.
--  - Tabela de tentativas para o limite de login e de cadastro.
--  - Todo consultório que tem acesso (owner_auth) ou conta (tenant_contas)
--    ganha a linha em `tenants`. Consultórios antigos, do setup de PIN de
--    antes do cadastro, não tinham: o endereço deles parecia livre para um
--    cadastro novo ou uma troca de endereço. Consultórios só com dados
--    (configurações, pacientes ou agendamentos, do modo aberto antigo)
--    também ganham a linha, senão a agenda deles daria 404. O nome vem das
--    configurações. Os INSERT OR IGNORE podem rodar de novo sem efeito (e
--    devem rodar de novo logo depois do deploy). O piloto `default` fica de
--    fora (não troca de endereço).
--  - Endereço antigo reservado para sempre depois de uma troca
--    (slugs_antigos).
--  - O código antigo exigia o termo também nos agendamentos do painel, sem
--    o paciente ver: esse "aceite" não vale e é zerado (repetir depois do
--    deploy, porque o código antigo continua gravando até lá).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
ALTER TABLE pacientes ADD COLUMN consentimento_em TEXT NOT NULL DEFAULT '';
ALTER TABLE pacientes ADD COLUMN consentimento_versao TEXT NOT NULL DEFAULT '';
ALTER TABLE agendamentos ADD COLUMN termo_aceito_em TEXT NOT NULL DEFAULT '';
ALTER TABLE agendamentos ADD COLUMN termo_versao TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, trocado_em TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_slugs_antigos_tenant ON slugs_antigos(tenant_id);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT o.tenant_id, COALESCE((SELECT c.nome FROM configuracoes c WHERE c.tenant_id = o.tenant_id), ''), COALESCE((SELECT c.whatsapp FROM configuracoes c WHERE c.tenant_id = o.tenant_id), '') FROM owner_auth o WHERE o.tenant_id <> 'default' AND o.tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT t.tenant_id, COALESCE((SELECT c.nome FROM configuracoes c WHERE c.tenant_id = t.tenant_id), t.nome), '' FROM tenant_contas t WHERE t.tenant_id <> 'default' AND t.tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, nome, whatsapp FROM configuracoes WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM pacientes WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM agendamentos WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
UPDATE agendamentos SET termo_aceito = 0 WHERE origem = 'painel' AND termo_aceito = 1 AND termo_aceito_em = '';
