#!/usr/bin/env node
/**
 * Draws the graphs shown in the limits lessons from the functions themselves,
 * so a picture can never disagree with its formula.
 *
 * Usage: node scripts/draw-lesson-graphs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'apps/web/public/content/graphs/limits';
const W = 640;
const H = 380;
const INK = '#22333d';
const CURVES = ['#2c5468', '#a8481f'];
const ASYMPTOTE = '#8a5a12';

/** curves: [{ f, from, to, label, at }], asymptotes: [{ x | y, from, to, label }] */
const GRAPHS = {
  'root-two-asymptotes': {
    x: [-6, 6], y: [-6, 6],
    curves: [
      { f: (x) => Math.sqrt(4 * x * x + 1) / x, from: -6, to: -0.02 },
      { f: (x) => Math.sqrt(4 * x * x + 1) / x, from: 0.18, to: 6 },
    ],
    asymptotes: [{ y: 2, from: 0, to: 6, label: 'y = 2' }, { y: -2, from: -6, to: 0, label: 'y = −2' }],
  },
  'rational-hole': {
    x: [-8, 6], y: [-5, 7],
    curves: [
      { f: (x) => (x + 1) / (x + 2), from: -8, to: -2.02 },
      { f: (x) => (x + 1) / (x + 2), from: -1.98, to: 6 },
    ],
    asymptotes: [{ y: 1, label: 'y = 1' }, { x: -2, label: 'x = −2' }],
    holes: [{ x: 2, y: 0.75, label: '(2, ¾)' }],
  },
  'line-hole': {
    x: [-3, 7], y: [-5, 4],
    curves: [{ f: (x) => x - 3, from: -3, to: 7 }],
    holes: [{ x: 2, y: -1, label: '(2, −1)', at: [3.1, -1.9] }],
  },
  'hole-and-asymptote': {
    x: [-7, 6], y: [-5, 7],
    curves: [
      { f: (x) => (x + 2) / (x + 1), from: -7, to: -1.02 },
      { f: (x) => (x + 2) / (x + 1), from: -0.98, to: 6 },
    ],
    asymptotes: [{ y: 1, label: 'y = 1', below: true }, { x: -1, label: 'x = −1' }],
    holes: [{ x: 2, y: 4 / 3, label: '(2, 4/3)' }],
  },
  'exp-and-ln': {
    x: [-5, 7], y: [-4, 6],
    curves: [
      { f: Math.exp, from: -5, to: 2, label: 'eˣ', at: [0.75, 4.6] },
      { f: Math.log, from: 0.005, to: 7, label: 'ln x', at: [5.7, 2.2] },
    ],
    asymptotes: [{ y: 0, from: -5, to: 0, label: 'y = 0' }, { x: 0, from: -4, to: 0, label: 'x = 0' }],
  },
  'exp-fraction': {
    x: [-7, 7], y: [-5, 6],
    curves: [{ f: (x) => (4 * Math.exp(x) - 3) / (Math.exp(x) + 1), from: -7, to: 7 }],
    asymptotes: [{ y: 4, from: 0, to: 7, label: 'y = 4' }, { y: -3, from: -7, to: 0, label: 'y = −3' }],
  },
  'x-exp-minus-x': {
    x: [-1.5, 7], y: [-1.5, 1],
    curves: [{ f: (x) => x * Math.exp(-x), from: -1.5, to: 7 }],
    asymptotes: [{ y: 0, from: 0, to: 7, label: 'y = 0' }],
    points: [{ x: 1, y: Math.exp(-1), label: 'x = 1' }],
  },
  'ln-over-x': {
    x: [-1.5, 12], y: [-1.6, 0.9],
    curves: [{ f: (x) => Math.log(x) / x, from: 0.05, to: 12 }],
    asymptotes: [{ y: 0, from: 0, to: 12, label: 'y = 0' }, { x: 0, label: 'x = 0' }],
    points: [{ x: Math.E, y: 1 / Math.E, label: 'x = e' }],
  },
};

function draw({ x, y, curves, asymptotes = [], holes = [], points = [] }) {
  const px = (v) => +(((v - x[0]) / (x[1] - x[0])) * W).toFixed(1);
  const py = (v) => +(H - ((v - y[0]) / (y[1] - y[0])) * H).toFixed(1);
  const text = (tx, ty, s, color = INK, anchor = 'start') =>
    `<text x="${tx}" y="${ty}" fill="${color}" text-anchor="${anchor}">${s}</text>`;
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Georgia, serif" font-size="26" font-style="italic">`,
    `<rect width="${W}" height="${H}" rx="10" fill="#fdfbf7"/>`,
    `<g stroke="${INK}" stroke-width="1.5"><path d="M0 ${py(0)}H${W}M${px(0)} 0V${H}"/></g>`,
    text(W - 10, py(0) + 28, 'x', INK, 'end'),
    text(px(0) - 10, 24, 'y', INK, 'end'),
  ];
  for (const a of asymptotes) {
    const vertical = a.x !== undefined;
    const [lo, hi] = [a.from ?? (vertical ? y : x)[0], a.to ?? (vertical ? y : x)[1]];
    const d = vertical ? `M${px(a.x)} ${py(lo)}V${py(hi)}` : `M${px(lo)} ${py(a.y)}H${px(hi)}`;
    out.push(`<path d="${d}" stroke="${ASYMPTOTE}" stroke-width="2.5" stroke-dasharray="8 6"/>`);
    if (vertical) out.push(text(px(a.x) - 8, H - 12, a.label, ASYMPTOTE, 'end'));
    else if (hi === x[1]) out.push(text(W - 24, py(a.y) + (a.below ? 26 : -9), a.label, ASYMPTOTE, 'end'));
    else out.push(text(12, py(a.y) - 9, a.label, ASYMPTOTE));
  }
  curves.forEach((c, i) => {
    const color = c.label ? CURVES[i] : CURVES[0];
    const pts = [];
    for (let k = 0; k <= 600; k += 1) {
      const vx = c.from + ((c.to - c.from) * k) / 600;
      const vy = c.f(vx);
      if (vy >= y[0] - 1 && vy <= y[1] + 1) pts.push(`${px(vx)} ${py(vy)}`);
    }
    out.push(`<path d="M${pts.join('L')}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/>`);
    if (c.label) out.push(text(px(c.at[0]), py(c.at[1]), c.label, color));
  });
  for (const p of points) {
    out.push(`<circle cx="${px(p.x)}" cy="${py(p.y)}" r="5" fill="${CURVES[0]}"/>`);
    out.push(text(px(p.x), py(p.y) - 14, p.label, INK, 'middle'));
  }
  for (const h of holes) {
    out.push(`<circle cx="${px(h.x)}" cy="${py(h.y)}" r="5.5" fill="#fdfbf7" stroke="${CURVES[0]}" stroke-width="2.5"/>`);
    out.push(text(px(h.at?.[0] ?? h.x), h.at ? py(h.at[1]) : py(0) + 32, h.label, INK, 'middle'));
  }
  return `${out.join('\n')}\n</svg>\n`;
}

fs.mkdirSync(OUT, { recursive: true });
for (const [name, graph] of Object.entries(GRAPHS)) {
  fs.writeFileSync(path.join(OUT, `${name}.svg`), draw(graph));
}
console.log(`[draw-lesson-graphs] ${Object.keys(GRAPHS).length} graphs in ${OUT}`);
