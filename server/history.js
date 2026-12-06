// Uzun süreli ölçüm geçmişi (CPU, RAM, disk, sıcaklık, ağ): makine ve metrik başına iki katmanlı zaman kovaları.
//   - 1 dk'lık kovalar, son 24 saat (1440 nokta)
//   - 10 dk'lık kovalar, son 7 gün (1008 nokta)
// Her kova ortalamadır. Bellekte tutulur, DATA_DIR/history.json'a kaydedilir (yeniden başlatmada kaybolmaz).
// Veri yoksa (makine kapalıydı) o kova null olur, grafik orada kopar.
import fs from 'node:fs';
import path from 'node:path';

export const METRICS = ['cpu', 'ram', 'disk', 'temp', 'rx', 'tx'];
const TIERS = [{ step: 60000, len: 1440 }, { step: 600000, len: 1008 }];
// aralık -> katman, istenen kova sayısı, birleştirme (gruplama) katsayısı
export const RANGES = {
  '1h': { tier: 0, count: 60, group: 1 },
  '6h': { tier: 0, count: 360, group: 2 },
  '24h': { tier: 0, count: 1440, group: 6 },
  '7d': { tier: 1, count: 1008, group: 4 },
};
const MAX_SERIES = 200; // bozuk/kötü niyetli kimliklerle sınırsız büyümesin

const round = (v) => Math.round(v * 100) / 100;

export function createHistoryStore({ file = '', now = Date.now } = {}) {
  const series = new Map(); // "host:metric" -> [Map(idx -> [toplam, adet]), Map(...)]
  let dirty = false;

  function prune(maps, t) {
    for (let k = 0; k < TIERS.length; k++) {
      const min = Math.floor(t / TIERS[k].step) - TIERS[k].len + 1;
      if (maps[k].size > TIERS[k].len + 8) for (const idx of maps[k].keys()) if (idx < min) maps[k].delete(idx);
    }
  }

  function add(host, metric, value, t = now()) {
    if (typeof value !== 'number' || !Number.isFinite(value) || !METRICS.includes(metric)) return;
    const key = host + ':' + metric;
    let maps = series.get(key);
    if (!maps) {
      if (series.size >= MAX_SERIES) return;
      maps = TIERS.map(() => new Map());
      series.set(key, maps);
    }
    for (let k = 0; k < TIERS.length; k++) {
      const idx = Math.floor(t / TIERS[k].step);
      const cur = maps[k].get(idx);
      if (cur) { cur[0] += value; cur[1] += 1; } else maps[k].set(idx, [value, 1]);
    }
    prune(maps, t);
    dirty = true;
  }

  // Dönüş: { step (ms, birleşmiş kova), end (son kovanın bitiş zamanı), vals[], min, max, avg, last } ya da null
  function query(host, metric, range) {
    const r = RANGES[range];
    const maps = series.get(host + ':' + metric);
    if (!r || !maps) return null;
    const { step } = TIERS[r.tier];
    const endIdx = Math.floor(now() / step);
    const raw = [];
    for (let i = endIdx - r.count + 1; i <= endIdx; i++) {
      const b = maps[r.tier].get(i);
      raw.push(b ? b[0] / b[1] : null);
    }
    const vals = [];
    for (let i = 0; i < raw.length; i += r.group) {
      let sum = 0, n = 0;
      for (let j = i; j < Math.min(i + r.group, raw.length); j++) if (raw[j] !== null) { sum += raw[j]; n++; }
      vals.push(n ? round(sum / n) : null);
    }
    const have = vals.filter((v) => v !== null);
    if (!have.length) return null;
    return {
      step: step * r.group, end: (endIdx + 1) * step, vals,
      min: Math.min(...have), max: Math.max(...have), avg: round(have.reduce((a, b) => a + b, 0) / have.length),
      last: have[have.length - 1],
    };
  }

  function hosts() {
    const out = {};
    for (const key of series.keys()) {
      const i = key.lastIndexOf(':');
      (out[key.slice(0, i)] = out[key.slice(0, i)] || []).push(key.slice(i + 1));
    }
    return out;
  }

  function save() {
    if (!file || !dirty) return false;
    const t = now();
    const body = { v: 1, saved: t, series: {} };
    for (const [key, maps] of series) {
      body.series[key] = maps.map((m, k) => {
        const endIdx = Math.floor(t / TIERS[k].step);
        const vals = [];
        for (let i = endIdx - TIERS[k].len + 1; i <= endIdx; i++) { const b = m.get(i); vals.push(b ? round(b[0] / b[1]) : null); }
        while (vals.length && vals[0] === null) vals.shift(); // baştaki boşlukları yazma
        return { end: endIdx, v: vals };
      });
    }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(body));
      fs.renameSync(tmp, file);
      dirty = false;
      return true;
    } catch (e) { return false; }
  }

  function load() {
    if (!file) return false;
    let body;
    try { body = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return false; }
    if (!body || body.v !== 1 || !body.series || typeof body.series !== 'object') return false;
    const t = now();
    for (const [key, tiers] of Object.entries(body.series).slice(0, MAX_SERIES)) {
      if (!/^[A-Za-z0-9_.-]{1,40}:(cpu|ram|disk|temp|rx|tx)$/.test(key) || !Array.isArray(tiers) || tiers.length !== TIERS.length) continue;
      const maps = TIERS.map(() => new Map());
      tiers.forEach((tr, k) => {
        if (!tr || !Number.isInteger(tr.end) || !Array.isArray(tr.v)) return;
        const min = Math.floor(t / TIERS[k].step) - TIERS[k].len + 1;
        tr.v.forEach((v, i) => {
          const idx = tr.end - tr.v.length + 1 + i;
          if (typeof v === 'number' && Number.isFinite(v) && idx >= min) maps[k].set(idx, [v, 1]);
        });
      });
      series.set(key, maps);
    }
    return true;
  }

  load();
  return { add, query, hosts, save, load };
}
