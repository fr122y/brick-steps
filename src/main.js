import './style.css';
import model from './model.json';
import { createViewer } from './viewer.js';

const $ = (id) => document.getElementById(id);
const STORE = 'brick-steps:v1';
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(STORE)) || {};
  } catch {
    return {};
  }
})();
const save = (patch) => {
  Object.assign(saved, patch);
  try {
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch {
    /* приватный режим — просто не запоминаем */
  }
};

const clamp = (n) => Math.min(model.steps, Math.max(1, Math.round(n) || 1));
const fromHash = () => {
  const m = location.hash.match(/step=(\d+)/);
  return m ? clamp(Number(m[1])) : null;
};

const plural = (n, one, few, many) => {
  const a = n % 10;
  const b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
};

// ---- сводка по шагам: какие детали и сколько
const stepParts = Array.from({ length: model.steps + 1 }, () => new Map());
model.inst.forEach((data, type) => {
  data.step.forEach((s, i) => {
    const key = `${type}:${data.color[i]}`;
    const m = stepParts[s];
    m.set(key, (m.get(key) || 0) + 1);
  });
});
const cumulative = [0];
for (let s = 1; s <= model.steps; s++) cumulative[s] = cumulative[s - 1] + model.stepCount[s];

const viewer = createViewer($('view'), model);

// Приглушение собранных слоёв запоминается отдельно для каждого вида:
// сверху оно помогает увидеть текущий слой, а в 3D обычно хочется видеть настоящие цвета.
const fadeByMode = { top: saved.fadeTop ?? true, '3d': saved.fade3d ?? false };
const startView = /view=3d/.test(location.hash) || (saved.view === '3d' && !/view=top/.test(location.hash)) ? '3d' : 'top';

const state = {
  step: fromHash() ?? clamp(saved.step ?? 1),
  mode: startView,
  sel: null,
  marking: false,
};

// Отметки «деталь поставлена» хранятся только на этом устройстве: слой → список «тип:номер».
const marks = saved.marks && typeof saved.marks === 'object' ? saved.marks : {};
const markedCount = (step) => (marks[step] ? marks[step].length : 0);
function storeMarks() {
  const list = viewer
    .layer(state.step)
    .filter(([t, i]) => viewer.isDone(t, i))
    .map(([t, i]) => `${t}:${i}`);
  if (list.length) marks[state.step] = list;
  else delete marks[state.step];
  save({ marks });
}
function loadMarks(step) {
  const set = new Set(marks[step] || []);
  for (const [t, i] of viewer.layer(step)) viewer.setDone(t, i, set.has(`${t}:${i}`));
}

// ---- тема
const theme = () => {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  viewer.setTheme({
    bg: v('--scene'),
    fade: v('--fade'),
    fadeEdge: v('--fade-edge'),
    done: v('--done'),
    doneEdge: v('--done-edge'),
  });
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);

// ---- список деталей слоя
let chips = [];
function renderParts() {
  const box = $('parts');
  box.textContent = '';
  chips = [];
  const items = [...stepParts[state.step]].map(([key, count]) => {
    const [type, color] = key.split(':').map(Number);
    return { key, type, color, count };
  });
  items.sort((a, b) => b.count - a.count || a.type - b.type);
  for (const it of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'part';
    btn.setAttribute('aria-pressed', String(state.sel === it.key));
    const img = document.createElement('img');
    img.alt = '';
    img.src = viewer.thumbnail(it.type, it.color);
    const text = document.createElement('div');
    const b = document.createElement('b');
    chips.push({ ...it, btn, b });
    const span = document.createElement('span');
    span.textContent = `${model.types[it.type].name} · ${model.colors[it.color].name}`;
    text.append(b, span);
    btn.append(img, text);
    btn.addEventListener('click', () => {
      state.sel = state.sel === it.key ? null : it.key;
      viewer.setSelection(state.sel ? { type: it.type, color: it.color } : null);
      for (const el of box.children) el.setAttribute('aria-pressed', String(el === btn && !!state.sel));
      hint(state.sel ? `Подсвечены: ${model.types[it.type].name}, ${model.colors[it.color].name.toLowerCase()}` : '');
    });
    box.append(btn);
  }
  box.scrollLeft = 0;
  refreshProgress();
}

// Счётчики слоя: в шапке и на плашках деталей. Вызывается после каждой отметки.
function refreshProgress() {
  const left = new Map();
  let marked = 0;
  for (const [t, i] of viewer.layer(state.step)) {
    if (viewer.isDone(t, i)) marked++;
    else {
      const key = `${t}:${model.inst[t].color[i]}`;
      left.set(key, (left.get(key) || 0) + 1);
    }
  }
  for (const c of chips) {
    const rest = left.get(c.key) || 0;
    c.btn.classList.toggle('complete', rest === 0);
    if (rest === c.count) c.b.textContent = `${c.count} шт.`;
    else {
      c.b.textContent = rest ? `ещё ${rest} ` : 'готово ';
      const small = document.createElement('small');
      small.textContent = `из ${c.count}`;
      c.b.append(small);
    }
  }
  const n = model.stepCount[state.step];
  $('subtitle').textContent = marked
    ? `Слой ${state.step} из ${model.steps} · отмечено ${marked} из ${n}`
    : `Слой ${state.step} из ${model.steps} · ${n} ${plural(n, 'деталь', 'детали', 'деталей')}`;
  $('btn-reset').hidden = !state.marking || marked === 0;
  $('btn-all').hidden = !state.marking || marked === n;
  return { marked, total: n };
}

let hintTimer = 0;
function hint(text) {
  const el = $('hint');
  clearTimeout(hintTimer);
  el.textContent = text;
  el.hidden = !text || state.step === model.steps;
  if (text) hintTimer = setTimeout(() => (el.hidden = true), 2600);
}

// ---- переход по шагам
function go(step, { fromSlider = false } = {}) {
  step = clamp(step);
  const changed = step !== state.step;
  state.step = step;
  if (changed && state.sel) {
    state.sel = null;
    viewer.setSelection(null);
  }
  viewer.setStep(step);
  loadMarks(step);
  $('step-now').textContent = step;
  $('step-all').textContent = `/ ${model.steps}`;
  if (!fromSlider) $('slider').value = step;
  $('btn-prev').disabled = step === 1;
  $('btn-next').disabled = step === model.steps;
  $('progress').style.width = `${(cumulative[step] / model.total) * 100}%`;
  $('done').hidden = step !== model.steps;
  if (step === model.steps) $('hint').hidden = true;
  renderParts();
  save({ step });
  history.replaceState(null, '', `#step=${step}`);
}

$('slider').max = model.steps;
$('slider').addEventListener('input', (e) => go(Number(e.target.value), { fromSlider: true }));
$('btn-prev').addEventListener('click', () => go(state.step - 1));
$('btn-next').addEventListener('click', () => go(state.step + 1));
addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') go(state.step + 1);
  if (e.key === 'ArrowLeft') go(state.step - 1);
});
addEventListener('hashchange', () => {
  const s = fromHash();
  if (s && s !== state.step) go(s);
});

// ---- вид
function view(mode) {
  state.mode = mode;
  // в 3D детали загораживают друг друга, поэтому отмечать можно только сверху
  if (mode !== 'top') marking(false);
  $('btn-mark').parentElement.hidden = mode !== 'top';
  viewer.setView(mode);
  fade(fadeByMode[mode]);
  $('btn-top').setAttribute('aria-pressed', String(mode === 'top'));
  $('btn-3d').setAttribute('aria-pressed', String(mode === '3d'));
  save({ view: mode });
}
$('btn-top').addEventListener('click', () => view('top'));
$('btn-3d').addEventListener('click', () => view('3d'));

// ---- отметка поставленных деталей
function marking(on) {
  state.marking = on;
  viewer.setMarking(on);
  $('btn-mark').setAttribute('aria-pressed', String(on));
  refreshProgress();
}
$('btn-mark').addEventListener('click', () => {
  marking(!state.marking);
  hint(state.marking ? 'Касание или движение пальцем ставит отметку. Карту двигают два пальца' : 'Отметка выключена');
});

function afterMarks() {
  const { marked, total } = refreshProgress();
  if (marked === total) hint('Слой собран — можно листать дальше');
}
$('btn-all').addEventListener('click', () => {
  for (const [t, i] of viewer.layer(state.step)) viewer.setDone(t, i, true);
  storeMarks();
  afterMarks();
});
$('btn-reset').addEventListener('click', () => {
  if (markedCount(state.step) > 5 && !confirm('Сбросить все отметки этого слоя?')) return;
  for (const [t, i] of viewer.layer(state.step)) viewer.setDone(t, i, false);
  storeMarks();
  refreshProgress();
  hint('Отметки слоя сброшены');
});

// Один палец отмечает, второй палец отменяет отметку и отдаёт жест карте.
// Первое касание ждёт чуть-чуть: вдруг это начало жеста двумя пальцами.
const pointers = new Set();
let paint = null;
function paintAt(x, y) {
  const hit = viewer.pick(x, y);
  if (!hit) return;
  const cur = viewer.isDone(hit.type, hit.index);
  if (paint.action === null) paint.action = !cur; // начали с отмеченной — снимаем, иначе ставим
  if (cur !== paint.action) {
    viewer.setDone(hit.type, hit.index, paint.action);
    paint.changed = true;
    refreshProgress();
  }
}
function paintStart() {
  if (!paint || paint.started) return;
  paint.started = true;
  clearTimeout(paint.timer);
  paintAt(paint.x, paint.y);
}
function paintEnd(apply) {
  if (!paint) return;
  clearTimeout(paint.timer);
  if (apply && !paint.started) paintStart();
  const changed = paint.changed;
  paint = null;
  if (changed) {
    storeMarks();
    afterMarks();
  }
}
viewer.canvas.addEventListener('pointerdown', (e) => {
  pointers.add(e.pointerId);
  if (!state.marking) return;
  if (pointers.size > 1) return paintEnd(false);
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  paint = { id: e.pointerId, action: null, started: false, changed: false, x: e.clientX, y: e.clientY };
  paint.timer = setTimeout(paintStart, 120);
});
viewer.canvas.addEventListener('pointermove', (e) => {
  if (!paint || e.pointerId !== paint.id) return;
  const dx = e.clientX - paint.x;
  const dy = e.clientY - paint.y;
  const dist = Math.hypot(dx, dy);
  if (!paint.started) {
    if (dist < 6) return;
    paintStart();
  }
  // быстрый палец проскакивает детали между событиями — проходим отрезок с шагом
  const n = Math.max(1, Math.ceil(dist / 5));
  for (let k = 1; k <= n; k++) paintAt(paint.x + (dx * k) / n, paint.y + (dy * k) / n);
  paint.x = e.clientX;
  paint.y = e.clientY;
});
const pointerGone = (apply) => (e) => {
  pointers.delete(e.pointerId);
  if (paint && e.pointerId === paint.id) paintEnd(apply);
};
viewer.canvas.addEventListener('pointerup', pointerGone(true));
viewer.canvas.addEventListener('pointercancel', pointerGone(false));

// ---- приглушение собранных слоёв
function fade(on) {
  fadeByMode[state.mode] = on;
  viewer.setFade(on);
  $('btn-fade').setAttribute('aria-pressed', String(on));
  save({ fadeTop: fadeByMode.top, fade3d: fadeByMode['3d'] });
}
$('btn-fade').addEventListener('click', () => {
  fade(!fadeByMode[state.mode]);
  hint(fadeByMode[state.mode] ? 'Собранные слои приглушены' : 'Собранные слои в своих цветах');
});

// ---- не гасить экран (по умолчанию выключено: держать экран включённым — тоже расход)
let wakeLock = null;
let wakeWanted = false;
async function acquireWake() {
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => (wakeLock = null));
    return true;
  } catch {
    return false;
  }
}
if ('wakeLock' in navigator) {
  $('btn-wake').addEventListener('click', async () => {
    wakeWanted = !wakeWanted;
    if (wakeWanted) wakeWanted = await acquireWake();
    else if (wakeLock) await wakeLock.release();
    $('btn-wake').setAttribute('aria-pressed', String(wakeWanted));
    hint(wakeWanted ? 'Экран не будет гаснуть' : 'Экран гаснет как обычно');
  });
  document.addEventListener('visibilitychange', () => {
    if (wakeWanted && !wakeLock && document.visibilityState === 'visible') acquireWake();
  });
} else {
  $('btn-wake').hidden = true;
}

// ---- запуск
theme();
go(state.step);
view(startView);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
