# consultorio.facin.app

App facin (@facinapp/consultorio): Hono + Cloudflare Worker + D1 + Preact.

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o plano pago é ativado pelo suporte (`PUT /api/suporte/plano/<tenant>` com `FACIN_SUPORTE_TOKEN`). O dono nunca ativa o pago sozinho.
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o app garante desde a migração `0002_seguranca.sql`:

- **Login do dono**: só vale o token assinado com o segredo do próprio consultório (`owner_auth`). Não há modo aberto, Cloudflare Access, PIN global (`FACIN_OWNER_PIN`) nem segredo global (`FACIN_JWT_SECRET`).
- **PIN**: `/api/owner/setup` sem token não cria PIN de ninguém, nem do piloto `default`. PIN novo tem de 6 a 8 dígitos (os antigos de 4 continuam entrando). O dono logado cria ou troca o PIN em Ajustes (`PUT /api/owner/pin`); trocar um PIN que já existe pede o PIN atual ou a senha da conta. O suporte cria ou troca o PIN (`PUT /api/suporte/acesso/<tenant>` com `FACIN_SUPORTE_TOKEN`). Toda troca derruba os tokens antigos do consultório.
- **Google**: o `id_token` é conferido no Google (`aud`, `iss`, `exp`, e-mail verificado). Sem `GOOGLE_CLIENT_ID`, o Google responde 503. A conta só abre pelo mesmo `google_sub` e com o mesmo e-mail (um id plantado na conta de outra pessoa não abre); um e-mail já cadastrado com senha responde 409 (entrar com a senha).
- **Tentativas** (`tentar` do núcleo, contadas antes de conferir, sem furo com pedidos em paralelo): 5 de PIN ou senha por conta, ou 20 por IP, bloqueiam por 15 minutos, e cada bloqueio seguido dobra (até 24 h); teto de 20 por conta e 100 por IP por dia; no máximo 5 cadastros por IP por hora. Agenda pública: 30 agendamentos por hora por IP e consultório (IPv6 pelo /64), contados só depois de o pedido passar na validação. Consultar, cancelar ou remarcar: 20 em 15 minutos por IP e consultório. Consultório que não existe: 404 nas rotas públicas. PIN e senha usam PBKDF2.
- **Plano pago**: só pelo thelinkpays ou pelo suporte (`FACIN_SUPORTE_TOKEN`).
- **Isolamento**: todo id que chega no pedido é conferido no consultório do pedido, e todo JOIN filtra `tenant_id`.
- **Dado de saúde (LGPD art. 11)**: nenhuma rota pública devolve observações, telefone, nome ou valores do paciente. A consulta pública de um agendamento exige telefone e código (`AGD-N-XXXXXX`, com final aleatório); códigos antigos só numéricos (`AGD-N`) não abrem pela agenda pública (o paciente fala com o consultório; o dono vê no painel). Agendar com o telefone de um paciente já cadastrado não troca o nome nem grava consentimento no cadastro dele. O consentimento vem desmarcado, fica gravado com data/hora e versão do termo, e o painel nunca aceita pelo paciente.
- **Direitos do titular**: na ficha do paciente, o dono exporta todos os dados dele (JSON) e apaga o paciente com todo o histórico.
- **Privacidade** (`/privacidade`): o consultório é o controlador, o facin.app é o operador, com contato para o titular.
- **Pix, nome e WhatsApp** são de cada consultório (Ajustes). `FACIN_PIX_*` e `FACIN_SHOP_NAME` do Worker só valem para o tenant `default`.
- **Endereço** (slug): troca uma vez só, antes do plano pago (conferido no thelinkpays quando ligado), levando todas as tabelas do consultório. Endereço com linha em qualquer tabela é "em uso" (409); nada do destino é apagado, salvo linhas soltas de plano/uso. O cadastro nunca entra num endereço em uso. O endereço antigo fica reservado para sempre (`slugs_antigos`) e a agenda nele responde 404. Dois pedidos de troca ao mesmo tempo: um troca, o outro recebe 409.
- **CSV do caixa**: células entre aspas e fórmulas neutralizadas.
- **Agenda**: a vaga é decidida na própria instrução que grava o agendamento (dois pedidos ao mesmo tempo não ocupam a mesma vaga).

Antes do deploy, aplicar a migração no D1:

```
npx wrangler d1 migrations apply db-consultorio --remote
```
