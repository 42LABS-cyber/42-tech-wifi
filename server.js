const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin42';
const DB_FILE = path.join(__dirname, 'data.json');
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MB = 1024 * 1024;

if (ADMIN_PASSWORD === 'admin42') {
  console.warn('[42 tech] WARNING: using the default admin password. Set ADMIN_PASSWORD before going live.');
}

// Postgres (Neon) when DATABASE_URL is set; otherwise a local data.json file for development
const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 5 })
  : null;

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- storage ----------
let db = { networks: [], tokens: [], devices: [], hotspots: [], packages: [], sales: [] };

async function initStorage() {
  if (pool) {
    await pool.query(`CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT now()
    )`);
    const r = await pool.query('SELECT data FROM app_state WHERE id = 1');
    if (r.rows[0]) db = r.rows[0].data;
    console.log('[42 tech] Storage: Postgres');
  } else {
    if (process.env.NODE_ENV === 'production') {
      console.warn('[42 tech] WARNING: DATABASE_URL is not set. Data will not survive restarts on Render.');
    }
    if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    console.log('[42 tech] Storage: data.json');
  }
  // Backward-compatible additive state migration; existing records remain untouched.
  db.hotspots = Array.isArray(db.hotspots) ? db.hotspots : [];
  db.networks = Array.isArray(db.networks) ? db.networks : [];
  db.tokens = Array.isArray(db.tokens) ? db.tokens : [];
  db.devices = Array.isArray(db.devices) ? db.devices : [];
  db.packages = Array.isArray(db.packages) ? db.packages : [];
  db.sales = Array.isArray(db.sales) ? db.sales : [];
}

// Writes are queued so they happen in order and never overlap
let writeChain = Promise.resolve();
function persist(json) {
  writeChain = writeChain.then(async () => {
    if (pool) {
      await pool.query(
        `INSERT INTO app_state (id, data, updated_at) VALUES (1, $1, now())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [json]
      );
    } else {
      fs.writeFileSync(DB_FILE, json);
    }
  }).catch((err) => console.error('[42 tech] Save failed:', err.message));
  return writeChain;
}
function save() { persist(JSON.stringify(db)); }

// ---------- helpers ----------
const uid = (n = 8) => crypto.randomBytes(n).toString('hex');
const round = (x) => Math.round(x * 100) / 100;
const normMac = (m) => String(m || '').trim().toUpperCase().replace(/-/g, ':');
function makeCode() {
  const bytes = crypto.randomBytes(8);
  let c = '';
  for (const b of bytes) c += CODE_CHARS[b % CODE_CHARS.length];
  return c.slice(0, 4) + '-' + c.slice(4);
}
const findDevice = (networkId, mac) => db.devices.find(d => d.networkId === networkId && d.mac === mac);

// token status: unused | active | expired | revoked
function tokenStatus(t, now = Date.now()) {
  if (t.revoked) return 'revoked';
  if (!t.activatedAt) return 'unused';
  if (now >= t.expiresAt) return 'expired';
  if (t.dataMB > 0 && t.usedBytes / MB >= t.dataMB) return 'expired';
  return 'active';
}

// device view: active | pending | expired | disconnected
function deviceView(d, now = Date.now()) {
  const t = d.tokenCode ? db.tokens.find(x => x.code === d.tokenCode) : null;
  let category = 'pending';
  let timeLeftSec = 0;
  let dataLimitMB = 0;
  let dataLeftMB = null;
  if (d.blocked) category = 'disconnected';
  else if (t) {
    const st = tokenStatus(t, now);
    if (st === 'active') {
      category = 'active';
      timeLeftSec = Math.max(0, Math.floor((t.expiresAt - now) / 1000));
      if (t.dataMB > 0) {
        dataLimitMB = t.dataMB;
        dataLeftMB = Math.max(0, round(t.dataMB - t.usedBytes / MB));
      }
    } else if (st === 'revoked') category = 'disconnected';
    else category = 'expired';
  }
  return {
    mac: d.mac,
    ip: d.ip || '',
    category,
    tokenCode: t ? t.code : null,
    usedMB: round(d.usedBytes / MB),
    dataLimitMB,
    dataLeftMB,
    timeLeftSec,
    lastSeen: d.lastSeen || null
  };
}

// ---------- admin sessions ----------
// Login throttling is process-local; use a shared store if running multiple instances.
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;
function loginBlocked(key, now = Date.now()) {
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.startedAt >= LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { startedAt: now, count: 0 });
    return false;
  }
  return entry.count >= LOGIN_MAX_ATTEMPTS;
}
function recordLoginFailure(key, now = Date.now()) {
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.startedAt >= LOGIN_WINDOW_MS) loginAttempts.set(key, { startedAt: now, count: 1 });
  else entry.count += 1;
}
function clearLoginFailures(key) { loginAttempts.delete(key); }

const sessions = new Map();
function requireAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const exp = sessions.get(token);
  if (!exp || exp < Date.now()) {
    sessions.delete(token);
    return res.status(401).json({ error: 'Please log in again' });
  }
  next();
}

// ---------- health + pages ----------
app.get('/healthz', (req, res) => res.json({ ok: true, time: Date.now() }));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

// ---------- public API (main page) ----------
app.get('/api/network/:id', (req, res) => {
  const n = db.networks.find(x => x.id === req.params.id);
  if (!n) return res.status(404).json({ error: 'Network not registered' });
  res.json({ id: n.id, name: n.name, ssid: n.ssid });
});

app.post('/api/redeem', (req, res) => {
  const { networkId, code, mac: rawMac } = req.body || {};
  const net = db.networks.find(n => n.id === networkId);
  if (!net) return res.status(404).json({ error: 'This WiFi network is not registered' });
  const mac = normMac(rawMac);
  if (!mac) return res.status(400).json({ error: 'We could not read your device. Reconnect to the WiFi and try again.' });

  const key = String(code || '').trim().toUpperCase();
  const t = db.tokens.find(x => x.networkId === networkId && x.code === key);
  if (!t) return res.status(400).json({ error: 'Invalid token key' });

  const now = Date.now();
  const st = tokenStatus(t, now);
  if (st === 'revoked') return res.status(403).json({ error: 'This token has been cancelled' });
  if (st === 'expired') return res.status(403).json({ error: 'This token has expired' });
  if (t.deviceMac && t.deviceMac !== mac) return res.status(403).json({ error: 'This token is already in use on another device' });

  if (!t.activatedAt) {
    t.activatedAt = now;
    t.expiresAt = now + t.durationMinutes * 60 * 1000;
    t.deviceMac = mac;
  }

  let d = findDevice(networkId, mac);
  if (!d) {
    d = { id: uid(), networkId, mac, ip: req.ip, usedBytes: 0, lastTotal: 0, lastSeen: now, blocked: false, tokenCode: null };
    db.devices.push(d);
  }
  d.blocked = false;
  d.tokenCode = t.code;
  d.lastSeen = now;
  save();
  res.json({ ok: true, ...deviceView(d, now) });
});

app.get('/api/status', (req, res) => {
  const d = findDevice(String(req.query.networkId || ''), normMac(req.query.mac));
  if (!d) return res.json({ category: 'pending', timeLeftSec: 0, dataLeftMB: null });
  res.json(deviceView(d));
});

// ---------- admin API ----------
app.post('/api/admin/login', (req, res) => {
  const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
  if (loginBlocked(key)) return res.status(429).json({ error: 'Too many login attempts. Try again in 15 minutes.' });
  const { username, password } = req.body || {};
  if (username !== ADMIN_USER || password !== ADMIN_PASSWORD) {
    recordLoginFailure(key);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  clearLoginFailures(key);
  const token = uid(32);
  sessions.set(token, Date.now() + 4 * 60 * 60 * 1000);
  res.json({ token, expiresIn: 14400 });
});

app.post('/api/admin/logout', requireAdmin, (req, res) => {
  sessions.delete((req.headers.authorization || '').slice(7));
  res.json({ ok: true });
});

app.get('/api/admin/networks', requireAdmin, (req, res) => {
  const now = Date.now();
  res.json(db.networks.map(n => {
    const devs = db.devices.filter(d => d.networkId === n.id).map(d => deviceView(d, now));
    return {
      ...n,
      activeDevices: devs.filter(d => d.category === 'active').length,
      deviceCount: devs.length,
      tokenCount: db.tokens.filter(t => t.networkId === n.id).length
    };
  }));
});

app.post('/api/admin/networks', requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const ssid = String(req.body?.ssid || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Give your WiFi network a name' });
  const net = { id: uid(6), name, ssid, secret: uid(16), createdAt: Date.now() };
  db.networks.push(net);
  save();
  res.status(201).json(net);
});

app.delete('/api/admin/networks/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  if (!db.networks.some(n => n.id === id)) return res.status(404).json({ error: 'Network not found' });
  db.networks = db.networks.filter(n => n.id !== id);
  db.tokens = db.tokens.filter(t => t.networkId !== id);
  db.devices = db.devices.filter(d => d.networkId !== id);
  save();
  res.json({ ok: true });
});

app.get('/api/admin/networks/:id/tokens', requireAdmin, (req, res) => {
  const now = Date.now();
  res.json(db.tokens
    .filter(t => t.networkId === req.params.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(t => ({
      code: t.code,
      status: tokenStatus(t, now),
      durationMinutes: t.durationMinutes,
      dataMB: t.dataMB,
      usedMB: round(t.usedBytes / MB),
      deviceMac: t.deviceMac,
      activatedAt: t.activatedAt,
      expiresAt: t.expiresAt,
      createdAt: t.createdAt
    })));
});

app.post('/api/admin/networks/:id/tokens', requireAdmin, (req, res) => {
  const net = db.networks.find(n => n.id === req.params.id);
  if (!net) return res.status(404).json({ error: 'Network not found' });
  const minutes = Math.floor(Number(req.body?.durationMinutes));
  const dataMB = Math.max(0, Math.floor(Number(req.body?.dataMB) || 0));
  if (!(minutes >= 1 && minutes <= 525600)) return res.status(400).json({ error: 'Set a duration of at least 1 minute' });
  let code;
  do { code = makeCode(); } while (db.tokens.some(t => t.code === code));
  const t = {
    code, networkId: net.id, durationMinutes: minutes, dataMB,
    createdAt: Date.now(), activatedAt: null, expiresAt: null,
    deviceMac: null, usedBytes: 0, revoked: false
  };
  db.tokens.push(t);
  save();
  res.status(201).json(t);
});

app.delete('/api/admin/networks/:id/tokens/:code', requireAdmin, (req, res) => {
  const t = db.tokens.find(x => x.networkId === req.params.id && x.code === req.params.code);
  if (!t) return res.status(404).json({ error: 'Token not found' });
  t.revoked = true;
  save();
  res.json({ ok: true });
});

app.get('/api/admin/networks/:id/devices', requireAdmin, (req, res) => {
  const now = Date.now();
  const groups = { active: [], pending: [], expired: [], disconnected: [] };
  for (const d of db.devices.filter(x => x.networkId === req.params.id)) {
    const v = deviceView(d, now);
    groups[v.category].push(v);
  }
  res.json(groups);
});

app.post('/api/admin/networks/:id/devices/:mac/disconnect', requireAdmin, (req, res) => {
  const d = findDevice(req.params.id, normMac(req.params.mac));
  if (!d) return res.status(404).json({ error: 'Device not found' });
  d.blocked = true;
  const t = d.tokenCode ? db.tokens.find(x => x.code === d.tokenCode) : null;
  if (t) t.revoked = true;
  save();
  res.json({ ok: true });
});

// ---------- gateway API (router sync) ----------
app.post('/api/gateway/sync', (req, res) => {
  const secret = req.headers['x-network-secret'];
  const net = db.networks.find(n => n.secret === secret);
  if (!net) return res.status(401).json({ error: 'Invalid network secret' });

  const now = Date.now();
  for (const r of (req.body?.devices || [])) {
    const mac = normMac(r.mac);
    if (!mac) continue;
    let d = findDevice(net.id, mac);
    if (!d) {
      d = { id: uid(), networkId: net.id, mac, ip: '', usedBytes: 0, lastTotal: 0, lastSeen: now, blocked: false, tokenCode: null };
      db.devices.push(d);
    }
    d.ip = String(r.ip || d.ip || '');
    d.lastSeen = now;
    const total = Math.max(0, Number(r.bytesDown) || 0) + Math.max(0, Number(r.bytesUp) || 0);
    const delta = total >= d.lastTotal ? total - d.lastTotal : total; // counter reset on router reboot
    d.lastTotal = total;
    d.usedBytes += delta;
    const t = d.tokenCode ? db.tokens.find(x => x.code === d.tokenCode) : null;
    if (t && t.deviceMac === mac) t.usedBytes += delta;
  }
  save();

  const allowed = db.devices
    .filter(d => d.networkId === net.id && deviceView(d, now).category === 'active')
    .map(d => d.mac);
  res.json({ allowed, serverTime: now });
});


// ---------- admin analytics ----------
app.get('/api/admin/analytics', requireAdmin, (req, res) => {
  const now = Date.now();
  const tokenCounts = { total: db.tokens.length, unused: 0, active: 0, expired: 0, revoked: 0 };
  for (const t of db.tokens) tokenCounts[tokenStatus(t, now)] += 1;
  const activeDevices = db.devices.filter(d => deviceView(d, now).category === 'active').length;
  const usedBytes = db.devices.reduce((sum, d) => sum + Math.max(0, Number(d.usedBytes) || 0), 0);
  res.json({
    networks: db.networks.length,
    devices: db.devices.length,
    activeDevices,
    tokenCounts,
    totalDataUsedMB: round(usedBytes / MB),
    hotspots: db.hotspots.length,
    hotspotInventoryDevices: db.hotspots.reduce((sum, h) => sum + (h.devices || []).length, 0),
    packages: db.packages.length,
    recordedSales: db.sales.filter(s => s.status === 'recorded').length,
    salesTotals: db.sales.filter(s => s.status === 'recorded').reduce((out, s) => { out[s.currency] = round((out[s.currency] || 0) + s.amount); return out; }, {}),
    generatedAt: now
  });
});

// ---------- packages, voucher batches and sales ledger ----------
app.get('/api/admin/packages', requireAdmin, (req, res) => {
  res.json(db.packages.map(p => ({ ...p, salesCount: db.sales.filter(s => s.packageId === p.id && s.status === 'recorded').length })));
});

app.post('/api/admin/packages', requireAdmin, (req, res) => {
  const network = db.networks.find(n => n.id === req.body?.networkId);
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const durationMinutes = Math.floor(Number(req.body?.durationMinutes));
  const dataMB = Math.max(0, Math.floor(Number(req.body?.dataMB) || 0));
  const price = Number(req.body?.price);
  const currency = String(req.body?.currency || 'USD').trim().toUpperCase().slice(0, 8);
  if (!network) return res.status(400).json({ error: 'Choose a registered network' });
  if (!name || !(durationMinutes >= 1 && durationMinutes <= 525600) || !Number.isFinite(price) || price < 0 || price > 1000000) return res.status(400).json({ error: 'Enter a package name, valid duration and non-negative price' });
  const p = { id: uid(8), networkId: network.id, name, durationMinutes, dataMB, price: round(price), currency, active: true, createdAt: Date.now() };
  db.packages.push(p); save(); res.status(201).json(p);
});

app.patch('/api/admin/packages/:id', requireAdmin, (req, res) => {
  const p = db.packages.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'Package not found' });
  if (req.body?.active !== undefined) p.active = Boolean(req.body.active);
  if (req.body?.name !== undefined) p.name = String(req.body.name).trim().slice(0, 60);
  if (req.body?.price !== undefined) {
    const price = Number(req.body.price);
    if (!Number.isFinite(price) || price < 0 || price > 1000000) return res.status(400).json({ error: 'Invalid price' });
    p.price = round(price);
  }
  save(); res.json(p);
});

app.post('/api/admin/packages/:id/vouchers', requireAdmin, (req, res) => {
  const p = db.packages.find(x => x.id === req.params.id && x.active);
  if (!p) return res.status(404).json({ error: 'Active package not found' });
  const quantity = Math.floor(Number(req.body?.quantity));
  if (!(quantity >= 1 && quantity <= 100)) return res.status(400).json({ error: 'Generate between 1 and 100 vouchers per batch' });
  const vouchers = [];
  for (let i = 0; i < quantity; i++) {
    let code; do { code = makeCode(); } while (db.tokens.some(t => t.code === code));
    const t = { code, networkId: p.networkId, packageId: p.id, durationMinutes: p.durationMinutes, dataMB: p.dataMB, createdAt: Date.now(), activatedAt: null, expiresAt: null, deviceMac: null, usedBytes: 0, revoked: false };
    db.tokens.push(t); vouchers.push({ code, packageName: p.name });
  }
  save(); res.status(201).json({ vouchers, quantity });
});

// This records a sale entered by the operator; it does not collect or verify payment.
app.post('/api/admin/sales', requireAdmin, (req, res) => {
  const p = db.packages.find(x => x.id === req.body?.packageId);
  if (!p) return res.status(404).json({ error: 'Package not found' });
  const quantity = Math.floor(Number(req.body?.quantity));
  if (!(quantity >= 1 && quantity <= 100)) return res.status(400).json({ error: 'Quantity must be from 1 to 100' });
  const amount = round(p.price * quantity);
  const sale = { id: uid(8), packageId: p.id, packageName: p.name, quantity, amount, currency: p.currency, paymentMethod: String(req.body?.paymentMethod || 'manual').trim().slice(0, 30), paymentStatus: 'operator-recorded', status: 'recorded', createdAt: Date.now() };
  db.sales.push(sale); save(); res.status(201).json(sale);
});

app.get('/api/admin/sales', requireAdmin, (req, res) => {
  res.json({ sales: [...db.sales].sort((a,b) => b.createdAt-a.createdAt), totals: db.sales.filter(s => s.status === 'recorded').reduce((out,s) => { out[s.currency] = round((out[s.currency] || 0) + s.amount); return out; }, {}) });
});

// ---------- personal mobile hotspot management ----------
// This inventory/control plane records the owner's hotspot and manually observed
// clients. Android browser apps cannot toggle tethering or enforce blocks; a
// separately installed Android companion with OS-level permissions is required.
app.get('/api/admin/hotspots', requireAdmin, (req, res) => {
  res.json(db.hotspots.map(h => ({
    ...h,
    devices: (h.devices || []).map(d => ({ ...d }))
  })));
});

app.post('/api/admin/hotspots', requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const ssid = String(req.body?.ssid || '').trim().slice(0, 32);
  const model = String(req.body?.model || '').trim().slice(0, 80);
  const notes = String(req.body?.notes || '').trim().slice(0, 500);
  if (!name) return res.status(400).json({ error: 'Give your mobile hotspot a name' });
  const hotspot = { id: uid(8), name, ssid, model, notes, createdAt: Date.now(), devices: [] };
  db.hotspots.push(hotspot);
  save();
  res.status(201).json(hotspot);
});

app.patch('/api/admin/hotspots/:id', requireAdmin, (req, res) => {
  const h = db.hotspots.find(x => x.id === req.params.id);
  if (!h) return res.status(404).json({ error: 'Hotspot not found' });
  if (req.body?.name !== undefined) {
    const name = String(req.body.name).trim().slice(0, 60);
    if (!name) return res.status(400).json({ error: 'Hotspot name cannot be empty' });
    h.name = name;
  }
  if (req.body?.ssid !== undefined) h.ssid = String(req.body.ssid).trim().slice(0, 32);
  if (req.body?.model !== undefined) h.model = String(req.body.model).trim().slice(0, 80);
  if (req.body?.notes !== undefined) h.notes = String(req.body.notes).trim().slice(0, 500);
  save();
  res.json(h);
});

app.delete('/api/admin/hotspots/:id', requireAdmin, (req, res) => {
  const before = db.hotspots.length;
  db.hotspots = db.hotspots.filter(h => h.id !== req.params.id);
  if (db.hotspots.length === before) return res.status(404).json({ error: 'Hotspot not found' });
  save();
  res.json({ ok: true });
});

app.post('/api/admin/hotspots/:id/devices', requireAdmin, (req, res) => {
  const h = db.hotspots.find(x => x.id === req.params.id);
  if (!h) return res.status(404).json({ error: 'Hotspot not found' });
  const label = String(req.body?.label || '').trim().slice(0, 60);
  const mac = normMac(req.body?.mac);
  if (!label) return res.status(400).json({ error: 'Enter a device label' });
  if (mac && !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) return res.status(400).json({ error: 'Enter a valid MAC address' });
  if (mac && (h.devices || []).some(d => d.mac === mac)) return res.status(409).json({ error: 'That device is already registered' });
  h.devices = Array.isArray(h.devices) ? h.devices : [];
  const device = { id: uid(8), label, mac, status: 'allowed', dataLimitMB: Math.max(0, Math.floor(Number(req.body?.dataLimitMB) || 0)), createdAt: Date.now() };
  h.devices.push(device);
  save();
  res.status(201).json(device);
});

app.patch('/api/admin/hotspots/:id/devices/:deviceId', requireAdmin, (req, res) => {
  const h = db.hotspots.find(x => x.id === req.params.id);
  const d = h && (h.devices || []).find(x => x.id === req.params.deviceId);
  if (!d) return res.status(404).json({ error: 'Device not found' });
  if (req.body?.status !== undefined) {
    if (!['allowed', 'blocked'].includes(req.body.status)) return res.status(400).json({ error: 'Status must be allowed or blocked' });
    d.status = req.body.status;
  }
  if (req.body?.label !== undefined) d.label = String(req.body.label).trim().slice(0, 60);
  if (req.body?.dataLimitMB !== undefined) d.dataLimitMB = Math.max(0, Math.floor(Number(req.body.dataLimitMB) || 0));
  save();
  res.json(d);
});

app.delete('/api/admin/hotspots/:id/devices/:deviceId', requireAdmin, (req, res) => {
  const h = db.hotspots.find(x => x.id === req.params.id);
  if (!h) return res.status(404).json({ error: 'Hotspot not found' });
  const before = (h.devices || []).length;
  h.devices = (h.devices || []).filter(d => d.id !== req.params.deviceId);
  if (h.devices.length === before) return res.status(404).json({ error: 'Device not found' });
  save();
  res.json({ ok: true });
});

// ---------- start ----------
initStorage()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`42 tech WiFi portal running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('[42 tech] Failed to start:', err);
    process.exit(1);
  });

// Finish pending writes before shutting down (Render sends SIGTERM on redeploy)
process.on('SIGTERM', async () => {
  await writeChain;
  process.exit(0);
});
