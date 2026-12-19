// HomeDeck hub: collector'lari calistirir, SSE ile istemcilere yayar, statik arayuzu sunar.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectors } from './collectors/index.js';
import { createLayoutStore } from './layout-store.js';
import { createPinGuard } from './pin-guard.js';
import { createApprovalStore } from './approvals.js';
import { createAchievements } from './achievements.js';
import { createHistoryStore, METRICS, RANGES } from './history.js';
import { createNetGuard } from './netguard.js';
import { createSessionStore } from './sessions.js';
import { createQuotaStore } from './quotas.js';
import { createPushStore } from './push.js';
import { createMediaStore, isAction } from './media.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const LAYOUT = process.env.LAYOUT_FILE || path.join(ROOT, 'config', 'layout.json');
const PORT = Number(process.env.PORT || 8787);

// Gece kısma: DIM="23:00-07:00" (varsayılan), DIM=off kapatır; DIM_LEVEL=0.35 (0.1-1 parlaklık)
function parseDim(spec, level) {
  const s = String(spec == null ? '23:00-07:00' : spec).trim().toLowerCase();
  if (!s || s === 'off' || s === '0' || s === 'false') return null;
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const hm = (h, mi) => String(Math.min(23, +h)).padStart(2, '0') + ':' + String(Math.min(59, +mi)).padStart(2, '0');
  const lv = Number(level);
  return { from: hm(m[1], m[2]), to: hm(m[3], m[4]), level: Math.min(1, Math.max(0.1, Number.isFinite(lv) && level !== '' && level != null ? lv : 0.35)) };
}
const uiConfig = { dim: parseDim(process.env.DIM, process.env.DIM_LEVEL), pagebar: process.env.PAGEBAR === 'dots' ? 'dots' : 'names', theme: ['default', 'lcars', 'oled', 'terminal', 'sunset'].includes(process.env.THEME) ? process.env.THEME : 'default' };
const TOKEN = process.env.ACCESS_TOKEN || ''; // bos ise auth yok (sadece LAN/Tailscale'de kullan)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// state[name] = { data, ts, stale, simulated, error }
const state = {};
const clients = new Set();

function send(res, event, payload) {
  res.write('event: ' + event + '\ndata: ' + JSON.stringify(payload) + '\n\n');
}
function broadcast(event, payload) {
  for (const res of clients) send(res, event, payload);
}

// ---------- Ag korumasi ----------
// ALLOWED_CIDRS: virgulle ayrilmis aralik listesi. Varsayilan: ozel ag araliklari (10/8, 172.16/12, 192.168/16) + localhost.
// Baska ag eklemek icin ornek: "192.168.0.0/16,127.0.0.0/8,::1/128,100.64.0.0/10" (Tailscale)
// Iki ayri yon, iki ayri liste:
//  - VIEWER_CIDRS: hub'in VERI CIKARDIGI cihazlar (arayuz, API, canli akis, duzen, PIN). Ekran cihazinin sabit IP'si (/32) buraya.
//  - INGEST_CIDRS: hub'a VERI GONDEREN agent'lar (bilgisayarlar, sunucu). Ayrica token ile korunur.
// Ikisi de verilmezse ALLOWED_CIDRS, o da yoksa varsayilan kullanilir.
const viewerGuard = createNetGuard(process.env.VIEWER_CIDRS || process.env.ALLOWED_CIDRS);
const ingestGuard = createNetGuard(process.env.INGEST_CIDRS || process.env.ALLOWED_CIDRS);
const BIND_HOST = process.env.BIND_HOST || '0.0.0.0'; // istersen sadece LAN IP'ne bagla (ornek: 192.168.x.y)

// ---------- Ekran duzeni (duzenleme modu bunu yazar) ----------
// Duzenleme PIN'i: EDIT_PIN (varsayilan yok: ayarlanmazsa duzenleme kapali). Sadece LAN/Tailscale'de kullan; PIN zayif bir korumadir.
const pinGuard = createPinGuard(process.env.EDIT_PIN || '');
const layoutStore = createLayoutStore({
  defaultFile: LAYOUT,
  dataDir: process.env.DATA_DIR || path.join(ROOT, 'data'),
  pinGuard,
  broadcast,
});

// ---------- Ölçüm geçmişi (CPU / RAM / disk / sıcaklık / ağ: 24 saat dakikalık, 7 gün 10 dakikalık) ----------
const history = createHistoryStore({ file: path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'history.json') });
setInterval(() => history.save(), 2 * 60 * 1000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { history.save(); process.exit(0); });
const pct = (used, total) => (total > 0 ? (used / total) * 100 : null);
function recordHub(d) {
  if (!d) return;
  history.add('hub', 'cpu', d.cpu);
  history.add('hub', 'ram', d.mem ? pct(d.mem.used, d.mem.total) : null);
  history.add('hub', 'disk', d.disk ? pct(d.disk.used, d.disk.total) : null);
  history.add('hub', 'temp', d.temp);
  history.add('hub', 'rx', d.rx);
  history.add('hub', 'tx', d.tx);
}
function recordMachine(id, h) {
  history.add(id, 'cpu', h.cpu);
  history.add(id, 'ram', pct(h.mem.used, h.mem.total));
  const fixed = h.disks.filter((d) => !d.usb && d.total > 0);
  if (fixed.length) history.add(id, 'disk', Math.max(...fixed.map((d) => pct(d.used, d.total))));
  history.add(id, 'temp', h.temp);
  history.add(id, 'rx', h.rx);
  history.add(id, 'tx', h.tx);
}

// ---------- Makineler (agent'lardan gelen veri) ----------
// AGENT_TOKENS="laptop:token1,desktop:token2,server:token3"  (token -> makine kimligi)
const AGENT_TOKENS = new Map();
for (const pair of (process.env.AGENT_TOKENS || '').split(',')) {
  const i = pair.indexOf(':');
  if (i > 0) AGENT_TOKENS.set(pair.slice(i + 1).trim(), pair.slice(0, i).trim());
}
const OPEN_INGEST = AGENT_TOKENS.size === 0;
if (OPEN_INGEST) console.warn('UYARI: AGENT_TOKENS bos, agent verisi dogrulamasiz kabul ediliyor (sadece gelistirme icin).');
const OFFLINE_MS = 20000;
const HIST = 90;
const machines = { hosts: {} };
for (const host of AGENT_TOKENS.values()) machines.hosts[host] = { id: host, label: host, online: false, seen: 0 };

function pushHist(arr, v) {
  arr.push(v === null || v === undefined ? 0 : +Number(v).toFixed(2));
  if (arr.length > HIST) arr.shift();
}
function publishMachines() {
  state.machines = { data: machines, ts: Date.now(), stale: false, simulated: false, error: null };
  broadcast('update', { name: 'machines', entry: state.machines });
}
function ingest(hostId, b) {
  const id = String(hostId).slice(0, 40);
  const h = machines.hosts[id] || (machines.hosts[id] = { id: id });
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
  h.label = String(b.label || id).slice(0, 40);
  h.os = String(b.os || '').slice(0, 20);
  h.cores = num(b.cores);
  h.cpu = num(b.cpu);
  h.corePct = Array.isArray(b.corePct) ? b.corePct.slice(0, 64).map((v) => Math.max(0, Math.min(100, num(v)))) : null;
  h.mem = { total: num(b.mem && b.mem.total), used: num(b.mem && b.mem.used) };
  h.disks = (Array.isArray(b.disks) ? b.disks : []).slice(0, 16).map((d) => ({
    name: String(d.name || '?').slice(0, 40), total: num(d.total), used: num(d.used), usb: d.usb === true,
  }));
  // Ek metrikler (agent'in extra-metrics.mjs'i): her alan ayri ayri doğrulanir, bozuk/eksik olan atlanir
  const ex = b.extra && typeof b.extra === 'object' ? b.extra : {};
  const opt = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  h.gpus = (Array.isArray(ex.gpus) ? ex.gpus : []).slice(0, 4).map((g) => ({
    name: String((g && g.name) || 'GPU').slice(0, 40),
    util: opt(g && g.util) === null ? null : Math.max(0, Math.min(100, g.util)),
    memUsed: opt(g && g.memUsed), memTotal: opt(g && g.memTotal), temp: opt(g && g.temp), power: opt(g && g.power),
  }));
  const bt = ex.battery;
  h.battery = bt && typeof bt === 'object' && opt(bt.pct) !== null
    ? { pct: Math.max(0, Math.min(100, bt.pct)), charging: bt.charging === true, plugged: bt.plugged === true } : null;
  h.procs = (Array.isArray(ex.procs) ? ex.procs : []).slice(0, 8)
    .map((p) => ({ name: String((p && p.name) || '?').slice(0, 30), mem: num(p && p.mem) }))
    .filter((p) => p.mem > 0);
  h.rx = num(b.rx);
  h.tx = num(b.tx);
  h.uptime = num(b.uptime);
  h.temp = typeof b.temp === 'number' ? b.temp : null;
  h.seen = Date.now();
  h.online = true;
  h.hist = h.hist || { cpu: [], rx: [], tx: [] };
  pushHist(h.hist.cpu, h.cpu);
  pushHist(h.hist.rx, h.rx);
  pushHist(h.hist.tx, h.tx);
  recordMachine(id, h);
  if (achievements.note('host', id)) publishAchievements();
  publishMachines();
}
setInterval(() => {
  let changed = false;
  for (const h of Object.values(machines.hosts)) {
    if (h.online && Date.now() - h.seen > OFFLINE_MS) { h.online = false; changed = true; }
  }
  if (changed) publishMachines();
}, 5000);

// ---------- Calan sarki (agent -> hub) ve ekrandan komut (POST /api/media/command) ----------
const mediaStore = createMediaStore();
function publishMedia() {
  state.media = { data: { players: mediaStore.list() }, ts: Date.now(), stale: false, simulated: false, error: null };
  broadcast('update', { name: 'media', entry: state.media });
}
setInterval(() => { if (mediaStore.sweep()) publishMedia(); }, 5000);
let cmdWindow = { t: 0, n: 0 };
function handleMediaCommand(req, res) {
  const now = Date.now();
  if (now - cmdWindow.t > 1000) cmdWindow = { t: now, n: 0 };
  if (++cmdWindow.n > 8) { res.writeHead(429).end('cok hizli'); return; }
  let chunks = '';
  req.on('data', (c) => { chunks += c; if (chunks.length > 1024) req.destroy(); });
  req.on('end', () => {
    let b;
    try { b = JSON.parse(chunks); } catch (e) { res.writeHead(400).end('bad json'); return; }
    if (!b || !isAction(b.action)) { res.writeHead(422).end('gecersiz komut'); return; }
    const host = typeof b.host === 'string' && b.host ? b.host : mediaStore.firstHost();
    if (!host || !mediaStore.command(host, b.action)) { res.writeHead(404).end('calan bir sey yok'); return; }
    res.writeHead(202, { 'Content-Type': 'application/json' }).end('{"ok":true}');
  });
}

function handleIngest(req, res) {
  const header = req.headers['authorization'] || '';
  const tok = header.startsWith('Bearer ') ? header.slice(7) : '';
  let chunks = '';
  req.on('data', (c) => {
    chunks += c;
    if (chunks.length > 65536) req.destroy();
  });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(chunks); } catch (e) { res.writeHead(400).end('bad json'); return; }
    let hostId;
    if (OPEN_INGEST) hostId = body.host;
    else hostId = AGENT_TOKENS.get(tok); // kimlik token'dan gelir, govdeden degil
    if (!hostId) { res.writeHead(401).end('Unauthorized'); return; }
    ingest(hostId, body);
    if (mediaStore.update(hostId, body.label || hostId, body.media)) publishMedia();
    const cmds = mediaStore.takeCommands(hostId);
    if (cmds.length) res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ commands: cmds }));
    else res.writeHead(204).end();
  });
}

// ---------- Rozetler (gerçek kullanımdan sayaçlar) ----------
const achievements = createAchievements({ file: path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'achievements.json') });
function publishAchievements() {
  state.achievements = { data: { badges: achievements.view() }, ts: Date.now(), stale: false, simulated: false, error: null };
  broadcast('update', { name: 'achievements', entry: state.achievements });
}
setInterval(() => { if (achievements.note('day')) publishAchievements(); achievements.save(); }, 60 * 1000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => achievements.save());
achievements.note('day');
achievements.save();

// ---------- AI oturumlari (Claude Code kancalari -> POST /api/session) ----------
const sessionStore = createSessionStore();
function publishSessions() {
  state.sessions = { data: { sessions: sessionStore.list(), live: true }, ts: Date.now(), stale: false, simulated: false, error: null };
  broadcast('update', { name: 'sessions', entry: state.sessions });
}
setInterval(() => { if (sessionStore.sweep()) publishSessions(); }, 30000);

function handleSession(req, res) {
  const header = req.headers['authorization'] || '';
  const tok = header.startsWith('Bearer ') ? header.slice(7) : '';
  let chunks = '';
  req.on('data', (c) => {
    chunks += c;
    if (chunks.length > 16384) req.destroy();
  });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(chunks); } catch (e) { res.writeHead(400).end('bad json'); return; }
    const hostId = OPEN_INGEST ? body.host : AGENT_TOKENS.get(tok); // kimlik token'dan gelir
    if (!hostId) { res.writeHead(401).end('Unauthorized'); return; }
    if (sessionStore.update(String(hostId).slice(0, 40), body)) {
      publishSessions();
      let ch = body.session_id && body.state !== 'ended' ? achievements.note('session', String(hostId).slice(0, 40) + ':' + String(body.session_id).slice(0, 80)) : false;
      if (typeof body.ctx === 'number') ch = achievements.note('ctx', body.ctx) || ch;
      if (ch) publishAchievements();
    }
    res.writeHead(204).end();
  });
}

// ---------- Claude izin onayları (PermissionRequest kancası -> hub -> iPad) ----------
// Etkin olması için: PIN tanımlı (EDIT_PIN) ve agent token'ları tanımlı (AGENT_TOKENS) olmalı; APPROVALS=off kapatır.
// "İzin ver" PIN ister, "Reddet" istemez (reddetmek güvenli yön). Belirsiz her durumda kanca karar yazmaz,
// Claude Code normal onay penceresine döner.
const approvalStore = createApprovalStore();
const approvalsEnabled = () => pinGuard.enabled && !OPEN_INGEST && process.env.APPROVALS !== 'off';
function publishApprovals() {
  state.approvals = { data: { enabled: approvalsEnabled(), pending: approvalStore.list() }, ts: Date.now(), stale: false, simulated: false, error: null };
  broadcast('update', { name: 'approvals', entry: state.approvals });
}
setInterval(() => { if (approvalStore.sweep()) publishApprovals(); }, 2000);

function readJsonBody(req, res, limit, cb) {
  let chunks = '';
  req.on('data', (c) => { chunks += c; if (chunks.length > limit) req.destroy(); });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(chunks || '{}'); } catch (e) { res.writeHead(400).end('bad json'); return; }
    cb(body);
  });
}
const bearerHost = (req) => {
  const h = req.headers['authorization'] || '';
  return h.startsWith('Bearer ') ? AGENT_TOKENS.get(h.slice(7)) : undefined;
};

// Kanca tarafı (agent token'ı): POST /api/approval, GET|DELETE /api/approval/<id>
function handleApprovalHook(req, res, url) {
  const hostId = bearerHost(req);
  if (!hostId) { res.writeHead(401).end('Unauthorized'); return; }
  if (!approvalsEnabled()) { res.writeHead(403).end('approvals disabled'); return; }
  const m = /^\/api\/approval\/([0-9a-f]{24})$/.exec(url.pathname);
  if (url.pathname === '/api/approval' && req.method === 'POST') {
    readJsonBody(req, res, 8192, (b) => {
      const id = approvalStore.create(String(hostId), b);
      if (!id) { res.writeHead(429).end('busy'); return; }
      publishApprovals();
      res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id }));
    });
    return;
  }
  if (m && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(approvalStore.status(m[1], String(hostId))));
    return;
  }
  if (m && req.method === 'DELETE') {
    if (approvalStore.cancel(m[1], String(hostId))) publishApprovals();
    res.writeHead(204).end();
    return;
  }
  res.writeHead(404).end('not found');
}

// Ekran tarafı: POST /api/approval/<id>/decide { decision: 'allow' | 'deny' } ("allow" için x-edit-pin gerekir)
function handleApprovalDecide(req, res, id) {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  if (!approvalsEnabled()) { res.writeHead(403).end('approvals disabled'); return; }
  readJsonBody(req, res, 1024, (b) => {
    const decision = b && b.decision;
    if (!['allow', 'deny', 'answer', 'skip'].includes(decision)) { res.writeHead(400).end('bad decision'); return; }
    if (decision === 'allow' || decision === 'answer') { // izin vermek ve soruya cevap vermek PIN ister; reddetmek / terminale bırakmak istemez
      const r = pinGuard.check(req.headers['x-edit-pin']);
      if (r === 'locked') { res.writeHead(429).end('cok fazla deneme'); return; }
      if (r !== 'ok') { res.writeHead(403).end('yanlis pin'); return; }
    }
    const done = approvalStore.decide(id, decision, b.answers);
    if (!done) { res.writeHead(409).end('gone'); return; }
    if (done.status === 'allow' || done.status === 'deny' || done.status === 'answered') { achievements.note(done.status === 'allow' ? 'allowed' : done.status === 'deny' ? 'denied' : 'answered'); publishAchievements(); }
    console.log('onay: ' + done.host + ' / ' + done.tool + ' -> ' + decision + ' (' + req.socket.remoteAddress + ')');
    publishApprovals();
    res.writeHead(204).end();
  });
}

// ---------- AI kotalari (agent'lar yuzdeleri POST /api/quota ile yollar; token'lar makineden cikmaz) ----------
const quotaStore = createQuotaStore(path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'quotas.json'));
function publishQuotas() {
  state.quotas = { data: { providers: quotaStore.list() }, ts: Date.now(), stale: false, simulated: false, error: null };
  broadcast('update', { name: 'quotas', entry: state.quotas });
}
setInterval(() => { if (quotaStore.sweep()) publishQuotas(); }, 3600000);

function handleQuota(req, res) {
  const header = req.headers['authorization'] || '';
  const tok = header.startsWith('Bearer ') ? header.slice(7) : '';
  let chunks = '';
  req.on('data', (c) => {
    chunks += c;
    if (chunks.length > 32768) req.destroy();
  });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(chunks); } catch (e) { res.writeHead(400).end('bad json'); return; }
    const hostId = OPEN_INGEST ? body.host : AGENT_TOKENS.get(tok); // kimlik token'dan gelir
    if (!hostId) { res.writeHead(401).end('Unauthorized'); return; }
    if (quotaStore.update(String(hostId).slice(0, 40), body)) publishQuotas();
    res.writeHead(204).end();
  });
}

// ---------- Webhook: disaridan deger/bildirim (POST /api/push) ----------
// Yetki: AGENT_TOKENS'taki herhangi bir token ya da PUSH_TOKEN (Bearer). Ornek:
//   curl -X POST http://HUB:8787/api/push -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
//        -d '{"id":"yedek","label":"Yedek","value":98,"unit":"%","level":"ok","title":"Yedek bitti","text":"12 GB"}'
const PUSH_TOKEN = process.env.PUSH_TOKEN || '';
const pushStore = createPushStore(path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'push.json'));
function publishPush() {
  state.push = { data: pushStore.list(), ts: Date.now(), stale: false, simulated: false, error: null };
  broadcast('update', { name: 'push', entry: state.push });
}
setInterval(() => { if (pushStore.sweep()) publishPush(); }, 30000);

function handlePush(req, res) {
  const header = req.headers['authorization'] || '';
  const tok = header.startsWith('Bearer ') ? header.slice(7) : '';
  const ok = !!tok && ((PUSH_TOKEN && tok === PUSH_TOKEN) || AGENT_TOKENS.has(tok));
  if (!ok && !OPEN_INGEST) { res.writeHead(401).end('Unauthorized'); return; }
  let chunks = '';
  req.on('data', (c) => {
    chunks += c;
    if (chunks.length > 8192) req.destroy();
  });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(chunks); } catch (e) { res.writeHead(400).end('bad json'); return; }
    if (!pushStore.update(body)) { res.writeHead(422).end('gecersiz govde: value (+id/label) ya da title/text gerekli'); return; }
    publishPush();
    res.writeHead(204).end();
  });
}

async function runCollector(c) {
  try {
    const out = await c.run(state[c.name] && state[c.name].data);
    state[c.name] = {
      data: out.data,
      ts: Date.now(),
      stale: false,
      simulated: !!out.simulated,
      error: null,
    };
    if (c.name === 'system') recordHub(out.data);
  } catch (err) {
    const prev = state[c.name] || {};
    state[c.name] = {
      data: prev.data || null,
      ts: prev.ts || 0,
      stale: true,
      simulated: !!prev.simulated,
      error: String(err && err.message ? err.message : err),
    };
    console.warn('[' + c.name + '] hata:', state[c.name].error);
  }
  broadcast('update', { name: c.name, entry: state[c.name] });
}

publishMachines();
if (process.env.DEMO_SESSIONS !== '1') publishSessions(); // demo kapaliysa gercek (bos) liste ile basla
if (process.env.DEMO_QUOTAS !== '1') publishQuotas();     // kota: ayni sekilde
publishPush();
publishMedia();
publishApprovals();
publishAchievements();

for (const c of collectors) {
  const loop = async () => {
    await runCollector(c);
    setTimeout(loop, c.interval);
  };
  loop();
}

function authorized(req, url) {
  if (!TOKEN) return true;
  const header = req.headers['authorization'] || '';
  if (header === 'Bearer ' + TOKEN) return true;
  return url.searchParams.get('token') === TOKEN;
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
}


// ---------- Agent guncelleme dosyalari (Windows'taki GUNCELLE.bat bunlari ceker) ----------
// Yalniz AGENT_TOKENS'taki token'la ve ingest agindan (ingestGuard) erisilir; yalniz asagidaki beyaz listedeki dosyalar sunulur.
const AGENT_DIR = process.env.AGENT_DIR || path.join(ROOT, 'agent');
const AGENT_FILES = ['agent.js', 'quota-readers.mjs', 'claude-usage.mjs', 'extra-metrics.mjs', 'media-mac.mjs', 'update-windows.ps1', 'GUNCELLE.bat'];
function handleAgentFiles(req, res, url) {
  const header = req.headers['authorization'] || '';
  const tok = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (OPEN_INGEST || !AGENT_TOKENS.has(tok)) { res.writeHead(401).end('Unauthorized'); return; }
  const send = (code, type, body) => res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
  try {
    if (url.pathname === '/api/agent/manifest') {
      const files = {};
      for (const n of AGENT_FILES) {
        try { const b = fs.readFileSync(path.join(AGENT_DIR, n)); files[n] = { sha256: crypto.createHash('sha256').update(b).digest('hex'), size: b.length }; } catch (e) { /* dosya yok: listeye girmez */ }
      }
      send(200, 'application/json', JSON.stringify({ files }));
      return;
    }
    const name = decodeURIComponent(url.pathname.slice('/api/agent/file/'.length));
    if (!AGENT_FILES.includes(name)) { send(404, 'text/plain', 'not found'); return; }
    send(200, 'application/octet-stream', fs.readFileSync(path.join(AGENT_DIR, name)));
  } catch (e) { send(404, 'text/plain', 'not found'); }
}

const server = http.createServer((req, res) => {
  // Ag korumasi: ev agi disindan gelen HER istegi (arayuz, API, SSE, agent) reddet.
  const reqPath = String(req.url || '').split('?')[0];
  const isAgentFile = req.method === 'GET' && (reqPath === '/api/agent/manifest' || reqPath.startsWith('/api/agent/file/'));
  const isApprovalHook = reqPath === '/api/approval' || /^\/api\/approval\/[0-9a-f]{24}$/.test(reqPath);
  const isIngest = isAgentFile || isApprovalHook || (req.method === 'POST' && (reqPath === '/api/ingest' || reqPath === '/api/session' || reqPath === '/api/quota' || reqPath === '/api/push'));
  const guard = isIngest ? ingestGuard : viewerGuard;
  if (!guard.allowed(req.socket.remoteAddress)) {
    guard.logBlocked(req.socket.remoteAddress, isIngest ? 'agent' : 'goruntuleme');
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden: yalnizca ev agindan erisilebilir');
    return;
  }
  const url = new URL(req.url, 'http://localhost');

  if (isAgentFile) {
    handleAgentFiles(req, res, url); // kendi token'ini kullanir (AGENT_TOKENS)
    return;
  }

  if (isApprovalHook) {
    handleApprovalHook(req, res, url); // kendi token'ini kullanir (AGENT_TOKENS)
    return;
  }
  if (url.pathname === '/api/push' && req.method === 'POST') {
    handlePush(req, res); // kendi token'ini kullanir (AGENT_TOKENS ya da PUSH_TOKEN)
    return;
  }
  if (url.pathname === '/api/quota' && req.method === 'POST') {
    handleQuota(req, res); // kendi token'ini kullanir (AGENT_TOKENS)
    return;
  }
  if (url.pathname === '/api/session' && req.method === 'POST') {
    handleSession(req, res); // kendi token'ini kullanir (AGENT_TOKENS)
    return;
  }
  if (url.pathname === '/api/ingest' && req.method === 'POST') {
    handleIngest(req, res); // kendi token'ini kullanir (AGENT_TOKENS)
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (!authorized(req, url)) {
      res.writeHead(401).end('Unauthorized');
      return;
    }
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, uptime: process.uptime(), clients: clients.size }));
      return;
    }
    if (url.pathname === '/api/ui') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Object.assign({}, uiConfig, { approvals: approvalsEnabled() })));
      return;
    }
    if (url.pathname === '/api/history' && req.method === 'GET') {
      // ?host=hub&metrics=cpu,ram&range=24h   (host verilmezse: kayıtlı makineler + metrikleri)
      const host = url.searchParams.get('host');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      if (!host) { res.end(JSON.stringify({ hosts: history.hosts(), ranges: Object.keys(RANGES) })); return; }
      const range = RANGES[url.searchParams.get('range')] ? url.searchParams.get('range') : '24h';
      const metrics = String(url.searchParams.get('metrics') || '').split(',').filter((m) => METRICS.includes(m)).slice(0, 2);
      const out = { host: host.slice(0, 40), range, series: {} };
      for (const m of metrics) {
        const q = history.query(out.host, m, range);
        if (q) { out.series[m] = { vals: q.vals, min: q.min, max: q.max, avg: q.avg, last: q.last }; out.step = q.step; out.end = q.end; }
      }
      res.end(JSON.stringify(out));
      return;
    }
    const dm = /^\/api\/approval\/([0-9a-f]{24})\/decide$/.exec(url.pathname);
    if (dm) {
      handleApprovalDecide(req, res, dm[1]);
      return;
    }
    if (url.pathname === '/api/media/command' && req.method === 'POST') {
      handleMediaCommand(req, res);
      return;
    }
    if (url.pathname === '/api/layout' || url.pathname === '/api/edit/verify') {
      layoutStore.handle(req, res, url);
      return;
    }
    if (url.pathname === '/api/snapshot') {
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(state));
      return;
    }
    if (url.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      send(res, 'snapshot', state);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    res.writeHead(404).end('Not found');
    return;
  }

  serveStatic(req, res, url);
});

setInterval(() => {
  for (const res of clients) res.write(': ping\n\n');
}, 15000);

server.listen(PORT, BIND_HOST, () => {
  console.log('HomeDeck hazir: http://' + (BIND_HOST === '0.0.0.0' ? 'localhost' : BIND_HOST) + ':' + PORT +
    '\n  veri cikisi (arayuz/API) izinli: ' + (process.env.VIEWER_CIDRS || process.env.ALLOWED_CIDRS || 'varsayilan ozel ag araliklari + localhost') +
    '\n  agent girisi izinli:           ' + (process.env.INGEST_CIDRS || process.env.ALLOWED_CIDRS || 'varsayilan ozel ag araliklari + localhost'));
});
