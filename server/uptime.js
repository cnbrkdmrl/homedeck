// Servis ayakta kalma kaydı: 10 dakikalık kovalarda "kaç ölçüm / kaçı ayakta", son 7 gün. Yalnızca sayılar tutulur.
// Ayrıca her servisin mevcut durumunun (ayakta / kapalı) ne zamandan beri sürdüğü. DATA_DIR/uptime.json'a kaydedilir.
import fs from 'node:fs';
import path from 'node:path';

const STEP = 600000;
const KEEP = 1008;      // 7 gün
const MAX_SERIES = 16;

export function createUptime({ file = '', now = Date.now } = {}) {
  const series = new Map(); // ad -> { b: Map(idx -> [ayakta, toplam]), state: 'up'|'down', since: ms }
  let dirty = false;

  function load() {
    if (!file) return;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!j || j.v !== 1 || typeof j.series !== 'object') return;
      for (const [name, s] of Object.entries(j.series).slice(0, MAX_SERIES)) {
        const b = new Map();
        for (const [k, v] of Object.entries(s.b || {})) {
          if (Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1])) b.set(Number(k), [v[0], v[1]]);
        }
        series.set(name.slice(0, 24), { b, state: s.state === 'down' ? 'down' : 'up', since: Number.isFinite(s.since) ? s.since : now() });
      }
    } catch (e) { /* ilk çalışma */ }
  }

  function add(name, up) {
    let s = series.get(name);
    if (!s) {
      if (series.size >= MAX_SERIES) return;
      s = { b: new Map(), state: up ? 'up' : 'down', since: now() };
      series.set(name, s);
    }
    const idx = Math.floor(now() / STEP), cur = s.b.get(idx) || [0, 0];
    cur[0] += up ? 1 : 0; cur[1] += 1;
    s.b.set(idx, cur);
    const min = idx - KEEP + 1;
    if (s.b.size > KEEP + 8) for (const k of s.b.keys()) if (k < min) s.b.delete(k);
    const st = up ? 'up' : 'down';
    if (s.state !== st) { s.state = st; s.since = now(); }
    dirty = true;
  }

  // son `hours` saatteki ayakta oranı (%), ölçüm yoksa null
  function pct(name, hours) {
    const s = series.get(name);
    if (!s) return null;
    const from = Math.floor(now() / STEP) - Math.round(hours * 3600000 / STEP) + 1;
    let up = 0, tot = 0;
    for (const [k, v] of s.b) if (k >= from) { up += v[0]; tot += v[1]; }
    return tot ? Math.round(up / tot * 1000) / 10 : null;
  }

  function summary(name) {
    const s = series.get(name);
    if (!s) return { uptime24: null, uptime7: null, state: null, since: null };
    return { uptime24: pct(name, 24), uptime7: pct(name, 168), state: s.state, since: s.since };
  }

  function save() {
    if (!file || !dirty) return false;
    const body = { v: 1, series: {} };
    for (const [name, s] of series) body.series[name] = { state: s.state, since: s.since, b: Object.fromEntries(s.b) };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(body));
      fs.renameSync(file + '.tmp', file);
      dirty = false;
      return true;
    } catch (e) { return false; }
  }

  load();
  return { add, summary, save };
}
