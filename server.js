// Gestão Romance — Romance Favorita (versão independente / self-hosted)
// Node.js + Express + Turso (libSQL) + Google Calendar / Google People (OAuth 2.0 próprio).
// Sem Google configurado o app funciona normalmente (só sem sync e sem busca de telefone).
// Banco de dados: Turso (libSQL) quando TURSO_DATABASE_URL e TURSO_AUTH_TOKEN estão
// definidas; sem elas, usa o arquivo SQLite local data/app.db (só para desenvolvimento).
const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { createClient } = require('@libsql/client');
const { google } = require('googleapis');
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'troque-este-segredo-em-producao';
const TZ = 'America/Sao_Paulo';
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = process.env.TURSO_DATABASE_URL
  ? createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN })
  : createClient({ url: 'file:' + path.join(DATA_DIR, 'app.db') });
async function dbGet(sql, args) { const r = await db.execute({ sql, args: args || [] }); return r.rows[0]; }
async function dbAll(sql, args) { const r = await db.execute({ sql, args: args || [] }); return r.rows; }
const CITIES = ['Caxias', 'Uruçuí', 'Teresina', 'União', 'Matões', 'Parnaíba', 'Baixa Grande do Ribeiro'];
async function initDatabase() {
  await db.execute(`CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS payments (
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
)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS registrations (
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
)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS settlements (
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
)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS google_tokens (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  refresh_token TEXT, scopes TEXT,
  email TEXT,
  updated_at TEXT
)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_sync_at TEXT,
  last_error TEXT
)`);
  try { await db.execute('ALTER TABLE google_tokens ADD COLUMN scopes TEXT'); } catch (e) {}
  try { await db.execute('ALTER TABLE settlements ADD COLUMN week TEXT'); } catch (e) {}
  try { await db.execute('ALTER TABLE settlements ADD COLUMN debt_payment INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
  // Valor que ficou pendente no acerto (cliente não pagou tudo): gera um
  // débito vinculado em payments (pending_payment_id), sem duplicar ao editar.
  try { await db.execute('ALTER TABLE settlements ADD COLUMN pending_amount_cents INTEGER'); } catch (e) {}
  try { await db.execute('ALTER TABLE settlements ADD COLUMN pending_due_date TEXT'); } catch (e) {}
  try { await db.execute('ALTER TABLE settlements ADD COLUMN pending_payment_id INTEGER'); } catch (e) {}
  await db.execute(`CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, created_by INTEGER, data TEXT NOT NULL)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, user_id INTEGER, user_name TEXT, action TEXT NOT NULL, detail TEXT)`);
}
const app = express();
app.set('trust proxy', 1);
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'same-origin'); res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains'); next(); });
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(session({ secret: SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { maxAge: 30 * 24 * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax', secure: 'auto' } }));
const ICON_192 = Buffer.from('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', 'base64');
const ICON_512 = Buffer.from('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', 'base64');
app.get('/icon-192.png', (req, res) => { res.type('png').send(ICON_192); });
app.get('/icon-512.png', (req, res) => { res.type('png').send(ICON_512); });
app.use(express.static(path.join(__dirname, 'public')));
const METHODS = ['Pix', 'Cartão', 'Dinheiro', 'Vendas Plus'];
function parseAmount(v) { if (v === null || v === undefined || v === '') return 0; if (typeof v === 'number') return Math.round(v * 100); const n = parseFloat(((t)=>t.includes(',')?t.replace(/\./g,'').replace(',','.'):t.split('.').length>2||/^\d{1,3}\.\d{3}$/.test(t)?t.replace(/\./g,''):t)(String(v).replace(/[^0-9.,-]/g,''))); return Number.isFinite(n) ? Math.round(n * 100) : 0; }
function centsToReais(c) { return (c / 100).toFixed(2); }
function todayISO() { return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); }
function digitsOnly(s) { return String(s || '').replace(/\D/g, ''); }
function waLink(phone) { let d = digitsOnly(phone); if (!d) return null; if (d.length <= 11) d = '55' + d; return 'https://wa.me/' + d; }
function withCreator(rows) { return rows.map((r) => ({ ...r, created_by_name: r.created_by_name || null })); }
function googleConfigured() { return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI); }
function oauthClient() { return new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI); }
async function googleAuth() { const row = await dbGet('SELECT * FROM google_tokens WHERE id = 1'); if (!row || !row.refresh_token) return null; const auth = oauthClient(); auth.setCredentials({ refresh_token: row.refresh_token }); return auth; }
async function googleConnected() { return googleConfigured() && !!(await googleAuth()); }
async function lookupPhoneByName(name) { const auth = await googleAuth(); if (!auth) return null; const people = google.people({ version: 'v1', auth }); try { const res = await people.searchContacts({ query: name, readMask: 'names,phoneNumbers', pageSize: 10 }); const results = res.data.results || []; for (const r of results) { const p = r.person || {}; const phones = p.phoneNumbers || []; if (phones.length) return phones[0].value; } } catch (e) {} try { const res = await people.people.connections.list({ resourceName: 'people/me', personFields: 'names,phoneNumbers', pageSize: 1000 }); const needle = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); for (const p of res.data.connections || []) { const n = ((p.names || [])[0] || {}).displayName || ''; const norm = n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); if (norm.includes(needle) && (p.phoneNumbers || []).length) return p.phoneNumbers[0].value; } } catch (e) {} return null; }
async function fillPhone(kind, id, person) { const table = kind === 'payment' ? 'payments' : 'registrations'; try { const phone = await lookupPhoneByName(person); if (phone) { await db.execute({ sql: `UPDATE ${table} SET phone = ?, phone_state = 'found' WHERE id = ?`, args: [phone, id] }); } else { await db.execute({ sql: `UPDATE ${table} SET phone_state = 'not_found' WHERE id = ?`, args: [id] }); } } catch (e) { await db.execute({ sql: `UPDATE ${table} SET phone_state = 'error' WHERE id = ?`, args: [id] }); } }
function paymentEventBody(p) { return { summary: `Débito — ${p.person} (${p.city})`, description: `Valor: R$ ${centsToReais(p.amount_cents)}\nCidade: ${p.city}` + (p.phone ? `\nTelefone: ${p.phone}` : '') + `\nGestão Romance — Romance Favorita`, start: { date: p.due_date, timeZone: TZ }, end: { date: p.due_date, timeZone: TZ }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 60 }] } }; }
function registrationEventBody(r) { const start = new Date(`${r.date}T${r.time}:00-03:00`); const end = new Date(start.getTime() + 60 * 60 * 1000); return { summary: `Cadastro — ${r.person} (${r.city})`, description: `Cidade: ${r.city}` + (r.phone ? `\nTelefone: ${r.phone}` : '') + `\nGestão Romance — Romance Favorita`, start: { dateTime: start.toISOString(), timeZone: TZ }, end: { dateTime: end.toISOString(), timeZone: TZ }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 60 }] } }; }
async function calendarSyncOne(kind, row) { const auth = await googleAuth(); if (!auth) return 'not_configured'; const calendar = google.calendar({ version: 'v3', auth }); const table = kind === 'payment' ? 'payments' : 'registrations'; try { if (row.google_event_id) { const body = kind === 'payment' ? paymentEventBody(row) : registrationEventBody(row); await calendar.events.patch({ calendarId: 'primary', eventId: row.google_event_id, resource: body }); } else { const body = kind === 'payment' ? paymentEventBody(row) : registrationEventBody(row); const res = await calendar.events.insert({ calendarId: 'primary', resource: body }); await db.execute({ sql: `UPDATE ${table} SET google_event_id = ? WHERE id = ?`, args: [res.data.id, row.id] }); } await db.execute({ sql: `UPDATE ${table} SET sync_status = 'synced' WHERE id = ?`, args: [row.id] }); return 'synced'; } catch (e) { try { await db.execute({ sql: `UPDATE ${table} SET sync_status = 'failed' WHERE id = ?`, args: [row.id] }); } catch (e2) {} return 'failed'; } }
async function calendarDeleteEvent(eventId) { const auth = await googleAuth(); if (!auth || !eventId) return; try { const calendar = google.calendar({ version: 'v3', auth }); await calendar.events.delete({ calendarId: 'primary', eventId }); } catch (e) {} }
async function syncAll() { if (!(await googleConnected())) return { ok: false, error: 'Google não conectado' }; let synced = 0, failed = 0; const payments = await dbAll('SELECT * FROM payments WHERE sync_status != ? OR google_event_id IS NULL', ['synced']); const registrations = await dbAll('SELECT * FROM registrations WHERE sync_status != ? OR google_event_id IS NULL', ['synced']); for (const p of payments) (await calendarSyncOne('payment', p)) === 'synced' ? synced++ : failed++; for (const r of registrations) (await calendarSyncOne('registration', r)) === 'synced' ? synced++ : failed++; const err = failed ? `${failed} item(ns) falharam` : null; await db.execute({ sql: `INSERT INTO sync_meta (id, last_sync_at, last_error) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET last_sync_at = excluded.last_sync_at, last_error = excluded.last_error`, args: [new Date().toISOString(), err] }); return { ok: true, synced, failed }; }
async function pendingSyncCount() { if (!(await googleConnected())) return 0; const p = (await dbGet("SELECT COUNT(*) AS n FROM payments WHERE sync_status IN ('pending','failed')"))?.n || 0; const r = (await dbGet("SELECT COUNT(*) AS n FROM registrations WHERE sync_status IN ('pending','failed')"))?.n || 0; return p + r; }
function requireAuth(req, res, next) { if (req.session && req.session.userId) return next(); res.status(401).json({ error: 'Não autenticado' }); }
function publicUser(u) { return u ? { id: u.id, name: u.name, username: u.username } : null; }
app.post('/api/auth/register', async (req, res) => { const { name, username, password } = req.body || {}; if (!name || !username || !password) return res.status(400).json({ error: 'Preencha nome, usuário e senha.' }); if (String(password).length < 4) return res.status(400).json({ error: 'A senha precisa ter ao menos 4 caracteres.' }); const countRow = await dbGet('SELECT COUNT(*) AS n FROM users'); const count = countRow ? countRow.n : 0; if (count > 0 && !req.session.userId) { return res.status(403).json({ error: 'Já existe usuário cadastrado. Peça a um usuário da equipe para criar sua conta (depois de entrar).' }); } if (await dbGet('SELECT * FROM users WHERE username = ?', [username])) return res.status(400).json({ error: 'Esse usuário já existe.' }); const wasLoggedIn = !!req.session.userId; const hash = bcrypt.hashSync(password, 10); const info = await db.execute({ sql: 'INSERT INTO users (name, username, password_hash) VALUES (?, ?, ?)', args: [name.trim(), username.trim(), hash] }); const user = await dbGet('SELECT id, name, username, created_at FROM users WHERE id = ?', [Number(info.lastInsertRowid)]); if (!wasLoggedIn) req.session.userId = user.id; res.json({ ok: true, user: publicUser(user) }); });
async function logAudit(req, action, detail) { try { const u = await dbGet('SELECT name, username FROM users WHERE id = ?', [req.session.userId]); await db.execute({ sql: 'INSERT INTO audit_log (created_at, user_id, user_name, action, detail) VALUES (?, ?, ?, ?, ?)', args: [new Date().toISOString(), req.session.userId || null, u ? (u.name || u.username) : null, action, detail || null] }); } catch (e) {} }
app.get('/api/audit', requireAuth, async (req, res) => { const items = await dbAll('SELECT id, created_at, user_name, action, detail FROM audit_log ORDER BY id DESC LIMIT 50'); res.json({ items }); });
const loginAttempts = new Map();
app.post('/api/auth/login', async (req, res) => { const { username, password } = req.body || {}; const key = (req.ip || '') + '|' + String(username || '').toLowerCase(); const att = loginAttempts.get(key); if (att && att.lockedUntil > Date.now()) { const min = Math.ceil((att.lockedUntil - Date.now()) / 60000); return res.status(429).json({ error: 'Muitas tentativas erradas. Tente de novo em ' + min + ' minuto(s).' }); } const user = await dbGet('SELECT * FROM users WHERE username = ?', [username || '']); if (!user || !bcrypt.compareSync(password || '', user.password_hash)) { const a = att && att.lockedUntil <= Date.now() && att.fails >= 5 ? { fails: 0, lockedUntil: 0 } : (att || { fails: 0, lockedUntil: 0 }); a.fails += 1; if (a.fails >= 5) a.lockedUntil = Date.now() + 15 * 60 * 1000; loginAttempts.set(key, a); return res.status(401).json({ error: a.lockedUntil > Date.now() ? 'Muitas tentativas erradas. Tente de novo em 15 minutos.' : 'Usuário ou senha inválidos.' }); } loginAttempts.delete(key); req.session.userId = user.id; res.json({ ok: true, user: publicUser(await dbGet('SELECT id, name, username, created_at FROM users WHERE id = ?', [user.id])) }); });
app.post('/api/change-password', requireAuth, async (req, res) => { const { current_password, new_password, confirm_password } = req.body || {}; if (!current_password || !new_password || !confirm_password) return res.status(400).json({ error: 'Preencha a senha atual, a nova senha e a confirmação.' }); const user = await dbGet('SELECT * FROM users WHERE id = ?', [req.session.userId]); if (!user) return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' }); if (!bcrypt.compareSync(current_password, user.password_hash)) return res.status(400).json({ error: 'Senha atual incorreta.' }); if (String(new_password).length < 4) return res.status(400).json({ error: 'A nova senha precisa ter ao menos 4 caracteres.' }); if (new_password !== confirm_password) return res.status(400).json({ error: 'A nova senha e a confirmação não conferem.' }); await db.execute({ sql: 'UPDATE users SET password_hash = ? WHERE id = ?', args: [bcrypt.hashSync(new_password, 10), user.id] }); res.json({ ok: true }); });
app.post('/api/auth/logout', (req, res) => { req.session.destroy(() => res.json({ ok: true })); });
app.get('/api/auth/me', async (req, res) => { if (!req.session.userId) return res.json({ user: null }); res.json({ user: publicUser(await dbGet('SELECT id, name, username, created_at FROM users WHERE id = ?', [req.session.userId])) }); });
const paymentSelect = `SELECT p.*, u.name AS created_by_name FROM payments p LEFT JOIN users u ON u.id = p.created_by`;
const regSelect = `SELECT r.*, u.name AS created_by_name FROM registrations r LEFT JOIN users u ON u.id = r.created_by`;
const stSelect = `SELECT s.*, u.name AS created_by_name, pp.paid AS pending_paid FROM settlements s LEFT JOIN users u ON u.id = s.created_by LEFT JOIN payments pp ON pp.id = s.pending_payment_id`;
app.get('/api/payments', requireAuth, async (req, res) => { const { search = '', city = '', week = '' } = req.query; let rows = await dbAll(paymentSelect + ' ORDER BY due_date ASC, id DESC'); if (search) { const s = String(search).toLowerCase(); rows = rows.filter((r) => r.person.toLowerCase().includes(s) || r.city.toLowerCase().includes(s)); } const weeks = [...new Set(rows.map((r) => (r.week || '').trim()).filter(Boolean))]; if (city) rows = rows.filter((r) => r.city === city); if (week) rows = rows.filter((r) => (r.week || '').trim() === week); const today = todayISO();   const pending = rows.filter((r) => !r.paid); res.json({ items: withCreator(rows).map((r) => ({ ...r, whatsapp: r.phone ? waLink(r.phone) : null })), summary: { total_receivable_cents: pending.reduce((a, r) => a + r.amount_cents, 0), overdue: pending.filter((r) => r.due_date < today).length, due_today: pending.filter((r) => r.due_date === today).length } }); });
app.post('/api/payments', requireAuth, async (req, res) => { const { person, city, phone, amount, due_date } = req.body || {}; if (!person || !city || !due_date) return res.status(400).json({ error: 'Preencha pessoa, cidade e data de vencimento.' }); const hasPhone = !!(phone && String(phone).trim()); const connected = await googleConnected(); const syncStatus = connected ? 'pending' : 'not_configured'; const phoneState = hasPhone ? 'none' : (connected ? 'pending' : 'not_found'); const info = await db.execute({ sql: `INSERT INTO payments (person, city, phone, amount_cents, due_date, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, args: [person.trim(), city.trim(), hasPhone ? phone.trim() : null, parseAmount(amount), due_date, req.session.userId, syncStatus, phoneState] }); const row = await dbGet(paymentSelect + ' WHERE p.id = ?', [Number(info.lastInsertRowid)]); if (connected) calendarSyncOne('payment', row).catch(() => {}); if (!hasPhone && connected) fillPhone('payment', row.id, row.person); res.status(201).json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } }); });
app.patch('/api/payments/:id', requireAuth, async (req, res) => { const id = Number(req.params.id); const cur = await dbGet('SELECT * FROM payments WHERE id = ?', [id]); if (!cur) return res.status(404).json({ error: 'Pagamento não encontrado.' }); const b = req.body || {}; const person = b.person !== undefined ? String(b.person).trim() : cur.person; const city = b.city !== undefined ? String(b.city).trim() : cur.city; const phone = b.phone !== undefined ? (String(b.phone).trim() || null) : cur.phone; const amount = b.amount !== undefined ? parseAmount(b.amount) : cur.amount_cents; const due_date = b.due_date || cur.due_date; const paid = b.paid !== undefined ? (b.paid ? 1 : 0) : cur.paid; const connected = await googleConnected(); const syncStatus = connected ? 'pending' : 'not_configured'; const phoneState = phone ? 'none' : (connected ? 'pending' : 'not_found'); await db.execute({ sql: 'UPDATE payments SET person=?, city=?, phone=?, amount_cents=?, due_date=?, paid=?, sync_status=?, phone_state=? WHERE id=?', args: [person, city, phone, amount, due_date, paid, syncStatus, phoneState, id] }); await db.execute({ sql: 'UPDATE settlements SET pending_amount_cents = ?, pending_due_date = ? WHERE pending_payment_id = ?', args: [amount, due_date, id] }); const row = await dbGet(paymentSelect + ' WHERE p.id = ?', [id]); if (connected) calendarSyncOne('payment', row).catch(() => {}); if (!phone && connected) { fillPhone('payment', id, person); } res.json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } }); });
app.delete('/api/payments/:id', requireAuth, async (req, res) => { const row = await dbGet('SELECT * FROM payments WHERE id = ?', [Number(req.params.id)]); if (!row) return res.status(404).json({ error: 'Pagamento não encontrado.' }); await db.execute('DELETE FROM payments WHERE id = ?', [row.id]); await db.execute('UPDATE settlements SET pending_amount_cents = NULL, pending_due_date = NULL, pending_payment_id = NULL WHERE pending_payment_id = ?', [row.id]); await logAudit(req, 'Apagou débito', row.person + ' (' + row.city + ') — R$ ' + centsToReais(row.amount_cents).replace('.', ',') + ', vencimento ' + row.due_date); if (row.google_event_id) await calendarDeleteEvent(row.google_event_id); res.json({ ok: true }); });
app.post('/api/payments/lookup-phones', requireAuth, async (req, res) => { if (!(await googleConnected())) return res.status(400).json({ error: 'Google Contatos não configurado/conectado.' }); const rows = await dbAll("SELECT id, person FROM payments WHERE (phone IS NULL OR phone='') AND paid=0"); for (const r of rows) { await db.execute({ sql: "UPDATE payments SET phone_state='pending' WHERE id=?", args: [r.id] }); fillPhone('payment', r.id, r.person); } res.json({ ok: true, queued: rows.length }); });
app.get('/api/registrations', requireAuth, async (req, res) => { const { search = '', city = '', week = '' } = req.query; let rows = await dbAll(regSelect + ' ORDER BY date ASC, time ASC, id DESC'); if (search) { const s = String(search).toLowerCase(); rows = rows.filter((r) => r.person.toLowerCase().includes(s) || r.city.toLowerCase().includes(s)); } const weeks = [...new Set(rows.map((r) => (r.week || '').trim()).filter(Boolean))]; if (city) rows = rows.filter((r) => r.city === city); if (week) rows = rows.filter((r) => (r.week || '').trim() === week);   res.json({ items: withCreator(rows).map((r) => ({ ...r, whatsapp: r.phone ? waLink(r.phone) : null })) }); });
app.post('/api/registrations', requireAuth, async (req, res) => { const { person, city, phone, date, time } = req.body || {}; if (!person || !city || !date || !time) return res.status(400).json({ error: 'Preencha pessoa, cidade, data e hora.' }); const hasPhone = !!(phone && String(phone).trim()); const connected = await googleConnected(); const syncStatus = connected ? 'pending' : 'not_configured'; const phoneState = hasPhone ? 'none' : (connected ? 'pending' : 'not_found'); const info = await db.execute({ sql: `INSERT INTO registrations (person, city, phone, date, time, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, args: [person.trim(), city.trim(), hasPhone ? phone.trim() : null, date, time, req.session.userId, syncStatus, phoneState] }); const row = await dbGet(regSelect + ' WHERE r.id = ?', [Number(info.lastInsertRowid)]); if (connected) calendarSyncOne('registration', row).catch(() => {}); if (!hasPhone && connected) fillPhone('registration', row.id, row.person); res.status(201).json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } }); });
app.patch('/api/registrations/:id', requireAuth, async (req, res) => { const id = Number(req.params.id); const cur = await dbGet('SELECT * FROM registrations WHERE id = ?', [id]); if (!cur) return res.status(404).json({ error: 'Cadastro não encontrado.' }); const b = req.body || {}; const person = b.person !== undefined ? String(b.person).trim() : cur.person; const city = b.city !== undefined ? String(b.city).trim() : cur.city; const phone = b.phone !== undefined ? (String(b.phone).trim() || null) : cur.phone; const date = b.date || cur.date; const time = b.time || cur.time; const done = b.done !== undefined ? (b.done ? 1 : 0) : cur.done; const connected = await googleConnected(); const syncStatus = connected ? 'pending' : 'not_configured'; const phoneState = phone ? 'none' : (connected ? 'pending' : 'not_found'); await db.execute({ sql: 'UPDATE registrations SET person=?, city=?, phone=?, date=?, time=?, done=?, sync_status=?, phone_state=? WHERE id=?', args: [person, city, phone, date, time, done, syncStatus, phoneState, id] }); const row = await dbGet(regSelect + ' WHERE r.id = ?', [id]); if (connected) calendarSyncOne('registration', row).catch(() => {}); if (!phone && connected) { fillPhone('registration', id, person); } res.json({ ok: true, item: { ...row, whatsapp: row.phone ? waLink(row.phone) : null } }); });
app.delete('/api/registrations/:id', requireAuth, async (req, res) => { const row = await dbGet('SELECT * FROM registrations WHERE id = ?', [Number(req.params.id)]); if (!row) return res.status(404).json({ error: 'Cadastro não encontrado.' }); await db.execute('DELETE FROM registrations WHERE id = ?', [row.id]); await logAudit(req, 'Apagou cadastro', row.person + ' (' + row.city + ') — ' + row.date + ' ' + row.time); if (row.google_event_id) await calendarDeleteEvent(row.google_event_id); res.json({ ok: true }); });
app.post('/api/registrations/lookup-phones', requireAuth, async (req, res) => { if (!(await googleConnected())) return res.status(400).json({ error: 'Google Contatos não configurado/conectado.' }); const rows = await dbAll("SELECT id, person FROM registrations WHERE (phone IS NULL OR phone='') AND done=0"); for (const r of rows) { await db.execute({ sql: "UPDATE registrations SET phone_state='pending' WHERE id=?", args: [r.id] }); fillPhone('registration', r.id, r.person); } res.json({ ok: true, queued: rows.length }); });
function commissionFor(totalCents) { const total = totalCents / 100; let percent = 18; if (total >= 11000) percent = 20; else if (total >= 10000) percent = 19.75; else if (total >= 8500) percent = 19.5; else if (total >= 7000) percent = 19.25; else if (total >= 6000) percent = 19; else if (total >= 4991) percent = 18.75; else if (total >= 4500) percent = 18.5; else if (total >= 4000) percent = 18.25; const commission_cents = Math.round(totalCents * percent / 100); return { percent, commission_cents, net_cents: totalCents - commission_cents }; }
// A porcentagem da comissão vem da SOMA de todos os acertos da semana (regra confirmada por Eduardo em 22/12/2026), não de cada acerto separado.
function settlementView(r, weekTotalCents) { const total = (r.amount1_cents || 0) + (r.amount2_cents || 0); const percent = commissionFor(weekTotalCents != null ? weekTotalCents : total).percent; const commission_cents = Math.round(total * percent / 100); return { ...r, total_cents: total, week_total_cents: weekTotalCents != null ? weekTotalCents : total, commission_percent: percent, commission_cents, net_cents: total - commission_cents }; }
async function weekTotalCents(week) { const w = String(week || '').trim(); const rows = await dbAll('SELECT week, amount1_cents, amount2_cents FROM settlements'); return rows.filter((r) => String(r.week || '').trim() === w).reduce((a, r) => a + (r.amount1_cents || 0) + (r.amount2_cents || 0), 0); }
// ---- Valor pendente do acerto ----
// Se a cliente não pagou tudo no acerto, o valor que ficou pendente vira
// um débito na aba Débitos (payments), vinculado ao acerto por
// pending_payment_id: editar o acerto atualiza o mesmo débito (nunca
// duplica), limpar o pendente ou apagar o acerto remove o débito se ele
// ainda não foi pago, e o débito sincroniza com o Google Agenda igual
// aos demais (calendarSyncOne) e busca o telefone nos Contatos.
function parsePending(b, cur) {
  const hasAmount = b.pending_amount !== undefined || b.pending_amount_cents !== undefined;
  const hasDate = b.pending_due_date !== undefined;
  if (!hasAmount && !hasDate && cur) {
    return { amountCents: cur.pending_amount_cents || 0, dueDate: cur.pending_due_date || null };
  }
  let amountCents = 0;
  if (b.pending_amount_cents !== undefined && b.pending_amount_cents !== null && b.pending_amount_cents !== '') {
    amountCents = Math.round(Number(b.pending_amount_cents) || 0);
  } else if (b.pending_amount !== undefined && b.pending_amount !== null && b.pending_amount !== '') {
    amountCents = parseAmount(b.pending_amount);
  } else if (!hasAmount && cur) {
    amountCents = cur.pending_amount_cents || 0;
  }
  if (amountCents < 0) return { error: 'O valor pendente não pode ser negativo.' };
  if (!amountCents) return { amountCents: 0, dueDate: null };
  const dueDate = hasDate ? (b.pending_due_date || null) : (cur ? cur.pending_due_date : null);
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(dueDate + 'T12:00:00Z'))) {
    return { error: 'Informe a data para pagamento do valor pendente.' };
  }
  return { amountCents, dueDate };
}
async function createPendingPayment(settlement, pending, userId) {
  const connected = await googleConnected();
  const info = await db.execute({
    sql: 'INSERT INTO payments (person, city, phone, amount_cents, due_date, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    args: [settlement.client, settlement.city, null, pending.amountCents, pending.dueDate, userId, connected ? 'pending' : 'not_configured', connected ? 'pending' : 'not_found'],
  });
  const row = await dbGet('SELECT * FROM payments WHERE id = ?', [Number(info.lastInsertRowid)]);
  if (connected) { calendarSyncOne('payment', row).catch(() => {}); fillPhone('payment', row.id, row.person); }
  return row.id;
}
// Devolve o id do débito vinculado depois de aplicar o pendente desejado
// (ou null quando não há pendente). Débito já pago nunca é apagado nem
// reaberto: limpar o pendente só desfaz o vínculo, e mudar valor/data de
// um pendente já pago gera um débito novo (o pago fica como histórico).
async function syncPendingPayment(settlement, pending, userId) {
  const existing = settlement.pending_payment_id
    ? await dbGet('SELECT * FROM payments WHERE id = ?', [settlement.pending_payment_id])
    : null;
  if (!pending.amountCents) {
    if (existing && !existing.paid) {
      await db.execute('DELETE FROM payments WHERE id = ?', [existing.id]);
      if (existing.google_event_id) await calendarDeleteEvent(existing.google_event_id);
    }
    return null;
  }
  if (existing && !existing.paid) {
    const connected = await googleConnected();
    await db.execute({
      sql: 'UPDATE payments SET person=?, city=?, amount_cents=?, due_date=?, sync_status=?, phone_state=? WHERE id=?',
      args: [settlement.client, settlement.city, pending.amountCents, pending.dueDate, connected ? 'pending' : 'not_configured', existing.phone ? 'none' : (connected ? 'pending' : 'not_found'), existing.id],
    });
    const row = await dbGet('SELECT * FROM payments WHERE id = ?', [existing.id]);
    if (connected) {
      calendarSyncOne('payment', row).catch(() => {});
      if (!row.phone) fillPhone('payment', row.id, row.person);
    }
    return existing.id;
  }
  if (existing && existing.paid && existing.amount_cents === pending.amountCents && existing.due_date === pending.dueDate && existing.person === settlement.client && existing.city === settlement.city) {
    return existing.id;
  }
  return createPendingPayment(settlement, pending, userId);
}
async function removePendingPayment(settlement) {
  if (!settlement.pending_payment_id) return;
  const existing = await dbGet('SELECT * FROM payments WHERE id = ?', [settlement.pending_payment_id]);
  if (existing && !existing.paid) {
    await db.execute('DELETE FROM payments WHERE id = ?', [existing.id]);
    if (existing.google_event_id) await calendarDeleteEvent(existing.google_event_id);
  }
}
// Importação/restauração de backup: o débito do pendente já vem na lista
// de débitos do arquivo; religa o acerto a ele em vez de criar outro.
// Se o arquivo não trouxer o débito, cria um novo.
async function linkImportedPending(settlementIds, paymentIds, userId) {
  const used = new Set();
  for (const sid of settlementIds) {
    const st = await dbGet('SELECT * FROM settlements WHERE id = ?', [sid]);
    if (!st || !st.pending_amount_cents || st.pending_payment_id) continue;
    let match = null;
    for (const pid of paymentIds) {
      if (used.has(pid)) continue;
      const pay = await dbGet('SELECT * FROM payments WHERE id = ?', [pid]);
      if (pay && pay.person === st.client && pay.city === st.city && pay.amount_cents === st.pending_amount_cents && pay.due_date === st.pending_due_date) { match = pay; break; }
    }
    const paymentId = match ? match.id : await createPendingPayment(st, { amountCents: st.pending_amount_cents, dueDate: st.pending_due_date }, userId);
    used.add(paymentId);
    await db.execute('UPDATE settlements SET pending_payment_id = ? WHERE id = ?', [paymentId, sid]);
  }
}
app.get('/api/settlements', requireAuth, async (req, res) => { const { city = '', week = '' } = req.query; let rows = await dbAll(stSelect + ' ORDER BY date DESC, id DESC'); const weeks = [...new Set(rows.map((r) => (r.week || '').trim()).filter(Boolean))]; const weekTotals = {}; for (const r of rows) { const k = (r.week || '').trim(); weekTotals[k] = (weekTotals[k] || 0) + (r.amount1_cents || 0) + (r.amount2_cents || 0); } if (city) rows = rows.filter((r) => r.city === city); if (week) rows = rows.filter((r) => (r.week || '').trim() === week);   const items = withCreator(rows).map((r) => settlementView(r, weekTotals[(r.week || '').trim()] || 0)); const byCity = {}; for (const it of items) { byCity[it.city] = byCity[it.city] || []; byCity[it.city].push(it); } res.json({ items, by_city: byCity, weeks, summary: { count: items.length, total_cents: items.reduce((a, r) => a + r.total_cents, 0), commission_cents: items.reduce((a, r) => a + (r.commission_cents || 0), 0), renewed: items.filter((r) => r.renewed_bag && !r.debt_payment).length, not_renewed: items.filter((r) => !r.renewed_bag && !r.debt_payment).length, debt_payments: items.filter((r) => r.debt_payment).length, pending_count: items.filter((r) => r.pending_amount_cents && !r.pending_paid).length, pending_total_cents: items.filter((r) => r.pending_amount_cents && !r.pending_paid).reduce((a, r) => a + r.pending_amount_cents, 0) }, cities: CITIES, methods: METHODS }); });
app.post('/api/settlements', requireAuth, async (req, res) => {
  const b = req.body || {};
  if (!b.client || !b.city || !b.method1 || !b.date) return res.status(400).json({ error: 'Preencha cliente, cidade, 1ª forma de pagamento e data do acerto.' });
  if (!CITIES.includes(b.city)) return res.status(400).json({ error: 'Cidade inválida.' });
  if (!METHODS.includes(b.method1)) return res.status(400).json({ error: 'Forma de pagamento inválida.' });
  const pending = parsePending(b, null);
  if (pending.error) return res.status(400).json({ error: pending.error });
  const method2 = b.method2 && METHODS.includes(b.method2) ? b.method2 : null;
  const info = await db.execute({
    sql: 'INSERT INTO settlements (client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag, debt_payment, pending_amount_cents, pending_due_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    args: [String(b.client).trim(), b.city, String(b.week || '').trim() || null, b.method1, parseAmount(b.amount1), method2, method2 ? parseAmount(b.amount2) : null, b.date, b.debt_payment ? 0 : (b.renewed_bag ? 1 : 0), b.debt_payment ? 1 : 0, pending.amountCents || null, pending.dueDate, req.session.userId],
  });
  const id = Number(info.lastInsertRowid);
  if (pending.amountCents) {
    const created = await dbGet('SELECT * FROM settlements WHERE id = ?', [id]);
    const paymentId = await syncPendingPayment(created, pending, req.session.userId);
    await db.execute('UPDATE settlements SET pending_payment_id = ? WHERE id = ?', [paymentId, id]);
  }
  const row = await dbGet(stSelect + ' WHERE s.id = ?', [id]);
  res.status(201).json({ ok: true, item: settlementView(row, await weekTotalCents(row.week)) });
});
app.patch('/api/settlements/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const cur = await dbGet('SELECT * FROM settlements WHERE id = ?', [id]);
  if (!cur) return res.status(404).json({ error: 'Acerto não encontrado.' });
  const b = req.body || {};
  if (b.city !== undefined && !CITIES.includes(b.city)) return res.status(400).json({ error: 'Cidade inválida.' });
  if (b.method1 !== undefined && !METHODS.includes(b.method1)) return res.status(400).json({ error: 'Forma de pagamento inválida.' });
  const pending = parsePending(b, cur);
  if (pending.error) return res.status(400).json({ error: pending.error });
  const method2 = b.method2 !== undefined ? (b.method2 && METHODS.includes(b.method2) ? b.method2 : null) : cur.method2;
  const client = b.client !== undefined ? String(b.client).trim() : cur.client;
  const city = b.city !== undefined ? b.city : cur.city;
  await db.execute({
    sql: 'UPDATE settlements SET client=?, city=?, week=?, method1=?, amount1_cents=?, method2=?, amount2_cents=?, date=?, renewed_bag=?, debt_payment=?, pending_amount_cents=?, pending_due_date=? WHERE id=?',
    args: [client, city, b.week !== undefined ? (String(b.week).trim() || null) : cur.week, b.method1 !== undefined ? b.method1 : cur.method1, b.amount1 !== undefined ? parseAmount(b.amount1) : cur.amount1_cents, method2, method2 ? (b.amount2 !== undefined ? parseAmount(b.amount2) : (cur.amount2_cents || 0)) : null, b.date || cur.date, b.debt_payment ? 0 : (b.renewed_bag !== undefined ? (b.renewed_bag ? 1 : 0) : cur.renewed_bag), b.debt_payment !== undefined ? (b.debt_payment ? 1 : 0) : (cur.debt_payment || 0), pending.amountCents || null, pending.dueDate, id],
  });
  // Atualiza/cria/remove o débito vinculado conforme o pendente (sem duplicar).
  const paymentId = await syncPendingPayment({ ...cur, client, city }, pending, req.session.userId);
  await db.execute('UPDATE settlements SET pending_payment_id = ? WHERE id = ?', [paymentId, id]);
  const row = await dbGet(stSelect + ' WHERE s.id = ?', [id]);
  res.json({ ok: true, item: settlementView(row, await weekTotalCents(row.week)) });
});
app.delete('/api/settlements/:id', requireAuth, async (req, res) => {
  const row = await dbGet('SELECT * FROM settlements WHERE id = ?', [Number(req.params.id)]);
  if (!row) return res.status(404).json({ error: 'Acerto não encontrado.' });
  await removePendingPayment(row);
  await db.execute('DELETE FROM settlements WHERE id = ?', [row.id]);
  await logAudit(req, 'Apagou acerto', row.client + ' (' + row.city + ')' + (row.week ? ' — semana ' + row.week : '') + ' — R$ ' + centsToReais((row.amount1_cents || 0) + (row.amount2_cents || 0)).replace('.', ',') + (row.pending_amount_cents ? ' — pendente de R$ ' + centsToReais(row.pending_amount_cents).replace('.', ',') : ''));
  res.json({ ok: true });
});
app.post('/api/import', requireAuth, async (req, res) => {
  const b = req.body || {};
  const counts = { payments: 0, registrations: 0, settlements: 0 };
  const me = req.session.userId;
  const paymentIds = [];
  const settlementIds = [];
  if (Array.isArray(b.payments)) {
    for (const p of b.payments) {
      if (!p.person || !p.city || !p.due_date) continue;
      const info = await db.execute({ sql: 'INSERT INTO payments (person, city, phone, amount_cents, due_date, paid, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', args: [p.person, p.city, p.phone || null, parseAmount(p.amount), p.due_date, p.paid ? 1 : 0, me, 'not_configured', p.phone ? 'none' : 'not_found'] });
      paymentIds.push(Number(info.lastInsertRowid));
      counts.payments++;
    }
  }
  if (Array.isArray(b.registrations)) {
    for (const r of b.registrations) {
      if (!r.person || !r.city || !r.date || !r.time) continue;
      await db.execute({ sql: 'INSERT INTO registrations (person, city, phone, date, time, done, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', args: [r.person, r.city, r.phone || null, r.date, r.time, r.done ? 1 : 0, me, 'not_configured', r.phone ? 'none' : 'not_found'] });
      counts.registrations++;
    }
  }
  if (Array.isArray(b.settlements)) {
    for (const st of b.settlements) {
      if (!st.client || !st.city || !st.method1 || !st.date) continue;
      const m2 = st.method2 && METHODS.includes(st.method2) ? st.method2 : null;
      const pending = parsePending(st, null);
      const info = await db.execute({ sql: 'INSERT INTO settlements (client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag, debt_payment, pending_amount_cents, pending_due_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', args: [st.client, st.city, String(st.week || '').trim() || null, st.method1, parseAmount(st.amount1), m2, m2 ? parseAmount(st.amount2) : null, st.date, st.debt_payment ? 0 : (st.renewed_bag ? 1 : 0), st.debt_payment ? 1 : 0, pending.error ? null : (pending.amountCents || null), pending.error ? null : pending.dueDate, me] });
      settlementIds.push(Number(info.lastInsertRowid));
      counts.settlements++;
    }
  }
  await linkImportedPending(settlementIds, paymentIds, me);
  res.json({ ok: true, imported: counts });
});
app.get('/api/export', requireAuth, async (req, res) => { const brl = (cents) => centsToReais(cents || 0).replace('.', ','); const payments = (await dbAll('SELECT person, city, phone, amount_cents, due_date, paid FROM payments ORDER BY due_date ASC, id ASC')).map((p) => ({ person: p.person, city: p.city, phone: p.phone || '', amount: brl(p.amount_cents), due_date: p.due_date, paid: !!p.paid })); const registrations = (await dbAll('SELECT person, city, phone, date, time, done FROM registrations ORDER BY date ASC, time ASC, id ASC')).map((r) => ({ person: r.person, city: r.city, phone: r.phone || '', date: r.date, time: r.time, done: !!r.done })); const settlements = (await dbAll('SELECT client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag, debt_payment, pending_amount_cents, pending_due_date FROM settlements ORDER BY date DESC, id DESC')).map((s) => { const out = { client: s.client, city: s.city, week: s.week || '', method1: s.method1, amount1: brl(s.amount1_cents), date: s.date, renewed_bag: !!s.renewed_bag, debt_payment: !!s.debt_payment }; if (s.method2) { out.method2 = s.method2; out.amount2 = brl(s.amount2_cents); } if (s.pending_amount_cents) { out.pending_amount = brl(s.pending_amount_cents); out.pending_due_date = s.pending_due_date; } return out; }); res.json({ payments, registrations, settlements }); });
async function snapshotData() { const brl = (cents) => centsToReais(cents || 0).replace('.', ','); const payments = (await dbAll('SELECT person, city, phone, amount_cents, due_date, paid FROM payments ORDER BY due_date ASC, id ASC')).map((p) => ({ person: p.person, city: p.city, phone: p.phone || '', amount: brl(p.amount_cents), due_date: p.due_date, paid: !!p.paid })); const registrations = (await dbAll('SELECT person, city, phone, date, time, done FROM registrations ORDER BY date ASC, time ASC, id ASC')).map((r) => ({ person: r.person, city: r.city, phone: r.phone || '', date: r.date, time: r.time, done: !!r.done })); const settlements = (await dbAll('SELECT client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag, debt_payment, pending_amount_cents, pending_due_date FROM settlements ORDER BY date DESC, id DESC')).map((s) => { const out = { client: s.client, city: s.city, week: s.week || '', method1: s.method1, amount1: brl(s.amount1_cents), date: s.date, renewed_bag: !!s.renewed_bag, debt_payment: !!s.debt_payment }; if (s.method2) { out.method2 = s.method2; out.amount2 = brl(s.amount2_cents); } if (s.pending_amount_cents) { out.pending_amount = brl(s.pending_amount_cents); out.pending_due_date = s.pending_due_date; } return out; }); return { payments, registrations, settlements }; }
app.post('/api/backups', requireAuth, async (req, res) => { const data = await snapshotData(); const info = await db.execute({ sql: 'INSERT INTO backups (created_at, created_by, data) VALUES (?, ?, ?)', args: [new Date().toISOString(), req.session.userId, JSON.stringify(data)] }); await db.execute('DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT 10)'); res.status(201).json({ ok: true, id: Number(info.lastInsertRowid), counts: { payments: data.payments.length, registrations: data.registrations.length, settlements: data.settlements.length } }); });
app.get('/api/backups', requireAuth, async (req, res) => { const rows = await dbAll('SELECT b.id, b.created_at, b.data, u.name AS created_by_name FROM backups b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.id DESC'); res.json({ items: rows.map((r) => { let counts = { payments: 0, registrations: 0, settlements: 0 }; try { const d = JSON.parse(r.data); counts = { payments: (d.payments || []).length, registrations: (d.registrations || []).length, settlements: (d.settlements || []).length }; } catch (e) {} return { id: r.id, created_at: r.created_at, created_by_name: r.created_by_name || null, counts }; }) }); });
app.post('/api/backups/:id/restore', requireAuth, async (req, res) => {
  const row = await dbGet('SELECT * FROM backups WHERE id = ?', [Number(req.params.id)]);
  if (!row) return res.status(404).json({ error: 'Backup não encontrado.' });
  let b;
  try { b = JSON.parse(row.data); } catch (e) { return res.status(400).json({ error: 'Backup inválido.' }); }
  const me = req.session.userId;
  const counts = { payments: 0, registrations: 0, settlements: 0 };
  const paymentIds = [];
  const settlementIds = [];
  await db.execute('DELETE FROM payments');
  await db.execute('DELETE FROM registrations');
  await db.execute('DELETE FROM settlements');
  if (Array.isArray(b.payments)) {
    for (const p of b.payments) {
      if (!p.person || !p.city || !p.due_date) continue;
      const info = await db.execute({ sql: 'INSERT INTO payments (person, city, phone, amount_cents, due_date, paid, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', args: [p.person, p.city, p.phone || null, parseAmount(p.amount), p.due_date, p.paid ? 1 : 0, me, 'not_configured', p.phone ? 'none' : 'not_found'] });
      paymentIds.push(Number(info.lastInsertRowid));
      counts.payments++;
    }
  }
  if (Array.isArray(b.registrations)) {
    for (const r of b.registrations) {
      if (!r.person || !r.city || !r.date || !r.time) continue;
      await db.execute({ sql: 'INSERT INTO registrations (person, city, phone, date, time, done, created_by, sync_status, phone_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', args: [r.person, r.city, r.phone || null, r.date, r.time, r.done ? 1 : 0, me, 'not_configured', r.phone ? 'none' : 'not_found'] });
      counts.registrations++;
    }
  }
  if (Array.isArray(b.settlements)) {
    for (const st of b.settlements) {
      if (!st.client || !st.city || !st.method1 || !st.date) continue;
      const m2 = st.method2 && METHODS.includes(st.method2) ? st.method2 : null;
      const pending = parsePending(st, null);
      const info = await db.execute({ sql: 'INSERT INTO settlements (client, city, week, method1, amount1_cents, method2, amount2_cents, date, renewed_bag, debt_payment, pending_amount_cents, pending_due_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', args: [st.client, st.city, String(st.week || '').trim() || null, st.method1, parseAmount(st.amount1), m2, m2 ? parseAmount(st.amount2) : null, st.date, st.debt_payment ? 0 : (st.renewed_bag ? 1 : 0), st.debt_payment ? 1 : 0, pending.error ? null : (pending.amountCents || null), pending.error ? null : pending.dueDate, me] });
      settlementIds.push(Number(info.lastInsertRowid));
      counts.settlements++;
    }
  }
  await linkImportedPending(settlementIds, paymentIds, me);
  await logAudit(req, 'Restaurou backup', 'Backup #' + row.id + ' — ' + counts.payments + ' débito(s), ' + counts.registrations + ' cadastro(s), ' + counts.settlements + ' acerto(s)');
  res.json({ ok: true, restored: counts });
});
app.delete('/api/backups/:id', requireAuth, async (req, res) => { const info = await db.execute('DELETE FROM backups WHERE id = ?', [Number(req.params.id)]); if (!info.rowsAffected) return res.status(404).json({ error: 'Backup não encontrado.' }); await logAudit(req, 'Apagou backup', 'Backup #' + Number(req.params.id)); res.json({ ok: true }); });
app.get('/api/google/status', requireAuth, async (req, res) => { const token = await dbGet('SELECT * FROM google_tokens WHERE id = 1'); const meta = await dbGet('SELECT * FROM sync_meta WHERE id = 1'); res.json({ configured: googleConfigured(), connected: await googleConnected(), email: token ? token.email : null, last_sync_at: meta ? meta.last_sync_at : null, last_error: meta ? meta.last_error : null, pending: await pendingSyncCount() }); });
app.get('/auth/google', requireAuth, (req, res) => { if (!googleConfigured()) return res.status(400).send('Google não configurado. Defina GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e GOOGLE_REDIRECT_URI.'); const auth = oauthClient(); const url = auth.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/contacts.readonly' , 'openid', 'email'] }); res.redirect(url); });
app.get('/auth/google/callback', requireAuth, async (req, res) => { try { const auth = oauthClient(); const { tokens } = await auth.getToken(req.query.code); if (!tokens.refresh_token) return res.send('O Google não devolveu refresh_token. Desconecte o app na conta Google e tente de novo (o consentimento precisa ser com prompt=consent).'); auth.setCredentials(tokens); const oauth2 = google.oauth2({ version: 'v2', auth }); const me = await oauth2.userinfo.get(); await db.execute({ sql: `INSERT INTO google_tokens (id, refresh_token, email, updated_at, scopes) VALUES (1, ?, ?, datetime('now'), ?) ON CONFLICT(id) DO UPDATE SET refresh_token = excluded.refresh_token, email = excluded.email, updated_at = datetime('now'), scopes = excluded.scopes`, args: [tokens.refresh_token, me.data.email || null, tokens.scope || ''] }); console.log('Google OAuth: escopos recebidos:', tokens.scope || '(não informado)');   res.redirect('/?google=connected'); } catch (e) { res.status(500).send('Falha ao conectar o Google: ' + (e.message || e)); } });
app.post('/api/google/disconnect', requireAuth, async (req, res) => { await db.execute('DELETE FROM google_tokens WHERE id = 1'); res.json({ ok: true }); });
app.post('/api/google/sync-now', requireAuth, async (req, res) => { const result = await syncAll(); res.json(result); });
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
 
initDatabase().then(() => { app.listen(PORT, () => { console.log(`Agendamento de Pagamentos rodando em http://localhost:${PORT}`); console.log(`Google configurado: ${googleConfigured() ? 'sim' : 'não (defina GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI)'}`); }); }).catch((e) => { console.error('Falha ao iniciar o banco de dados:', e); process.exit(1); });
