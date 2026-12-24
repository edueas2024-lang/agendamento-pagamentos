// Gestão Romance — front-end (fetch API, sem build)
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const CITIES = ['Caxias', 'Uruçuí', 'Teresina', 'União', 'Matões', 'Parnaíba', 'Baixa Grande do Ribeiro'];
const METHODS = ['Pix', 'Cartão', 'Dinheiro', 'Vendas Plus'];

let currentUser = null;
let editing = { payments: null, registrations: null, settlements: null };

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3000);
}
function fmtBRL(cents) { return ((Number(cents) || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function money(cents) { return 'R$ ' + fmtBRL(cents); }
// Máscara dos campos de valor: digita 1600 e aparece 1.600; a vírgula abre os centavos.
function maskMoneyInput(input) {
  const v = input.value.replace(/[^\d,]/g, '');
  const parts = v.split(',');
  let int = parts[0].replace(/^0+(?=\d)/, '');
  const dec = parts.length > 1 ? parts[1].slice(0, 2) : null;
  int = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  input.value = dec === null ? int : (int || '0') + ',' + dec;
}
// Mensagem pronta do WhatsApp (cobrança nos Débitos, confirmação nos Cadastros)
function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || ''; }
function waTextLink(base, msg) { return base + '?text=' + encodeURIComponent(msg); }
function dueShort(iso) { const p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] : ''; }
$$('.money-field input').forEach((input) => {
  input.addEventListener('input', () => maskMoneyInput(input));
  input.addEventListener('blur', () => {
    if (!input.value) return;
    const cents = parseBRLInput(input.value);
    input.value = cents ? fmtBRL(cents) : '';
    input.dispatchEvent(new Event('input'));
  });
});
function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro na requisição');
  return data;
}

const EYE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.9 4.2A10.6 10.6 0 0 1 12 4c6.5 0 10 8 10 8a17.6 17.6 0 0 1-2.9 3.7M6.6 6.6A16.9 16.9 0 0 0 2 12s3.5 8 10 8c1.5 0 2.9-.4 4.1-1.1M9.9 9.9a3 3 0 1 0 4.2 4.2"/><path d="M3 3l18 18"/></svg>';
function resetEyeButtons(form) { form.querySelectorAll('.eye-btn').forEach((btn) => { const input = btn.parentElement.querySelector('input'); if (input) input.type = 'password'; btn.classList.remove('showing'); btn.innerHTML = EYE_SVG; btn.setAttribute('aria-label', 'Mostrar senha'); btn.title = 'Mostrar senha'; }); } $$('.eye-btn').forEach((btn) => btn.addEventListener('click', () => { const input = btn.parentElement.querySelector('input'); if (!input) return; const showing = input.type === 'text'; input.type = showing ? 'password' : 'text'; btn.classList.toggle('showing', !showing); btn.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG; btn.setAttribute('aria-label', showing ? 'Mostrar senha' : 'Ocultar senha'); btn.title = showing ? 'Mostrar senha' : 'Ocultar senha'; })); // ---------- auth ----------
function showLogin() {
  $('#login-view').classList.remove('hidden');
  $('#app-view').classList.add('hidden');
}
function showApp() {
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('#user-name').textContent = currentUser.name;
  loadGoogleStatus();
  loadPayments();
  loadRegistrations();
  loadSettlements();
  loadClosing();
  loadBackups();
  loadDashboard();
}
async function checkMe() {
  try {
    const { user } = await api('/api/auth/me');
    if (user) { currentUser = user; showApp(); }
    else showLogin();
  } catch { showLogin(); }
}
// Entrar/Criar conta: link embaixo do botão (prévia aprovada em 24/12/2026)
function showAuthMode(register) {
  $('#login-form').classList.toggle('hidden', register);
  $('#register-form').classList.toggle('hidden', !register);
  $('#switch-to-register').classList.toggle('hidden', register);
  $('#switch-to-login').classList.toggle('hidden', !register);
  $('#login-title').textContent = register ? 'Crie sua conta' : 'Acesse sua conta';
  $('#login-subtitle').textContent = register ? 'Crie sua conta da equipe para começar.' : 'Entre para gerenciar seu romance favorito.';
  $('#login-error').textContent = '';
}
$('#tab-login').addEventListener('click', () => showAuthMode(false));
$('#tab-register').addEventListener('click', () => showAuthMode(true));
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const { user } = await api('/api/auth/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } });
    currentUser = user; $('#login-error').textContent = ''; showApp();
  } catch (err) { $('#login-error').textContent = err.message; }
});
$('#register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const { user } = await api('/api/auth/register', { method: 'POST', body: { name: f.get('name'), username: f.get('username'), password: f.get('password') } });
    currentUser = user; $('#login-error').textContent = ''; showApp();
  } catch (err) { $('#login-error').textContent = err.message; }
});
$('#logout-btn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  currentUser = null; showLogin();
});

// ---------- criar conta da equipe (dentro do app) ----------
// Quem já está dentro cria a conta de outro membro da equipe sem sair:
// a sessão continua sendo de quem criou (o servidor só entra com o
// usuário novo quando ninguém estava logado, na primeira conta).
$('#change-password-btn').addEventListener('click', () => { const f = $('#change-password-form'); f.reset(); resetEyeButtons(f); $('#change-password-msg').textContent = ''; f.classList.remove('hidden'); f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); $('#change-password-form').addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target; const msg = $('#change-password-msg'); msg.textContent = ''; const fd = new FormData(f); try { await api('/api/change-password', { method: 'POST', body: { current_password: fd.get('current_password'), new_password: fd.get('new_password'), confirm_password: fd.get('confirm_password') } }); f.reset(); resetEyeButtons(f); f.classList.add('hidden'); toast('Senha alterada ✓'); } catch (err) { msg.textContent = err.message; } }); $('#new-user-btn').addEventListener('click', () => {
  const f = $('#new-user-form');
  f.reset();
  $('#new-user-msg').textContent = '';
  f.classList.remove('hidden');
  f.scrollIntoView({ behavior: 'smooth' });
});
$('#new-user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const fd = new FormData(f);
  try {
    const { user } = await api('/api/auth/register', { method: 'POST', body: { name: fd.get('name'), username: fd.get('username'), password: fd.get('password') } });
    f.classList.add('hidden');
    f.reset();
    $('#new-user-msg').textContent = '';
    toast(`Conta de ${user.name} criada ✓`);
  } catch (err) { $('#new-user-msg').textContent = err.message; }
});

// ---------- abas ----------
$$('.tabs button').forEach((b) => b.addEventListener('click', () => {
  $$('.tabs button').forEach((x) => x.classList.remove('active'));
  b.classList.add('active');
  $$('.tab-panel').forEach((p) => p.classList.add('hidden'));
  $('#tab-' + b.dataset.tab).classList.remove('hidden');
  if (b.dataset.tab === 'dashboard') loadDashboard(); if (b.dataset.tab === 'desistencias') loadDesistencias(); if (b.dataset.tab === 'connection') loadAudit();
}));
$$('[data-cancel]').forEach((b) => b.addEventListener('click', () => {
  $('#' + b.dataset.cancel).classList.add('hidden');
}));

// ---------- Google ----------
async function loadGoogleStatus() {
  try {
    const s = await api('/api/google/status');
    const badge = $('#google-status');
    if (!s.configured) {
      badge.textContent = 'Não configurado';
      badge.className = 'badge';
      $('#google-info').textContent = 'O Google ainda não foi configurado neste servidor. O app funciona normalmente sem ele — só não sincroniza com a Agenda nem busca telefones nos Contatos. Veja o README para configurar.';
      $('#google-connect-btn').disabled = true; $('#google-sync-btn').disabled = true;
      return;
    }
    if (s.connected) {
      badge.textContent = 'Conectado ✓';
      badge.className = 'badge ok';
      $('#google-info').textContent = `Conta: ${s.email || '—'} • Itens pendentes: ${s.pending}` +
        (s.last_sync_at ? ` • Última sincronização: ${new Date(s.last_sync_at).toLocaleString('pt-BR')}` : ' • Nunca sincronizado') +
        (s.last_error ? ` • Erro: ${s.last_error}` : '');
      $('#google-disconnect-btn').classList.remove('hidden');
    } else {
      badge.textContent = 'Desconectado';
      badge.className = 'badge warn';
      $('#google-info').textContent = 'Conecte sua conta Google para sincronizar os agendamentos com a Agenda e buscar telefones nos Contatos.';
      $('#google-disconnect-btn').classList.add('hidden');
    }
    $('#google-connect-btn').disabled = false; $('#google-sync-btn').disabled = false;
  } catch { $('#google-status').textContent = 'Indisponível'; }
}
$('#google-connect-btn').addEventListener('click', () => { window.location.href = '/auth/google'; });
$('#google-disconnect-btn').addEventListener('click', async () => {
  await api('/api/google/disconnect', { method: 'POST' });
  $('#google-msg').textContent = 'Google desconectado.';
  loadGoogleStatus();
});
$('#google-sync-btn').addEventListener('click', async () => {
  $('#google-msg').textContent = 'Sincronizando…';
  try {
    const r = await api('/api/google/sync-now', { method: 'POST' });
    $('#google-msg').textContent = r.ok ? `Sincronização concluída: ${r.synced} enviado(s), ${r.failed} com falha.` : 'Falha: ' + (r.error || '');
    loadGoogleStatus(); loadPayments(); loadRegistrations();
  } catch (err) { $('#google-msg').textContent = err.message; }
});

// ---------- Backup ----------
// Exportar: baixa todos os registros (pagamentos, cadastros e acertos) como
// backup-AAAA-MM-DD.json, no mesmo formato que POST /api/import aceita.
// Importar: escolhe um arquivo de backup e envia para POST /api/import.
async function loadAudit() {
  try {
    const { items } = await api('/api/audit');
    $('#audit-list').innerHTML = items.length ? items.map((a) => `<div class="dash-row"><div><strong>${esc(a.action)}</strong> — ${esc(a.detail || '')}<br><span class="muted small">por ${esc(a.user_name || '—')} em ${new Date(a.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</span></div></div>`).join('')
      : '<p class="dash-empty">Nenhuma exclusão registrada ainda.</p>';
  } catch (err) { /* mantém a lista atual */ }
}
async function loadBackups() {
  try {
    const { items } = await api('/api/backups');
    $('#backup-list').innerHTML = items.length ? items.map((b) => `
      <div class="dash-row"><div><strong>${new Date(b.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</strong>
      <div class="muted small">${b.counts.payments} débito(s) • ${b.counts.registrations} cadastro(s) • ${b.counts.settlements} acerto(s)${b.created_by_name ? ' • por ' + esc(b.created_by_name) : ''}</div></div>
      <div class="row gap"><button class="btn small" type="button" onclick="restoreBackup(${b.id}, this)">Restaurar</button>
      <button class="btn small danger" type="button" onclick="deleteBackup(${b.id}, this)">Apagar</button></div></div>`).join('')
      : '<p class="dash-empty">Nenhum backup salvo no app ainda.</p>';
  } catch (err) { /* mantém a lista atual */ }
}
$('#backup-save-btn').addEventListener('click', async () => {
  try {
    const r = await api('/api/backups', { method: 'POST' });
    $('#backup-msg').textContent = `Backup salvo no app ✓ (${r.counts.payments} débito(s), ${r.counts.registrations} cadastro(s), ${r.counts.settlements} acerto(s)).`;
    toast('Backup salvo ✓');
    loadBackups();
  } catch (err) { $('#backup-msg').textContent = err.message; }
});
window.restoreBackup = async (id, btn) => {
  if (!confirmDelete(btn, 'Restaurar')) { btn.textContent = 'Substituir tudo? Toque de novo'; return; }
  try {
    const r = await api('/api/backups/' + id + '/restore', { method: 'POST' });
    $('#backup-msg').textContent = `Backup restaurado ✓ (${r.restored.payments} débito(s), ${r.restored.registrations} cadastro(s), ${r.restored.settlements} acerto(s)).`;
    toast('Backup restaurado ✓');
    loadPayments(); loadRegistrations(); loadSettlements(); loadClosing(); loadDashboard(); loadBackups();
  } catch (err) { $('#backup-msg').textContent = err.message; }
};
window.deleteBackup = async (id, btn) => {
  if (!confirmDelete(btn, 'Apagar')) return;
  try { await api('/api/backups/' + id, { method: 'DELETE' }); toast('Backup apagado'); loadBackups(); }
  catch (err) { $('#backup-msg').textContent = err.message; }
};
$('#export-btn').addEventListener('click', async () => {
  try {
    const res = await fetch('/api/export');
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Erro ao exportar o backup');
    }
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    a.href = url;
    a.download = `backup-${today}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    $('#backup-msg').textContent = `Backup baixado ✓ (${data.payments.length} débito(s), ${data.registrations.length} cadastro(s), ${data.settlements.length} acerto(s)). Guarde o arquivo em lugar seguro.`;
  } catch (err) { $('#backup-msg').textContent = err.message; }
});
$('#import-btn').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const r = await api('/api/import', { method: 'POST', body: data });
    $('#backup-msg').textContent = `Backup restaurado ✓ (${r.imported.payments} débito(s), ${r.imported.registrations} cadastro(s), ${r.imported.settlements} acerto(s) importados).`;
    toast('Backup importado ✓');
    loadPayments(); loadRegistrations(); loadSettlements();
  } catch (err) { $('#backup-msg').textContent = 'Falha ao importar o backup: ' + err.message; }
  e.target.value = '';
});

// ---------- Débitos ----------
function fillCityFilter(sel) {
  const cur = sel.value;
  sel.innerHTML = '<option value="">Todas as cidades</option>' + CITIES.map((c) => `<option>${c}</option>`).join('');
  sel.value = cur;
}
fillCityFilter($('#pay-city-filter'));
fillCityFilter($('#reg-city-filter'));
fillCityFilter($('#stl-city-filter')); fillCityFilter($('#des-city-filter'));

async function loadPayments() {
  const search = $('#pay-search').value;
  const city = $('#pay-city-filter').value;
  const qs = new URLSearchParams({ search, city });
  const { items, summary } = await api('/api/payments?' + qs);
  $('#sum-receivable').textContent = money(summary.total_receivable_cents);
  $('#sum-overdue').textContent = summary.overdue;
  $('#sum-today').textContent = summary.due_today;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  $('#pay-list').innerHTML = items.length ? items.map((p) => {
    const overdue = !p.paid && p.due_date < today;
    const dueToday = !p.paid && p.due_date === today;
    return `<div class="item ${p.paid ? 'done' : ''}">
      <div class="top"><div><div class="name hist" title="Ver histórico" onclick="${histOnclick(p.person)}">${esc(p.person)}</div><div class="city">${esc(p.city)}</div></div>
      <div class="value">${money(p.amount_cents)}</div></div>
      <div class="meta">Vencimento: ${fmtDate(p.due_date)}
        ${p.paid ? ' <span class="tag green">Pago</span>' : overdue ? ' <span class="tag red">Vencido</span>' : dueToday ? ' <span class="tag">Vence hoje</span>' : ''}
        ${p.sync_status === 'synced' ? ' <span class="tag">📅 Agenda</span>' : p.sync_status === 'failed' ? ' <span class="tag red">Falha na Agenda</span>' : ''}
        <br>${p.phone ? '📞 ' + esc(p.phone) : phoneStateText(p.phone_state)}
        <br>Agendado por: ${esc(p.created_by_name || '—')}</div>
      <div class="actions">
        ${p.whatsapp ? `<a class="btn wa" href="${waTextLink(p.whatsapp, 'Oi, ' + firstName(p.person) + '! Passando para lembrar do acerto de ' + money(p.amount_cents) + ' que vence dia ' + dueShort(p.due_date) + '. Qualquer dúvida me chama aqui. — Romance Favorita')}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>Cobrar no WhatsApp</a>` : ''}
        <button class="btn" type="button" onclick="togglePaid(${p.id}, ${p.paid ? 0 : 1})">${p.paid ? 'Desfazer pago' : 'Marcar pago'}</button>
        <button class="btn" type="button" onclick="editPayment(${p.id})">Editar</button>
        <button class="btn danger" type="button" onclick="delPayment(${p.id}, this)">Apagar</button>
      </div></div>`;
  }).join('') : '<p class="empty">Nenhum débito por aqui ainda.</p>';
  window._payments = items;
}
function phoneStateText(state) {
  if (state === 'pending') return '🔎 Buscando telefone nos Contatos…';
  if (state === 'not_found') return 'Telefone não encontrado nos Contatos';
  if (state === 'error') return 'Falha ao buscar telefone';
  return 'Sem telefone';
}
$('#pay-search').addEventListener('input', loadPayments);
$('#pay-city-filter').addEventListener('change', loadPayments);
$('#pay-new-btn').addEventListener('click', () => {
  editing.payments = null;
  $('#pay-form').querySelector('h2').textContent = 'Novo débito';
  $('#pay-form').reset();
  openModal('pay-modal', $('#pay-form').person);
});
$('#pay-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const body = { person: f.get('person'), city: f.get('city'), phone: f.get('phone'), amount: f.get('amount'), due_date: f.get('due_date') };
  try {
    if (editing.payments) await api('/api/payments/' + editing.payments, { method: 'PATCH', body });
    else await api('/api/payments', { method: 'POST', body });
    closeModal('pay-modal'); toast('Débito salvo ✓'); loadPayments();
  } catch (err) { toast(err.message); }
});
$('#pay-lookup-btn').addEventListener('click', async () => {
  try {
    const r = await api('/api/payments/lookup-phones', { method: 'POST' });
    toast(`${r.queued} débito(s) na fila de busca`); setTimeout(loadPayments, 3000);
  } catch (err) { toast(err.message); }
});
window.togglePaid = async (id, paid) => { await api('/api/payments/' + id, { method: 'PATCH', body: { paid: !!paid } }); loadPayments(); };
window.editPayment = (id) => {
  const p = window._payments.find((x) => x.id === id);
  if (!p) return;
  editing.payments = id;
  const f = $('#pay-form');
  f.querySelector('h2').textContent = 'Editar débito';
  f.person.value = p.person; f.city.value = p.city; f.phone.value = p.phone || '';
  f.amount.value = fmtBRL(p.amount_cents); f.due_date.value = p.due_date;
  openModal('pay-modal');
};
window.delPayment = async (id, btn) => {
  if (!confirmDelete(btn, 'Apagar')) return; try {
  await api('/api/payments/' + id, { method: 'DELETE' }); toast('Débito apagado'); loadPayments(); } catch (err) { toast('Não foi possível apagar: ' + err.message); }
};

// ---------- Cadastros ----------
async function loadRegistrations() {
  const search = $('#reg-search').value;
  const city = $('#reg-city-filter').value;
  const qs = new URLSearchParams({ search, city });
  const { items } = await api('/api/registrations?' + qs);
  $('#reg-list').innerHTML = items.length ? items.map((r) => `
    <div class="item ${r.done ? 'done' : ''}">
      <div class="top"><div><div class="name hist" title="Ver histórico" onclick="${histOnclick(r.person)}">${esc(r.person)}</div><div class="city">${esc(r.city)}</div></div>
      <div class="value">${fmtDate(r.date)} ${esc(r.time)}</div></div>
      <div class="meta">${r.done ? '<span class="tag green">Realizado</span>' : '<span class="tag">Pendente</span>'}
        ${r.sync_status === 'synced' ? ' <span class="tag">📅 Agenda</span>' : r.sync_status === 'failed' ? ' <span class="tag red">Falha na Agenda</span>' : ''}
        <br>${r.phone ? '📞 ' + esc(r.phone) : phoneStateText(r.phone_state)}
        <br>Agendado por: ${esc(r.created_by_name || '—')}</div>
      <div class="actions">
        ${r.whatsapp ? `<a class="btn wa" href="${waTextLink(r.whatsapp, 'Oi, ' + firstName(r.person) + '! Confirmando seu cadastro dia ' + dueShort(r.date) + ' às ' + r.time + ' em ' + r.city + '. Qualquer dúvida me chama aqui. — Romance Favorita')}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>Confirmar no WhatsApp</a>` : ''}
        <button class="btn" type="button" onclick="toggleDone(${r.id}, ${r.done ? 0 : 1})">${r.done ? 'Desfazer' : 'Marcar realizado'}</button>
        <button class="btn" type="button" onclick="editRegistration(${r.id})">Editar</button>
        <button class="btn danger" type="button" onclick="delRegistration(${r.id}, this)">Apagar</button>
      </div></div>`).join('') : '<p class="empty">Nenhum cadastro por aqui ainda.</p>';
  window._registrations = items;
}
$('#reg-search').addEventListener('input', loadRegistrations);
$('#reg-city-filter').addEventListener('change', loadRegistrations);
$('#reg-new-btn').addEventListener('click', () => {
  editing.registrations = null;
  $('#reg-form').querySelector('h2').textContent = 'Novo cadastro';
  $('#reg-form').reset();
  openModal('reg-modal', $('#reg-form').person);
});
$('#reg-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const body = { person: f.get('person'), city: f.get('city'), phone: f.get('phone'), date: f.get('date'), time: f.get('time') };
  try {
    if (editing.registrations) await api('/api/registrations/' + editing.registrations, { method: 'PATCH', body });
    else await api('/api/registrations', { method: 'POST', body });
    closeModal('reg-modal'); toast('Cadastro salvo ✓'); loadRegistrations();
  } catch (err) { toast(err.message); }
});
$('#reg-lookup-btn').addEventListener('click', async () => {
  try {
    const r = await api('/api/registrations/lookup-phones', { method: 'POST' });
    toast(`${r.queued} cadastro(s) na fila de busca`); setTimeout(loadRegistrations, 3000);
  } catch (err) { toast(err.message); }
});
window.toggleDone = async (id, done) => { await api('/api/registrations/' + id, { method: 'PATCH', body: { done: !!done } }); loadRegistrations(); };
window.editRegistration = (id) => {
  const r = window._registrations.find((x) => x.id === id);
  if (!r) return;
  editing.registrations = id;
  const f = $('#reg-form');
  f.querySelector('h2').textContent = 'Editar cadastro';
  f.person.value = r.person; f.city.value = r.city; f.phone.value = r.phone || '';
  f.date.value = r.date; f.time.value = r.time;
  openModal('reg-modal');
};
window.delRegistration = async (id, btn) => {
  if (!confirmDelete(btn, 'Apagar')) return; try {
  await api('/api/registrations/' + id, { method: 'DELETE' }); toast('Cadastro apagado'); loadRegistrations(); } catch (err) { toast('Não foi possível apagar: ' + err.message); }
};

function fillWeekFilter(weeks) { const sel = $('#stl-week-filter'); const cur = sel.value; sel.innerHTML = '<option value="">Todas as semanas</option>' + weeks.map((w) => '<option value="' + esc(w) + '">' + esc(w) + '</option>').join(''); if (weeks.includes(cur)) sel.value = cur; } // ---------- Acertos ----------
function groupSettlementsByWeek(raw) { const out = {}; for (const c of Object.keys(raw)) { const byWeek = {}; for (const s of raw[c]) { const k = (s.week || '').trim(); (byWeek[k] = byWeek[k] || []).push(s); } for (const k of Object.keys(byWeek)) out[k ? c + ' — Semana de ' + k : c + ' — Semana não informada'] = byWeek[k]; } return out; } let closingWeek = '';
async function loadClosing() {
  try {
    const all = await api('/api/settlements'); window._allSettlements = all.items || [];
    const weeks = orderWeeksByRecency(all.weeks, all.items);
    const sel = $('#closing-week');
    sel.innerHTML = weeks.map((w) => `<option value="${esc(w)}">${esc(w)}</option>`).join('');
    if (!weeks.includes(closingWeek)) closingWeek = weeks[0] || '';
    sel.value = closingWeek;
    const data = closingWeek ? await api('/api/settlements?week=' + encodeURIComponent(closingWeek)) : all;
    const items = data.items || [];
    const total = items.reduce((a, s) => a + s.total_cents, 0);
    const commission = items.reduce((a, s) => a + (s.commission_cents || 0), 0);
    const net = total - commission;
    const byCity = {};
    for (const s of items) { const c = byCity[s.city] = byCity[s.city] || { total: 0, net: 0 }; c.total += s.total_cents; c.net += (s.net_cents != null ? s.net_cents : s.total_cents - (s.commission_cents || 0)); }
    const renewed = items.filter((s) => s.renewed_bag && !s.debt_payment).length;
    const bagTotal = items.filter((s) => !s.debt_payment).length;
    const debt = items.filter((s) => s.debt_payment).length;
    const cityLines = Object.keys(byCity).sort((a, b) => byCity[b].total - byCity[a].total)
      .map((c) => c + ': vendido ' + money(byCity[c].total) + ' · repasse ' + money(byCity[c].net));
    $('#closing-body').innerHTML = items.length ? `
      <div class="dash-row"><div>Total vendido</div><strong>${money(total)}</strong></div>
      <div class="dash-row"><div>Comissão</div><strong>${money(commission)}</strong></div>
      <div class="dash-row"><div>Repasse líquido</div><strong>${money(net)}</strong></div>
      <div class="group-title">Por cidade</div>
      ${cityLines.map((l) => `<div class="dash-row"><div>${esc(l)}</div></div>`).join('')}
      <p class="muted small">Renovaram a sacola: ${renewed} de ${bagTotal}${debt ? ' · Pagamentos de débito: ' + debt : ''}</p>`
      : '<p class="dash-empty">Nenhum acerto nessa semana ainda.</p>';
    const text = ['Fechamento da semana ' + closingWeek + ' — Romance Favorita',
      'Total vendido: ' + money(total),
      'Comissão: ' + money(commission),
      'Repasse líquido: ' + money(net),
      ...cityLines,
      'Renovaram a sacola: ' + renewed + ' de ' + bagTotal + (debt ? ' · Pagamentos de débito: ' + debt : '')].join('\n');
    $('#closing-wa').href = 'https://wa.me/?text=' + encodeURIComponent(text);
    $('#closing-copy').onclick = async () => { try { await navigator.clipboard.writeText(text); toast('Resumo copiado ✓'); } catch { toast('Não consegui copiar'); } };
  } catch (err) { /* mantém o que já está na tela */ }
}

// ---------- Histórico da cliente ----------
function histOnclick(name) { return "openClientHistory(decodeURIComponent('" + encodeURIComponent(String(name || '')).replace(/'/g, '%27') + "'))"; }
const normName = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
window.openClientHistory = async (name) => {
  const overlay = $('#client-history'); const body = $('#hist-body');
  body.innerHTML = '<p class="muted">Carregando histórico…</p>';
  overlay.classList.remove('hidden');
  try {
    const [stl, pay, reg] = await Promise.all([api('/api/settlements'), api('/api/payments'), api('/api/registrations')]);
    const key = normName(name);
    const acertos = (stl.items || []).filter((x) => normName(x.client) === key).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const debitos = (pay.items || []).filter((x) => normName(x.person) === key);
    const abertos = debitos.filter((x) => !x.paid);
    const cad = (reg.items || []).find((x) => normName(x.person) === key);
    const city = (acertos[0] && acertos[0].city) || (debitos[0] && debitos[0].city) || (cad && cad.city) || '';
    const total = acertos.reduce((a, x) => a + (x.total_cents || 0), 0);
    const bag = acertos.filter((x) => !x.debt_payment);
    const renovou = bag.filter((x) => x.renewed_bag).length;
    const wa = (debitos.find((x) => x.whatsapp) || {}).whatsapp || (cad && cad.whatsapp) || '';
    body.innerHTML = `
      <div class="hist-head"><div class="name">${esc(name)}</div><div class="muted small">📍 ${esc(city || 'Cidade não informada')}</div></div>
      <div class="hist-stats">
        <div class="hist-stat"><div class="lbl">Total vendido</div><div class="val">${money(total)}</div></div>
        <div class="hist-stat"><div class="lbl">Acertos</div><div class="val">${acertos.length}</div></div>
        <div class="hist-stat"><div class="lbl">Renovou a sacola</div><div class="val">${renovou} de ${bag.length}</div></div>
      </div>
      ${abertos.length ? `<div class="group-title">Débitos em aberto (${abertos.length}) — ${money(abertos.reduce((a, x) => a + x.amount_cents, 0))}</div>` + abertos.map((x) => `<div class="dash-row"><div>Vence ${fmtDate(x.due_date)}</div><strong>${money(x.amount_cents)}</strong></div>`).join('') : '<p class="muted small">Nenhum débito em aberto. ✓</p>'}
      <div class="group-title">Acertos recentes</div>
      ${acertos.length ? acertos.map((x) => `<div class="dash-row"><div>${x.week ? 'Semana ' + esc(x.week) : fmtDate(x.date)} ${x.debt_payment ? '<span class="tag">Pagamento de débito</span>' : x.renewed_bag ? '<span class="tag green">Renovou a sacola</span>' : '<span class="tag red">Não renovou</span>'}${x.pending_amount_cents && !x.pending_paid ? ` <span class="tag pending">Pendente: ${money(x.pending_amount_cents)}</span>` : ''}</div><strong>${money(x.total_cents)}</strong></div>`).join('') : '<p class="muted small">Nenhum acerto lançado ainda.</p>'}
      ${wa ? `<a class="hist-wa" href="${wa}" target="_blank" rel="noopener">Chamar no WhatsApp</a>` : ''}`;
  } catch (err) { body.innerHTML = '<p class="muted">Não consegui carregar o histórico agora.</p>'; }
};
$('#hist-close').addEventListener('click', () => $('#client-history').classList.add('hidden'));
$('#client-history').addEventListener('click', (e) => { if (e.target.id === 'client-history') e.target.classList.add('hidden'); });
$('#closing-week').addEventListener('change', () => { closingWeek = $('#closing-week').value; loadClosing(); });
async function loadSettlements() {
  const city = $('#stl-city-filter').value; const week = $('#stl-week-filter').value; const search = ($('#stl-search') ? $('#stl-search').value : '').trim();
  const qs = new URLSearchParams({ city });
  const { by_city: rawByCity, summary, weeks } = await api('/api/settlements?' + qs + (week ? '&week=' + encodeURIComponent(week) : '')); fillWeekFilter(weeks || []); const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); const filteredByCity = {}; for (const c of Object.keys(rawByCity)) { const list = search ? rawByCity[c].filter((s) => norm(s.client).includes(norm(search)) || norm(s.city).includes(norm(search))) : rawByCity[c]; if (list.length) filteredByCity[c] = list; } const by_city = groupSettlementsByWeek(filteredByCity);
  $('#stl-count').textContent = `${summary.count} acerto${summary.count === 1 ? '' : 's'}`;
  $('#stl-total').textContent = money(summary.total_cents); const stlComm = $('#stl-commission'); if (stlComm) stlComm.textContent = money(summary.commission_cents || 0);
  $('#stl-renewed').textContent = summary.renewed;
  $('#stl-not-renewed').textContent = summary.not_renewed;
  const debtNote = $('#stl-debt-note'); if (debtNote) { const notes = []; if (summary.debt_payments) notes.push(summary.debt_payments + ' pagamento(s) de débito (fora da conta de renovação)'); if (summary.pending_count) notes.push(summary.pending_count + ' acerto(s) com valor pendente em aberto — ' + money(summary.pending_total_cents || 0) + ' (em Débitos)'); debtNote.textContent = notes.join(' • '); }
  const groups = Object.keys(by_city);
  $('#stl-list').innerHTML = groups.length ? groups.map((c) => `
    <div class="group-title">${esc(c)} (${by_city[c].length})</div>` +
    by_city[c].map((s) => `
    <div class="item">
      <div class="top"><div><div class="name hist" title="Ver histórico" onclick="${histOnclick(s.client)}">${esc(s.client)}</div><div class="city">${esc(s.city)}</div></div>
      <div class="value">${money(s.total_cents)}</div></div><div class="commission-box"><div>Comissão ${String((s.commission_percent != null ? s.commission_percent : commissionFor(s.total_cents).percent)).replace('.', ',')}% — ${money(s.commission_cents != null ? s.commission_cents : commissionFor(s.total_cents).commission_cents)}</div><div>Repasse líquido: ${money(s.net_cents != null ? s.net_cents : commissionFor(s.total_cents).net_cents)}</div></div>
      <div class="meta">${fmtDate(s.date)}<br>
        <span class="tag">${esc(s.method1)} — ${money(s.amount1_cents)}</span>
        ${s.method2 ? `<span class="tag">${esc(s.method2)} — ${money(s.amount2_cents || 0)}</span>` : ''}
        ${s.debt_payment ? '<span class="tag">Pagamento de débito</span>' : s.renewed_bag ? '<span class="tag green">Renovou a sacola</span>' : '<span class="tag red">Não renovou a sacola</span>'}
        ${s.pending_amount_cents ? (s.pending_paid ? `<span class="tag green">Pendente pago: ${money(s.pending_amount_cents)}</span>` : `<span class="tag pending">Ficou pendente: ${money(s.pending_amount_cents)}${s.pending_due_date ? ' — vence ' + fmtDate(s.pending_due_date) : ''}</span>`) : ''}
        <br>Lançado por: ${esc(s.created_by_name || '—')}</div>
      <div class="actions">
        <button class="btn" type="button" onclick="editSettlement(${s.id})">Editar</button>
        <button class="btn danger" type="button" onclick="delSettlement(${s.id}, this)">Apagar</button>
      </div></div>`).join('')).join('') : (search ? '<p class="empty">Nenhum acerto encontrado para essa busca.</p>' : '<p class="empty">Nenhum acerto por aqui ainda.</p>');
  window._settlements = Object.values(by_city).flat();
}
$('#stl-city-filter').addEventListener('change', loadSettlements); $('#stl-week-filter').addEventListener('change', loadSettlements); $('#stl-search').addEventListener('input', loadSettlements);
function updatePendingFields() {
  const f = $('#stl-form');
  const on = !!(f.has_pending && f.has_pending.checked);
  const box = $('#stl-pending-fields');
  if (box) box.classList.toggle('hidden', !on);
  if (f.pending_amount) f.pending_amount.required = on;
  if (f.pending_due_date) f.pending_due_date.required = on;
}
$('#stl-has-pending').addEventListener('change', updatePendingFields);
// Janelas flutuantes de débito, cadastro e acerto: abrem por cima da
// tela (Novo e Editar), fecham no ✕, no Cancelar, tocando fora ou com
// Esc. A altura acompanha a área visível (visualViewport), então o
// teclado do celular encolhe a janela sem cobrir o rodapé com
// Salvar/Cancelar.
function syncModalViewports() {
  const vv = window.visualViewport;
  $$('.modal-overlay:not(.hidden)').forEach((overlay) => {
    overlay.style.height = vv ? vv.height + 'px' : '';
  });
}
function openModal(overlayId, focusEl) {
  const overlay = $('#' + overlayId);
  if (!overlay) return;
  overlay.classList.remove('hidden');
  document.body.classList.add('modal-open');
  const body = overlay.querySelector('.modal-body');
  if (body) body.scrollTop = 0;
  syncModalViewports();
  if (focusEl) focusEl.focus({ preventScroll: true });
}
function closeModal(overlayId) {
  const overlay = $('#' + overlayId);
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.style.height = '';
  if (!document.querySelector('.modal-overlay:not(.hidden)')) {
    document.body.classList.remove('modal-open');
  }
}
$$('[data-close-modal]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.closeModal)));
$$('.modal-overlay').forEach((overlay) => overlay.addEventListener('click', (e) => {
  if (e.target === overlay) closeModal(overlay.id);
}));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $$('.modal-overlay:not(.hidden)').forEach((overlay) => closeModal(overlay.id));
});
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncModalViewports);
  window.visualViewport.addEventListener('scroll', syncModalViewports);
}
$('#stl-new-btn').addEventListener('click', () => {
  editing.settlements = null;
  $('#stl-form').querySelector('h2').textContent = 'Novo acerto';
  $('#stl-form').reset(); updatePendingFields(); updateSettlementCommissionPreview();
  openModal('stl-modal', $('#stl-form').client);
});
$('#stl-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const hasPending = f.get('has_pending') === 'on';
  if (hasPending && (!parseBRLInput(f.get('pending_amount')) || !f.get('pending_due_date'))) {
    toast('Informe quanto ficou pendente e a data para pagamento.');
    return;
  }
  const body = {
    client: f.get('client'), city: f.get('city'), week: f.get('week'), method1: f.get('method1'),
    amount1: f.get('amount1'), method2: f.get('method2') || null,
    amount2: f.get('amount2') || null, date: f.get('date'),
    renewed_bag: f.get('renewed_bag') === '1', debt_payment: f.get('renewed_bag') === 'debt',
    pending_amount: hasPending ? f.get('pending_amount') : null,
    pending_due_date: hasPending ? f.get('pending_due_date') : null,
  };
  try {
    if (editing.settlements) await api('/api/settlements/' + editing.settlements, { method: 'PATCH', body });
    else await api('/api/settlements', { method: 'POST', body });
    closeModal('stl-modal'); toast(body.pending_amount ? 'Acerto salvo ✓ Pendente lançado em Débitos' : 'Acerto salvo ✓'); loadSettlements(); loadClosing(); loadPayments(); loadDashboard();
  } catch (err) { toast(err.message); }
});
window.editSettlement = (id) => {
  const s = window._settlements.find((x) => x.id === id);
  if (!s) return;
  editing.settlements = id;
  const f = $('#stl-form');
  f.querySelector('h2').textContent = 'Editar acerto';
  f.client.value = s.client; f.city.value = s.city; f.method1.value = s.method1;
  f.amount1.value = fmtBRL(s.amount1_cents);
  f.method2.value = s.method2 || ''; f.amount2.value = s.amount2_cents ? fmtBRL(s.amount2_cents) : '';
  f.date.value = s.date; f.week.value = s.week || '';
  f.has_pending.checked = !!s.pending_amount_cents;
  f.pending_amount.value = s.pending_amount_cents ? fmtBRL(s.pending_amount_cents) : '';
  f.pending_due_date.value = s.pending_due_date || '';
  updatePendingFields();
  f.querySelector(`input[name="renewed_bag"][value="${s.debt_payment ? 'debt' : s.renewed_bag ? 1 : 0}"]`).checked = true; updateSettlementCommissionPreview();
  openModal('stl-modal');
};
window.delSettlement = async (id, btn) => {
  if (!confirmDelete(btn, 'Apagar')) return; try {
  await api('/api/settlements/' + id, { method: 'DELETE' }); toast('Acerto apagado'); loadSettlements(); loadClosing(); loadPayments(); loadDashboard(); } catch (err) { toast('Não foi possível apagar: ' + err.message); }
};

if (new URLSearchParams(location.search).get('google') === 'connected') {
  toast('Google conectado ✓');
  history.replaceState(null, '', '/');
}
checkMe();

// ---- Comissão progressiva dos acertos (mesma tabela do servidor) ----
function commissionFor(totalCents) {
  const total = totalCents / 100;
  let percent = 18;
  if (total >= 11000) percent = 20;
  else if (total >= 10000) percent = 19.75;
  else if (total >= 8500) percent = 19.5;
  else if (total >= 7000) percent = 19.25;
  else if (total >= 6000) percent = 19;
  else if (total >= 4991) percent = 18.75;
  else if (total >= 4500) percent = 18.5;
  else if (total >= 4000) percent = 18.25;
  const commissionCents = Math.round(totalCents * percent / 100);
  return { percent, commission_cents: commissionCents, net_cents: totalCents - commissionCents };
}
function parseBRLInput(v) { if (!v) return 0; const n = Number(((t)=>t.includes(',')?t.replace(/\./g,'').replace(',','.'):t.split('.').length>2||/^\d{1,3}\.\d{3}$/.test(t)?t.replace(/\./g,''):t)(String(v).replace(/[^0-9.,-]/g,''))); return Number.isFinite(n) ? Math.round(n * 100) : 0; }
function updateSettlementCommissionPreview() {
  const f = $('#stl-form'); const el = $('#stl-commission-preview');
  if (!f || !el) return;
  const total = parseBRLInput(f.amount1 ? f.amount1.value : '') + parseBRLInput(f.amount2 ? f.amount2.value : '');
  if (!total) { el.textContent = 'Comissão calculada automaticamente pela soma da semana: —'; return; }
  const week = f.week ? f.week.value.trim() : '';
  const others = (window._allSettlements || []).filter((s) => (s.week || '').trim() === week && s.id !== editing.settlements).reduce((a, s) => a + (s.total_cents || 0), 0);
  const weekTotal = others + total;
  const percent = commissionFor(weekTotal).percent;
  const commissionCents = Math.round(total * percent / 100);
  el.textContent = 'Comissão pela soma da semana (' + money(weekTotal) + '): ' + String(percent).replace('.', ',') + '% — neste acerto ' + money(commissionCents) + ' | Repasse líquido: ' + money(total - commissionCents);
}
 
const stlFormForPreview = $('#stl-form');
if (stlFormForPreview) ['amount1', 'amount2', 'week'].forEach((n) => { if (stlFormForPreview[n]) stlFormForPreview[n].addEventListener('input', updateSettlementCommissionPreview); });
updateSettlementCommissionPreview();

// ---- Confirmação de exclusão no próprio botão (sem a caixa de diálogo nativa do navegador) ----
function confirmDelete(btn, label) {
  if (!btn) return true;
  if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; return true; }
  btn.dataset.armed = '1';
  btn.textContent = 'Confirmar apagar?';
  setTimeout(() => { if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; } }, 5000);
  return false;
}

// ---- Filtro de cidade compacto: um campo único "Cidade: Todas" que abre a lista ----
// O <select> continua existindo (escondido) e alimenta a lógica atual; o campo compacto
// só muda o valor dele e dispara o evento 'change'.
 
['pay-city-filter','reg-city-filter','stl-city-filter'].forEach(buildCityDropdown);
 
 
 

function buildCityDropdown(id){
const sel=document.getElementById(id);
if(!sel||sel.dataset.cityDropdown)return;
sel.dataset.cityDropdown='1';
sel.style.display='none';
const wrap=document.createElement('div');
wrap.className='city-dropdown';
const btn=document.createElement('button');
btn.type='button';
btn.className='city-select-btn';
btn.setAttribute('aria-haspopup','listbox');
const menu=document.createElement('div');
menu.className='city-menu';
menu.setAttribute('role','listbox');
const options=[{value:'',label:'Todas'}].concat(CITIES.map((c)=>({value:c,label:c})));
function render(){
btn.textContent='';
btn.appendChild(document.createTextNode('Cidade: '+(sel.value||'Todas')));
const arrow=document.createElement('span');
arrow.className='arrow';
arrow.textContent='▾';
btn.appendChild(arrow);
menu.textContent='';
options.forEach((o)=>{
const b=document.createElement('button');
b.type='button';
b.className='city-option'+(sel.value===o.value?' active':'');
b.setAttribute('role','option');
b.textContent=o.label;
b.addEventListener('click',()=>{
sel.value=o.value;
sel.dispatchEvent(new Event('change'));
render();
menu.classList.remove('open');
});
menu.appendChild(b);
});
}
btn.addEventListener('click',(e)=>{e.stopPropagation();menu.classList.toggle('open');});
document.addEventListener('click',()=>menu.classList.remove('open'));
render();
wrap.appendChild(btn);
wrap.appendChild(menu);
sel.parentNode.insertBefore(wrap,sel);
}

// ---------- Dashboard ----------
// Resumo calculado ao vivo dos dados que o app já carrega (sem nova digitação).
let dashWeek = '';
let dashRecvByCity = {};
function orderWeeksByRecency(weeks, items) {
  const latest = {};
  for (const s of items || []) {
    const w = (s.week || '').trim();
    if (!w) continue;
    if (!latest[w] || (s.date || '') > latest[w]) latest[w] = s.date || '';
  }
  const order = new Map((weeks || []).map((w, i) => [w, i]));
  return [...(weeks || [])].sort((a, b) => {
    const d = (latest[b] || '').localeCompare(latest[a] || '');
    return d !== 0 ? d : (order.get(a) - order.get(b));
  });
}
function fillDashWeek(weeks) {
  const sel = $('#dash-week');
  sel.innerHTML = weeks.map((w) => `<option value="${esc(w)}">${esc(w)}</option>`).join('');
  if (weeks.includes(dashWeek)) sel.value = dashWeek;
  else { dashWeek = weeks[0] || ''; sel.value = dashWeek; }
}
function renderDashNextRegs(items) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const nowKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const next = (items || [])
    .filter((r) => !r.done && ((r.date || '') + 'T' + (r.time || '00:00')) >= nowKey)
    .sort((a, b) => ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || '')))
    .slice(0, 5);
  $('#dash-next-regs').innerHTML = next.length ? next.map((r) => `
    <div class="dash-row"><div><strong>${esc(r.person)}</strong> <span class="muted">• ${esc(r.city)}</span></div>
    <div class="muted">${fmtDate(r.date)} ${esc(r.time || '')}</div></div>`).join('')
    : '<p class="dash-empty">Nenhum cadastro próximo.</p>';
}
function renderDashByCity(recvByCity, byCity) {
  const cities = [...new Set([...Object.keys(recvByCity || {}), ...Object.keys(byCity || {})])];
  cities.sort((a, b) => ((recvByCity[b] || 0) - (recvByCity[a] || 0)) || a.localeCompare(b));
  $('#dash-by-city').innerHTML = cities.length ? cities.map((c) => {
    const n = (byCity[c] || []).length;
    return `<div class="dash-row"><div><strong>${esc(c)}</strong></div>
    <div class="muted">A receber ${money(recvByCity[c] || 0)} • ${n} acerto${n === 1 ? '' : 's'}</div></div>`;
  }).join('') : '<p class="dash-empty">Nada por cidade ainda.</p>';
}
async function loadDesistencias() {
  try {
    const { items } = await api('/api/settlements');
    const city = $('#des-city-filter').value;
    const latest = {};
    for (const s of items || []) {
      const key = String(s.client || '').trim().toLowerCase();
      if (!key) continue;
      if (!latest[key] || (s.date || '') > (latest[key].date || '')) latest[key] = s;
    }
    let list = Object.values(latest).filter((s) => !s.renewed_bag && !s.debt_payment);
    if (city) list = list.filter((s) => s.city === city);
    list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    $('#des-count').textContent = list.length;
    $('#des-list').innerHTML = list.length ? list.map((s) => `
      <article class="card item">
        <div class="row between"><strong class="hist" title="Ver histórico" onclick="${histOnclick(s.client)}">${esc(s.client)}</strong><span class="tag red">Não renovou</span></div>
        <div class="muted small">${esc(s.city)} • Acerto em ${fmtDate(s.date)}${s.week ? ' • Semana ' + esc(s.week) : ''}</div>
        <div class="muted small">Último acerto: ${money(s.total_cents)}</div>
      </article>`).join('')
      : '<p class="dash-empty">Ninguém desistiu por aqui. 🎉</p>';
  } catch (err) { /* mantém a lista atual */ }
}
$('#des-city-filter').addEventListener('change', loadDesistencias);
function renderDashRanking(items) {
  const title = $('#dash-ranking-title');
  if (title) title.textContent = dashWeek ? '🏆 Ranking — Semana ' + dashWeek : '🏆 Ranking da semana';
  const byClient = {};
  for (const s of items || []) {
    const key = String(s.client || '').trim().toLowerCase();
    if (!key) continue;
    const c = byClient[key] = byClient[key] || { name: s.client, city: s.city, total: 0, renewed: false };
    c.total += s.total_cents || 0;
    if (s.renewed_bag && !s.debt_payment) c.renewed = true;
  }
  const ranked = Object.values(byClient).sort((a, b) => b.total - a.total).slice(0, 5);
  const medals = ['🥇', '🥈', '🥉'];
  $('#dash-ranking').innerHTML = ranked.length ? ranked.map((c, i) => `
    <div class="rank-row"><span class="rank-pos">${medals[i] || (i + 1) + 'º'}</span><span class="rank-name"><strong>${esc(c.name)}</strong><span class="muted"> • ${esc(c.city)}</span>${c.renewed ? ' <span class="tag green">Renovou</span>' : ''}</span><strong class="rank-value">${money(c.total)}</strong></div>`).join('')
    : '<p class="dash-empty">Nenhum acerto nessa semana ainda.</p>';
}
async function loadDashboard() {
  try {
    const pay = await api('/api/payments');
    $('#dash-receivable').textContent = money(pay.summary.total_receivable_cents);
    $('#dash-overdue').textContent = pay.summary.overdue;
    $('#dash-today').textContent = pay.summary.due_today;
    dashRecvByCity = {};
    for (const p of pay.items || []) if (!p.paid) dashRecvByCity[p.city] = (dashRecvByCity[p.city] || 0) + p.amount_cents;
    const { items: regs } = await api('/api/registrations');
    loadSacolas40(pay.items || [], regs || []);
    renderDashNextRegs(regs);
    const stlAll = await api('/api/settlements');
    const weeks = orderWeeksByRecency(stlAll.weeks, stlAll.items);
    fillDashWeek(weeks);
    const stl = dashWeek ? await api('/api/settlements?week=' + encodeURIComponent(dashWeek)) : stlAll;
    $('#dash-stl-title').textContent = dashWeek ? '🤝 Acertos — Semana ' + dashWeek : '🤝 Acertos';
    $('#dash-stl-total').textContent = money(stl.summary.total_cents);
    $('#dash-stl-commission').textContent = money(stl.summary.commission_cents || 0);
    $('#dash-stl-renewed').textContent = stl.summary.renewed;
    $('#dash-stl-not-renewed').textContent = stl.summary.not_renewed;
    const heroTotal = stl.summary.total_cents || 0;
    const tiers = [[0,18],[4000,18.25],[4500,18.5],[4991,18.75],[6000,19],[7000,19.25],[8500,19.5],[10000,19.75],[11000,20]];
    let cur = tiers[0], next = null;
    for (const t of tiers) { if (heroTotal / 100 >= t[0]) cur = t; else { next = t; break; } }
    $('#hero-greet').textContent = 'Olá, ' + firstName(currentUser ? currentUser.name : '') + '! 👋';
    $('#hero-week').textContent = dashWeek ? '• ' + dashWeek : '';
    $('#hero-total').textContent = money(heroTotal);
    $('#hero-bar-fill').style.width = next ? Math.min(100, Math.round(heroTotal / 100 / next[0] * 100)) + '%' : '100%';
    $('#hero-meta').textContent = 'Comissão atual: ' + String(cur[1]).replace('.', ',') + '%' + (next ? ' • Faltam ' + money(next[0] * 100 - heroTotal) + ' para ' + String(next[1]).replace('.', ',') + '%' : ' • Faixa máxima 🎉');
    renderDashByCity(dashRecvByCity, stl.by_city);
    renderDashRanking(stl.items);
  } catch (err) { /* mantém os valores exibidos */ }
}
$('#dash-week').addEventListener('change', () => { dashWeek = $('#dash-week').value; loadDashboard(); });

// ---------- Instalável pelo navegador (PWA) ----------
if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/sw.js').catch(() => {}); }
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  const b = $('#install-btn'); if (b) b.classList.remove('hidden');
});
const installBtn = $('#install-btn');
if (installBtn) installBtn.addEventListener('click', async () => {
  if (!deferredInstall) { toast('No menu do navegador, toque em "Instalar app" ou "Adicionar à tela inicial"'); return; }
  deferredInstall.prompt();
  const choice = await deferredInstall.userChoice.catch(() => null);
  if (choice && choice.outcome === 'accepted') { installBtn.classList.add('hidden'); toast('App instalado ✓'); }
  deferredInstall = null;
});
window.addEventListener('appinstalled', () => { const b = $('#install-btn'); if (b) b.classList.add('hidden'); });

// ---------- Modo escuro ----------
function applyTheme(dark) {
  document.body.classList.toggle('dark', !!dark);
  const b = $('#theme-btn'); if (b) b.textContent = dark ? '☀️' : '🌙';
  try { localStorage.setItem('gestao-romance-theme', dark ? 'dark' : 'light'); } catch (e) {}
}
try { applyTheme(localStorage.getItem('gestao-romance-theme') === 'dark'); } catch (e) {}
const themeBtn = $('#theme-btn');
if (themeBtn) themeBtn.addEventListener('click', () => applyTheme(!document.body.classList.contains('dark')));

// ---------- Lembrete dos 40 dias ----------
async function loadSacolas40(payments, regs) {
  const box = $('#dash-sacolas40'); if (!box) return;
  try {
    const { items: stls } = await api('/api/settlements');
    const norm = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const byClient = {};
    const ensure = (name, city) => byClient[norm(name)] = byClient[norm(name)] || { name, city, start: null, active: false, wa: null };
    for (const r of regs || []) { const c = ensure(r.person, r.city); if (r.whatsapp) c.wa = r.whatsapp; }
    for (const p of payments || []) { const c = ensure(p.person, p.city); if (p.whatsapp) c.wa = p.whatsapp; }
    // eventos em ordem de data: cadastro inicia a sacola; acerto renovado reinicia; não renovou encerra
    const events = [];
    for (const r of regs || []) events.push({ name: r.person, city: r.city, date: r.date, type: 'start' });
    for (const s of stls || []) events.push({ name: s.client, city: s.city, date: s.date, type: s.debt_payment ? 'debt' : (s.renewed_bag ? 'start' : 'end') });
    events.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    for (const e of events) {
      const c = ensure(e.name, e.city); c.city = e.city || c.city;
      if (e.type === 'start') { c.start = e.date; c.active = true; }
      else if (e.type === 'end') { c.active = false; }
    }
    const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    today.setHours(0, 0, 0, 0);
    const list = Object.values(byClient).filter((c) => c.active && c.start).map((c) => {
      const start = new Date(c.start + 'T00:00:00');
      c.days = Math.floor((today - start) / 86400000);
      return c;
    }).filter((c) => c.days >= 33).sort((a, b) => b.days - a.days).slice(0, 10);
    if (!list.length) { box.innerHTML = '<p class="muted small">Nenhuma sacola perto dos 40 dias. ✓</p>'; return; }
    const late = list.filter((c) => c.days > 40).length;
    box.innerHTML = list.map((c) => {
      const left = 40 - c.days;
      const badge = left < 0 ? '<span class="tag red">⚠️ Atrasada</span>' : (left <= 2 ? `<span class="tag red">⏰ Vence em ${left} dia${left === 1 ? '' : 's'}</span>` : `<span class="tag">⏰ Vence em ${left} dias</span>`);
      const wa = c.wa ? ` <a class="btn wa small" target="_blank" rel="noopener" href="${c.wa}?text=${encodeURIComponent('Oi, ' + firstName(c.name) + '! Sua sacola está perto de completar 40 dias. Como estão as vendas? Qualquer dúvida me chama aqui. — Romance Favorita')}">WhatsApp</a>` : '';
      return `<div class="rank-row"><span class="rank-pos">🛍️</span><span class="rank-name"><strong class="hist" onclick="openClientHistory('${encodeURIComponent(c.name)}')">${esc(c.name)}</strong><span class="muted"> • ${esc(c.city)} — ${c.days} dias com a sacola</span><br>${badge}</span><span>${wa}</span></div>`;
    }).join('') + `<p class="muted small" style="margin-top:8px">Resumo: ${list.length} sacola${list.length === 1 ? '' : 's'} em atenção${late ? ` • <strong>${late} atrasada${late === 1 ? '' : 's'}</strong>` : ''}</p>`;
  } catch (e) { box.innerHTML = ''; }
}
