// Превращает LDraw-модель из source/ в компактный src/model.json.
// Запуск: npm run model
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');

const RU = { 0: 'Чёрный', 1: 'Синий', 6: 'Коричневый', 15: 'Белый', 78: 'Бежевый' };

// ---- матрицы 3x4: [a b c x / d e f y / g h i z] в порядке LDraw
const IDENT = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]; // x y z a b c d e f g h i
const apply = (m, [x, y, z]) => [
  m[3] * x + m[4] * y + m[5] * z + m[0],
  m[6] * x + m[7] * y + m[8] * z + m[1],
  m[9] * x + m[10] * y + m[11] * z + m[2],
];
const mul = (p, c) => {
  // p * c
  const r = new Array(12);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      r[3 + row * 3 + col] =
        p[3 + row * 3] * c[3 + col] + p[4 + row * 3] * c[6 + col] + p[5 + row * 3] * c[9 + col];
    }
  }
  const t = apply(p, [c[0], c[1], c[2]]);
  r[0] = t[0]; r[1] = t[1]; r[2] = t[2];
  return r;
};
const det = (m) =>
  m[3] * (m[7] * m[11] - m[8] * m[10]) -
  m[4] * (m[6] * m[11] - m[8] * m[9]) +
  m[5] * (m[6] * m[10] - m[7] * m[9]);

// ---- геометрия деталей
const partCache = new Map();
const loadPart = (name) => {
  const key = name.toLowerCase().replace(/\\/g, '/').split('/').pop();
  if (!partCache.has(key)) partCache.set(key, read(`source/parts/${key}`).split('\n'));
  return partCache.get(key);
};

function flatten(name, m, invert, out) {
  let invertNext = false;
  for (const raw of loadPart(name)) {
    const t = raw.trim().split(/\s+/);
    if (t[0] === '0') {
      if (t[1] === 'BFC' && t.includes('INVERTNEXT')) invertNext = true;
      continue;
    }
    const n = t.slice(2).map(Number);
    if (t[0] === '1') {
      const child = n.slice(0, 12);
      const cm = mul(m, child);
      flatten(t.slice(14).join(' '), cm, invert !== invertNext !== (det(child) < 0), out);
      out.studs += /^stud/i.test(t[14]) && child[7] > 0 ? 1 : 0;
    } else if (t[0] === '2') {
      out.edges.push(...apply(m, n.slice(0, 3)), ...apply(m, n.slice(3, 6)));
    } else if (t[0] === '3' || t[0] === '4') {
      if (t[1] !== '16') throw new Error(`неожиданный цвет грани ${t[1]} в ${name}`);
      let v = [];
      for (let i = 0; i < n.length; i += 3) v.push(apply(m, n.slice(i, i + 3)));
      if (invert) v.reverse();
      const tris = v.length === 4 ? [v[0], v[1], v[2], v[0], v[2], v[3]] : v;
      for (let i = 0; i < tris.length; i += 3) {
        const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let nx = u[1] * w[2] - u[2] * w[1];
        let ny = u[2] * w[0] - u[0] * w[2];
        let nz = u[0] * w[1] - u[1] * w[0];
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        for (const p of [a, b, c]) {
          out.pos.push(...p);
          out.nrm.push(nx, ny, nz);
        }
      }
    } else if (t[0] === '5') {
      throw new Error('условные линии не поддержаны');
    }
    if (t[0] !== '0') invertNext = false;
  }
}

const r3 = (x) => Math.round(x * 1000) / 1000;

// ---- цвета
const ldColors = {};
for (const line of read('source/LDConfig.ldr').split('\n')) {
  const m = line.match(/!COLOUR\s+(\S+)\s+CODE\s+(\d+)\s+VALUE\s+#([0-9A-Fa-f]{6})\s+EDGE\s+#([0-9A-Fa-f]{6})/);
  if (m) ldColors[m[2]] = { ld: m[1], hex: m[3], edge: m[4] };
}
const apiColors = {};
for (const c of JSON.parse(read('source/colors.json')).data) apiColors[c.code] = c.enName;

// ---- модель
const typeIndex = new Map();
const types = [];
const inst = [];
let step = 0;
for (const raw of read('source/model.ldr').split('\n')) {
  const t = raw.trim().split(/\s+/);
  if (t[0] === '0' && (t[1] || '').toUpperCase() === 'STEP') { step++; continue; }
  if (t[0] !== '1') continue;
  const name = t.slice(14).join(' ');
  const key = name.toLowerCase();
  if (!typeIndex.has(key)) {
    const out = { pos: [], nrm: [], edges: [], studs: 0 };
    flatten(name, IDENT, false, out);
    typeIndex.set(key, types.length);
    types.push({
      name: `1×${out.studs}`,
      studs: out.studs,
      pos: out.pos.map(r3),
      nrm: out.nrm.map(r3),
      edges: out.edges.map(r3),
    });
  }
  inst.push({ type: typeIndex.get(key), color: Number(t[1]), step: Math.max(step, 1), m: t.slice(2, 14).map(Number) });
}

const steps = Math.max(...inst.map((i) => i.step));
const usedColors = {};
for (const i of inst) {
  const c = ldColors[i.color];
  if (!c) throw new Error(`нет цвета ${i.color}`);
  usedColors[i.color] ??= { hex: c.hex, edge: c.edge, name: RU[i.color] || apiColors[i.color] || c.ld };
}

// экземпляры по типам, отсортированы по шагу: «видно до шага N» = первые K экземпляров
const perType = types.map(() => ({ step: [], color: [], pos: [], rot: [] }));
inst.sort((a, b) => a.step - b.step);
for (const i of inst) {
  const g = perType[i.type];
  g.step.push(i.step);
  g.color.push(i.color);
  g.pos.push(...i.m.slice(0, 3));
  g.rot.push(...i.m.slice(3));
}

// габариты (в координатах LDraw) и высота слоя для каждого шага
const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
const stepY = new Array(steps + 1).fill(0);
const stepCount = new Array(steps + 1).fill(0);
for (const i of inst) {
  const g = types[i.type];
  for (let k = 0; k < g.pos.length; k += 3) {
    const p = apply(i.m, g.pos.slice(k, k + 3));
    for (let a = 0; a < 3; a++) {
      bounds.min[a] = Math.min(bounds.min[a], p[a]);
      bounds.max[a] = Math.max(bounds.max[a], p[a]);
    }
  }
  stepY[i.step] = i.m[1];
  stepCount[i.step]++;
}

const model = { steps, total: inst.length, colors: usedColors, types, inst: perType, bounds, stepY, stepCount };
writeFileSync(join(root, 'src/model.json'), JSON.stringify(model));

// ---- сводка для проверки
const up = types.map((t) => {
  let top = 0;
  for (let k = 0; k < t.nrm.length; k += 3) if (t.nrm[k + 1] < -0.99) top++;
  return `${t.name}: ${t.pos.length / 9} треуг., ${t.edges.length / 6} рёбер, вершин с нормалью «вверх» ${top}`;
});
console.log(`шагов ${steps}, деталей ${inst.length}`);
console.log(up.join('\n'));
console.log('цвета', usedColors);
console.log('габариты', bounds);
