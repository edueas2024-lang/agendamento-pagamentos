// Importa pagamentos, cadastros e acertos de um arquivo JSON para o app.
// Uso: node scripts/import.js seed.json
// É preciso já ter um usuário criado e informar login/senha por variáveis de ambiente:
//   APP_USER=seu-usuario APP_PASS=sua-senha node scripts/import.js seed.json
// Ou rode com o servidor no ar e faça login pelo navegador, e use POST /api/import.
// O formato do arquivo é o mesmo do seed.json (valores em reais, datas YYYY-MM-DD, hora HH:MM).
const fs = require('fs');

const file = process.argv[2];
if (!file) {
  console.error('Uso: node scripts/import.js <arquivo.json>');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));

async function main() {
  const base = process.env.APP_URL || 'http://localhost:3000';
  const user = process.env.APP_USER;
  const pass = process.env.APP_PASS;
  if (!user || !pass) {
    console.error('Defina APP_USER e APP_PASS com um usuário já criado no app.');
    process.exit(1);
  }
  const loginRes = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: pass }),
  });
  const cookie = loginRes.headers.get('set-cookie');
  if (!loginRes.ok) {
    console.error('Login falhou:', await loginRes.text());
    process.exit(1);
  }
  const res = await fetch(base + '/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(data),
  });
  const out = await res.json();
  if (!res.ok) {
    console.error('Importação falhou:', out);
    process.exit(1);
  }
  console.log('Importado:', JSON.stringify(out.imported));
}

main().catch((e) => { console.error(e); process.exit(1); });
