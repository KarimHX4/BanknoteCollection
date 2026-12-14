// Calcul de la couverture : quels pays sont « possédés », lesquels sont manquants
import { REF } from './data.js';

export const PAYS = new Map(REF.pays.map(p => [p.id, p]));
export const DISPARUS = new Map(REF.disparus.map(d => [d.id, d]));
export const UNIONS = REF.unions;
export const CONTS = REF.continents;

// drapeau dessiné (SVG local) ; icône neutre pour les entités sans drapeau ISO
export const flag = p => (!p || !p.iso2 || p.iso2.length !== 2)
  ? '<span class="fl fl-none"><i class="ph-thin ph-flag"></i></span>'
  : `<span class="fl" style="background-image:url(lib/flags/${p.iso2.toLowerCase()}.svg)"></span>`;
export const ICON = n => `<i class="ph-thin ph-${n}" aria-hidden="true"></i>`;
export const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const CAT_LABEL = { onu: 'ONU', obs: 'Observateur ONU', partiel: 'Reconnaissance limitée', terr: 'Territoire émetteur', dep: 'Territoire' };
export const TYPE_LABEL = { actuel: 'Devise actuelle', ancienne: 'Ancienne devise', disparu: 'Pays disparu', fantaisie: 'Fantaisie' };

const REF_CATS = { onu: ['onu'], onu_obs: ['onu', 'obs'], etats: ['onu', 'obs', 'partiel'], tous: ['onu', 'obs', 'partiel', 'terr'] };
export const REF_LABEL = { onu: 'États membres de l\'ONU', onu_obs: 'ONU + observateurs', etats: 'ONU + États à reconnaissance limitée', tous: 'États + territoires émetteurs' };

export function inReference(p, s) { return REF_CATS[s.ref].includes(p.cat); }

/** Nom lisible de l'émetteur d'un billet */
export function noteOrigin(n) {
  if (n.type === 'disparu') return n.disparu === 'autre' ? (n.disparuNom || 'Pays disparu') : (DISPARUS.get(n.disparu)?.nom || 'Pays disparu');
  if (n.type === 'fantaisie') return n.fantaisieNom || 'Billet fantaisiste';
  return PAYS.get(n.pays)?.nom || '—';
}
export function noteFlag(n) {
  if (n.type === 'disparu') return '<span class="fl fl-none"><i class="ph-thin ph-bank"></i></span>';
  if (n.type === 'fantaisie') return '<span class="fl fl-none"><i class="ph-thin ph-mask-happy"></i></span>';
  return flag(PAYS.get(n.pays));
}

/**
 * Pour chaque pays : { direct:[notes], indirect:[notes] }
 * direct = compte pour l'objectif ; indirect = affiché en hachuré (pays disparu / union non comptés)
 */
export function coverage(notes, s, mode = s.mapMode) {
  const cov = new Map();
  const add = (id, n, kind) => {
    if (!PAYS.has(id)) return;
    if (!cov.has(id)) cov.set(id, { direct: [], indirect: [] });
    cov.get(id)[kind].push(n);
  };
  for (const n of notes) {
    if (n.type === 'actuel' || n.type === 'ancienne') {
      if (mode === 'current' && n.type !== 'actuel') { add(n.pays, n, 'indirect'); continue; }
      add(n.pays, n, 'direct');
      const p = PAYS.get(n.pays);
      const u = p?.union && UNIONS[p.union];
      if (u && n.type === 'actuel') {
        for (const m of u.membres) if (m !== n.pays) add(m, n, s.union ? 'direct' : 'indirect');
      }
    } else if (n.type === 'disparu') {
      const d = DISPARUS.get(n.disparu);
      const succ = d ? d.successeurs : (n.successeurs || []);
      const kind = mode === 'current' ? 'indirect' : (d?.renomme || s.former) ? 'direct' : 'indirect';
      for (const id of succ) add(id, n, kind);
    } else if (n.type === 'fantaisie' && n.pays) {
      add(n.pays, n, s.fantasy && mode !== 'current' ? 'direct' : 'indirect');
    }
  }
  return cov;
}

/** statut d'un pays : own | ind | miss | out */
export function status(p, cov, s) {
  const c = cov.get(p.id);
  if (c && c.direct.length) return 'own';
  if (c && c.indirect.length) return inReference(p, s) ? 'ind' : 'out';
  return inReference(p, s) ? 'miss' : 'out';
}

export function totals(notes, s) {
  const cov = coverage(notes, s, 'all');
  let owned = 0, total = 0;
  const byCont = {};
  for (const k of Object.keys(CONTS)) byCont[k] = { owned: 0, total: 0 };
  for (const p of REF.pays) {
    if (!inReference(p, s)) continue;
    const own = !!cov.get(p.id)?.direct.length;
    if (s.noOwn && p.sansBillet && !own) continue;
    total++; byCont[p.cont].total++;
    if (own) { owned++; byCont[p.cont].owned++; }
  }
  return { owned, total, byCont, cov };
}

/** Liste des pays manquants (dans le référentiel) */
export function missingList(notes, s) {
  const cov = coverage(notes, s, 'all');
  return REF.pays.filter(p => inReference(p, s) && !cov.get(p.id)?.direct.length && !(s.noOwn && p.sansBillet))
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

export function searchCountries(q, limit = 12, withFormer = false) {
  const nq = norm(q).trim();
  if (!nq) return [];
  const out = [];
  for (const p of REF.pays) {
    const a = norm(p.nom), b = norm(p.en);
    let sc = a.startsWith(nq) ? 3 : b.startsWith(nq) ? 2 : (a.includes(nq) || b.includes(nq)) ? 1 : 0;
    if (!sc && p.kw.some(k => norm(k).startsWith(nq))) sc = 0.5;
    if (sc) out.push({ kind: 'pays', item: p, sc });
  }
  if (withFormer) for (const d of REF.disparus) {
    const a = norm(d.nom);
    const sc = a.startsWith(nq) ? 2.5 : a.includes(nq) ? 1 : 0;
    if (sc) out.push({ kind: 'disparu', item: d, sc });
  }
  return out.sort((x, y) => y.sc - x.sc || x.item.nom.localeCompare(y.item.nom, 'fr')).slice(0, limit);
}
