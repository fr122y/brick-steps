import {
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineSegments,
  Mesh,
  MOUSE,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  TOUCH,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Цвета пишутся в кадр как есть (sRGB), без пересчёта: так они совпадают с таблицей цветов модели.
const rgb = (hex) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const COMMON_VERT = /* glsl */ `
  attribute vec3 iPos;
  attribute vec3 iR0;
  attribute vec3 iR1;
  attribute vec3 iR2;
  attribute vec3 iColor;
  attribute vec3 iEdge;
  attribute float iStep;
  attribute float iCode;
  attribute float iDone;
  uniform float uStep;
  uniform float uFade;
  uniform float uSel;
  uniform float uSelType;
  uniform vec3 uFadeColor;
  uniform vec3 uFadeEdge;
  uniform vec3 uDoneColor;
  uniform vec3 uDoneEdge;
  uniform vec3 uBg;
  varying vec3 vColor;

  vec3 rot(vec3 v) { return vec3(dot(iR0, v), dot(iR1, v), dot(iR2, v)); }

  // 0 — деталь текущего слоя, 1 — нижние слои, 2 — приглушена выбором в списке, 3 — отмечена как поставленная
  float state() {
    if (iStep < uStep - 0.5) return 1.0;
    if (iDone > 0.5) return 3.0;
    if (uSel > -0.5 && !(uSelType > 0.5 && abs(iCode - uSel) < 0.5)) return 2.0;
    return 0.0;
  }
`;

const FACE_VERT = /* glsl */ `
  ${COMMON_VERT}
  void main() {
    vec3 n = rot(normal);
    // В LDraw «вверх» — это -Y. Верх светлее, бока чуть темнее: форма читается без источников света.
    float shade = 0.84 - 0.16 * n.y + 0.05 * n.x - 0.03 * n.z;
    float s = state();
    vec3 c = iColor;
    if (s > 0.5 && s < 1.5 && uFade > 0.5) c = uFadeColor;
    if (s > 1.5 && s < 2.5) c = mix(c, uBg, 0.72);
    if (s > 2.5) c = uDoneColor;
    vColor = c * shade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(rot(position) + iPos, 1.0);
  }
`;

const EDGE_VERT = /* glsl */ `
  ${COMMON_VERT}
  void main() {
    float s = state();
    vec3 c = iEdge;
    if (s > 0.5 && s < 1.5 && uFade > 0.5) c = uFadeEdge;
    if (s > 1.5 && s < 2.5) c = mix(c, uBg, 0.72);
    if (s > 2.5) c = uDoneEdge;
    vColor = c;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(rot(position) + iPos, 1.0);
  }
`;

const FRAG = /* glsl */ `
  varying vec3 vColor;
  void main() { gl_FragColor = vec4(vColor, 1.0); }
`;

export function createViewer(container, model) {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.appendChild(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color();
  // LDraw: ось Y смотрит вниз — переворачиваем модель целиком.
  const root = new Group();
  root.rotation.x = Math.PI;
  scene.add(root);

  const uniforms = {
    uStep: { value: 1 },
    uFade: { value: 1 },
    uSel: { value: -1 },
    uFadeColor: { value: new Vector3() },
    uFadeEdge: { value: new Vector3() },
    uDoneColor: { value: new Vector3() },
    uDoneEdge: { value: new Vector3() },
    uBg: { value: new Vector3() },
  };

  // ---- геометрия: по одному набору экземпляров на тип детали
  const baseGeo = model.types.map((t) => ({
    pos: new Float32BufferAttribute(t.pos, 3),
    nrm: new Float32BufferAttribute(t.nrm, 3),
    edges: new Float32BufferAttribute(t.edges, 3),
  }));

  function instanced(typeIdx, data, kind, done) {
    const g = new InstancedBufferGeometry();
    const base = baseGeo[typeIdx];
    if (kind === 'face') {
      g.setAttribute('position', base.pos);
      g.setAttribute('normal', base.nrm);
    } else {
      g.setAttribute('position', base.edges);
    }
    const n = data.step.length;
    const r0 = new Float32Array(n * 3);
    const r1 = new Float32Array(n * 3);
    const r2 = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const edge = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        r0[i * 3 + k] = data.rot[i * 9 + k];
        r1[i * 3 + k] = data.rot[i * 9 + 3 + k];
        r2[i * 3 + k] = data.rot[i * 9 + 6 + k];
      }
      const c = model.colors[data.color[i]];
      col.set(rgb(c.hex), i * 3);
      edge.set(rgb(c.edge), i * 3);
    }
    g.setAttribute('iPos', new InstancedBufferAttribute(new Float32Array(data.pos), 3));
    g.setAttribute('iR0', new InstancedBufferAttribute(r0, 3));
    g.setAttribute('iR1', new InstancedBufferAttribute(r1, 3));
    g.setAttribute('iR2', new InstancedBufferAttribute(r2, 3));
    g.setAttribute('iColor', new InstancedBufferAttribute(col, 3));
    g.setAttribute('iEdge', new InstancedBufferAttribute(edge, 3));
    g.setAttribute('iStep', new InstancedBufferAttribute(new Float32Array(data.step), 1));
    g.setAttribute('iCode', new InstancedBufferAttribute(new Float32Array(data.color), 1));
    g.setAttribute('iDone', done);
    g.instanceCount = n;
    return g;
  }

  function partObjects(typeIdx, data, shared) {
    const selType = { value: 0 };
    const u = { ...shared, uSelType: selType };
    // отметки «поставлено»: один буфер на грани и рёбра
    const done = new InstancedBufferAttribute(new Float32Array(data.step.length), 1);
    done.setUsage(DynamicDrawUsage);
    const face = new Mesh(
      instanced(typeIdx, data, 'face', done),
      new ShaderMaterial({
        uniforms: u,
        vertexShader: FACE_VERT,
        fragmentShader: FRAG,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    const edges = new LineSegments(
      instanced(typeIdx, data, 'edge', done),
      new ShaderMaterial({ uniforms: u, vertexShader: EDGE_VERT, fragmentShader: FRAG }),
    );
    face.frustumCulled = false;
    edges.frustumCulled = false;
    return { face, edges, selType, done };
  }

  const parts = model.inst.map((data, typeIdx) => {
    const o = partObjects(typeIdx, data, uniforms);
    root.add(o.face, o.edges);
    // сколько экземпляров этого типа видно на каждом шаге
    const upTo = new Uint32Array(model.steps + 2);
    let k = 0;
    for (let s = 0; s <= model.steps + 1; s++) {
      while (k < data.step.length && data.step[k] <= s) k++;
      upTo[s] = k;
    }
    return { ...o, upTo };
  });

  // ---- камера
  const b = model.bounds;
  const center = new Vector3((b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -(b.min[2] + b.max[2]) / 2);
  const sizeX = b.max[0] - b.min[0];
  const sizeZ = b.max[2] - b.min[2];
  const height = b.max[1] - b.min[1];
  const radius = Math.hypot(sizeX, sizeZ, height) / 2;
  const FRUSTUM = 1000; // высота кадра в единицах модели при zoom = 1
  const DIST = radius * 4;

  const camera = new OrthographicCamera(-1, 1, 1, -1, 1, DIST * 2 + radius * 4);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false; // без инерции: нет движения — нет кадров
  controls.zoomToCursor = true;
  controls.screenSpacePanning = true;
  controls.minZoom = 0.2;
  controls.maxZoom = 12;

  let frame = 0;
  const draw = () => {
    frame = 0;
    renderer.render(scene, camera);
  };
  // Единственное место, где заказывается кадр. Постоянного цикла отрисовки нет.
  const invalidate = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };
  controls.addEventListener('change', invalidate);

  let aspect = 1;
  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    aspect = w / h;
    camera.left = (-FRUSTUM * aspect) / 2;
    camera.right = (FRUSTUM * aspect) / 2;
    camera.top = FRUSTUM / 2;
    camera.bottom = -FRUSTUM / 2;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    invalidate();
  }
  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 80);
  }).observe(container);

  renderer.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault());
  renderer.domElement.addEventListener('webglcontextrestored', invalidate);

  let step = 1;
  let mode = 'top';
  let marking = false;

  function applyGestures() {
    if (mode === 'top') {
      // «карта слоя»: один палец двигает (или отмечает детали в режиме отметки), два — двигают и масштабируют
      controls.enableRotate = false;
      controls.touches = { ONE: marking ? -1 : TOUCH.PAN, TWO: TOUCH.DOLLY_PAN };
      controls.mouseButtons = { LEFT: marking ? -1 : MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    } else {
      controls.enableRotate = true;
      controls.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
      controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    }
  }

  function setMarking(on) {
    marking = on;
    applyGestures();
  }

  // ---- отметки и попадание пальцем в деталь текущего слоя (только вид сверху)
  const extent = model.types.map((t) => {
    let hx = 0;
    let hz = 0;
    for (let k = 0; k < t.pos.length; k += 3) {
      hx = Math.max(hx, Math.abs(t.pos[k]));
      hz = Math.max(hz, Math.abs(t.pos[k + 2]));
    }
    return [hx, hz];
  });
  const probe = new Vector3();

  function pick(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    camera.updateMatrixWorld();
    probe.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1, 0).unproject(camera);
    const x = probe.x;
    const z = -probe.z; // обратно в координаты модели
    for (let t = 0; t < parts.length; t++) {
      const d = model.inst[t];
      for (let i = parts[t].upTo[step - 1]; i < parts[t].upTo[step]; i++) {
        const dx = x - d.pos[i * 3];
        const dz = z - d.pos[i * 3 + 2];
        const lx = d.rot[i * 9] * dx + d.rot[i * 9 + 6] * dz;
        const lz = d.rot[i * 9 + 2] * dx + d.rot[i * 9 + 8] * dz;
        if (Math.abs(lx) <= extent[t][0] && Math.abs(lz) <= extent[t][1]) return { type: t, index: i };
      }
    }
    return null;
  }

  const isDone = (type, index) => parts[type].done.array[index] > 0.5;

  function setDone(type, index, value) {
    const a = parts[type].done;
    a.array[index] = value ? 1 : 0;
    a.needsUpdate = true;
    invalidate();
  }

  // все детали слоя как пары [тип, номер]
  function layer(s) {
    const out = [];
    for (let t = 0; t < parts.length; t++) {
      for (let i = parts[t].upTo[s - 1]; i < parts[t].upTo[s]; i++) out.push([t, i]);
    }
    return out;
  }
  const layerY = (s) => -model.stepY[s] + 8; // середина слоя в мировых координатах
  const fitZoom = (w, h) => Math.min((FRUSTUM * aspect) / w, FRUSTUM / h);

  function setView(next) {
    mode = next;
    if (mode === 'top') {
      // «карта слоя»: строго сверху
      controls.target.set(center.x, layerY(step), center.z);
      camera.position.set(center.x, layerY(step) + DIST, center.z + DIST * 1e-4);
      camera.zoom = fitZoom(sizeX * 1.06, sizeZ * 1.06);
    } else {
      // общий вид на уже собранную часть
      const builtTop = layerY(step) + 12;
      const cy = builtTop / 2;
      const r = Math.hypot(sizeX, sizeZ, Math.max(builtTop, 120)) / 2;
      controls.target.set(center.x, cy, center.z);
      camera.position.copy(controls.target).add(new Vector3(0.62, 0.6, 1).normalize().multiplyScalar(DIST));
      camera.zoom = fitZoom(r * 2.02, r * 2.02);
    }
    applyGestures();
    camera.updateProjectionMatrix();
    controls.update();
    invalidate();
  }

  function setStep(next) {
    const dy = layerY(next) - layerY(step);
    step = next;
    uniforms.uStep.value = step;
    for (const p of parts) {
      p.face.geometry.instanceCount = p.upTo[step];
      p.edges.geometry.instanceCount = p.upTo[step];
    }
    if (mode === 'top') {
      // сверху высота слоя на картинку не влияет, но камера должна оставаться над моделью
      controls.target.y += dy;
      camera.position.y += dy;
      controls.update();
    }
    invalidate();
  }

  function setFade(on) {
    uniforms.uFade.value = on ? 1 : 0;
    invalidate();
  }

  function setSelection(sel) {
    uniforms.uSel.value = sel ? sel.color : -1;
    parts.forEach((p, i) => (p.selType.value = sel && sel.type === i ? 1 : 0));
    invalidate();
  }

  function setTheme({ bg, fade, fadeEdge, done, doneEdge }) {
    scene.background.set(`#${bg.replace('#', '')}`);
    uniforms.uBg.value.set(...rgb(bg));
    uniforms.uFadeColor.value.set(...rgb(fade));
    uniforms.uFadeEdge.value.set(...rgb(fadeEdge));
    uniforms.uDoneColor.value.set(...rgb(done));
    uniforms.uDoneEdge.value.set(...rgb(doneEdge));
    invalidate();
  }

  // ---- миниатюры деталей: рисуются один раз на пару «тип + цвет» и кешируются
  const thumbs = new Map();
  let thumbKit = null;
  function thumbnail(typeIdx, colorCode) {
    const key = `${typeIdx}:${colorCode}`;
    if (thumbs.has(key)) return thumbs.get(key);
    const S = 160;
    if (!thumbKit) {
      const rt = new WebGLRenderTarget(S, S, { samples: 4 });
      const cam = new OrthographicCamera(-40, 40, 40, -40, 1, 400);
      cam.position.set(60, 75, 100);
      cam.lookAt(0, 10, 0);
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      thumbKit = { rt, cam, cv, ctx: cv.getContext('2d'), px: new Uint8Array(S * S * 4) };
    }
    const { rt, cam, cv, ctx, px } = thumbKit;
    const tScene = new Scene();
    const tRoot = new Group();
    tRoot.rotation.x = Math.PI;
    tScene.add(tRoot);
    const shared = {
      uStep: { value: 1 },
      uFade: { value: 0 },
      uSel: { value: -1 },
      uFadeColor: { value: new Vector3() },
      uFadeEdge: { value: new Vector3() },
      uDoneColor: { value: new Vector3() },
      uDoneEdge: { value: new Vector3() },
      uBg: { value: new Vector3() },
    };
    const o = partObjects(
      typeIdx,
      { step: [1], color: [colorCode], pos: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
      shared,
    );
    tRoot.add(o.face, o.edges);
    const prev = renderer.getClearAlpha();
    renderer.setRenderTarget(rt);
    renderer.setClearAlpha(0);
    renderer.clear();
    renderer.render(tScene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, S, S, px);
    renderer.setRenderTarget(null);
    renderer.setClearAlpha(prev);
    const img = ctx.createImageData(S, S);
    for (let y = 0; y < S; y++) {
      img.data.set(px.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), y * S * 4);
    }
    ctx.putImageData(img, 0, 0);
    const url = cv.toDataURL('image/png');
    thumbs.set(key, url);
    invalidate();
    return url;
  }

  resize();
  return {
    canvas: renderer.domElement,
    setStep,
    setView,
    setFade,
    setSelection,
    setTheme,
    setMarking,
    pick,
    isDone,
    setDone,
    layer,
    thumbnail,
    invalidate,
  };
}
