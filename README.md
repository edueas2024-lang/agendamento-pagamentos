# Agendamento de Pagamentos — Romance Favorita (versão para hospedagem própria)

Versão independente do app **Agendamento de Pagamentos** da Romance Favorita, para hospedar fora do Muse. É o mesmo app que já funciona hoje: pagamentos, cadastros (agendamentos), acertos, login da equipe, botão de WhatsApp, integração com Google Agenda e busca de telefone no Google Contatos.

**Tecnologia:** Node.js + Express + Turso (banco libSQL na nuvem, criado em https://app.turso.tech) + `googleapis`. Front-end em HTML/CSS/JS puro, feito para celular, nas cores da Romance Favorita.

## ⚠️ Aviso importante sobre os dados atuais

**Os dados que já existem no app dentro do Muse (usuários, pagamentos, cadastros e acertos) NÃO migram automaticamente para esta versão.** A exportação direta não foi possível porque o app do Muse exige login e não há uma forma de baixar o banco de dados dele.

O que isso significa na prática:

- Esta versão começa **vazia**.
- Você e a equipe vão precisar **cadastrar os pagamentos, cadastros e acertos de novo**.
- Para facilitar, existe a importação por JSON (veja "Importar dados por JSON" abaixo): se você tiver os dados numa planilha, dá para montar um arquivo no formato do `seed.json` e importar tudo de uma vez.

## O que o app faz

- **Login da equipe:** cada pessoa cria usuário e senha (nome, usuário, senha com hash). Todos veem os **mesmos dados** da equipe. Cada registro mostra quem o criou.
- **Pagamentos:** pessoa, cidade, valor, data de vencimento, telefone opcional. Marcar como pago, editar, apagar. Total a receber, aviso de vencidos e de vencimento hoje. Busca por nome ou cidade, filtro por cidade. Botão verde **WhatsApp** no cartão quando há telefone (abre o `wa.me`).
- **Cadastros (agendamentos):** pessoa, cidade, telefone, data e hora. Marcar como realizado, editar, apagar. Mesmo botão de WhatsApp. Campo do formulário **"Telefone / WhatsApp"**.
- **Busca de telefone no Google Contatos:** se um pagamento ou cadastro for criado sem telefone, o app busca o número automaticamente pelo nome nos Contatos do Google (quando o Google estiver conectado). Também há o botão **"Buscar telefones nos Contatos"** para os registros antigos.
- **Acertos:** cliente, cidade (lista fixa: Caxias, Uruçuí, Teresina, União, Matões, Parnaíba, Baixa Grande do Ribeiro), 1ª forma de pagamento (Pix, Cartão, Dinheiro, Vendas Plus) com valor, 2ª forma de pagamento opcional com valor, data do acerto e **"Renovou a sacola?"** (Sim/Não). Lista separada por cidade, filtro por cidade, contagem e total no topo, contagem de quantas renovaram e quantas não renovaram, selo **"Renovou a sacola"** / **"Não renovou a sacola"**, editar e apagar.
- **Google Agenda:** cada pagamento vira um evento de dia inteiro na data de vencimento; cada cadastro vira um evento na data e hora marcadas; lembretes de 1 dia e 1 hora antes; criar, editar, dar baixa ou excluir no app reflete na Agenda; telefone na descrição do evento. Painel **"Google Agenda"** com estado da conexão, itens pendentes, última sincronização e botão **"Sincronizar agora"**.
- **Sem Google configurado, o app funciona normalmente** — só não sincroniza com a Agenda nem busca telefones nos Contatos.

## 1. Como hospedar

Você só precisa de **uma** das opções abaixo. A mais fácil para começar é o Render (tem plano gratuito).

### Opção A — Render (recomendado, plano gratuito)

1. Crie uma conta em [render.com](https://render.com) e conecte seu GitHub (ou suba o projeto por Git).
2. Suba esta pasta para um repositório no GitHub (sem a pasta `node_modules` e sem o arquivo `.env`).
3. No Render, clique em **New + → Web Service** e escolha o repositório.
4. Configurações:
   - **Runtime:** Node
   - **Build Command:** `npm install` (o arquivo `.npmrc` do projeto já desativa os scripts de instalação — o `@libsql/client` usa o binário pré-compilado que vem no pacote, sem precisar compilar nada no servidor)
   - **Start Command:** `node server.js`
   - **Instance Type:** Free
5. Em **Environment**, adicione as variáveis (veja a seção abaixo): `SESSION_SECRET`, `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` (banco de dados — veja o passo a passo no item 6) e, se for usar o Google, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e `GOOGLE_REDIRECT_URI` (a URI deve ser `https://SEU-SERVICO.onrender.com/auth/google/callback`).
6. **Banco de dados — Turso (persistente, plano gratuito):** o banco de dados fica no **Turso** (libSQL) e sobrevive a deploys e reinícios. Para criar o banco (só precisa fazer uma vez): 1) crie uma conta em https://app.turso.tech entrando com o GitHub; 2) clique em **Create Database**, dê o nome `gestao-romance` e escolha a região **São Paulo** (gru); 3) dentro do banco, clique em **Create Token** (Read & Write, sem expiração) e copie a **Database URL** e o **token**; 4) no Render, em **Environment**, adicione `TURSO_DATABASE_URL` (a URL copiada) e `TURSO_AUTH_TOKEN` (o token) e faça o redeploy. O token é segredo: nunca vai para o Git nem é compartilhado. Sem essas duas variáveis, o app usa o arquivo local `data/app.db` (só para desenvolvimento) — e no plano gratuito do Render esse arquivo some a cada deploy, junto com todos os dados. Faça backup regular com o botão **Exportar backup** do app (veja a seção 6. Backup).
7. Clique em **Deploy**. O endereço final será algo como `https://agendamento-pagamentos.onrender.com`. Abra esse endereço no celular e crie o primeiro usuário.

### Opção B — Railway

1. Crie uma conta em [railway.app](https://railway.app) e crie um projeto a partir do repositório no GitHub.
2. O Railway detecta o Node.js sozinho. Defina a variável `SESSION_SECRET` (e as do Google, se for usar).
3. Em **Settings → Networking**, gere um domínio público.
4. O banco de dados fica no Turso (veja o item 6 da seção 1) — não é preciso criar volume.
5. O endereço será algo como `https://seu-projeto.up.railway.app`.

### Opção C — VPS (servidor próprio com Node.js)

1. No servidor (Ubuntu/Debian), instale o Node.js 18 ou superior:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
   sudo apt install -y nodejs
   ```
2. Copie esta pasta para o servidor, por exemplo `/opt/agendamento-pagamentos`.
3. Instale as dependências e crie o `.env`:
   ```bash
   cd /opt/agendamento-pagamentos
   npm install --omit=dev --ignore-scripts
   cp .env.example .env
   nano .env   # preencha SESSION_SECRET e as variáveis do Google
   ```
4. Rode com um gerenciador de processos para o app ficar sempre no ar:
   ```bash
   sudo npm install -g pm2
   pm2 start server.js --name agendamento-pagamentos
   pm2 save
   pm2 startup
   ```
5. Para usar com domínio e HTTPS, coloque um Nginx na frente como proxy reverso para `http://localhost:3000` e ative o certificado com o Certbot. O banco de dados fica no Turso (veja o item 6 da seção 1) — faça backup dos dados com o botão Exportar backup do app.

## 2. Variáveis de ambiente

Copie `.env.example` para `.env` e preencha:

| Variável | Obrigatória | Para que serve |
|---|---|-
--|| `PORT` | Não (padrão 3000) | Porta do servidor. Render e Railway definem sozinhos. |
| `SESSION_SECRET` | **Sim** | Segredo das sessões de login. Use um valor aleatório e longo. Para gerar: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `TURSO_DATABASE_URL` | Sim | URL do banco no Turso. |
| `TURSO_AUTH_TOKEN` | Sim | Token do banco (segredo). |
| `GOOGLE_CLIENT_ID` | Só para o Google | ID do cliente OAuth criado no Google Cloud. |
| `GOOGLE_CLIENT_SECRET` | Só para o Google | Segredo do cliente OAuth. |
| `GOOGLE_REDIRECT_URI` | Só para o Google | `https://SEU-DOMINIO/auth/google/callback` (tem que ser exatamente igual à cadastrada no Google Cloud). |


## 3. Como criar o projeto no Google Cloud (Agenda + Contatos)

Sem isto o app funciona, só não sincroniza com o Google. Você pode conectar a **mesma conta Google usada hoje, `edueas2018@gmail.com`**.

1. Acesse [console.cloud.google.com](https://console.cloud.google.com) com a conta `edueas2018@gmail.com`.
2. Crie um projeto novo (ex.: "Agendamento Romance Favorita").
3. No menu **APIs e serviços → Biblioteca**, ative estas duas APIs:
   - **Google Calendar API**
   - **People API**
4. Em **APIs e serviços → Tela de consentimento OAuth**:
   - Tipo de usuário: **Externo**.
   - Preencha o nome do app (ex.: "Agendamento Romance Favorita") e o e-mail de suporte.
   - Em **Usuários de teste**, adicione `edueas2018@gmail.com` (enquanto o app estiver em modo de teste, só usuários de teste conseguem conectar; se quiser liberar para qualquer conta, publique o app na tela de consentimento).
   - Escopos: o app pede `calendar.events`, `contacts.readonly` e `email` na hora de conectar — não é preciso adicionar manualmente, mas o Google pode pedir para informar os escopos na tela de consentimento.
5. Em **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth**:
   - Tipo de aplicativo: **Aplicativo da Web**.
   - Em **URIs de redirecionamento autorizados**, adicione exatamente a URL do seu app + `/auth/google/callback`, por exemplo:
     - `https://agendamento-pagamentos.onrender.com/auth/google/callback`
   - Copie o **ID do cliente** e o **Segredo do cliente** para as variáveis `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`, e a URI para `GOOGLE_REDIRECT_URI`.
6. Reinicie o app na hospedagem, entre nele, e clique em **Conectar Google** no painel "Google Agenda". Faça login com a conta `edueas2018@gmail.com` e autorize.

> **Atenção:** as credenciais do Google usadas no Muse **não** vêm junto neste pacote. É preciso criar as credenciais novas no Google Cloud seguindo os passos acima — é o único jeito de o Google aceitar a conexão vinda do seu próprio servidor.

## 4. Primeiro uso

1. Abra o endereço do app no celular.
2. Na tela de login, clique em **Criar conta** e crie o primeiro usuário (nome, usuário e senha). Esse primeiro usuário entra automaticamente.
3. Depois disso, só quem já está dentro pode criar contas novas para o resto da equipe: entre com seu usuário, clique em **Criar conta** e cadastre cada pessoa da equipe.
4. Cadastre os pagamentos, cadastros e acertos. Cada registro mostra quem o criou.
5. Se conectou o Google, os eventos aparecem na Agenda da conta conectada.

## 5. Importar dados por JSON

Se você tiver os registros numa planilha, monte um arquivo JSON no formato do `seed.json` e importe:

```bash
APP_USER=seu-usuario APP_PASS=sua-senha APP_URL=https://SEU-DOMINIO \
  npm run import -- arquivo.json
```

Ou, com o servidor rodando, faça `POST /api/import` logado, com o mesmo JSON no corpo. O formato:

```json
{
  "payments": [
    { "person": "Maria", "city": "Teresina", "phone": "(86) 99999-0001", "amount": "150,00", "due_date": "2026-12-15", "paid": false }
  ],
  "registrations": [
    { "person": "Joana", "city": "União", "phone": "", "date": "2026-12-16", "time": "14:00", "done": false }
  ],
  "settlements": [
    { "client": "Ana", "city": "Teresina", "method1": "Pix", "amount1": "100,00", "method2": "Dinheiro", "amount2": "50,00", "date": "2026-12-09", "renewed_bag": true }
  ]
}
```

Valores em reais (número ou texto com vírgula), datas `YYYY-MM-DD`, hora `HH:MM`.

## 6. Backup

O app tem um painel **💾 Backup** na tela inicial (logo abaixo do painel "Google Agenda"), com dois botões:

- **Exportar backup:** baixa um arquivo `backup-AAAA-MM-DD.json` com **todos** os pagamentos, cadastros e acertos da equipe, no mesmo formato da importação (seção 5). Guarde esse arquivo em lugar seguro — o banco fica no Turso e sobrevive aos redeploys, mas o arquivo exportado é a sua cópia de segurança.
- **Importar backup:** escolhe um arquivo de backup e restaura os registros na tela, recarregando as listas. Dá também para usar esse botão para importar um arquivo montado à mão no formato do `seed.json`.

O backup contém só os registros (pagamentos, cadastros e acertos). Ele **não** inclui os usuários da equipe, as senhas nem a conexão com o Google — esses precisam ser refeitos no servidor novo.

> **Atenção:** a importação **adiciona** os registros — ela não apaga os que já existem nem evita duplicados. Não importe o mesmo arquivo de backup duas vezes seguidas, ou os registros vão aparecer em dobro.

Também é possível exportar sem usar a tela: com o servidor no ar, faça `GET /api/export` logado (o navegador precisa da sessão) e salve o JSON devolvido.

## 7. Arquivos do projeto

```
server.js            # Backend: API, login, Google Calendar/Contacts
public/
  index.html         # Tela do app (login + 3 abas)
  style.css          # Visual rosa, mobile-first
  app.js             # Lógica do front-end
scripts/
  import.js          # Importação de JSON (npm run import)
seed.json            # Exemplo do formato de importação (dados fictícios)
.env.example         # Modelo das variáveis de ambiente
package.json
README.md
```

## 8. Segurança e manutenção

- **Nunca** compartilhe o `.env` nem o `SESSION_SECRET`.
- Faça backup regular com o botão **Exportar backup** do app (veja a seção 6. Backup) — é nele que estão todos os dados da equipe. Os dados ficam no banco do Turso, não no disco do Render.
- O login usa senha com hash (bcrypt) e sessão por cookie. Em produção, sirva o app sempre por **HTTPS** (Render e Railway já fazem isso sozinhos).
- Para atualizar o app depois de mudar o código: suba a nova versão no GitHub e faça o redeploy na hospedagem. O banco de dados fica no Turso e sobrevive aos redeploys.
