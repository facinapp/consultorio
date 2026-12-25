// Política de Privacidade pública do facin.app — GET /privacidade.
//
// Diz quem é quem na LGPD: o consultório é o controlador, o facin.app é o
// operador, e o titular (paciente) tem um contato para os pedidos dele.
//
// 100% pública por construção: vive fora de /api/*, e o guarda do dono em
// index.ts só cobre /api/*. Servida pelo Worker (HTML no corpo da
// resposta, sem JS do SPA) — por isso o wrangler.toml inclui
// "/privacidade" no run_worker_first; sem isso o SPA fallback serviria o
// index.html e a política não estaria no HTML. É a URL que o Google pede
// na tela de consentimento OAuth.

export const PRIVACIDADE_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Política de Privacidade</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: #F4F1EA;
    color: #181715;
    font-family: Outfit, sans-serif;
    line-height: 1.6;
  }
  main { max-width: 40rem; margin: 0 auto; padding: 2.5rem 1.25rem 3rem; }
  .marca {
    font-size: 1.5rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #12663D;
    margin: 0;
  }
  h1 { font-size: 1.75rem; line-height: 1.25; letter-spacing: -0.02em; margin: 1.5rem 0 0.5rem; }
  h2 { font-size: 1.125rem; margin: 2rem 0 0.5rem; color: #12663D; }
  p, li { margin: 0.5rem 0; }
  ul { padding-left: 1.25rem; }
  a { color: #12663D; }
  .voltar { display: inline-block; margin-top: 2.5rem; font-weight: 600; text-decoration: none; }
  footer { margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid #D4CEC2; color: #57534C; font-size: 0.875rem; }
</style>
</head>
<body>
<main>
  <p class="marca">facin.app</p>
  <h1>Política de Privacidade</h1>
  <p>consultorio.facin.app é o agendamento do consultório: consultas, pacientes e lembretes, no celular.</p>

  <h2>Quem é o responsável pelos seus dados</h2>
  <p>O <strong>consultório</strong> onde você agenda é o <strong>controlador</strong> dos seus dados pessoais (LGPD, art. 5º, VI): é ele quem decide para que os dados servem e quem atende você.</p>
  <p>O <strong>facin.app</strong> é o <strong>operador</strong> (LGPD, art. 5º, VII): guarda e processa os dados em nome do consultório, só para o agendamento funcionar, e não usa os dados para outra finalidade.</p>

  <h2>Dados que tratamos</h2>
  <ul>
    <li><strong>Do paciente</strong>, que agenda uma consulta: nome, telefone, e-mail (se informado), agendamentos, tipo de consulta e profissional escolhidos e as observações que você ou o consultório anotarem. Observações e o tipo de consulta podem revelar dado de saúde, que a LGPD trata como <strong>dado pessoal sensível</strong> (art. 5º, II, e art. 11).</li>
    <li><strong>Do dono do consultório:</strong> quando ele entra com a conta Google, nome e e-mail da conta Google; quando cria a conta com e-mail e senha, o e-mail informado.</li>
  </ul>

  <h2>Para que usamos os dados e com qual base legal</h2>
  <p>Usamos os dados para o agendamento, a lista do dia, o histórico de consultas e os lembretes enviados pelo consultório no WhatsApp. Na agenda on-line, o tratamento do dado de saúde se apoia no seu <strong>consentimento</strong> (art. 11, I): a caixa de aceite vem desmarcada, e o sistema grava a data, a hora e a versão do termo quando você marca. O consultório também trata dados para a tutela da saúde, em procedimento feito por profissional de saúde (art. 11, II, f).</p>

  <h2>Com quem os dados são compartilhados</h2>
  <p>Não vendemos dados e não usamos dado de paciente para propaganda. Para o serviço funcionar, os dados passam por:</p>
  <ul>
    <li><strong>Cloudflare</strong>, que hospeda o sistema e o banco de dados (pode haver transferência internacional, com as garantias contratuais do fornecedor);</li>
    <li><strong>Google</strong>, só para o login do dono do consultório, quando ele escolhe entrar com o Google;</li>
    <li><strong>WhatsApp</strong>, quando o consultório abre um lembrete ou confirmação: a mensagem leva seu nome, a consulta e o horário.</li>
  </ul>

  <h2>Seus direitos como titular</h2>
  <p>Você pode pedir ao consultório, a qualquer momento: confirmação de que tratamos seus dados, acesso e cópia (o consultório exporta tudo num arquivo), correção, eliminação dos dados e de todo o histórico, e revogação do consentimento (LGPD, art. 18). Quem atende o pedido é o consultório, como controlador; o painel permite exportar e apagar os dados de um paciente na hora.</p>
  <p>Se não conseguir falar com o consultório, escreva para o facin.app no contato abaixo, com o nome do consultório e o telefone usado no agendamento, e nós encaminhamos o pedido ao consultório. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>

  <h2>Guarda e segurança</h2>
  <p>Os dados ficam enquanto o consultório usar o serviço ou até ele apagar o paciente. A consulta pública de agendamentos pelo telefone mostra só data, hora, tipo de consulta, profissional e situação, nunca observações nem dados de outros pacientes.</p>

  <h2>Contato do facin.app (operador)</h2>
  <p><a href="mailto:usefacin@gmail.com">usefacin@gmail.com</a></p>

  <p><a class="voltar" href="/">Voltar para o agendamento</a></p>
  <footer>consultorio.facin.app. Agendamento para clínicas e consultórios.</footer>
</main>
</body>
</html>`;

export function registerPrivacidadeRoute(app: {
  get: (path: string, handler: (c: { html: (body: string) => Response }) => Response) => void;
}): void {
  app.get("/privacidade", (c) => c.html(PRIVACIDADE_HTML));
}
