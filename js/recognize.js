// Reconnaissance d'un billet à partir de sa photo
// 1) OCR gratuit dans le navigateur (Tesseract.js, 26 écritures) + recherche de mots-clés (noms de pays, banques centrales)
// 2) Facultatif : Gemini (clé gratuite de l'utilisateur) pour une identification complète
import { REF } from './data.js';
import { blobToDataURL } from './db.js';

// --- normalisation : majuscules, accents latins retirés, variantes arabes unifiées, chiffres non latins -> 0-9
const ZEROS = [0x660, 0x6F0, 0x7C0, 0x966, 0x9E6, 0xA66, 0xAE6, 0xB66, 0xBE6, 0xC66, 0xCE6, 0xD66, 0xDE6, 0xE50, 0xED0, 0xF20, 0x1040, 0x1369 - 1, 0x17E0, 0x1810, 0xFF10];
export function westernDigits(s) {
  return s.replace(/\p{Nd}/gu, ch => {
    const c = ch.codePointAt(0);
    for (const z of ZEROS) if (c >= z && c <= z + 9) return String(c - z);
    return ch;
  });
}
const strip = s => westernDigits(s)
  .normalize('NFC')
  .replace(/[\u00C0-\u052F]/g, ch => ch.normalize('NFD').replace(/\p{M}/gu, ''))
  .replace(/[ً-ٰٟـ]/g, '')            // harakat, tatweel
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ک/g, 'ك').replace(/ی/g, 'ي')
  .toUpperCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
// écritures sans espaces entre les mots (et souvent mal espacées par l'OCR)
const CONTINUA = /[฀-໿က-႟ក-៿぀-ヿ㐀-鿿가-힯豈-﫿]/;

// --- écritures reconnues (modèles Tesseract embarqués dans lib/tesseract/lang)
export const SCRIPTS = [
  { id: 'latin', nom: 'Latin', langs: 'eng' },
  { id: 'cyrillic', nom: 'Cyrillique', langs: 'rus+eng', osd: ['Cyrillic'] },
  { id: 'greek', nom: 'Grec', langs: 'ell+eng', osd: ['Greek'] },
  { id: 'arabic', nom: 'Arabe / persan / ourdou', langs: 'ara+fas+eng', osd: ['Arabic'] },
  { id: 'hebrew', nom: 'Hébreu', langs: 'heb+eng', osd: ['Hebrew'] },
  { id: 'hans', nom: 'Chinois simplifié', langs: 'chi_sim+eng', osd: ['HanS', 'Han'] },
  { id: 'hant', nom: 'Chinois traditionnel', langs: 'chi_tra+eng', osd: ['HanT'] },
  { id: 'jpn', nom: 'Japonais', langs: 'jpn+eng', osd: ['Japanese', 'Hiragana', 'Katakana'] },
  { id: 'kor', nom: 'Coréen', langs: 'kor+eng', osd: ['Hangul', 'Korean'] },
  { id: 'deva', nom: 'Devanagari (hindi, népali)', langs: 'hin+eng', osd: ['Devanagari'] },
  { id: 'beng', nom: 'Bengali', langs: 'ben+eng', osd: ['Bengali'] },
  { id: 'guru', nom: 'Gurmukhi', langs: 'pan+eng', osd: ['Gurmukhi'] },
  { id: 'gujr', nom: 'Gujarati', langs: 'guj+eng', osd: ['Gujarati'] },
  { id: 'orya', nom: 'Oriya', langs: 'ori+eng', osd: ['Oriya'] },
  { id: 'taml', nom: 'Tamoul', langs: 'tam+eng', osd: ['Tamil'] },
  { id: 'telu', nom: 'Télougou', langs: 'tel+eng', osd: ['Telugu'] },
  { id: 'knda', nom: 'Kannada', langs: 'kan+eng', osd: ['Kannada'] },
  { id: 'mlym', nom: 'Malayalam', langs: 'mal+eng', osd: ['Malayalam'] },
  { id: 'sinh', nom: 'Cingalais', langs: 'sin+tam+eng', osd: ['Sinhala'] },
  { id: 'thai', nom: 'Thaï', langs: 'tha+eng', osd: ['Thai'] },
  { id: 'laoo', nom: 'Lao', langs: 'lao+eng', osd: ['Lao'] },
  { id: 'khmr', nom: 'Khmer', langs: 'khm+eng', osd: ['Khmer'] },
  { id: 'mymr', nom: 'Birman', langs: 'mya+eng', osd: ['Myanmar'] },
  { id: 'geor', nom: 'Géorgien', langs: 'kat+eng', osd: ['Georgian'] },
  { id: 'armn', nom: 'Arménien', langs: 'hye+eng', osd: ['Armenian'] },
  { id: 'ethi', nom: 'Éthiopien (amharique)', langs: 'amh+eng', osd: ['Ethiopic'] },
];
const scriptById = id => SCRIPTS.find(s => s.id === id);
export const scriptFromOsd = name => SCRIPTS.find(s => s.osd?.includes(name));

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
const BASE = () => new URL('lib/tesseract/', location.href).href;
let progressCb = null;
const workers = new Map();   // langs -> worker (2 max en mémoire)
async function getWorker(langs) {
  if (workers.has(langs)) return workers.get(langs);
  const T = await loadTesseract();
  if (workers.size >= 2) { const [k, w] = workers.entries().next().value; workers.delete(k); (await w).terminate(); }
  const osd = langs === 'osd';
  const p = T.createWorker(langs, osd ? 0 : 1, {
    workerPath: BASE() + 'worker.min.js', corePath: BASE(), langPath: BASE() + 'lang', gzip: true,
    legacyCore: osd, legacyLang: osd,
    logger: m => m.status === 'recognizing text' && progressCb?.(m.progress),
  });
  workers.set(langs, p);
  return p;
}

/** OCR avec une combinaison de langues */
export async function ocr(blob, onProgress, langs = 'eng') {
  progressCb = onProgress;
  const w = await getWorker(langs);
  const { data } = await w.recognize(blob);
  return data.text || '';
}

/** Détection de l'écriture (Tesseract OSD) -> { script, confiance } */
export async function detectScript(blob) {
  try {
    const w = await getWorker('osd');
    const { data } = await w.detect(blob);
    return { script: data.script, conf: data.script_confidence };
  } catch (e) { console.warn('OSD', e); return null; }
}

/** Sens du texte (Tesseract OSD) : renvoie l'angle (0/90/180/270) à appliquer pour remettre le billet à l'endroit, ou 0 */
export async function detectOrientation(blob) {
  try {
    const w = await getWorker('osd');
    const { data } = await w.detect(blob);
    if (data.orientation_degrees != null && (data.orientation_confidence ?? 0) >= 1.5) return data.orientation_degrees;
  } catch (e) { console.warn('OSD', e); }
  // trop peu de texte pour l'OSD : on lit le billet à l'endroit et retourné, et on garde le sens le plus lisible
  try {
    const flipped = await rotate180(blob);
    const w = await getWorker('eng');
    const vocab = orientVocab();
    // score = mots réellement présents dans le vocabulaire des billets (pays, banques, unités) + valeurs rondes
    const score = async b => { const { data } = await w.recognize(b);
      const toks = strip(data.text || '').split(' ').filter(Boolean);
      return toks.filter(t => t.length >= 3 && vocab.has(t)).length * 10
        + toks.filter(t => /^(1|2|5|25)0*$/.test(t) && t.length >= 2).length * 4 + (data.confidence || 0) / 20; };
    const a = await score(blob), r = await score(flipped);
    console.debug('orientation 0/180', a, r);
    return r - a >= 2.5 && r >= 1.6 * a ? 180 : 0;
  } catch (e) { console.warn('orientation', e); return 0; }
}
let _vocab = null;
function orientVocab() {
  if (_vocab) return _vocab;
  _vocab = new Set(['BANK', 'BANQUE', 'BANCO', 'BANCA', 'BANKA', 'CENTRAL', 'CENTRALE', 'NATIONAL', 'NATIONALE', 'NACIONAL', 'RESERVE', 'REPUBLIC',
    'REPUBLIQUE', 'REPUBLICA', 'STATE', 'GOVERNMENT', 'TREASURY', 'MONETARY', 'AUTHORITY', 'NOTE', 'LEGAL', 'TENDER', 'PAY', 'BEARER', 'DEMAND',
    'FRANCS', 'FRANC', 'DOLLARS', 'DOLLAR', 'POUNDS', 'RUPEES', 'PESOS', 'SHILLINGS', 'CENTS', 'EURO', 'LIRE', 'MARK', 'GOUVERNEUR', 'GOVERNOR',
    'BILLET', 'EMISSION', 'ONE', 'TWO', 'FIVE', 'TEN', 'TWENTY', 'FIFTY', 'HUNDRED', 'THOUSAND', 'CENT', 'MILLE', 'CINQ', 'DIX', 'VINGT', 'CINQUANTE']);
  for (const list of [REF.pays.map(p => p.kw), REF.disparus.map(d => d.kw)]) for (const kws of list) for (const k of kws)
    for (const t of strip(k).split(' ')) if (t.length >= 4 && /^[A-Z]+$/.test(t)) _vocab.add(t);
  return _vocab;
}
async function rotate180(blob) {
  const bm = await createImageBitmap(blob);
  const c = Object.assign(document.createElement('canvas'), { width: bm.width, height: bm.height });
  const g = c.getContext('2d'); g.translate(c.width, c.height); g.rotate(Math.PI); g.drawImage(bm, 0, 0);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
}

/**
 * Lecture complète : latin d'abord, puis détection de l'écriture et 2e lecture dans la bonne langue.
 * forced : id d'écriture choisi par l'utilisateur. onStep(message) informe de l'étape en cours.
 */
export async function readNote(blobs, { forced, onStep, onProgress } = {}) {
  // images réduites pour l'OCR : bien plus rapide, et suffisant pour un billet recadré
  blobs = await Promise.all(blobs.map(b => shrink(b, 1400)));
  const runAll = async (langs, list = blobs) => { let t = ''; for (const b of list) t += '\n' + await ocr(b, onProgress, langs); return t; };
  if (forced && forced !== 'auto') {
    const sc = scriptById(forced);
    onStep?.(`Lecture (${sc.nom})…`);
    const text = await runAll(sc.langs);
    return { text, script: sc, match: matchText(text) };
  }
  onStep?.('Lecture du texte…');
  let flip = false;
  let text = await ocr(blobs[0], onProgress, 'eng');
  let match = matchText(text);
  if (!match.candidates.length) {
    // billet peut-être à l'envers : on essaie retourné
    onStep?.('Lecture du billet retourné…');
    const fl = await rotate180(blobs[0]);
    const t2 = await ocr(fl, onProgress, 'eng');
    const m2 = matchText(t2);
    if (m2.candidates.length || vocabScore(t2) >= vocabScore(text) + 2.5) { flip = true; blobs[0] = fl; text = t2; match = m2; }
  }
  if (blobs[1]) { text += '\n' + await ocr(blobs[1], onProgress, 'eng'); match = matchText(text); }
  if (match.candidates.length) return { text, script: scriptById('latin'), match, flip };
  // rien en latin : détection de l'écriture, puis quelques écritures courantes
  onStep?.('Détection de l\'écriture…');
  const det = await detectScript(blobs[0]);
  const sc = det && scriptFromOsd(det.script);
  const tried = new Set();
  const attempt = async sc2 => {
    tried.add(sc2.id);
    onStep?.(`Lecture (${sc2.nom})…`);
    const t2 = await runAll(sc2.langs);
    const m2 = matchText(t2);
    return m2.candidates.length ? { text: text + '\n' + t2, script: sc2, detected: det, flip, match: { ...m2, annee: m2.annee || match.annee, valeur: m2.valeur || match.valeur } } : null;
  };
  if (sc && sc.id !== 'latin') { const r = await attempt(sc); if (r) return r; }
  for (const id of ['arabic', 'hans', 'cyrillic', 'jpn']) {
    if (tried.has(id)) continue;
    const r = await attempt(scriptById(id)); if (r) return r;
  }
  return { text, script: scriptById('latin'), detected: det, match, flip };
}

async function shrink(blob, max) {
  const bm = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bm.width, bm.height));
  if (k === 1) { bm.close?.(); return blob; }
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bm.width * k), height: Math.round(bm.height * k) });
  c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height); bm.close?.();
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
}
function vocabScore(text) {
  const vocab = orientVocab();
  const toks = strip(text || '').split(' ').filter(Boolean);
  return toks.filter(t => t.length >= 3 && vocab.has(t)).length * 10 + toks.filter(t => /^(1|2|5|25)0*$/.test(t) && t.length >= 2).length * 4;
}

/** Préchargement du lecteur latin (appelé quand on s'apprête à ajouter un billet) */
export function warmOCR() { getWorker('eng').catch(() => {}); }

// Index de mots-clés -> cibles
let index = null;
function buildIndex() {
  index = [];
  const push = (k, kind, id, w) => {
    const sk = strip(k); if (!sk) return;
    const cont = CONTINUA.test(sk);
    index.push({ k: cont ? sk.replace(/\s+/g, '') : sk, cont, kind, id, w: cont ? w * 3 : w });
  };
  for (const p of REF.pays) for (const k of p.kw) push(k, 'pays', p.id, 1);
  for (const d of REF.disparus) for (const k of d.kw) push(k, 'disparu', d.id, 1.3);
  for (const [u, d] of Object.entries(REF.unions)) for (const k of d.kw) push(k, 'union', u, 0.8);
  index.sort((a, b) => b.k.length - a.k.length);
}
const isLetter = c => !!c && /[\p{L}\p{M}]/u.test(c);

export function matchText(raw) {
  if (!index) buildIndex();
  const t = ' ' + strip(raw) + ' ';
  const compact = t.replace(/\s+/g, '');
  const scores = new Map();
  for (const e of index) {
    let found = false;
    if (e.cont) found = compact.includes(e.k);
    else {
      let i = t.indexOf(e.k);
      while (i >= 0 && !found) {
        if (!isLetter(t[i - 1]) && !isLetter(t[i + e.k.length])) found = true;
        i = t.indexOf(e.k, i + 1);
      }
    }
    if (!found) continue;
    const key = e.kind + ':' + e.id;
    const cur = scores.get(key) || { kind: e.kind, id: e.id, score: 0, kws: new Set() };
    if (![...cur.kws].some(k => k.includes(e.k))) { cur.score += [...e.k].length * e.w; cur.kws.add(e.k); }
    scores.set(key, cur);
  }
  const candidates = [...scores.values()].sort((a, b) => b.score - a.score).slice(0, 6)
    .map(c => ({ ...c, kws: [...c.kws] }));
  const txt = westernDigits(raw);
  const years = [...txt.matchAll(/(?<!\d)(1[789]\d\d|20[0-3]\d)(?!\d)/g)].map(m => +m[1]).filter(y => y <= new Date().getFullYear());
  const nums = [...txt.matchAll(/(?<!\d)(\d{1,3}(?:[ .,]000)+|\d+)(?!\d)/g)].map(m => +m[1].replace(/[ .,]/g, ''))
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
