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
--    cadastro novo ou uma troca de endereço. As duas últimas instruções
--    podem rodar de novo sem efeito (INSERT OR IGNORE). O piloto `default`
--    fica de fora (não troca de endereço).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
ALTER TABLE pacientes ADD COLUMN consentimento_em TEXT NOT NULL DEFAULT '';
ALTER TABLE pacientes ADD COLUMN consentimento_versao TEXT NOT NULL DEFAULT '';
ALTER TABLE agendamentos ADD COLUMN termo_aceito_em TEXT NOT NULL DEFAULT '';
ALTER TABLE agendamentos ADD COLUMN termo_versao TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM tenant_contas WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
