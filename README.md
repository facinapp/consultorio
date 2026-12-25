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
- **PIN**: `/api/owner/setup` só cria o primeiro PIN do piloto `default` numa instalação nova. Um consultório cadastrado cria o PIN já logado na conta.
- **Google**: o `id_token` é conferido no Google (`aud`, `iss`, `exp`, e-mail verificado). Sem `GOOGLE_CLIENT_ID`, o Google responde 503.
- **Tentativas**: 5 erros de PIN ou senha por conta, ou 20 por IP, bloqueiam por 15 minutos; no máximo 5 cadastros por IP por hora. PIN e senha usam PBKDF2.
- **Plano pago**: só pelo thelinkpays ou pelo suporte (`FACIN_SUPORTE_TOKEN`).
- **Isolamento**: todo id que chega no pedido é conferido no consultório do pedido, e todo JOIN filtra `tenant_id`.
- **Dado de saúde (LGPD art. 11)**: nenhuma rota pública devolve observações, telefone, nome ou valores do paciente. A consulta pública de um agendamento exige telefone e código. O consentimento vem desmarcado, fica gravado com data/hora e versão do termo, e o painel nunca aceita pelo paciente.
- **Direitos do titular**: na ficha do paciente, o dono exporta todos os dados dele (JSON) e apaga o paciente com todo o histórico.
- **Privacidade** (`/privacidade`): o consultório é o controlador, o facin.app é o operador, com contato para o titular.
- **Pix, nome e WhatsApp** são de cada consultório (Ajustes). `FACIN_PIX_*` e `FACIN_SHOP_NAME` do Worker só valem para o tenant `default`.
- **Endereço** (slug): troca uma vez só, antes do plano pago, levando todas as tabelas do consultório.

Antes do deploy, aplicar a migração no D1:

```
npx wrangler d1 migrations apply db-consultorio --remote
```
