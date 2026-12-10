// Gestão Romance — Romance Favorita (versão independente / self-hosted)
// Node.js + Express + SQLite + Google Calendar / Google People (OAuth 2.0 próprio).
// Sem Google configurado o app funciona normalmente (só sem sync e sem busca de telefone).
const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const { google } = require('googleapis');

const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'troque-este-segredo-em-producao';
const TZ = 'America/Sao_Paulo';

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'app.db'));
db.pragma('journal_mode = WAL'); try { db.prepare('ALTER TABLE google_tokens ADD COLUMN scopes TEXT').run(); } catch (e) {}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person TEXT NOT NULL,
  city TEXT NOT NULL,
  phone TEXT,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  google_event_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'not_configured',
  phone_state TEXT NOT NULL DEFAULT 'none'
);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person TEXT NOT NULL,
  city TEXT NOT NULL,
  phone TEXT,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  google_event_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'not_configured',
  phone_state TEXT NOT NULL DEFAULT 'none'
);
CREATE TABLE IF NOT EXISTS settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  city TEXT NOT NULL,
  week TEXT, method1 TEXT NOT NULL,
  amount1_cents INTEGER NOT NULL DEFAULT 0,
  method2 TEXT,
  amount2_cents INTEGER,
  date TEXT NOT NULL,
  renewed_bag INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE IF NOT EXISTS google_tokens (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  refresh_token TEXT, scopes TEXT,
  email TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_sync_at TEXT,
  last_error TEXT
);
`);

// ---------- helpers ----------
if (!db.prepare("PRAGMA table_info(settlements)").all().some((c) => c.name === 'week')) db.exec('ALTER TABLE settlements ADD COLUMN week TEXT'); const CITIES = ['Caxias', 'Uruçuí', 'Teresina', 'União', 'Matões', 'Parnaíba'];
const METHODS = ['Pix', 'Cartão', 'Dinheiro', 'Vendas Plus'];

function parseAmount(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Math.round(v * 100);
  const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
function centsToReais(c) { return (c / 100).toFixed(2); }
function todayISO() {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ });
}
function digitsOnly(s) { return String(s || '').replace(/\D/g, ''); }
function waLink(phone) {
  let d = digitsOnly(phone);
  if (!d) return null;
  if (d.length <= 11) d = '55' + d; // Brasil
  return 'https://wa.me/' + d;
}
function withCreator(rows) {
  return rows.map((r) => ({ ...r, created_by_name: r.created_by_name || null }));
}
const q = {
  userByUsername: db.prepare('SELECT * FROM users WHERE username = ?'),  updatePassword: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
  userById: db.prepare('SELECT id, name, username, created_at FROM users WHERE id = ?'),
  userCount: db.prepare('SELECT COUNT(*) AS n FROM users'),
  insertUser: db.prepare('INSERT INTO users (name, username, password_hash) VALUES (?, ?, ?)'),
  getToken: db.prepare('SELECT * FROM google_tokens WHERE id = 1'),
  saveToken: db.prepare(`INSERT INTO google_tokens (id, refresh_token, email, updated_at, scopes)
    VALUES (1, ?, ?, datetime('now'), ?)
    ON CONFLICT(id) DO UPDATE SET refresh_token = excluded.refresh_token, email = excluded.email, updated_at = datetime('now'), scopes = excluded.scopes`),
  clearToken: db.prepare('DELETE FROM google_tokens WHERE id = 1'),
  getSyncMeta: db.prepare('SELECT * FROM sync_meta WHERE id = 1'),
  setSyncMeta: db.prepare(`INSERT INTO sync_meta (id, last_sync_at, last_error) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET last_sync_at = excluded.last_sync_at, last_error = excluded.last_error`),
};

// ---------- Google ----------
function googleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI);
}
function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}
function googleAuth() {
  const row = q.getToken.get();
  if (!row || !row.refresh_token) return null;
  const auth = oauthClient();
  auth.setCredentials({ refresh_token: row.refresh_token });
  return auth;
}
function googleConnected() { return googleConfigured() && !!googleAuth(); }

async function lookupPhoneByName(name) {
  const auth = googleAuth();
  if (!auth) return null;
  const people = google.people({ version: 'v1', auth });
  try {
    const res = await people.searchContacts({ query: name, readMask: 'names,phoneNumbers', pageSize: 10 });
    const results = res.data.results || [];
    for (const r of results) {
      const p = r.person || {};
      const phones = p.phoneNumbers || [];
      if (phones.length) return phones[0].value;
    }
  } catch (e) { /* cai para o fallback abaixo */ }
  try {
    const res = await people.people.connections.list({ resourceName: 'people/me', personFields: 'names,phoneNumbers', pageSize: 1000 });
    const needle = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (const p of res.data.connections || []) {
      const n = ((p.names || [])[0] || {}).displayName || '';
      const norm = n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (norm.includes(needle) && (p.phoneNumbers || []).length) return p.phoneNumbers[0].value;
    }
  } catch (e) { /* sem resultado */ }
  return null;
}

// Roda em segundo plano: tenta preencher o telefone de um pagamento/cadastro sem telefone.
async function fillPhone(kind, id, person) {
  const table = kind === 'payment' ? 'payments' : 'registrations';
  try {
    const phone = await lookupPhoneByName(person);
    if (phone) {
      db.prepare(`UPDATE ${table} SET phone = ?, phone_state = 'found' WHERE id = ?`).run(phone, id);
    } else {
      db.prepare(`UPDATE ${table} SET phone_state = 'not_found' WHERE id = ?`).run(id);
    }
  } catch (e) {
    db.prepare(`UPDATE ${table} SET phone_state = 'error' WHERE id = ?`).run(id);
  }
}

// ---------- Calendar ----------
function paymentEventBody(p) {
  return {
    summary: `Débito — ${p.person} (${p.city})`,
    description: `Valor: R$ ${centsToReais(p.amount_cents)}\nCidade: ${p.city}` + (p.phone ? `\nTelefone: ${p.phone}` : '') + `\nGestão Romance — Romance Favorita`,
    start: { date: p.due_date, timeZone: TZ },
    end: { date: p.due_date, timeZone: TZ },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 60 }] },
  };
}
function registrationEventBody(r) {
  const start = new Date(`${r.date}T${r.time}:00-03:00`);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return {
    summary: `Cadastro — ${r.person} (${r.city})`,
    description: `Cidade: ${r.city}` + (r.phone ? `\nTelefone: ${r.phone}` : '') + `\nGestão Romance — Romance Favorita`,
    start: { dateTime: start.toISOString(), timeZone: TZ },
    end: { dateTime: end.toISOString(), timeZone: TZ },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 60 }] },
  };
}
async function calendarSyncOne(kind, row) {
  const auth = googleAuth();
  if (!auth) return 'not_configured';
  const calendar = google.calendar({ version: 'v3', auth });
  const table = kind === 'payment' ? 'payments' : 'registrations';
  try {
    if (row.google_event_id) {
      const body = kind === 'payment' ? paymentEventBody(row) : registrationEventBody(row);
      await calendar.events.patch({ calendarId: 'primary', eventId: row.google_event_id, resource: body });
    } else {
      const body = kind === 'payment' ? paymentEventBody(row) : registrationEventBody(row);
      const res = await calendar.events.insert({ calendarId: 'primary', resource: body });
      db.prepare(`UPDATE ${table} SET google_event_id = ? WHERE id = ?`).run(res.data.id, row.id);
    }
    db.prepare(`UPDATE ${table} SET sync_status = 'synced' WHERE id = ?`).run(row.id);
    return 'synced';
  } catch (e) {
    db.prepare(`UPDATE ${table} SET sync_status = 'failed' WHERE id = ?`).run(row.id);
    return 'failed';
  }
}
async function calendarDeleteEvent(eventId) {
  const auth = googleAuth();
  if (!auth || !eventId) return;
  try {
    const calendar = google.calendar({ version: 'v3', auth });
    await calendar.events.delete({ calendarId: 'primary', eventId });
  } catch (e) { /* evento já removido ou sem acesso: ignora */ }
}
async function syncAll() {
  if (!googleConnected()) return { ok: false, error: 'Google não conectado' };
  let synced = 0, failed = 0;
  const payments = db.prepare('SELECT * FROM payments WHERE sync_status != ? OR google_event_id IS NULL').all('synced');
  const registrations = db.prepare('SELECT * FROM registrations WHERE sync_status != ? OR google_event_id IS NULL').all('synced');
  for (const p of payments) (await calendarSyncOne('payment', p)) === 'synced' ? synced++ : failed++;
  for (const r of registrations) (await calendarSyncOne('registration', r)) === 'synced' ? synced++ : failed++;
  const err = failed ? `${failed} item(ns) falharam` : null;
  q.setSyncMeta.run(new Date().toISOString(), err);
  return { ok: true, synced, failed };
}
function pendingSyncCount() {
  if (!googleConnected()) return 0;
  const p = db.prepare("SELECT COUNT(*) AS n FROM payments WHERE sync_status IN ('pending','failed')").get().n;
  const r = db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE sync_status IN ('pending','failed')").get().n;
  return p + r;
}

// ---------- app ----------
const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 30 * 24 * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax' },
}));
app.use(express.static(path.join(__dirname, 'public')));

function requireAuth(req, res, next) {
  if (req.session && req.session.userId) return next();
  res.status(401).json({ error: 'Não autenticado' });
}
function publicUser(u) { return u ? { id: u.id, name: u.name, username: u.username } : null; }

// ---------- auth ----------
app.post('/api/auth/register', (req, res) => {
  const { name, username, password } = req.body || {};
  if (!name || !username || !password) return res.status(400).json({ error: 'Preencha nome, usuário e senha.' });
  if (String(password).length < 4) return res.status(400).json({ error: 'A senha precisa ter ao menos 4 caracteres.' });
  const count = q.userCount.get().n;
  if (count > 0 && !req.session.userId) {
    return res.status(403).json({ error: 'Já existe usuário cadastrado. Peça a um usuário da equipe para criar sua conta (depois de entrar).' });
  }
  if (q.userByUsername.get(username)) return res.status(400).json({ error: 'Esse usuário já existe.' });
  const wasLoggedIn = !!req.session.userId;
  const hash = bcrypt.hashSync(password, 10);
  const info = q.insertUser.run(name.trim(), username.trim(), hash);
  const user = q.userById.get(info.lastInsertRowid);
  // Só entra automaticamente com o usuário novo quando ninguém estava
  // logado (primeira conta). Quem já está dentro e cria outra conta
  // continua logado como quem criou.
  if (!wasLoggedIn) req.session.userId = user.id;
  res.json({ ok: true, user: publicUser(user) });
});
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = q.userByUsername.get(username || '');
  if (!user || !bcrypt.compareSync(password || '', user.password_hash)) {
    return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
  }
  req.session.userId = user.id;
  res.json({ ok: true, user: publicUser(q.userById.get(user.id)) });
});
app.post('/api/change-password', requireAuth, (req, res) => { const { current_password, new_password, confirm_password } = req.body || {}; if (!current_password || !new_password || !confirm_password) return res.status(400).json({ error: 'Preencha a senha atual, a nova senha e a confirmação.' }); const user = q.userByUsername.get(req.session.username); if (!user) return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' }); if (!bcrypt.compareSync(current_password, user.password_hash)) return res.status(400).json({ error: 'Senha atual incorreta.' }); if (String(new_password).length < 4) return res.status(400).json({ error: 'A nova senha precisa ter ao menos 4 caracteres.' }); if (new_password !== confirm_password) return res.status(400).json({ error: 'A nova senha e a confirmação não conferem.' }); q.updatePassword.run(bcrypt.hashSync(new_password, 10), user.id); res.json({ ok: true }); }); app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});
app.get('/api/auth/me', (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  res.json({ user: publicUser(q.userById.get(req.session.userId)) });
});

// ---------- pagamentos ----------
const paymentSelect = `SELECT p.*, u.name AS created_by_name FROM payments p LEFT JOIN users u ON u.id = p.created_by`;
app.get('/api/payments', requireAuth, (req, res) => {
  const { search = '', city = '', week = '' } = req.query;
  let rows = db.prepare(paymentSelect + ' ORDER BY due_date ASC, id DESC').all();
  if (search) {
    const s = String(search).toLowerCase();
    rows = rows.filter((r) => r.person.toLowerCase().includes(s) || r.city.toLowerCase().includes(s));
  }
  const weeks = [...new Set(rows.map((r) => (r.week || '').trim()).filter(Boolean))]; if (city) rows = rows.filter((r) => r.city === city); if (week) rows = rows.filter((r) => (r.week || '').trim() === week);
  const today = todayISO();
  maybeAutoBackupDrive(); const pending = rows.filter((r) => !r.paid);
  res.json({
    items: withCreator(rows).map((r) => ({ ...r, whatsapp: r.phone ? waLink(r.phone) : null })),
    summary: {
      total_receivable_cents: pending.reduce((a, r) => a + r.amount_cents, 0),
      overdue: pending.filter((r) => r.due_date < today).length,
      due_today: pending.filter((r) => r.due_date === today).length,
    },
  });
});
app.post('/api/payments', requireAuth, (req, res) => {
  const { person, city, phone, amount, due_date } = req.body || {};
  if (!person || !city || !due_date) return res.status(400).json({ error: 'Preencha pessoa, cidade e data de vencimento.' });
  const hasPhone = !!(phone && String(phone).trim());
  const syncStatus = googleConnected() ? 'pending' : 'not_configured';
  const phoneState = hasPhone ? 'none' : (googleConnected() ? 'pending' : 'not_found');
  const info = db.prepare(`INSERT INTO payments (person, city, phone, amount_cents, due_date, created_by, sync_status, phone_state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    person.trim(), city.trim(), hasPhone ? phone.trim() : null,
    parseAmount(amount), due_date, req.session.userId, syncStatus, phoneState
  );
  const row = db.prepare(paymentSelect + ' WHERE p.id = ?').get(info.lastInsertRowid);
  if (googleConnected()) calendarSyncOne('payment', row).catch(() => {});
  if (!hasPhone && googleConnected()) fillPhone('payment', row.id, row.person);
  res.status(201).json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } });
});
app.patch('/api/payments/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'Pagamento não encontrado.' });
  const b = req.body || {};
  const person = b.person !== undefined ? String(b.person).trim() : cur.person;
  const city = b.city !== undefined ? String(b.city).trim() : cur.city;
  const phone = b.phone !== undefined ? (String(b.phone).trim() || null) : cur.phone;
  const amount = b.amount !== undefined ? parseAmount(b.amount) : cur.amount_cents;
  const due_date = b.due_date || cur.due_date;
  const paid = b.paid !== undefined ? (b.paid ? 1 : 0) : cur.paid;
  const syncStatus = googleConnected() ? 'pending' : 'not_configured';
  const phoneState = phone ? 'none' : (googleConnected() ? 'pending' : 'not_found');
  db.prepare('UPDATE payments SET person=?, city=?, phone=?, amount_cents=?, due_date=?, paid=?, sync_status=?, phone_state=? WHERE id=?')
    .run(person, city, phone, amount, due_date, paid, syncStatus, phoneState, id);
  const row = db.prepare(paymentSelect + ' WHERE p.id = ?').get(id);
  if (googleConnected()) calendarSyncOne('payment', row).catch(() => {});
  if (!phone && googleConnected()) {
    fillPhone('payment', id, person);
  }
  res.json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } });
});
app.delete('/api/payments/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Pagamento não encontrado.' });
  db.prepare('DELETE FROM payments WHERE id = ?').run(row.id);
  if (row.google_event_id) await calendarDeleteEvent(row.google_event_id);
  res.json({ ok: true });
});
app.post('/api/payments/lookup-phones', requireAuth, (req, res) => {
  if (!googleConnected()) return res.status(400).json({ error: 'Google Contatos não configurado/conectado.' });
  const rows = db.prepare("SELECT id, person FROM payments WHERE (phone IS NULL OR phone='') AND paid=0").all();
  for (const r of rows) {
    db.prepare("UPDATE payments SET phone_state='pending' WHERE id=?").run(r.id);
    fillPhone('payment', r.id, r.person);
  }
  res.json({ ok: true, queued: rows.length });
});

// ---------- cadastros ----------
const regSelect = `SELECT r.*, u.name AS created_by_name FROM registrations r LEFT JOIN users u ON u.id = r.created_by`;
app.get('/api/registrations', requireAuth, (req, res) => {
  const { search = '', city = '', week = '' } = req.query;
  let rows = db.prepare(regSelect + ' ORDER BY date ASC, time ASC, id DESC').all();
  if (search) {
    const s = String(search).toLowerCase();
    rows = rows.filter((r) => r.person.toLowerCase().includes(s) || r.city.toLowerCase().includes(s));
  }
  const weeks = [...new Set(rows.map((r) => (r.week || '').trim()).filter(Boolean))]; if (city) rows = rows.filter((r) => r.city === city); if (week) rows = rows.filter((r) => (r.week || '').trim() === week);
  maybeAutoBackupDrive(); res.json({ items: withCreator(rows).map((r) => ({ ...r, whatsapp: r.phone ? waLink(r.phone) : null })) });
});
app.post('/api/registrations', requireAuth, (req, res) => {
  const { person, city, phone, date, time } = req.body || {};
  if (!person || !city || !date || !time) return res.status(400).json({ error: 'Preencha pessoa, cidade, data e hora.' });
  const hasPhone = !!(phone && String(phone).trim());
  const syncStatus = googleConnected() ? 'pending' : 'not_configured';
  const phoneState = hasPhone ? 'none' : (googleConnected() ? 'pending' : 'not_found');
  const info = db.prepare(`INSERT INTO registrations (person, city, phone, date, time, created_by, sync_status, phone_state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    person.trim(), city.trim(), hasPhone ? phone.trim() : null,
    date, time, req.session.userId, syncStatus, phoneState
  );
  const row = db.prepare(regSelect + ' WHERE r.id = ?').get(info.lastInsertRowid);
  if (googleConnected()) calendarSyncOne('registration', row).catch(() => {});
  if (!hasPhone && googleConnected()) fillPhone('registration', row.id, row.person);
  res.status(201).json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } });
});
app.patch('/api/registrations/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM registrations WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'Cadastro não encontrado.' });
  const b = req.body || {};
  const person = b.person !== undefined ? String(b.person).trim() : cur.person;
  const city = b.city !== undefined ? String(b.city).trim() : cur.city;
  const phone = b.phone !== undefined ? (String(b.phone).trim() || null) : cur.phone;
  const date = b.date || cur.date;
  const time = b.time || cur.time;
  const done = b.done !== undefined ? (b.done ? 1 : 0) : cur.done;
  const syncStatus = googleConnected() ? 'pending' : 'not_configured';
  const phoneState = phone ? 'none' : (googleConnected() ? 'pending' : 'not_found');
  db.prepare('UPDATE registrations SET person=?, city=?, phone=?, date=?, time=?, done=?, sync_status=?, phone_state=? WHERE id=?')
    .run(person, city, phone, date, time, done, syncStatus, phoneState, id);
  const row = db.prepare(regSelect + ' WHERE r.id = ?').get(id);
  if (googleConnected()) calendarSyncOne('registration', row).catch(() => {});
  if (!phone && googleConnected()) {
    fillPhone('registration', id, person);
  }
  res.json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } });
});
app.delete('/api/registrations/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT * FROM registrations WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Cadastro não encontrado.' });
  db.prepare('DELETE FROM registrations WHERE id = ?').run(row.id);
  if (row.google_event_id) await calendarDeleteEvent(row.google_event_id);
  res.json({ ok: true });
});
app.post('/api/registrations/lookup-phones', requireAuth, (req, res) => {
  if (!googleConnected()) return res.status(400).json({ error: 'Google Contatos não configurado/conectado.' });
  const rows = db.prepare("SELECT id, person FROM registrations WHERE (phone IS NULL OR phone='') AND done=0").all();
  for (const r of rows) {
    db.prepare("UPDATE registrations SET phone_state='pending' WHERE id=?").run(r.id);
    fillPhone('registration', r.id, r.person);
  }
  res.json({ ok: true, queued: rows.length });
});

// ---------- acertos ----------
const stSelect = `SELECT s.*, u.name AS created_by_name FROM settlements s LEFT JOIN users u ON u.id = s.created_by`;
function settlementView(r) {
  const total = (r.amount1_cents || 0) + (r.amount2_cents || 0);
  const c = commissionFor(total); return { ...r, total_cents: total, commission_percent: c.percent, commission_cents: c.commission_cents, net_cents: c.net_cents };
}
app.get('/api/settlements', requireAuth, (req, res) => {
  const { city = '', week = '' } = req.query;
  let rows = db.prepare(stSelect + ' ORDER BY date DESC, id DESC').all();
  const weeks = [...new Set(rows.map((r) => (r.week || '').trim()).filter(Boolean))]; if (city) rows = rows.filter((r) => r.city === city); if (week) rows = rows.filter((r) => (r.week || '').trim() === week);
  maybeAutoBackupDrive(); const items = withCreator(rows).map(settlementView);
  const byCity = {};
  for (const it of items) {
    byCity[it.city] = byCity[it.city] || [];
    byCity[it.city].push(it);
  }
  res.json({
    items,
    by_city: byCity, weeks,
    summary: {
      count: items.length,
      total_cents: items.reduce((a, r) => a + r.total_cents, 0), commission_cents: items.reduce((a, r) => a + (r.commission_cents || 0), 0),
      renewed: items.filter((r) => r.renewed_bag).length,
      not_renewed: items.filter((r) => !r.renewed_bag).length,
    },
    cities: CITIES,
    methods: METHODS,
  });
});
app.post('/api/settlements', requireAuth, (req, res) => {
  const b = req.body || {};
  if (!b.client || !b.city || !b.method1 || !b.date) {
    return res.status(400).json({ error: 'Preencha cliente, cidade, 1ª forma de pagamento e data do acerto.' });
  }
  if (!CITIES.includes(b.city)) return res.status(400).json({ error: 'Cidade inválida.' });
  if (!METHODS.includes(b.method1)) return res.status(400).json({ error: 'Forma de pagamento inválida.' });
  const method2 = b.method2 && METHODS.includes(b.method2) ? b.method2 : null;
  const info = db.prepare(`INSERT INTO settlements (client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    String(b.client).trim(), b.city, String(b.week || '').trim() || null, b.method1, parseAmount(b.amount1),
    method2, method2 ? parseAmount(b.amount2) : null,
    b.date, b.renewed_bag ? 1 : 0, req.session.userId
  );
  const row = db.prepare(stSelect + ' WHERE s.id = ?').get(info.lastInsertRowid);
  res.status(201).json({ ok: true, item: settlementView(row) });
});
app.patch('/api/settlements/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM settlements WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'Acerto não encontrado.' });
  const b = req.body || {};
  const method2 = b.method2 !== undefined ? (b.method2 && METHODS.includes(b.method2) ? b.method2 : null) : cur.method2;
  db.prepare(`UPDATE settlements SET client=?, city=?, week=?, method1=?, amount1_cents=?, method2=?, amount2_cents=?, date=?, renewed_bag=? WHERE id=?`).run(
    b.client !== undefined ? String(b.client).trim() : cur.client,
    b.city !== undefined ? b.city : cur.city, b.week !== undefined ? (String(b.week).trim() || null) : cur.week,
    b.method1 !== undefined ? b.method1 : cur.method1,
    b.amount1 !== undefined ? parseAmount(b.amount1) : cur.amount1_cents,
    method2,
    method2 ? (b.amount2 !== undefined ? parseAmount(b.amount2) : (cur.amount2_cents || 0)) : null,
    b.date || cur.date,
    b.renewed_bag !== undefined ? (b.renewed_bag ? 1 : 0) : cur.renewed_bag,
    id
  );
  const row = db.prepare(stSelect + ' WHERE s.id = ?').get(id);
  res.json({ ok: true, item: settlementView(row) });
});
app.delete('/api/settlements/:id', requireAuth, (req, res) => {
  const info = db.prepare('DELETE FROM settlements WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'Acerto não encontrado.' });
  res.json({ ok: true });
});

// ---------- importação de JSON (seed / migração manual) ----------
// POST /api/import { payments: [...], registrations: [...], settlements: [...] }
// Campos iguais aos da API (valores em reais, datas YYYY-MM-DD, hora HH:MM).
app.post('/api/import', requireAuth, (req, res) => {
  const b = req.body || {};
  const counts = { payments: 0, registrations: 0, settlements: 0 };
  const me = req.session.userId;
  if (Array.isArray(b.payments)) {
    const ins = db.prepare('INSERT INTO payments (person, city, phone, amount_cents, due_date, paid, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const p of b.payments) {
      if (!p.person || !p.city || !p.due_date) continue;
      ins.run(p.person, p.city, p.phone || null, parseAmount(p.amount), p.due_date, p.paid ? 1 : 0, me, 'not_configured', p.phone ? 'none' : 'not_found');
      counts.payments++;
    }
  }
  if (Array.isArray(b.registrations)) {
    const ins = db.prepare('INSERT INTO registrations (person, city, phone, date, time, done, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const r of b.registrations) {
      if (!r.person || !r.city || !r.date || !r.time) continue;
      ins.run(r.person, r.city, r.phone || null, r.date, r.time, r.done ? 1 : 0, me, 'not_configured', r.phone ? 'none' : 'not_found');
      counts.registrations++;
    }
  }
  if (Array.isArray(b.settlements)) {
    const ins = db.prepare('INSERT INTO settlements (client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const s of b.settlements) {
      if (!s.client || !s.city || !s.method1 || !s.date) continue;
      const m2 = s.method2 && METHODS.includes(s.method2) ? s.method2 : null;
      ins.run(s.client, s.city, String(s.week || '').trim() || null, s.method1, parseAmount(s.amount1), m2, m2 ? parseAmount(s.amount2) : null, s.date, s.renewed_bag ? 1 : 0, me);
      counts.settlements++;
    }
  }
  res.json({ ok: true, imported: counts });
});

// ---------- exportação de backup ----------
// GET /api/export — devolve TODOS os registros da equipe no MESMO formato que
// POST /api/import aceita (valores em reais com vírgula, datas YYYY-MM-DD, hora HH:MM),
// para o arquivo poder ser importado de volta e restaurar os dados.
app.get('/api/export', requireAuth, (req, res) => {
  const brl = (cents) => centsToReais(cents || 0).replace('.', ',');
  const payments = db.prepare('SELECT person, city, phone, amount_cents, due_date, paid FROM payments ORDER BY due_date ASC, id ASC').all()
    .map((p) => ({
      person: p.person, city: p.city, phone: p.phone || '',
      amount: brl(p.amount_cents), due_date: p.due_date, paid: !!p.paid,
    }));
  const registrations = db.prepare('SELECT person, city, phone, date, time, done FROM registrations ORDER BY date ASC, time ASC, id ASC').all()
    .map((r) => ({
      person: r.person, city: r.city, phone: r.phone || '',
      date: r.date, time: r.time, done: !!r.done,
    }));
  const settlements = db.prepare('SELECT client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag FROM settlements ORDER BY date DESC, id DESC').all()
    .map((s) => {
      const out = {
        client: s.client, city: s.city, week: s.week || '', method1: s.method1,
        amount1: brl(s.amount1_cents), date: s.date, renewed_bag: !!s.renewed_bag,
      };
      if (s.method2) { out.method2 = s.method2; out.amount2 = brl(s.amount2_cents); }
      return out;
    });
  res.json({ payments, registrations, settlements });
});

// ---------- Google: status, OAuth, sync ----------
app.get('/api/google/status', requireAuth, (req, res) => {
  const token = q.getToken.get();
  const meta = q.getSyncMeta.get();
  res.json({
    configured: googleConfigured(),
    connected: googleConnected(),
    email: token ? token.email : null,
    last_sync_at: meta ? meta.last_sync_at : null,
    last_error: meta ? meta.last_error : null,
    pending: pendingSyncCount(),
  });
});
app.get('/auth/google', requireAuth, (req, res) => {
  if (!googleConfigured()) return res.status(400).send('Google não configurado. Defina GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e GOOGLE_REDIRECT_URI.');
  const auth = oauthClient();
  const url = auth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/contacts.readonly', 'https://www.googleapis.com/auth/drive.file', 'openid', 'email'],
  });
  res.redirect(url);
});
app.get('/auth/google/callback', requireAuth, async (req, res) => {
  try {
    const auth = oauthClient();
    const { tokens } = await auth.getToken(req.query.code);
    if (!tokens.refresh_token) return res.send('O Google não devolveu refresh_token. Desconecte o app na conta Google e tente de novo (o consentimento precisa ser com prompt=consent).');
    auth.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: 'v2', auth });
    const me = await oauth2.userinfo.get();
    q.saveToken.run(tokens.refresh_token, me.data.email || null, tokens.scope || ''); console.log('Google OAuth: escopos recebidos:', tokens.scope || '(não informado)'); try { setSetting('drive_missing', '0'); setSetting('drive_last_error', ''); } catch (e) {}
    res.redirect('/?google=connected');
  } catch (e) {
    res.status(500).send('Falha ao conectar o Google: ' + (e.message || e));
  }
});
app.post('/api/google/disconnect', requireAuth, (req, res) => {
  q.clearToken.run();
  res.json({ ok: true });
});
app.post('/api/google/sync-now', requireAuth, async (req, res) => {
  const result = await syncAll();
  res.json(result);
});

// ---------- páginas ----------
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  console.log(`Agendamento de Pagamentos rodando em http://localhost:${PORT}`);
  console.log(`Google configurado: ${googleConfigured() ? 'sim' : 'não (defina GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI)'}`);
});

// ---- Comissão progressiva dos acertos (tabela aprovada) e backup automático no Drive ----
const DRIVE_FOLDER_NAME = 'backup app';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let driveBackupInFlight = false;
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
function getSetting(key) { try { const r = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key); return r ? r.value : null; } catch (e) { return null; } }
function setSetting(key, value) { db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(key, value); }
function getDriveScopes() { try { const r = db.prepare('SELECT scopes FROM google_tokens WHERE id = 1').get(); return (r && r.scopes ? String(r.scopes) : '').split(/\s+/).filter(Boolean); } catch (e) { return []; } }
function hasDriveScope() { return getDriveScopes().includes(DRIVE_SCOPE); }
function buildBackupData() { const brl = (c) => centsToReais(c || 0).replace('.', ','); const payments = db.prepare('SELECT person, city, phone, amount_cents, due_date, paid FROM payments ORDER BY id').all().map((p) => ({ person: p.person, city: p.city, phone: p.phone || '', amount: brl(p.amount_cents), due_date: p.due_date, paid: !!p.paid })); const registrations = db.prepare('SELECT person, city, phone, date, time, done FROM registrations ORDER BY id').all().map((r) => ({ person: r.person, city: r.city, phone: r.phone || '', date: r.date, time: r.time, done: !!r.done })); const settlements = db.prepare('SELECT client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag FROM settlements ORDER BY id').all().map((s) => { const o = { client: s.client, city: s.city, week: s.week || '', method1: s.method1, amount1: brl(s.amount1_cents), date: s.date, renewed_bag: !!s.renewed_bag }; if (s.method2) { o.method2 = s.method2; o.amount2 = brl(s.amount2_cents); } return o; }); return { payments, registrations, settlements }; }
function driveErrorMessage(e) { const msg = (e && (e.message || '')) + ' ' + (e && e.code ? String(e.code) : ''); if (e && e.code === 403) return 'Permissão do Drive não concedida. Reconecte o Google no painel Google Agenda para permitir o acesso ao Drive.'; if (e && e.code === 401) return 'Google desconectado. Conecte o Google no painel Google Agenda.'; return 'Não foi possível enviar o backup para o Drive: ' + ((e && e.response && e.response.data && e.response.data.error && e.response.data.error.message) || (e && e.message) || 'erro desconhecido'); }
async function uploadDriveBackup() {
  if (driveBackupInFlight) return { ok: false, code: 'em_andamento', message: 'Já há um backup para o Drive em andamento.' };
  driveBackupInFlight = true;
  try {
    const auth = googleAuth();
    if (!auth) { const m = 'Google não conectado. Conecte o Google no painel Google Agenda.'; setSetting('drive_last_error', m); return { ok: false, code: 'not_connected', message: m }; }
    console.log('Backup Drive: tentando envio. Escopos gravados:', getDriveScopes().join(' ') || '(nenhum)');
    const data = buildBackupData();
    const totalRecords = data.payments.length + data.registrations.length + data.settlements.length;
    if (!totalRecords) return { ok: false, code: 'no_records', message: 'Não há registros para enviar ao Drive.' };
    const json = JSON.stringify(data, null, 2);
    const fileName = 'backup-' + new Date().toLocaleDateString('en-CA', { timeZone: TZ }) + '.json';
    const drive = google.drive({ version: 'v3', auth });
    const folderRes = await drive.files.list({ q: "mimeType = 'application/vnd.google-apps.folder' and name = '" + DRIVE_FOLDER_NAME + "' and trashed = false", fields: 'files(id, name)', spaces: 'drive' });
    let folderId = folderRes.data.files && folderRes.data.files[0] ? folderRes.data.files[0].id : null;
    if (!folderId) { const created = await drive.files.create({ resource: { name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }, fields: 'id' }); folderId = created.data.id; }
    const existing = await drive.files.list({ q: "name = '" + fileName + "' and '" + folderId + "' in parents and trashed = false", fields: 'files(id, name)', spaces: 'drive' });
    const media = { mimeType: 'application/json', body: require('stream').Readable.from([json]) };
    if (existing.data.files && existing.data.files[0]) { await drive.files.update({ fileId: existing.data.files[0].id, media }); } else { await drive.files.create({ resource: { name: fileName, parents: [folderId], mimeType: 'application/json' }, media, fields: 'id' }); }
    const now = new Date().toISOString();
    setSetting('drive_last_auto_backup_at', now);
    setSetting('drive_last_error', '');
    setSetting('drive_missing', '0');
    try { const scopes = getDriveScopes(); if (!scopes.includes(DRIVE_SCOPE)) { scopes.push(DRIVE_SCOPE); db.prepare('UPDATE google_tokens SET scopes = ? WHERE id = 1').run(scopes.join(' ')); } } catch (e) {}
    return { ok: true, file_name: fileName, folder: DRIVE_FOLDER_NAME, at: now };
  } catch (e) {
    const m = driveErrorMessage(e);
    setSetting('drive_last_error', m);
    if (/Permissão do Drive/.test(m)) setSetting('drive_missing', '1');
    return { ok: false, code: 'drive_error', message: m };
  } finally { driveBackupInFlight = false; }
}
function maybeAutoBackupDrive() {
  try {
    const last = getSetting('drive_last_auto_backup_at');
    if (last && Date.now() - Date.parse(last) < 24 * 60 * 60 * 1000) return;
    const n = db.prepare('SELECT (SELECT COUNT(*) FROM payments) + (SELECT COUNT(*) FROM registrations) + (SELECT COUNT(*) FROM settlements) AS n').get();
    if (!n || !n.n) return;
    const att = getSetting('drive_last_auto_attempt_at'); if (att && Date.now() - Date.parse(att) < 60 * 60 * 1000) return; setSetting('drive_last_auto_attempt_at', new Date().toISOString()); uploadDriveBackup().catch(() => {});
  } catch (e) {}
}
app.get('/api/backup/drive/status', requireAuth, (req, res) => {
  const connected = !!googleAuth();
  const missing = getSetting('drive_missing') === '1'; const granted = connected && !missing;
  const lastError = getSetting('drive_last_error');
  res.json({ connected, drive_permission: connected ? (granted ? 'granted' : 'missing') : 'not_connected', active: granted, last_at: getSetting('drive_last_auto_backup_at'), last_error: lastError || null, folder: DRIVE_FOLDER_NAME });
});
app.post('/api/backup/drive/now', requireAuth, async (req, res) => { const r = await uploadDriveBackup(); if (r.ok) res.json(r); else res.status(400).json(r); });
