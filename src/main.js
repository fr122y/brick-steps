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
};

// ---- тема
const theme = () => {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  viewer.setTheme({ bg: v('--scene'), fade: v('--fade'), fadeEdge: v('--fade-edge') });
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);

// ---- список деталей слоя
function renderParts() {
  const box = $('parts');
  box.textContent = '';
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
    b.textContent = `${it.count} шт.`;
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
  const n = model.stepCount[step];
  $('subtitle').textContent = `Слой ${step} из ${model.steps} · ${n} ${plural(n, 'деталь', 'детали', 'деталей')}`;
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
  viewer.setView(mode);
  fade(fadeByMode[mode]);
  $('btn-top').setAttribute('aria-pressed', String(mode === 'top'));
  $('btn-3d').setAttribute('aria-pressed', String(mode === '3d'));
  save({ view: mode });
}
$('btn-top').addEventListener('click', () => view('top'));
$('btn-3d').addEventListener('click', () => view('3d'));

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
