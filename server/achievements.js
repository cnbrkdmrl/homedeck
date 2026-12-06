// Rozetler: gerçek kullanımdan sayaçlar (oturum sayısı, onay, soru, hub gün sayısı, bağlam doluluğu, makine sayısı).
// Yalnızca sayılar tutulur (DATA_DIR/achievements.json); içerik, komut ya da ad saklanmaz.
import fs from 'node:fs';
import path from 'node:path';

export const TIERS = ['Bakır', 'Gümüş', 'Altın', 'Elmas'];
// Her rozet: sayaç adı ve 4 kademenin eşiği
export const BADGES = [
  { id: 'sessions', name: 'Oturum ustası', text: 'Claude Code oturumu başlat', counter: 'sessions', steps: [5, 25, 100, 500] },
  { id: 'approver', name: 'Onaycı', text: 'İzin isteğini ekrandan onayla', counter: 'allowed', steps: [1, 10, 50, 200] },
  { id: 'guard', name: 'Nöbetçi kapı', text: 'İzin isteğini ekrandan reddet', counter: 'denied', steps: [1, 5, 25, 100] },
  { id: 'answerer', name: 'Cevap veren', text: 'Claude’un sorusunu ekrandan cevapla', counter: 'answered', steps: [1, 5, 20, 100] },
  { id: 'uptime', name: 'Hep açık', text: 'HomeDeck’i farklı günlerde çalıştır', counter: 'days', steps: [1, 7, 30, 100] },
  { id: 'context', name: 'Bağlam avcısı', text: 'Bir oturumun bağlamını doldur (%)', counter: 'maxCtx', steps: [50, 80, 90, 98] },
  { id: 'fleet', name: 'Filo', text: 'Farklı makineden veri al', counter: 'hosts', steps: [1, 2, 3, 5] },
];
const MAX_IDS = 300;

export function createAchievements({ file = '' } = {}) {
  let d = { sessions: 0, allowed: 0, denied: 0, answered: 0, days: 0, lastDay: '', maxCtx: 0, hostIds: [], seen: [] };
  if (file) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const k of ['sessions', 'allowed', 'denied', 'answered', 'days', 'maxCtx']) if (Number.isFinite(j[k])) d[k] = j[k];
      if (typeof j.lastDay === 'string') d.lastDay = j.lastDay.slice(0, 10);
      if (Array.isArray(j.hostIds)) d.hostIds = j.hostIds.filter((x) => typeof x === 'string').slice(0, 50);
      if (Array.isArray(j.seen)) d.seen = j.seen.filter((x) => typeof x === 'string').slice(-MAX_IDS);
    } catch (e) { /* ilk çalışma */ }
  }
  const seen = new Set(d.seen);
  let dirty = false;

  function save() {
    if (!file || !dirty) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      d.seen = [...seen].slice(-MAX_IDS);
      fs.writeFileSync(file + '.tmp', JSON.stringify(d));
      fs.renameSync(file + '.tmp', file);
      dirty = false;
    } catch (e) { /* kalıcı değil: sorun değil */ }
  }

  // true = rozet görünümünü etkileyen bir sayaç değişti
  function note(kind, val) {
    switch (kind) {
      case 'session': if (!seen.has(val)) { seen.add(val); d.sessions++; dirty = true; return true; } return false;
      case 'allowed': case 'denied': case 'answered': d[kind]++; dirty = true; return true;
      case 'ctx': if (Number.isFinite(val) && val > d.maxCtx) { d.maxCtx = Math.min(100, Math.round(val)); dirty = true; return true; } return false;
      case 'host': if (typeof val === 'string' && !d.hostIds.includes(val) && d.hostIds.length < 50) { d.hostIds.push(val); dirty = true; return true; } return false;
      case 'day': { const k = new Date().toISOString().slice(0, 10); if (d.lastDay !== k) { d.lastDay = k; d.days++; dirty = true; return true; } return false; }
      default: return false;
    }
  }

  function view() {
    const vals = { ...d, hosts: d.hostIds.length };
    return BADGES.map((b) => {
      const v = vals[b.counter] || 0;
      let tier = -1;
      b.steps.forEach((s, i) => { if (v >= s) tier = i; });
      const next = tier < 3 ? b.steps[tier + 1] : null;
      return { id: b.id, name: b.name, text: b.text, value: v, tier, tierName: tier >= 0 ? TIERS[tier] : null, next, steps: b.steps };
    });
  }

  return { note, view, save };
}
