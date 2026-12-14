import { REF } from './data.js';
import { db, uid, settings, saveSettings, loadImage, resize, blobToDataURL, dataURLToBlob } from './db.js';
import { PAYS, DISPARUS, UNIONS, CONTS, flag, norm, CAT_LABEL, TYPE_LABEL, REF_LABEL,
  coverage, status, totals, missingList, searchCountries, inReference, noteOrigin, noteFlag, ICON } from './logic.js';
import { initMap, paint, select as mapSelect, focus as mapFocus, setTipLabel } from './map.js';
import { readNote, SCRIPTS, gemini, pickFlashModel, warmOCR } from './recognize.js';
import { rotateBlob, detectQuad } from './crop.js';
import { cropEditor } from './cropui.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtN = n => new Intl.NumberFormat('fr-FR').format(n);

let notes = [];
let mapApi = null;
let currentCountry = null;

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms);
}

/* ================= rendu global ================= */
function renderAll() {
  const T = totals(notes, settings);
  $('#pOwned').textContent = T.owned;
  $('#pTotal').textContent = T.total;
  const pct = T.total ? Math.round(1000 * T.owned / T.total) / 10 : 0;
  $('#pPct').textContent = pct.toLocaleString('fr-FR') + ' %';
  $('#pBar').style.width = pct + '%';
  $('#pMissing').textContent = T.total - T.owned;
  $('#missingBadge').textContent = T.total - T.owned || '';
  $('#refLabel').textContent = REF_LABEL[settings.ref] + (settings.noOwn ? ' (sans les pays sans billet)' : '');
  renderMap();
  renderContinents(T);
  renderCountries();
  renderMissing();
  renderCollection();
  if (currentCountry) openSheet(currentCountry, false);
}

function renderMap() {
  const cov = coverage(notes, settings);
  paint(id => status(PAYS.get(id), cov, settings));
  setTipLabel(id => {
    const p = PAYS.get(id); const c = cov.get(id);
    const n = c ? c.direct.length : 0, i = c ? c.indirect.length : 0;
    return `${flag(p)} <b>${esc(p.nom)}</b> — ${n ? n + ' billet' + (n > 1 ? 's' : '') : i ? 'couvert indirectement' : inReference(p, settings) ? 'manquant' : 'hors objectif'}`;
  });
}

function renderContinents(T) {
  $('#contCards').innerHTML = Object.entries(CONTS).map(([k, name]) => {
    const c = T.byCont[k]; const pct = c.total ? Math.round(100 * c.owned / c.total) : 0;
    return `<div class="cont" data-cont="${k}"><h4>${name}</h4><div class="n">${c.owned} / ${c.total} pays · ${pct} %</div>
      <div class="bar"><div style="width:${pct}%"></div></div></div>`;
  }).join('');
  $$('#contCards .cont').forEach(el => el.onclick = () => {
    $('#cCont').value = el.dataset.cont; setFilter('#cFilter', 'f', 'all'); showView('countries'); renderCountries();
  });
}

/* ================= liste des pays ================= */
function setFilter(sel, attr, val) { $$(sel + ' button').forEach(b => b.classList.toggle('on', b.dataset[attr] === val)); }
const getFilter = (sel, attr) => $(sel + ' button.on')?.dataset[attr] ?? '';

function renderCountries() {
  const f = getFilter('#cFilter', 'f'), cont = $('#cCont').value, showOut = $('#cShowOut').checked;
  const cov = coverage(notes, settings, 'all');
  const groups = {};
  for (const p of REF.pays) {
    const inRef = inReference(p, settings);
    const st = status(p, cov, settings);
    const has = cov.get(p.id)?.direct.length || 0;
    if (!inRef && !showOut && !has) continue;
    if (cont && p.cont !== cont) continue;
    if (f === 'own' && st !== 'own') continue;
    if (f === 'missing' && st === 'own') continue;
    (groups[p.cont] ||= []).push({ p, st, has, inRef });
  }
  const html = Object.keys(CONTS).filter(k => groups[k]).map(k => {
    const list = groups[k].sort((a, b) => a.p.nom.localeCompare(b.p.nom, 'fr'));
    const own = list.filter(x => x.st === 'own').length;
    return `<h3>${CONTS[k]} <small>${own} / ${list.length}</small></h3>` + list.map(({ p, st, has, inRef }) => `
      <div class="crow" data-id="${p.id}"><span class="flag">${flag(p)}</span>
        <span class="nm">${esc(p.nom)}${p.cat !== 'onu' ? `<span class="badge">${CAT_LABEL[p.cat]}</span>` : ''}
          <small>${esc(p.devises.map(d => d.nom).join(', ') || '—')}${!inRef ? ' · hors objectif' : ''}</small></span>
        <span class="status ${st === 'out' ? 'miss' : st}">${st === 'own' ? has + ' billet' + (has > 1 ? 's' : '') : st === 'ind' ? 'indirect' : 'manquant'}</span>
      </div>`).join('');
  }).join('');
  $('#countryList').innerHTML = html || '<p class="empty">Aucun pays pour ce filtre.</p>';
  $$('#countryList .crow').forEach(el => el.onclick = () => openSheet(el.dataset.id));
}

/* ================= manquants ================= */
function missingHint(p, cov) {
  const bits = [];
  if (p.sansBillet) bits.push('Attention : ' + p.sansBillet);
  else if (p.devises.length) bits.push('À chercher : ' + p.devises.map(d => d.nom).join(' ou ') + (p.anciennes.length ? ' (ou anciennes : ' + p.anciennes.slice(-2).map(d => d.nom).join(', ') + ')' : ''));
  if (p.union && !p.sansBillet) bits.push('Zone ' + UNIONS[p.union].nom.split(' (')[0] + ' : un billet rattaché à ce pays suffit');
  const ind = cov.get(p.id)?.indirect || [];
  if (ind.length) bits.push('Déjà couvert indirectement par : ' + [...new Set(ind.map(noteOrigin))].join(', '));
  return bits;
}
function renderMissing() {
  const miss = missingList(notes, settings);
  const cov = coverage(notes, settings, 'all');
  const T = totals(notes, settings);
  $('#missingIntro').innerHTML = miss.length
    ? `Il te manque <b>${miss.length}</b> pays sur ${T.total} pour compléter l'objectif « ${REF_LABEL[settings.ref]} ».`
    : `${ICON('confetti')} Objectif atteint : tu as un billet de chacun des ${T.total} pays !`;
  const groups = {};
  miss.forEach(p => (groups[p.cont] ||= []).push(p));
  $('#missingList').innerHTML = Object.keys(CONTS).filter(k => groups[k]).map(k => `
    <div class="mgroup"><h3>${CONTS[k]} — ${groups[k].length}</h3><div class="mgrid">` +
    groups[k].map(p => `<div class="mitem" data-id="${p.id}"><span class="flag">${flag(p)}</span><div>
      <div class="nm">${esc(p.nom)}</div><small>${missingHint(p, cov).map(esc).join('<br>')}</small></div></div>`).join('') +
    '</div></div>').join('');
  $$('#missingList .mitem').forEach(el => el.onclick = () => openSheet(el.dataset.id));
}
function missingText() {
  const miss = missingList(notes, settings);
  const groups = {}; miss.forEach(p => (groups[p.cont] ||= []).push(p));
  return `Billets recherchés (${miss.length} pays) :\n` + Object.keys(CONTS).filter(k => groups[k])
    .map(k => `\n${CONTS[k]} :\n` + groups[k].map(p => `• ${p.nom}${p.devises.length ? ' (' + p.devises.map(d => d.nom).join(', ') + ')' : ''}`).join('\n')).join('\n');
}

/* ================= collection ================= */
function noteCard(n, extra = '') {
  const sub = [n.valeur && (fmtN(n.valeur) + ' ' + (n.devise || '')), n.annee].filter(Boolean).join(' · ');
  return `<div class="note" data-note="${n.id}">
    <div class="th" style="${n.thumb ? `background-image:url(${n.thumb})` : ''}">${n.thumb ? '' : ICON('money')}</div>
    <div class="tx"><b>${noteFlag(n)} ${esc(noteOrigin(n))}</b><small>${esc(sub || '—')}</small>
      ${n.type !== 'actuel' ? `<span class="tag">${TYPE_LABEL[n.type]}</span>` : ''}
      ${(n.quantite || 1) > 1 ? `<span class="tag x">×${n.quantite}</span>` : ''}
      ${n.aEchanger ? '<span class="tag x">échange</span>' : ''}${extra}</div></div>`;
}
function bindNoteCards(root) { $$('.note', root).forEach(el => el.onclick = () => openViewer(el.dataset.note)); }

function renderCollection() {
  const t = getFilter('#nType', 't'), trade = $('#nTrade').checked, q = norm($('#nSearch').value), sort = $('#nSort').value;
  const T = totals(notes, settings);
  const qty = notes.reduce((s, n) => s + (+n.quantite || 1), 0);
  const dup = notes.reduce((s, n) => s + Math.max(0, (+n.quantite || 1) - 1), 0);
  const spent = notes.reduce((s, n) => s + (parseFloat(String(n.acqPrix || '').replace(',', '.')) || 0), 0);
  const cnt = k => notes.filter(n => n.type === k).length;
  $('#stats').innerHTML = [
    [qty, 'billets au total'], [notes.length, 'billets différents'], [T.owned, 'pays de l\'objectif'],
    [cnt('ancienne'), 'anciennes devises'], [cnt('disparu'), 'pays disparus'], [cnt('fantaisie'), 'fantaisistes'],
    [dup, 'doublons'], [spent ? fmtN(Math.round(spent)) + ' €' : '—', 'dépensés'],
  ].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');

  let list = notes.filter(n => (!t || n.type === t) && (!trade || n.aEchanger || (+n.quantite || 1) > 1));
  if (q) list = list.filter(n => norm([noteOrigin(n), PAYS.get(n.pays)?.en, n.valeur, n.devise, n.annee, n.pick, n.remarques, n.serie].join(' ')).includes(q));
  const by = {
    recent: (a, b) => (b.cree || 0) - (a.cree || 0),
    pays: (a, b) => noteOrigin(a).localeCompare(noteOrigin(b), 'fr') || (+a.valeur || 0) - (+b.valeur || 0),
    annee: (a, b) => (parseInt(a.annee) || 9999) - (parseInt(b.annee) || 9999),
    valeur: (a, b) => (+b.valeur || 0) - (+a.valeur || 0),
  }[sort];
  list.sort(by);
  $('#noteGrid').innerHTML = list.map(n => noteCard(n)).join('');
  $('#emptyCollection').hidden = notes.length > 0;
  bindNoteCards($('#noteGrid'));
}

/* ================= panneau pays ================= */
function openSheet(id, focusMap = true) {
  if (DISPARUS.has(id)) return openFormer(id);
  const p = PAYS.get(id); if (!p) return;
  currentCountry = id;
  const cov = coverage(notes, settings, 'all');
  const c = cov.get(id) || { direct: [], indirect: [] };
  const st = status(p, cov, settings);
  const u = p.union && UNIONS[p.union];
  const stTxt = { own: ICON('seal-check') + ' Possédé', ind: ICON('circle-half') + ' Couvert indirectement', miss: ICON('circle-dashed') + ' Manquant', out: 'Hors objectif' }[st];
  $('#countryBody').innerHTML = `
    <div class="ch"><span class="flag">${flag(p)}</span><div><h2>${esc(p.nom)}</h2><div class="hint">${esc(p.en)} · ${CONTS[p.cont]}</div></div></div>
    <dl class="kv">
      <dt>Statut</dt><dd><b>${stTxt}</b>${inReference(p, settings) ? '' : ' (hors objectif actuel)'}</dd>
      <dt>Catégorie</dt><dd>${CAT_LABEL[p.cat]}</dd>
      <dt>Devise actuelle</dt><dd>${esc(p.devises.map(d => `${d.nom} (${d.code})`).join(', ') || '—')}</dd>
      ${p.anciennes.length ? `<dt>Anciennes devises</dt><dd>${esc(p.anciennes.map(d => d.nom).join(', '))}</dd>` : ''}
    </dl>
    ${p.sansBillet ? `<div class="info">${esc(p.sansBillet)}</div>` : ''}
    ${u ? `<div class="info">Membre de : <b>${esc(u.nom)}</b> (${u.membres.length} pays).${settings.union ? ' Un billet de la zone compte pour tous les membres (réglage).' : ' Rattache le billet au pays de ton choix.'}</div>` : ''}
    <div class="actions wrap" style="margin:10px 0">
      <button class="btn primary" id="sheetAdd">${ICON('plus')} Ajouter un billet de ce pays</button>
      <button class="btn" id="sheetMap">${ICON('map-trifold')} Voir sur la carte</button>
    </div>
    <h3>Mes billets (${c.direct.length})</h3>
    <div class="grid">${c.direct.map(n => noteCard(n)).join('') || '<p class="hint">Aucun billet pour l\'instant.</p>'}</div>
    ${c.indirect.length ? `<h3>Couvert aussi par</h3><p class="hint">Billets d'entités liées (pays disparu, union monétaire, ancienne devise en mode « devise actuelle », fantaisie) qui ne comptent pas directement avec tes réglages actuels.</p>
      <div class="grid">${c.indirect.map(n => noteCard(n)).join('')}</div>` : ''}
    ${formerFor(id)}`;
  $('#countrySheet').hidden = false;
  bindNoteCards($('#countryBody'));
  $$('#countryBody [data-former]').forEach(el => el.onclick = () => openFormer(el.dataset.former));
  $('#sheetAdd').onclick = () => openNoteForm(null, { type: 'actuel', pays: id });
  $('#sheetMap').onclick = () => { closeSheet(); showView('map'); setTimeout(() => mapFocus(id), 50); mapSelect(id); };
  mapSelect(id);
  if (focusMap && $('#view-map').classList.contains('active') && window.innerWidth > 760) mapFocus(id);
}
function formerFor(id) {
  const list = REF.disparus.filter(d => d.successeurs.includes(id));
  if (!list.length) return '';
  return `<h3>Entités historiques liées</h3><div class="actions wrap">${list.map(d =>
    `<button class="btn" data-former="${d.id}">${ICON('bank')} ${esc(d.nom)} <small class="hint">${d.periode}</small></button>`).join('')}</div>`;
}
function openFormer(id) {
  const d = DISPARUS.get(id); currentCountry = null;
  const list = notes.filter(n => n.type === 'disparu' && n.disparu === id);
  $('#countryBody').innerHTML = `
    <div class="ch"><span class="flag"><span class="fl fl-none"><i class="ph-thin ph-bank"></i></span></span><div><h2>${esc(d.nom)}</h2><div class="hint">${d.periode}${d.renomme ? ' · ancien nom du même État' : ' · entité disparue'}</div></div></div>
    <p class="hint">${d.renomme ? 'Compte toujours pour' : settings.former ? 'Compte (réglage activé) pour' : 'Territoire aujourd\'hui couvert par'} :</p>
    <div class="actions wrap">${d.successeurs.map(s => `<button class="btn" data-pays="${s}">${flag(PAYS.get(s))} ${esc(PAYS.get(s)?.nom)}</button>`).join('')}</div>
    <div class="actions" style="margin:12px 0"><button class="btn primary" id="sheetAdd">${ICON('plus')} Ajouter un billet de ${esc(d.nom)}</button></div>
    <h3>Mes billets (${list.length})</h3><div class="grid">${list.map(n => noteCard(n)).join('') || '<p class="hint">Aucun.</p>'}</div>`;
  $('#countrySheet').hidden = false;
  bindNoteCards($('#countryBody'));
  $$('#countryBody [data-pays]').forEach(el => el.onclick = () => openSheet(el.dataset.pays));
  $('#sheetAdd').onclick = () => openNoteForm(null, { type: 'disparu', disparu: id });
}
function closeSheet() { $('#countrySheet').hidden = true; currentCountry = null; mapSelect(null); }

/* ================= visionneuse ================= */
async function openViewer(id) {
  const n = notes.find(x => x.id === id); if (!n) return;
  const [r, v] = await Promise.all([db.getImage(n.photos?.recto), db.getImage(n.photos?.verso)]);
  const urls = [r, v].filter(Boolean).map(b => URL.createObjectURL(b));
  const p = PAYS.get(n.pays);
  const rows = [
    ['Type', TYPE_LABEL[n.type]], ['Pays', p && n.type !== 'disparu' ? p.nom : ''],
    ['Valeur', n.valeur ? fmtN(n.valeur) + ' ' + (n.devise || '') : ''], ['Année', n.annee], ['Pick', n.pick], ['État', n.etat],
    ['N° de série', n.serie], ['Quantité', n.quantite > 1 ? n.quantite : ''], ['Acquis le', n.acqDate && new Date(n.acqDate).toLocaleDateString('fr-FR')],
    ['Provenance', n.acqSource], ['Prix', n.acqPrix && n.acqPrix + ' €'], ['Échange', n.aEchanger ? 'disponible' : ''], ['Remarques', n.remarques],
  ].filter(x => x[1]);
  $('#viewerBody').innerHTML = `${urls.map(u => `<img src="${u}" alt="">`).join('') || '<p>Pas de photo</p>'}
    <div class="meta"><h2>${noteFlag(n)} ${esc(noteOrigin(n))}</h2>
      <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      <div class="actions wrap"><button class="btn" id="vEdit">${ICON('pencil-simple')} Modifier</button><button class="btn" id="vDup">${ICON('copy')} Dupliquer</button>
      ${n.type !== 'fantaisie' && n.pays ? `<button class="btn" id="vCountry">Voir le pays</button>` : ''}</div></div>`;
  const dlg = $('#viewer'); dlg.showModal();
  const cleanup = () => urls.forEach(u => URL.revokeObjectURL(u));
  dlg.onclose = cleanup;
  $('#vEdit').onclick = () => { dlg.close(); openNoteForm(n); };
  $('#vDup').onclick = () => { dlg.close(); const c = { ...n }; delete c.id; c.photos = {}; c.thumb = ''; openNoteForm(null, c); };
  const vc = $('#vCountry'); if (vc) vc.onclick = () => { dlg.close(); openSheet(n.pays); };
}

/* ================= formulaire ================= */
const form = $('#noteForm');
const dlg = $('#noteDialog');
let editing = null;           // note en cours de modification
let photos = {};              // { recto: {blob, url, id?}, verso: ... }
let queue = [];               // photos multiples à traiter

function fillFormerSelect() {
  $('#fDisparu').innerHTML = REF.disparus.slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
    .map(d => `<option value="${d.id}">${esc(d.nom)} (${d.periode})</option>`).join('') + '<option value="autre">Autre…</option>';
}

function setPays(id) {
  const p = PAYS.get(id);
  $('#fPays').value = p ? id : '';
  $('#fPaysInput').value = p ? p.nom : '';
  updateDeviseList();
}
function updateDeviseList() {
  const p = PAYS.get($('#fPays').value); const type = $('#fType').value;
  const list = !p ? [] : type === 'ancienne' ? p.anciennes : type === 'actuel' ? p.devises : [...p.devises, ...p.anciennes];
  $('#deviseList').innerHTML = list.map(d => `<option value="${esc(d.nom)}">${d.code}</option>`).join('');
}
function toggleTypeFields() {
  const t = $('#fType').value;
  $('.f-pays').hidden = false;
  $('.f-pays').firstChild.textContent = t === 'disparu' ? 'Principal pays successeur (facultatif)' : t === 'fantaisie' ? 'Pays lié (facultatif)' : 'Pays';
  $('.f-disparu').hidden = t !== 'disparu';
  $('.f-disparuAutre').hidden = !(t === 'disparu' && $('#fDisparu').value === 'autre');
  $('.f-fantaisie').hidden = t !== 'fantaisie';
  updateDeviseList();
}

function setPhoto(side, blob, id, extra = {}) {
  if (photos[side]?.url) URL.revokeObjectURL(photos[side].url);
  const box = $(`.ph[data-side="${side}"]`);
  const show = on => { box.querySelector('img').hidden = !on; box.querySelectorAll('.rm,.rot,.crp').forEach(b => b.hidden = !on); };
  if (!blob) { photos[side] = null; show(false); return; }
  const url = URL.createObjectURL(blob);
  photos[side] = { blob, url, id, ...extra };
  box.querySelector('img').src = url; show(true);
  box.querySelector('.crp').classList.toggle('on', !!extra.cropped);
}
function phBusy(side, msg) {
  const box = $(`.ph[data-side="${side}"]`);
  let b = box.querySelector('.busy');
  if (!msg) { b?.remove(); return; }
  if (!b) { b = document.createElement('div'); b.className = 'busy'; box.appendChild(b); }
  b.innerHTML = `<span class="spin"></span>${msg}`;
}
/** photo prise ou importée -> réduite, puis recadrée et mise à l'horizontale */
/** photo prise ou importée -> réduite, puis recadrée à la main par l'utilisateur */
async function addPhoto(side, file) {
  const base = await fileToBlob(file);
  setPhoto(side, base, undefined, { original: base });
  if (settings.autoCrop === false) return;
  await cropPhoto(side);
}
async function cropPhoto(side) {
  const ph = photos[side]; if (!ph) return;
  const orig = ph.original || ph.blob;
  const out = await cropEditor(orig, { detect: detectQuad, toast });
  if (out) setPhoto(side, out, undefined, { original: orig, cropped: true });
}
async function fileToBlob(file) {
  // décodage directement à la taille voulue (bien plus rapide qu'un décodage pleine résolution d'une photo de 12 Mpx)
  try {
    const probe = await createImageBitmap(file);
    const k = Math.min(1, 1800 / Math.max(probe.width, probe.height));
    const w = Math.round(probe.width * k), h = Math.round(probe.height * k);
    let bm = probe;
    if (k < 1) { bm = await createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }); probe.close?.(); }
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').drawImage(bm, 0, 0, w, h); bm.close?.();
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
  } catch (e) {
    const img = await loadImage(file);
    return resize(img, 1800, 0.86).blob();
  }
}

async function openNoteForm(note, preset = {}) {
  editing = note;
  form.reset(); photos = {}; setPhoto('recto', null); setPhoto('verso', null);
  $('#recog').hidden = true; $('#recog').innerHTML = '';
  const n = note || { quantite: 1, type: 'actuel', ...preset };
  $('#noteTitle').textContent = note ? 'Modifier le billet' : 'Nouveau billet';
  $('#noteDelete').hidden = !note;
  for (const [k, v] of Object.entries(n)) {
    const el = form.elements[k];
    if (!el || el.type === 'hidden') continue;
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
  }
  $('#fType').value = n.type || 'actuel';
  if (n.disparu) $('#fDisparu').value = n.disparu;
  setPays(n.pays || '');
  toggleTypeFields();
  if (note?.photos) {
    for (const side of ['recto', 'verso']) {
      const id = note.photos[side]; if (id) { const b = await db.getImage(id); if (b) setPhoto(side, b, id); }
    }
  }
  if (!dlg.open) dlg.showModal();
  if (preset.photoFile) {
    await addPhoto('recto', preset.photoFile); recognize();
  }
  if (note && !note.photos?.recto) { /* rien */ }
  addAnalyzeButton();
}
const scriptSelect = () => `<select id="fScript" title="Écriture du billet"><option value="auto">Écriture : détection auto</option>${
  SCRIPTS.map(x => `<option value="${x.id}">${x.nom}</option>`).join('')}</select>`;
function addAnalyzeButton() {
  const box = $('#recog');
  if (photos.recto && box.hidden) {
    box.hidden = false;
    box.innerHTML = `<div class="actions wrap"><button type="button" class="btn" id="runRecog">${ICON('scan')} Reconnaître le billet</button>${scriptSelect()}</div>`;
    $('#runRecog').onclick = () => recognize($('#fScript').value);
  }
}

const STATUS_FR = {
  'loading tesseract core': 'Chargement du lecteur', 'initializing tesseract': 'Démarrage du lecteur', 'initialized tesseract': 'Lecteur prêt',
  'loading language traineddata': 'Chargement de la langue', 'loaded language traineddata': 'Langue chargée',
  'initializing api': 'Préparation', 'initialized api': 'Prêt', 'recognizing text': 'Lecture du texte',
};
const geminiError = e => {
  const st = e.status;
  if (st === 429) return 'quota gratuit atteint pour le moment (réessaie dans une minute)';
  if (st === 401 || st === 403 || /api key/i.test(e.message)) return 'clé refusée — vérifie-la dans Réglages';
  if (st === 503 || st === 500) return 'service surchargé, réessaie';
  return e.message.slice(0, 160);
};

async function recognize(forced = 'auto') {
  const box = $('#recog'); box.hidden = false;
  const blobs = [photos.recto?.blob, photos.verso?.blob].filter(Boolean);
  if (!blobs.length) return;
  if (settings.geminiKey && forced === 'auto') {
    box.innerHTML = '<span class="spin"></span>Identification par Gemini…';
    try {
      const r = await gemini(blobs, settings.geminiKey, settings.geminiModel, m => { settings.geminiModel = m; saveSettings(); $('#sModel').value = m; });
      applyGemini(r); return;
    } catch (e) {
      console.warn('Gemini', e);
      // on n'enchaîne pas automatiquement sur la lecture hors ligne (lente) : l'utilisateur choisit
      box.innerHTML = `Gemini n'a pas pu lire le billet : <b>${esc(geminiError(e))}</b>.
        <div class="actions wrap" style="margin-top:8px"><button type="button" class="btn" id="retryGemini">${ICON('arrow-clockwise')} Réessayer Gemini</button>
        <button type="button" class="btn" id="offlineRead">${ICON('scan')} Lire sans Gemini</button></div>`;
      $('#retryGemini').onclick = () => recognize('auto');
      $('#offlineRead').onclick = () => recognize('latin');
      return;
    }
  }
  box.innerHTML = '<span class="spin"></span><span id="ocrStep">Lecture du texte…</span> <span id="ocrPct"></span>';
  const timer = setTimeout(() => { const e = $('#ocrStep'); if (e) e.textContent += ' (la première lecture peut prendre jusqu\'à une minute)'; }, 12000);
  try {
    const r = await readNote(blobs, {
      forced,
      onStep: m => { const e = $('#ocrStep'); if (e) e.textContent = m; const p = $('#ocrPct'); if (p) p.textContent = ''; },
      onProgress: (p, status) => {
        const e = $('#ocrPct'); if (!e) return;
        const label = STATUS_FR[status] || '';
        e.textContent = (label && status !== 'recognizing text' ? label + ' ' : '') + (p != null ? Math.round(p * 100) + ' %' : '');
      },
    });
    if (r.flip && photos.recto) {   // billet lu à l'envers : on remet la photo à l'endroit
      const ph = photos.recto, b = await rotateBlob(ph.blob, 180);
      setPhoto('recto', b, undefined, { original: ph.original, cropped: ph.cropped });
    }
    applyOcr(r.match, r.text, r.script);
  } catch (e) {
    console.error(e);
    box.innerHTML = 'Reconnaissance impossible : ' + esc(e.message || e) + '. Saisis les informations à la main.';
  } finally { clearTimeout(timer); }
}

function applyGemini(r) {
  const f = form.elements;
  const type = ['actuel', 'ancienne', 'disparu', 'fantaisie'].includes(r.type) ? r.type : 'actuel';
  $('#fType').value = type;
  if (type === 'disparu') {
    if (r.disparu && DISPARUS.has(r.disparu)) $('#fDisparu').value = r.disparu;
    else { $('#fDisparu').value = 'autre'; f.disparuNom.value = r.disparu_nom || ''; }
  }
  if (r.pays_iso3 && PAYS.has(r.pays_iso3)) setPays(r.pays_iso3);
  if (type === 'fantaisie') f.fantaisieNom.value = r.fantaisie_nom || '';
  const set = (k, v) => { if (v != null && v !== '' && !f[k].value) f[k].value = v; };
  set('valeur', r.valeur); set('devise', r.devise); set('annee', r.annee); set('pick', r.pick); set('serie', r.serie);
  toggleTypeFields();
  const who = type === 'disparu' ? (DISPARUS.get(r.disparu)?.nom || r.disparu_nom) : type === 'fantaisie' ? r.fantaisie_nom : PAYS.get(r.pays_iso3)?.nom;
  $('#recog').innerHTML = `${ICON('sparkle')} <b>${esc(who || '?')}</b> — ${esc([r.valeur, r.devise, r.annee].filter(Boolean).join(' '))}
    <span class="hint">(${TYPE_LABEL[type]}, confiance ${Math.round((r.confiance || 0) * 100)} %)</span>
    <div class="hint">${esc(r.explication || '')}${r.banque ? ' · ' + esc(r.banque) : ''}</div>
    <div class="hint">Vérifie et corrige si besoin avant d'enregistrer.</div>`;
}

function applyOcr(m, text, script) {
  const box = $('#recog');
  const f = form.elements;
  if (m.annee && !f.annee.value) f.annee.value = m.annee;
  if (m.valeur && !f.valeur.value) f.valeur.value = m.valeur;
  const btns = [];
  for (const c of m.candidates) {
    if (c.kind === 'pays') btns.push({ html: `${flag(PAYS.get(c.id))} ${esc(PAYS.get(c.id).nom)}`, act: () => { if ($('#fType').value === 'disparu') $('#fType').value = 'actuel'; setPays(c.id); toggleTypeFields(); } });
    if (c.kind === 'disparu') btns.push({ html: `<span class="fl fl-none"><i class="ph-thin ph-bank"></i></span> ${esc(DISPARUS.get(c.id).nom)}`, act: () => { $('#fType').value = 'disparu'; $('#fDisparu').value = c.id; setPays(DISPARUS.get(c.id).successeurs[0]); toggleTypeFields(); } });
    if (c.kind === 'union') for (const id of UNIONS[c.id].membres) btns.push({ html: `${flag(PAYS.get(id))} ${esc(PAYS.get(id).nom)}`, act: () => { setPays(id); toggleTypeFields(); } });
  }
  if (btns.length && !$('#fPays').value) btns[0].act();
  guessCurrency(text);
  const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 140);
  const scr = script && script.id !== 'latin' ? ` <span class="hint">(écriture : ${esc(script.nom)})</span>` : '';
  box.innerHTML = (btns.length
    ? `${ICON('magnifying-glass')} Pays détecté${scr} — le premier est appliqué, touche le bon si besoin :<div class="sugg">${btns.slice(0, 10).map((b, i) => `<button type="button" data-i="${i}" class="${i === 0 ? 'best' : ''}">${b.html}</button>`).join('')}</div>`
    : `Aucun pays reconnu${scr}${snippet ? ` dans le texte lu (« ${esc(snippet)}… »)` : ''}. Choisis le pays à la main, ou relance en indiquant l'écriture du billet${settings.geminiKey ? '' : ' (ou ajoute une clé Gemini gratuite dans Réglages)'}.`)
    + `<div class="actions wrap" style="margin-top:8px">${scriptSelect()}<button type="button" class="btn" id="rerunRecog">${ICON('arrow-clockwise')} Relire</button></div>`;
  $('#rerunRecog').onclick = () => recognize($('#fScript').value);
  $$('#recog .sugg button').forEach(b => b.onclick = () => {
    btns[+b.dataset.i].act(); $$('#recog .sugg button').forEach(x => x.classList.toggle('best', x === b));
  });
}

// devise actuelle ou ancienne ? on cherche le nom de l'unité dans le texte lu
function guessCurrency(text) {
  const p = PAYS.get($('#fPays').value); if (!p || $('#fType').value === 'disparu') return;
  const t = ' ' + norm(text).replace(/[^a-z0-9]+/g, ' ') + ' ';
  const stem = d => norm(d.nom.split(' ')[0]).slice(0, 5);
  const hit = d => stem(d).length >= 3 && t.includes(' ' + stem(d));
  const cur = p.devises.find(hit), old = p.anciennes.find(hit);
  const f = form.elements;
  if (old && !cur) { $('#fType').value = 'ancienne'; if (!f.devise.value) f.devise.value = old.nom; toggleTypeFields(); }
  else if (cur && !f.devise.value) f.devise.value = cur.nom;
}

async function saveNote(e) {
  e.preventDefault();
  const f = form.elements;
  const type = $('#fType').value;
  const pays = $('#fPays').value;
  if ((type === 'actuel' || type === 'ancienne') && !pays) { toast('Choisis le pays du billet'); $('#fPaysInput').focus(); return; }
  if (type === 'disparu' && $('#fDisparu').value === 'autre' && !f.disparuNom.value.trim()) { toast('Indique le nom de l\'entité disparue'); return; }
  const n = editing ? { ...editing } : { id: uid(), cree: Date.now() };
  Object.assign(n, {
    type, pays: pays || '', disparu: type === 'disparu' ? $('#fDisparu').value : '',
    disparuNom: f.disparuNom.value.trim(), fantaisieNom: f.fantaisieNom.value.trim(),
    valeur: f.valeur.value.trim().replace(',', '.'), devise: f.devise.value.trim(), annee: f.annee.value.trim(),
    pick: f.pick.value.trim(), etat: f.etat.value, serie: f.serie.value.trim(), quantite: Math.max(1, +f.quantite.value || 1),
    acqDate: f.acqDate.value, acqSource: f.acqSource.value.trim(), acqPrix: f.acqPrix.value.trim(),
    aEchanger: f.aEchanger.checked, remarques: f.remarques.value.trim(), modifie: Date.now(),
  });
  if (type === 'disparu' && n.disparu === 'autre') n.successeurs = pays ? [pays] : [];
  n.photos = { ...(n.photos || {}) };
  for (const side of ['recto', 'verso']) {
    const ph = photos[side], old = n.photos[side];
    if (ph && !ph.id) { const id = uid(); await db.putImage(id, ph.blob); n.photos[side] = id; if (old) await db.delImage(old); }
    else if (!ph && old) { await db.delImage(old); delete n.photos[side]; }
  }
  if (photos.recto?.blob) {
    const img = await loadImage(photos.recto.blob);
    n.thumb = resize(img, 360, 0.72).dataURL();
  } else n.thumb = '';
  await db.putNote(n);
  const i = notes.findIndex(x => x.id === n.id);
  if (i >= 0) notes[i] = n; else notes.push(n);
  dlg.close();
  toast(editing ? 'Billet modifié' : `Billet ajouté : ${noteOrigin(n)}`);
  editing = null;
  renderAll();
  nextInQueue();
}
function nextInQueue() {
  if (queue.length) { const f = queue.shift(); setTimeout(() => openNoteForm(null, { photoFile: f }), 250); }
}

async function deleteNote() {
  if (!editing || !confirm('Supprimer ce billet ?')) return;
  for (const id of Object.values(editing.photos || {})) await db.delImage(id);
  await db.delNote(editing.id);
  notes = notes.filter(n => n.id !== editing.id);
  editing = null; dlg.close(); toast('Billet supprimé'); renderAll();
}

/* ================= combos de recherche ================= */
function combo(input, listEl, onPick, withFormer) {
  let hl = -1, items = [];
  const close = () => { listEl.hidden = true; hl = -1; };
  const draw = () => {
    items = searchCountries(input.value, 12, withFormer);
    listEl.innerHTML = items.map((r, i) => `<li data-i="${i}" class="${i === hl ? 'hl' : ''}">${r.kind === 'pays' ? flag(r.item) : '<span class=\"fl fl-none\"><i class=\"ph-thin ph-bank\"></i></span>'} ${esc(r.item.nom)}<small>${r.kind === 'pays' ? CAT_LABEL[r.item.cat] : 'disparu'}</small></li>`).join('');
    listEl.hidden = !items.length;
    $$('li', listEl).forEach(li => li.onmousedown = ev => { ev.preventDefault(); onPick(items[+li.dataset.i]); close(); });
  };
  input.addEventListener('input', () => { hl = -1; draw(); });
  input.addEventListener('focus', () => { if (input.value) draw(); });
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('keydown', ev => {
    if (listEl.hidden) return;
    if (ev.key === 'ArrowDown') { hl = Math.min(items.length - 1, hl + 1); draw(); ev.preventDefault(); }
    else if (ev.key === 'ArrowUp') { hl = Math.max(0, hl - 1); draw(); ev.preventDefault(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); const r = items[Math.max(0, hl)]; if (r) { onPick(r); close(); } }
    else if (ev.key === 'Escape') close();
  });
}

/* ================= navigation ================= */
function showView(v) {
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  history.replaceState(null, '', '#' + v);
  window.scrollTo({ top: 0 });
}

/* ================= export / import ================= */
const NATIVE = !!window.Capacitor?.isNativePlatform?.();
async function download(name, data, type) {
  if (NATIVE) {
    // appli Android : écriture dans Documents puis feuille de partage (Drive, mail, Fichiers…)
    try {
      const { Filesystem, Share } = window.Capacitor.Plugins;
      const r = await Filesystem.writeFile({ path: name, data, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true });
      toast('Enregistré dans Documents/' + name);
      await Share.share({ title: name, files: [r.uri] }).catch(() => {});
    } catch (e) { alert('Export impossible : ' + e.message); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
async function exportJson(withPhotos) {
  toast('Préparation de la sauvegarde…');
  const images = {};
  if (withPhotos) for (const n of notes) for (const id of Object.values(n.photos || {})) {
    const b = await db.getImage(id); if (b) images[id] = await blobToDataURL(b);
  }
  const { geminiKey, ...s } = settings;
  download(`billets-du-monde-${stamp()}${withPhotos ? '' : '-sans-photos'}.json`,
    JSON.stringify({ app: 'billets-du-monde', version: 1, date: new Date().toISOString(), settings: s, notes, images }), 'application/json');
}
function exportCsv() {
  const cols = ['type', 'pays_iso3', 'pays', 'emetteur', 'continent', 'valeur', 'devise', 'annee', 'pick', 'etat', 'serie', 'quantite', 'echange', 'acquisition', 'provenance', 'prix', 'remarques'];
  const rows = notes.map(n => { const p = PAYS.get(n.pays); return [TYPE_LABEL[n.type], n.pays, p?.nom, noteOrigin(n), p ? CONTS[p.cont] : '', n.valeur, n.devise, n.annee, n.pick, n.etat, n.serie, n.quantite, n.aEchanger ? 'oui' : '', n.acqDate, n.acqSource, n.acqPrix, n.remarques]; });
  const csv = [cols, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  download(`billets-du-monde-${stamp()}.csv`, '﻿' + csv, 'text/csv');
}
async function importJson(file) {
  try {
    const j = JSON.parse(await file.text());
    if (j.app !== 'billets-du-monde' || !Array.isArray(j.notes)) throw new Error('fichier non reconnu');
    if (!confirm(`Importer ${j.notes.length} billets ? Les billets existants sont conservés ; ceux qui ont le même identifiant sont remplacés.`)) return;
    for (const [id, d] of Object.entries(j.images || {})) await db.putImage(id, await dataURLToBlob(d));
    for (const n of j.notes) await db.putNote(n);
    notes = await db.allNotes(); renderAll(); toast(`${j.notes.length} billets importés`);
  } catch (e) { alert('Import impossible : ' + e.message); }
}

/* ================= réglages ================= */
const THEMES = [
  ['classique', 'Classique', 'Vert billet, crème', ['#1d4636', '#f5f0e3', '#2f7d5b', '#b8892b']],
  ['gravure', 'Gravure', 'Taille-douce, nuit et or', ['#0c1619', '#14242a', '#d4ad5f', '#efe5cc']],
  ['atlas', 'Atlas ancien', 'Parchemin et vermillon', ['#dcc79c', '#ecdfc1', '#b4583e', '#3a2a18']],
  ['epure', 'Épuré', 'Moderne, clair ou sombre', ['#ffffff', '#f6f7f9', '#4f46e5', '#0f172a']],
  ['album', 'Album', 'Timbres et tampons', ['#1b2539', '#f3eee4', '#2a6f6b', '#c9472b']],
];
function renderThemePicker() {
  const cur = document.documentElement.dataset.theme;
  $('#themePicker').innerHTML = THEMES.map(([id, nom, desc, c]) => `<button data-theme-id="${id}" class="${id === cur ? 'on' : ''}">
    <div class="sw4">${c.map(x => `<i style="background:${x}"></i>`).join('')}</div><span>${nom}<small>${desc}</small></span></button>`).join('');
  $$('#themePicker button').forEach(b => b.onclick = () => {
    settings.theme = b.dataset.themeId; saveSettings();
    document.documentElement.dataset.theme = settings.theme;
    const meta = document.querySelector('meta[name=theme-color]');
    meta.content = { classique: '#1d4636', gravure: '#0c1619', atlas: '#dcc79c', epure: '#f6f7f9', album: '#1b2539' }[settings.theme];
    renderThemePicker();
  });
}
function bindSettings() {
  renderThemePicker();
  const map = { sCrop: 'autoCrop', sRef: 'ref', sNoOwn: 'noOwn', sFormer: 'former', sUnion: 'union', sFantasy: 'fantasy', sKey: 'geminiKey', sModel: 'geminiModel' };
  for (const [elId, key] of Object.entries(map)) {
    const el = $('#' + elId);
    if (el.type === 'checkbox') el.checked = !!settings[key]; else el.value = settings[key] || '';
    el.addEventListener('change', () => {
      settings[key] = el.type === 'checkbox' ? el.checked : el.value.trim();
      if (key === 'geminiModel' && !settings[key]) settings[key] = 'gemini-3.8-flash';
      saveSettings(); renderAll();
    });
  }
  $('#sTestKey').onclick = async () => {
    const st = $('#sKeyStatus'); st.textContent = 'Test…';
    try {
      const m = await pickFlashModel($('#sKey').value.trim());
      if (m) { $('#sModel').value = m; settings.geminiModel = m; saveSettings(); }
      st.textContent = m ? `Clé valide. Modèle le plus récent disponible : ${m}` : 'Clé valide';
    } catch (e) { st.textContent = 'Erreur : ' + e.message; }
  };
  $('#exportJson').onclick = () => exportJson(true);
  $('#exportJsonLite').onclick = () => exportJson(false);
  $('#exportCsv').onclick = exportCsv;
  $('#importJson').onchange = e => e.target.files[0] && importJson(e.target.files[0]);
  $('#wipe').onclick = async () => {
    if (!confirm('Effacer TOUTE la collection de cet appareil ? Pense à exporter une sauvegarde avant.')) return;
    if (prompt('Tape EFFACER pour confirmer') !== 'EFFACER') return;
    await db.clear(); notes = []; renderAll(); toast('Collection effacée');
  };
  storageInfo();
}
async function storageInfo() {
  if (!navigator.storage?.estimate) return;
  const persisted = await navigator.storage.persisted?.();
  const { usage, quota } = await navigator.storage.estimate();
  $('#storageInfo').textContent = `Espace utilisé : ${(usage / 1e6).toFixed(1)} Mo sur ${(quota / 1e9).toFixed(1)} Go disponibles. ` +
    (persisted ? 'Stockage protégé contre l\'effacement automatique.' : 'Le navigateur peut effacer les données si l\'espace manque : installe l\'appli et exporte des sauvegardes.');
}

/* ================= démarrage ================= */
async function main() {
  fillFormerSelect();
  $('#cCont').innerHTML += Object.entries(CONTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  notes = await db.allNotes();

  $$('#tabs button').forEach(b => b.onclick = () => showView(b.dataset.view));
  for (const [sel, attr, fn] of [['#cFilter', 'f', renderCountries], ['#nType', 't', renderCollection]])
    $$(sel + ' button').forEach(b => b.onclick = () => { setFilter(sel, attr, b.dataset[attr]); fn(); });
  $$('#mapMode button').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === settings.mapMode);
    b.onclick = () => { settings.mapMode = b.dataset.mode; saveSettings(); setFilter('#mapMode', 'mode', b.dataset.mode); renderMap(); };
  });
  $('#cCont').onchange = renderCountries; $('#cShowOut').onchange = renderCountries;
  ['#nTrade', '#nSort'].forEach(s => $(s).onchange = renderCollection);
  $('#nSearch').oninput = renderCollection;

  combo($('#search'), $('#searchResults'), r => { $('#search').value = ''; r.kind === 'pays' ? openSheet(r.item.id) : openFormer(r.item.id); }, true);
  combo($('#fPaysInput'), $('.combo .results'), r => setPays(r.item.id), false);
  $('#fPaysInput').addEventListener('input', () => { if (!$('#fPaysInput').value) $('#fPays').value = ''; });

  $('#countrySheet').addEventListener('click', e => { if (e.target.id === 'countrySheet' || e.target.closest('[data-close]')) closeSheet(); });
  $('#viewer [data-close]').onclick = () => $('#viewer').close();
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#countrySheet').hidden && !dlg.open) closeSheet(); });

  $('#copyMissing').onclick = async () => { await navigator.clipboard.writeText(missingText()); toast('Liste copiée'); };
  $('#shareMissing').onclick = async () => {
    const text = missingText();
    if (navigator.share) navigator.share({ title: 'Billets recherchés', text }).catch(() => {});
    else { await navigator.clipboard.writeText(text); toast('Liste copiée (partage non disponible)'); }
  };

  // bouton +
  const fab = $('#fab');
  const warm = () => warmOCR();
  $('#fabBtn').onclick = () => { fab.classList.toggle('open'); $('#fabMenu').hidden = !fab.classList.contains('open'); warm(); };
  const closeFab = () => { fab.classList.remove('open'); $('#fabMenu').hidden = true; };
  $('#manualAdd').onclick = () => { closeFab(); openNoteForm(null, currentCountry ? { pays: currentCountry } : {}); };
  $('#photoInput').onchange = e => { closeFab(); const f = e.target.files[0]; e.target.value = ''; if (f) openNoteForm(null, { photoFile: f }); };
  $('#photoInput')._handle = blob => { closeFab(); openNoteForm(null, { photoFile: blob }); };
  $('#photoMulti').onchange = e => {
    closeFab(); const fs = [...e.target.files]; e.target.value = '';
    if (!fs.length) return;
    queue = fs.slice(1);
    if (fs.length > 1) toast(`${fs.length} photos : elles vont s'ouvrir l'une après l'autre`);
    openNoteForm(null, { photoFile: fs[0] });
  };

  // formulaire
  $('#fType').onchange = toggleTypeFields;
  $('#fDisparu').onchange = () => { toggleTypeFields(); const d = DISPARUS.get($('#fDisparu').value); if (d && !$('#fPays').value) setPays(d.successeurs[0]); };
  form.addEventListener('submit', saveNote);
  $$('[data-cancel]', form).forEach(b => b.onclick = () => { dlg.close(); editing = null; queue = []; });
  $('#noteDelete').onclick = deleteNote;
  $$('.ph').forEach(box => {
    const side = box.dataset.side;
    const useBlob = async f => {
      await addPhoto(side, f);
      if (side === 'recto' && !editing && !$('#fPays').value) recognize(); else addAnalyzeButton();
    };
    $$('input[type=file]', box).forEach(inp => {
      inp.onchange = () => { const f = inp.files[0]; inp.value = ''; if (f) useBlob(f); };
      inp._handle = useBlob;
    });
    box.querySelector('.rm').onclick = () => setPhoto(side, null);
    box.querySelector('.rot').onclick = async () => {
      const ph = photos[side]; if (!ph) return;
      const bm = await createImageBitmap(ph.blob); const land = bm.width >= bm.height; bm.close?.();
      setPhoto(side, await rotateBlob(ph.blob, land ? 180 : 90), undefined, { original: ph.original, cropped: ph.cropped });
    };
    box.querySelector('.crp').onclick = () => cropPhoto(side);
  });

  // appli Android : l'appareil photo natif (le sélecteur de fichiers du WebView ouvre la galerie)
  if (NATIVE && window.Capacitor.Plugins.Camera) {
    $$('input[type=file][capture]').forEach(inp => inp.addEventListener('click', async e => {
      e.preventDefault();
      try {
        const r = await window.Capacitor.Plugins.Camera.takePhoto({ quality: 85, targetWidth: 2000, targetHeight: 2000, saveToGallery: false, correctOrientation: true });
        const blob = await (await fetch(r.webPath)).blob();
        inp._handle?.(blob);
      } catch (err) {
        if (!/cancel/i.test(err?.message || '')) toast('Appareil photo indisponible : ' + (err?.message || err));
      }
    }));
  }

  bindSettings();
  const v = location.hash.slice(1);
  if (['map', 'countries', 'missing', 'collection', 'settings'].includes(v)) showView(v);
  renderAll();

  mapApi = await initMap($('#map'), { onSelect: id => openSheet(id, false), tip: $('#tip') });
  $('#mapLoading').remove();
  $('#zin').onclick = () => mapApi.zoomBy(1.8);
  $('#zout').onclick = () => mapApi.zoomBy(1 / 1.8);
  $('#zreset').onclick = () => mapApi.reset();
  renderMap();

  if (navigator.storage?.persist) navigator.storage.persist().then(storageInfo);
  if (!settings.geminiKey) (window.requestIdleCallback || (f => setTimeout(f, 3000)))(() => warmOCR(), { timeout: 6000 });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
main();
