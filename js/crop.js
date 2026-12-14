// Recadrage automatique d'un billet : détection du rectangle, redressement (perspective) et mise à l'horizontale
// OpenCV.js (lib/opencv) est chargé à la première utilisation.

let cvP = null;
export function loadCV() {
  if (cvP) return cvP;
  cvP = new Promise((res, rej) => {
    const done = () => {
      // le module Emscripten est un « thenable » qui se résout avec lui-même : on attend que cv.Mat existe
      const t0 = Date.now();
      const tick = () => {
        const cv = window.cv;
        if (cv && cv.Mat) { if (typeof cv.then === 'function') delete cv.then; return res(cv); }
        if (Date.now() - t0 > 30000) { cvP = null; return rej(new Error('Module de recadrage trop long à démarrer')); }
        setTimeout(tick, 50);
      };
      tick();
    };
    if (window.cv) return done();
    const s = document.createElement('script');
    s.src = 'lib/opencv/opencv.js';
    s.onload = done;
    s.onerror = () => { cvP = null; rej(new Error('Module de recadrage introuvable')); };
    document.head.appendChild(s);
  });
  return cvP;
}

function imgFromBlob(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { res(im); URL.revokeObjectURL(u); };
    im.onerror = rej; im.src = u;
  });
}
const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const toBlob = (c, q = 0.9) => new Promise(r => c.toBlob(r, 'image/jpeg', q));

// ordonne 4 points : haut-gauche, haut-droit, bas-droit, bas-gauche
function order(pts) {
  const s = pts.map(p => p.x + p.y), d = pts.map(p => p.y - p.x);
  return [pts[s.indexOf(Math.min(...s))], pts[d.indexOf(Math.min(...d))], pts[s.indexOf(Math.max(...s))], pts[d.indexOf(Math.max(...d))]];
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Cherche le quadrilatère du billet dans une image réduite. Renvoie 4 points (coordonnées de l'image réduite) ou null. */
function findQuad(cv, src) {
  const W = src.cols, H = src.rows, A = W * H;
  const gray = new cv.Mat(), blur = new cv.Mat(), edges = new cv.Mat(), tmp = new cv.Mat();
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
  const candidates = [];
  const scan = bin => {
    const contours = new cv.MatVector(), hier = new cv.Mat();
    cv.findContours(bin, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      if (area > A * 0.12 && area < A * 0.985) {
        const hull = new cv.Mat(); cv.convexHull(c, hull);
        const peri = cv.arcLength(hull, true);
        let pts = null;
        for (const eps of [0.02, 0.03, 0.045, 0.06]) {
          const ap = new cv.Mat(); cv.approxPolyDP(hull, ap, eps * peri, true);
          if (ap.rows === 4) { pts = []; for (let k = 0; k < 4; k++) pts.push({ x: ap.data32S[k * 2], y: ap.data32S[k * 2 + 1] }); }
          ap.delete(); if (pts) break;
        }
        if (!pts) { // repli : plus petit rectangle englobant
          const r = cv.minAreaRect(hull);
          pts = cv.RotatedRect.points(r).map(p => ({ x: p.x, y: p.y }));
        }
        const o = order(pts);
        const w = (dist(o[0], o[1]) + dist(o[3], o[2])) / 2, h = (dist(o[0], o[3]) + dist(o[1], o[2])) / 2;
        const ratio = Math.max(w, h) / Math.max(1, Math.min(w, h));
        // un billet fait entre ~1,4 et ~3 fois plus long que large
        const ratioScore = ratio >= 1.3 && ratio <= 3.2 ? 1 : 0.35;
        const fill = area / Math.max(1, w * h); // proche de 1 si vraiment rectangulaire
        candidates.push({ pts: o, score: (area / A) * ratioScore * Math.min(1, fill + 0.1) });
        hull.delete();
      }
      c.delete();
    }
    contours.delete(); hier.delete();
  };
  // 1) contours (Canny) — 2) seuillage d'Otsu dans les deux sens
  cv.Canny(blur, edges, 30, 110);
  cv.dilate(edges, tmp, cv.Mat.ones(5, 5, cv.CV_8U)); scan(tmp);
  cv.threshold(blur, tmp, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
  cv.morphologyEx(tmp, tmp, cv.MORPH_CLOSE, cv.Mat.ones(9, 9, cv.CV_8U)); scan(tmp);
  cv.bitwise_not(tmp, tmp); scan(tmp);
  gray.delete(); blur.delete(); edges.delete(); tmp.delete();
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.pts || null;
}

/** Détecte les 4 coins du billet (pixels de l'image), ou null */
export async function detectQuad(blob) {
  const cv = await loadCV();
  const im = await createImageBitmap(blob);
  const k = Math.min(1, 900 / Math.max(im.width, im.height));
  const small = canvasOf(Math.round(im.width * k), Math.round(im.height * k));
  small.getContext('2d').drawImage(im, 0, 0, small.width, small.height); im.close?.();
  const src = cv.imread(small);
  try { const q = findQuad(cv, src); return q ? q.map(p => [p.x / k, p.y / k]) : null; } finally { src.delete(); }
}

/**
 * Recadre et redresse la photo d'un billet.
 * Renvoie { blob, cropped: bool } — le billet est toujours rendu à l'horizontale.
 */
export async function autoCrop(blob) {
  const cv = await loadCV();
  const im = await createImageBitmap(blob);
  const W = im.width, H = im.height;
  const k = Math.min(1, 900 / Math.max(W, H));
  const small = canvasOf(Math.round(W * k), Math.round(H * k));
  small.getContext('2d').drawImage(im, 0, 0, small.width, small.height);
  const src = cv.imread(small);
  let quad = null;
  try { quad = findQuad(cv, src); } finally { src.delete(); }

  const full = canvasOf(W, H); full.getContext('2d').drawImage(im, 0, 0);
  let out;
  if (quad) {
    const P = quad.map(p => ({ x: p.x / k, y: p.y / k }));
    const w = Math.round(Math.max(dist(P[0], P[1]), dist(P[3], P[2])));
    const h = Math.round(Math.max(dist(P[0], P[3]), dist(P[1], P[2])));
    const s = cv.imread(full), d = new cv.Mat();
    const from = cv.matFromArray(4, 1, cv.CV_32FC2, P.flatMap(p => [p.x, p.y]));
    const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
    const M = cv.getPerspectiveTransform(from, to);
    cv.warpPerspective(s, d, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    out = canvasOf(w, h); cv.imshow(out, d);
    s.delete(); d.delete(); from.delete(); to.delete(); M.delete();
  } else out = full;
  out = landscape(out);
  im.close?.();
  return { blob: await toBlob(out), cropped: !!quad };
}

/** Met une image à l'horizontale (rotation de 90° si elle est plus haute que large) */
function landscape(c) {
  if (c.width >= c.height) return c;
  return rotateCanvas(c, 90);
}
function rotateCanvas(c, deg) {
  const r = ((deg % 360) + 360) % 360;
  const o = r % 180 ? canvasOf(c.height, c.width) : canvasOf(c.width, c.height);
  const g = o.getContext('2d');
  g.translate(o.width / 2, o.height / 2); g.rotate(r * Math.PI / 180);
  g.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}

/** Rotation manuelle d'une image (90 ou 180°) */
export async function rotateBlob(blob, deg) {
  const im = await imgFromBlob(blob);
  const c = canvasOf(im.naturalWidth, im.naturalHeight); c.getContext('2d').drawImage(im, 0, 0);
  return toBlob(rotateCanvas(c, deg));
}
