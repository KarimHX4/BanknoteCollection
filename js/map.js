// Carte du monde (d3 + topojson), zoom/déplacement, petits pays en pastilles
/* global d3, topojson */
import { PAYS } from './logic.js';

let svg, g, zoom, paths, dots, projection, pathGen, onClick, tipEl, wrap;
let currentK = 1, MAP_W = 960, MAP_H = 500;

export async function initMap(el, { onSelect, tip }) {
  svg = d3.select(el); onClick = onSelect; tipEl = tip; wrap = el.parentElement;
  const topo = await (await fetch('data/world.json')).json();
  const fc = topojson.feature(topo, topo.objects.countries);
  const feats0 = fc.features.filter(f => PAYS.has(f.id));
  // cadrage sur les terres (sans l'Antarctique) : plus de place pour les pays
  const W = 960;
  projection = d3.geoNaturalEarth1().fitWidth(W - 12, { type: 'FeatureCollection', features: feats0 });
  pathGen = d3.geoPath(projection);
  const [[, by0], [, by1]] = pathGen.bounds({ type: 'FeatureCollection', features: feats0 });
  projection.translate([projection.translate()[0] + 6, projection.translate()[1] - by0 + 6]);
  const H = Math.ceil(by1 - by0 + 12);
  MAP_W = W; MAP_H = H;
  svg.attr('viewBox', `0 0 ${W} ${H}`).attr('preserveAspectRatio', 'xMidYMid meet').style('aspect-ratio', `${W} / ${H}`);

  const defs = svg.append('defs');
  const pat = defs.append('pattern').attr('id', 'hatch').attr('patternUnits', 'userSpaceOnUse')
    .attr('width', 4).attr('height', 4).attr('patternTransform', 'rotate(45)');
  pat.append('rect').attr('width', 4).attr('height', 4).style('fill', 'var(--miss)');
  pat.append('rect').attr('width', 2).attr('height', 4).style('fill', 'var(--own)').attr('opacity', .55);

  g = svg.append('g');
  g.append('rect').attr('width', W).attr('height', H).attr('fill', 'transparent');
  const feats = feats0;
  paths = g.append('g').selectAll('path').data(feats).join('path')
    .attr('class', 'c miss').attr('d', pathGen);

  // pastilles : pays minuscules à l'échelle mondiale + entités sans contour
  const smallIds = new Set();
  const areaById = d3.rollup(feats, v => d3.sum(v, f => pathGen.area(f)), f => f.id);
  const dotData = [];
  for (const [id, a] of areaById) if (a < 4) smallIds.add(id);
  for (const id of smallIds) {
    const fs = feats.filter(f => f.id === id);
    const big = fs.reduce((m, f) => pathGen.area(f) > pathGen.area(m) ? f : m, fs[0]);
    dotData.push({ id, xy: pathGen.centroid(big) });
  }
  for (const p of PAYS.values()) if (p.pt && !areaById.has(p.id)) dotData.push({ id: p.id, xy: projection(p.pt) });
  dots = g.append('g').selectAll('circle').data(dotData.filter(d => d.xy && !isNaN(d.xy[0]))).join('circle')
    .attr('class', 'dot miss').attr('cx', d => d.xy[0]).attr('cy', d => d.xy[1]).attr('r', 2.6);

  const all = g.selectAll('path.c, circle.dot');
  all.on('click', (e, d) => { e.stopPropagation(); onClick(d.id); })
    .on('mousemove', (e, d) => showTip(e, d.id))
    .on('mouseleave', () => { tipEl.hidden = true; });

  zoom = d3.zoom().scaleExtent([1, 60]).translateExtent([[-100, -60], [W + 100, H + 60]])
    .on('zoom', e => {
      g.attr('transform', e.transform); currentK = e.transform.k;
      dots.attr('r', 2.6 / Math.sqrt(currentK) + 0.4 / currentK);
    });
  svg.call(zoom).on('dblclick.zoom', null);
  return { zoomBy: k => svg.transition().duration(300).call(zoom.scaleBy, k), reset: () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity) };
}

let labelFn = () => '';
export function setTipLabel(fn) { labelFn = fn; }
function showTip(e, id) {
  const r = wrap.getBoundingClientRect();
  tipEl.innerHTML = labelFn(id);
  tipEl.hidden = false;
  const x = e.clientX - r.left + 12, y = e.clientY - r.top + 12;
  tipEl.style.left = Math.min(x, r.width - tipEl.offsetWidth - 6) + 'px';
  tipEl.style.top = Math.min(y, r.height - 40) + 'px';
}

export function paint(statusOf) {
  if (!paths) return;
  paths.attr('class', d => 'c ' + statusOf(d.id));
  dots.attr('class', d => 'dot ' + statusOf(d.id));
}

export function select(id) {
  if (!paths) return;
  paths.classed('sel', d => d.id === id);
  dots.classed('sel', d => d.id === id);
}

export function focus(id) {
  if (!paths) return;
  const fs = paths.data().filter(f => f.id === id);
  let b;
  if (fs.length) {
    // plus grand polygone (évite que la Guyane étire la France, etc.)
    const polys = fs.flatMap(f => f.geometry.type === 'MultiPolygon'
      ? f.geometry.coordinates.map(c => ({ type: 'Polygon', coordinates: c })) : [f.geometry]);
    const main = polys.reduce((m, f) => pathGen.area(f) > pathGen.area(m) ? f : m, polys[0]);
    b = pathGen.bounds(main);
  } else {
    const d = dots.data().find(x => x.id === id); if (!d) return;
    b = [[d.xy[0] - 8, d.xy[1] - 6], [d.xy[0] + 8, d.xy[1] + 6]];
  }
  const [[x0, y0], [x1, y1]] = b;
  const k = Math.max(1, Math.min(20, 0.6 / Math.max((x1 - x0) / MAP_W, (y1 - y0) / MAP_H)));
  const t = d3.zoomIdentity.translate(MAP_W / 2, MAP_H / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  svg.transition().duration(600).call(zoom.transform, t);
}
