// Reconnaissance d'un billet à partir de sa photo
// 1) OCR gratuit dans le navigateur (Tesseract.js) + recherche de mots-clés (noms de pays, banques centrales)
// 2) Facultatif : Gemini (clé gratuite de l'utilisateur) pour une identification complète
import { REF } from './data.js';
import { blobToDataURL } from './db.js';

const strip = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

let tessP = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tessP) tessP = new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = 'lib/tesseract/tesseract.min.js';
    sc.onload = () => res(window.Tesseract); sc.onerror = () => rej(new Error('Impossible de charger le module OCR'));
    document.head.appendChild(sc);
  });
  return tessP;
}

let worker = null, progressCb = null;
export async function ocr(blob, onProgress) {
  progressCb = onProgress;
  const T = await loadTesseract();
  const base = new URL('lib/tesseract/', location.href).href;
  if (!worker) worker = await T.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base.replace(/\/$/, ''), gzip: true, logger: m => m.status === 'recognizing text' && progressCb?.(m.progress) });
  const { data } = await worker.recognize(blob);
  return data.text || '';
}

// Index de mots-clés -> cibles
let index = null;
function buildIndex() {
  index = [];
  for (const p of REF.pays) for (const k of p.kw) index.push({ k: strip(k), kind: 'pays', id: p.id, w: 1 });
  for (const d of REF.disparus) for (const k of d.kw) index.push({ k: strip(k), kind: 'disparu', id: d.id, w: 1.3 });
  for (const [u, d] of Object.entries(REF.unions)) for (const k of d.kw) index.push({ k: strip(k), kind: 'union', id: u, w: 0.8 });
  index.sort((a, b) => b.k.length - a.k.length);
}
const isLetter = c => !!c && /[\p{L}]/u.test(c);

export function matchText(raw) {
  if (!index) buildIndex();
  const t = ' ' + strip(raw) + ' ';
  const scores = new Map();
  for (const e of index) {
    let i = t.indexOf(e.k);
    while (i >= 0) {
      if (!isLetter(t[i - 1]) && !isLetter(t[i + e.k.length])) {
        const key = e.kind + ':' + e.id;
        const cur = scores.get(key) || { kind: e.kind, id: e.id, score: 0, kws: new Set() };
        if (!cur.kws.has(e.k)) { cur.score += e.k.length * e.w; cur.kws.add(e.k); }
        scores.set(key, cur);
        break;
      }
      i = t.indexOf(e.k, i + 1);
    }
  }
  const candidates = [...scores.values()].sort((a, b) => b.score - a.score).slice(0, 6)
    .map(c => ({ ...c, kws: [...c.kws] }));
  // année : la plus récente plausible
  const years = [...raw.matchAll(/\b(1[789]\d\d|20[0-3]\d)\b/g)].map(m => +m[1]).filter(y => y <= new Date().getFullYear());
  // valeur faciale : nombre « rond » le plus fréquent
  const nums = [...raw.matchAll(/\b(\d{1,3}(?:[ .,]?000)*|\d+)\b/g)].map(m => +m[1].replace(/[ .,]/g, ''))
    .filter(n => n > 0 && n < 1e7 && /^(1|2|5|25)0*$/.test(String(n)) && !(n >= 1700 && n <= 2100));
  const freq = {}; nums.forEach(n => freq[n] = (freq[n] || 0) + 1);
  const valeur = Object.entries(freq).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
  return { candidates, annee: years.length ? Math.max(...years) : null, valeur: valeur ? +valeur : null };
}

// ---------------- Gemini ----------------
const API = 'https://generativelanguage.googleapis.com/v1beta';

function prompt() {
  const disp = REF.disparus.map(d => `${d.id}=${d.nom}`).join('; ');
  return `Tu es un expert en numismatique (billets de banque, catalogue Pick / Standard Catalog of World Paper Money).
Identifie le billet sur la ou les photos (recto, éventuellement verso). Réponds UNIQUEMENT en JSON avec ces clés :
{"type":"actuel|ancienne|disparu|fantaisie",
 "pays_iso3":"code ISO 3166-1 alpha-3 du pays actuel émetteur (XKX Kosovo, SOL Somaliland, PMR Transnistrie, TWN Taïwan), ou null",
 "disparu":"identifiant de la liste ci-dessous si le billet vient d'un pays disparu ou d'un ancien nom, 'autre' sinon, ou null",
 "disparu_nom":"nom de l'entité disparue si 'autre'",
 "fantaisie_nom":"nom si billet fantaisiste, souvenir, spécimen publicitaire, ou null",
 "valeur":nombre, "devise":"nom de l'unité en français (ex. francs, roubles, dollars)", "devise_code":"code ISO 4217 si connu",
 "annee":"année ou plage imprimée/émise", "pick":"référence Pick probable ou null", "serie":"numéro de série lisible ou null",
 "banque":"nom de l'institution émettrice", "confiance":0 à 1, "explication":"une phrase en français"}
Règles : "actuel" = pays existant ET devise encore en circulation ; "ancienne" = pays existant mais devise retirée (franc français, peseta, mark, ancien rouble…) ;
"disparu" = État qui n'existe plus ou ancien nom (URSS, Yougoslavie, Zaïre, Ceylan…), et indique alors aussi pays_iso3 = principal successeur.
Billets d'union monétaire : euro -> pays indiqué par la lettre du numéro de série si possible ; franc CFA -> pays indiqué par la lettre (A Côte d'Ivoire, B Bénin, C Burkina, D Mali, H Niger, K Sénégal, S Guinée-Bissau, T Togo ; BEAC : C Congo, E Cameroun, F Guinée équatoriale, L Gabon, M Centrafrique, P Tchad).
Liste des entités disparues : ${disp}.`;
}

async function callGemini(key, model, parts) {
  const r = await fetch(`${API}/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } }),
  });
  if (!r.ok) { const e = new Error((await r.text()).slice(0, 300)); e.status = r.status; throw e; }
  const j = await r.json();
  const txt = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  return JSON.parse(txt.replace(/^```json|```$/g, '').trim());
}

export async function pickFlashModel(key) {
  const r = await fetch(`${API}/models?key=${encodeURIComponent(key)}&pageSize=200`);
  if (!r.ok) throw new Error('Clé refusée (' + r.status + ')');
  const j = await r.json();
  const names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map(m => m.name.replace('models/', ''))
    .filter(n => /^gemini-[\d.]+-flash$/.test(n));
  names.sort((a, b) => parseFloat(b.split('-')[1]) - parseFloat(a.split('-')[1]));
  return names[0] || null;
}

export async function gemini(blobs, key, model, onModelChange) {
  const parts = [{ text: prompt() }];
  for (const b of blobs) {
    const d = await blobToDataURL(b);
    parts.push({ inline_data: { mime_type: 'image/jpeg', data: d.split(',')[1] } });
  }
  try { return await callGemini(key, model, parts); }
  catch (e) {
    if (e.status === 404 || e.status === 400 && /model/i.test(e.message)) {
      const m = await pickFlashModel(key);
      if (m && m !== model) { onModelChange?.(m); return callGemini(key, m, parts); }
    }
    throw e;
  }
}
