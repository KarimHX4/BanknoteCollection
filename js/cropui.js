// Éditeur de recadrage manuel : 4 coins à placer sur les bords du billet, rotation, redressement de perspective.
// Le redressement est calculé en JavaScript (homographie), sans bibliothèque lourde.

const $ = s => document.querySelector(s);

function solve(A, b) { // élimination de Gauss
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let m = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
    [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
// homographie qui envoie les points src[i] sur dst[i]
function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  return [...solve(A, b), 1];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** redresse le quadrilatère quad (coins HG, HD, BD, BG en pixels de la source) */
function warp(srcCanvas, quad, maxSide = 1800) {
  let w = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2;
  let h = (dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2;
  const k = Math.min(1, maxSide / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
  const H = homography([[0, 0], [w, 0], [w, h], [0, h]], quad); // sortie -> source
  const S = srcCanvas.getContext('2d').getImageData(0, 0, srcCanvas.width, srcCanvas.height);
  const sw = S.width, sh = S.height, sd = S.data;
  const out = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const O = out.getContext('2d').createImageData(w, h), od = O.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const z = H[6] * x + H[7] * y + H[8];
      let sx = (H[0] * x + H[1] * y + H[2]) / z, sy = (H[3] * x + H[4] * y + H[5]) / z;
      sx = Math.min(Math.max(sx, 0), sw - 1.001); sy = Math.min(Math.max(sy, 0), sh - 1.001);
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        od[o + c] = (sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx) * (1 - fy) + (sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx) * fy;
      }
      od[o + 3] = 255;
    }
  }
  out.getContext('2d').putImageData(O, 0, 0);
  return out;
}
function rotateCanvas(c, deg) {
  const r = ((deg % 360) + 360) % 360;
  const o = Object.assign(document.createElement('canvas'), r % 180 ? { width: c.height, height: c.width } : { width: c.width, height: c.height });
  const g = o.getContext('2d'); g.translate(o.width / 2, o.height / 2); g.rotate(r * Math.PI / 180); g.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}
const toBlob = c => new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));

/**
 * Ouvre l'éditeur. Renvoie un Blob recadré, ou null si l'utilisateur garde la photo telle quelle.
 * opts.detect : fonction facultative (blob) -> quad en pixels, pour le bouton « Détecter les bords »
 */
export async function cropEditor(blob, opts = {}) {
  const bm = await createImageBitmap(blob);
  let base = Object.assign(document.createElement('canvas'), { width: bm.width, height: bm.height });
  base.getContext('2d').drawImage(bm, 0, 0); bm.close?.();
  const dlg = $('#cropDialog'), stage = $('#cropStage'), cv = $('#cropCanvas'), svg = $('#cropSvg');
  const loupe = $('#cropLoupe'), slider = $('#cropAngle'), angLabel = $('#cropAngleVal');
  let angle = 0, src = base, quad, scale = 1;

  // redressement fin : image tournée d'un angle quelconque, dans un cadre agrandi
  const fineRotate = (c, deg) => {
    if (!deg) return c;
    const r = deg * Math.PI / 180, cos = Math.abs(Math.cos(r)), sin = Math.abs(Math.sin(r));
    const o = Object.assign(document.createElement('canvas'), { width: Math.round(c.width * cos + c.height * sin), height: Math.round(c.width * sin + c.height * cos) });
    const g = o.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, o.width, o.height);
    g.translate(o.width / 2, o.height / 2); g.rotate(r); g.drawImage(c, -c.width / 2, -c.height / 2);
    return o;
  };
  // passage d'un point entre l'image tournée (angle a) et l'image de base
  const toBase = ([x, y], a, S) => { const r = -a * Math.PI / 180, dx = x - S.width / 2, dy = y - S.height / 2;
    return [dx * Math.cos(r) - dy * Math.sin(r) + base.width / 2, dx * Math.sin(r) + dy * Math.cos(r) + base.height / 2]; };
  const fromBase = ([x, y], a, S) => { const r = a * Math.PI / 180, dx = x - base.width / 2, dy = y - base.height / 2;
    return [dx * Math.cos(r) - dy * Math.sin(r) + S.width / 2, dx * Math.sin(r) + dy * Math.cos(r) + S.height / 2]; };

  const reset = () => { const mx = src.width * 0.06, my = src.height * 0.06; quad = [[mx, my], [src.width - mx, my], [src.width - mx, src.height - my], [mx, src.height - my]]; };
  reset();

  const layout = () => {
    const r = stage.getBoundingClientRect();
    scale = Math.min(r.width / src.width, r.height / src.height);
    cv.width = Math.round(src.width * scale); cv.height = Math.round(src.height * scale);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    svg.setAttribute('width', cv.width); svg.setAttribute('height', cv.height);
    svg.style.width = cv.width + 'px'; svg.style.height = cv.height + 'px';
    draw();
  };
  const draw = () => {
    const P = quad.map(([x, y]) => [x * scale, y * scale]);
    const poly = P.map(p => p.join(',')).join(' ');
    // grille d'aide pour le redressement
    let grid = '';
    for (let i = 1; i < 8; i++) {
      const x = cv.width * i / 8, y = cv.height * i / 8;
      grid += `<line x1="${x}" y1="0" x2="${x}" y2="${cv.height}"/><line x1="0" y1="${y}" x2="${cv.width}" y2="${y}"/>`;
    }
    svg.innerHTML = `<defs><mask id="cm"><rect width="100%" height="100%" fill="white"/><polygon points="${poly}" fill="black"/></mask></defs>
      <g stroke="rgba(255,255,255,.22)" stroke-width="1" pointer-events="none">${grid}</g>
      <rect width="100%" height="100%" fill="rgba(0,0,0,.5)" mask="url(#cm)" pointer-events="none"/>
      <polygon points="${poly}" fill="none" stroke="var(--gold)" stroke-width="2"/>
      ${P.map((p, i) => `<circle data-i="${i}" cx="${p[0]}" cy="${p[1]}" r="16" fill="${i === drag ? 'rgba(214,179,106,.5)' : 'rgba(214,179,106,.25)'}" stroke="var(--gold)" stroke-width="2.5"/>
        <circle cx="${p[0]}" cy="${p[1]}" r="3" fill="var(--gold)" pointer-events="none"/>`).join('')}`;
  };

  // loupe : agrandit la zone autour du coin déplacé (placée à l'opposé du doigt)
  const ZOOM = 3, LS = 130;
  loupe.width = loupe.height = LS * 2;   // net sur écran haute densité
  const showLoupe = i => {
    const [x, y] = quad[i];
    const g = loupe.getContext('2d'), half = LS / ZOOM;   // demi-largeur de la zone, en pixels de la source vue à l'écran
    const srcHalf = half / scale;
    g.fillStyle = '#000'; g.fillRect(0, 0, LS * 2, LS * 2);
    g.imageSmoothingEnabled = true;
    g.drawImage(src, x - srcHalf, y - srcHalf, srcHalf * 2, srcHalf * 2, 0, 0, LS * 2, LS * 2);
    // bords du quadrilatère dans la loupe
    const map = ([px, py]) => [(px - (x - srcHalf)) / (srcHalf * 2) * LS * 2, (py - (y - srcHalf)) / (srcHalf * 2) * LS * 2];
    g.strokeStyle = '#d6b36a'; g.lineWidth = 3; g.beginPath();
    quad.forEach((q, k) => { const [mx, my] = map(q); k ? g.lineTo(mx, my) : g.moveTo(mx, my); }); g.closePath(); g.stroke();
    // réticule
    g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 2; g.beginPath();
    g.moveTo(LS - 22, LS); g.lineTo(LS + 22, LS); g.moveTo(LS, LS - 22); g.lineTo(LS, LS + 22); g.stroke();
    // position : dans le coin de l'écran opposé au point touché
    const r = stage.getBoundingClientRect(), c = cv.getBoundingClientRect();
    const sx = c.left + x * scale, sy = c.top + y * scale;
    loupe.style.left = (sx < r.left + r.width / 2 ? r.right - LS - 10 : r.left + 10) - r.left + 'px';
    loupe.style.top = (sy < r.top + LS + 40 ? r.bottom - LS - 10 : r.top + 10) - r.top + 'px';
    loupe.hidden = false;
  };

  let drag = -1;
  const toImg = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; };
  svg.onpointerdown = e => {
    const p = toImg(e);
    // coin le plus proche (même si on ne touche pas exactement le cercle)
    let best = -1, bd = 1e9;
    quad.forEach((q, i) => { const d = dist(q, p) * scale; if (d < bd) { bd = d; best = i; } });
    if (bd < 60) { drag = best; svg.setPointerCapture(e.pointerId); e.preventDefault(); draw(); showLoupe(drag); }
  };
  svg.onpointermove = e => {
    if (drag < 0) return;
    const [x, y] = toImg(e);
    quad[drag] = [Math.min(Math.max(x, 0), src.width), Math.min(Math.max(y, 0), src.height)];
    draw(); showLoupe(drag);
  };
  svg.onpointerup = svg.onpointercancel = () => { drag = -1; loupe.hidden = true; draw(); };

  const setAngle = a => {
    const old = angle, oldSrc = src;
    const qb = quad.map(p => toBase(p, old, oldSrc));
    angle = a; src = fineRotate(base, angle);
    quad = qb.map(p => fromBase(p, angle, src));
    slider.value = angle; angLabel.textContent = (angle > 0 ? '+' : '') + angle.toLocaleString('fr-FR') + '°';
    layout();
  };
  let raf = 0;
  slider.oninput = () => { cancelAnimationFrame(raf); const v = +slider.value; raf = requestAnimationFrame(() => setAngle(v)); };
  $('#cropAngleReset').onclick = () => setAngle(0);
  const rotate = deg => { base = rotateCanvas(base, deg); angle = 0; src = base; slider.value = 0; angLabel.textContent = '0°'; reset(); layout(); };
  // remet les coins dans l'ordre HG, HD, BD, BG
  const reorder = () => {
    const s = quad.map(p => p[0] + p[1]), d = quad.map(p => p[1] - p[0]);
    quad = [quad[s.indexOf(Math.min(...s))], quad[d.indexOf(Math.min(...d))], quad[s.indexOf(Math.max(...s))], quad[d.indexOf(Math.max(...d))]];
  };

  return new Promise(resolve => {
    const finish = async ok => {
      window.removeEventListener('resize', layout);
      if (!ok) { dlg.close(); return resolve(null); }
      $('#cropOk').disabled = true; $('#cropOk').innerHTML = '<span class="spin"></span>Redressement…';
      await new Promise(r => setTimeout(r, 30));
      reorder();
      let out = warp(src, quad);
      if (out.height > out.width) out = rotateCanvas(out, 90);   // toujours à l'horizontale
      const b = await toBlob(out);
      $('#cropOk').disabled = false; $('#cropOk').textContent = 'Valider';
      dlg.close(); resolve(b);
    };
    $('#cropOk').onclick = () => finish(true);
    $('#cropSkip').onclick = () => finish(false);
    dlg.oncancel = e => { e.preventDefault(); finish(false); };
    $('#cropRotL').onclick = () => rotate(-90);
    $('#cropRotR').onclick = () => rotate(90);
    $('#cropAll').onclick = () => { quad = [[0, 0], [src.width, 0], [src.width, src.height], [0, src.height]]; draw(); };
    slider.value = 0; angLabel.textContent = '0°'; loupe.hidden = true;
    const det = $('#cropDetect');
    det.hidden = !opts.detect;
    det.onclick = async () => {
      det.disabled = true; const t = det.innerHTML; det.innerHTML = '<span class="spin"></span>Détection…';
      try { const q = await opts.detect(await toBlob(src)); if (q) { quad = q; reorder(); draw(); } else opts.toast?.('Bords non trouvés : place les coins à la main'); }
      catch (e) { opts.toast?.('Détection impossible'); }
      det.disabled = false; det.innerHTML = t;
    };
    dlg.showModal();
    requestAnimationFrame(layout);
    window.addEventListener('resize', layout);
  });
}
