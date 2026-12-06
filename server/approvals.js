// Claude Code izin istekleri (PermissionRequest kancası -> hub -> iPad). Yalnızca bellekte tutulur.
//
// Güvenlik ilkeleri:
//  - Kimsenin kendiliğinden "izin ver" dediği bir yol yok: yalnızca bekleyen (pending) bir istek, açıkça
//    verilen bir karar ve süresi dolmamış olması gerekir. Her belirsizlikte kanca hiçbir karar yazmaz ve
//    Claude Code normal onay penceresine döner.
//  - Kimlikler tahmin edilemez (96 bit rastgele). Karar sorgusu yalnızca isteği açan makineye cevap verir.
//  - Gösterilen özet kısa, tek satır ve sırlardan arındırılmıştır; dosya içeriği hiç gelmez.
//  - Claude'un seçenekli soruları (AskUserQuestion) da buradan cevaplanır: ekrandan yalnızca SEÇENEK SIRA NUMARASI gelir,
//    metni kanca kendi elindeki özgün seçeneklerden bulur (ekrandan serbest metin Claude'a hiç ulaşmaz). Tek seçimli sorular.
import crypto from 'node:crypto';

export const TTL_MS = 90 * 1000;       // kanca en çok bu kadar bekler, sonra normal pencereye döner
const KEEP_MS = 60 * 1000;             // bitmiş kayıt bu kadar sonra silinir (kanca son cevabı okuyabilsin)
const MAX_PENDING = 20;

const clip = (v, n) => String(v === null || v === undefined ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// Özetteki bariz sırları gizle (kanca da yapar; ikinci kat güvenlik)
export function maskSecrets(s) {
  return String(s)
    .replace(/\b(sk|pk|ghp|gho|ghs|github_pat|xox[abpr]|AKIA)[-_A-Za-z0-9]{12,}/g, '$1•••')
    .replace(/\b(token|key|secret|passw(?:or)?d|pwd|auth|bearer)(\s*[=:]\s*|\s+)\S{4,}/gi, '$1$2•••');
}

// Soru listesini doğrula/kısalt. Geçersizse null (kanca normal pencereye döner).
export function cleanQuestions(qs) {
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > 4) return null;
  const out = [];
  for (const q of qs) {
    if (!q || typeof q.question !== 'string' || !q.question.trim() || q.multiSelect) return null;
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) return null;
    const options = [];
    for (const o of q.options) {
      const label = clip(o && typeof o === 'object' ? o.label : o, 60);
      if (!label) return null;
      options.push({ label, description: clip(o && o.description, 120) });
    }
    out.push({ header: clip(q.header, 30), question: maskSecrets(clip(q.question, 240)), options });
  }
  return out;
}

export function createApprovalStore({ ttlMs = TTL_MS, max = MAX_PENDING } = {}) {
  const map = new Map();

  function create(host, b) {
    let pending = 0;
    for (const a of map.values()) if (a.status === 'pending') pending++;
    if (pending >= max) return null;
    const tool = clip(b && b.tool, 30);
    if (!tool) return null;
    let questions = null;
    if (b.questions !== undefined) {
      questions = cleanQuestions(b.questions);
      if (!questions) return null;
    }
    const now = Date.now();
    const id = crypto.randomBytes(12).toString('hex');
    map.set(id, {
      id, host: clip(host, 40), project: clip(b.project, 40), tool,
      summary: maskSecrets(clip(b.summary, 160)), questions, answers: null,
      since: now, expires: now + ttlMs, status: 'pending', doneAt: 0,
    });
    return id;
  }

  // Kanca için durum. Başka makinenin kimliğiyle sorulursa 'unknown' (varlığı sızdırılmaz).
  // Cevaplanmış sorularda answers = her soru için seçilen seçenek sıra numarası.
  function status(id, host) {
    const a = map.get(id);
    if (!a || a.host !== host) return { status: 'unknown' };
    if (a.status === 'pending' && Date.now() >= a.expires) { a.status = 'expired'; a.doneAt = Date.now(); }
    return a.status === 'answered' ? { status: 'answered', answers: a.answers } : { status: a.status };
  }

  // Yalnızca bekleyen ve süresi dolmamış istek karara bağlanır. Dönüş: { tool, host } ya da null.
  //  - Sıradan izin isteği: 'allow' | 'deny'
  //  - Soru: 'answer' (answers = seçenek sıra numaraları) | 'skip' (terminalde cevaplanacak: kanca karar yazmaz)
  function decide(id, decision, answers) {
    const a = map.get(id);
    if (!a || a.status !== 'pending' || Date.now() >= a.expires) return null;
    if (a.questions) {
      if (decision === 'skip') a.status = 'cancelled';
      else if (decision === 'answer') {
        if (!Array.isArray(answers) || answers.length !== a.questions.length) return null;
        for (let i = 0; i < answers.length; i++) {
          if (!Number.isInteger(answers[i]) || answers[i] < 0 || answers[i] >= a.questions[i].options.length) return null;
        }
        a.answers = answers.slice();
        a.status = 'answered';
      } else return null;
    } else {
      if (decision !== 'allow' && decision !== 'deny') return null;
      a.status = decision;
    }
    a.doneAt = Date.now();
    return { tool: a.tool, host: a.host, status: a.status };
  }

  function cancel(id, host) {
    const a = map.get(id);
    if (!a || a.host !== host || a.status !== 'pending') return false;
    a.status = 'cancelled';
    a.doneAt = Date.now();
    return true;
  }

  // true = liste değişti
  function sweep() {
    const now = Date.now();
    let changed = false;
    for (const [k, a] of map) {
      if (a.status === 'pending' && now >= a.expires) { a.status = 'expired'; a.doneAt = now; changed = true; }
      else if (a.status !== 'pending' && now - a.doneAt > KEEP_MS) map.delete(k);
    }
    return changed;
  }

  function list() {
    const now = Date.now();
    return [...map.values()].filter((a) => a.status === 'pending' && now < a.expires)
      .sort((x, y) => x.since - y.since)
      .map((a) => ({ id: a.id, host: a.host, project: a.project, tool: a.tool, summary: a.summary, since: a.since, expires: a.expires, questions: a.questions }));
  }

  return { create, status, decide, cancel, sweep, list };
}
