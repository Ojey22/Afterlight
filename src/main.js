// AFTERLIGHT — the WebGL2 engine. Loaded by index.html as an ES module (strict mode).
// GLSL sources live in ./shaders/ and arrive as text through Vite's ?raw imports.
import VS_FS_SRC from './shaders/fullscreen.vert.glsl?raw';
import GLSL_COMMON_SRC from './shaders/common.glsl?raw';
import FS_NEBULA_SRC from './shaders/nebula.frag.glsl?raw';
import FS_BRIGHT_SRC from './shaders/bright.frag.glsl?raw';
import FS_BLUR_SRC from './shaders/blur.frag.glsl?raw';
import FS_COMPOSITE_SRC from './shaders/composite.frag.glsl?raw';
import VS_STARS_SRC from './shaders/stars.vert.glsl?raw';
import FS_STARS_SRC from './shaders/stars.frag.glsl?raw';
import VS_DUST_SRC from './shaders/dust.vert.glsl?raw';
import FS_DUST_SRC from './shaders/dust.frag.glsl?raw';

{
/* =====================================================================
   AFTERLIGHT — WebGL2 cinematic deep-space engine
   Pipeline per frame:
     1. Nebula  : volumetric raymarch at reduced res → RGBA16F (rgb radiance, a = transmittance)
     2. Bloom   : threshold/downsample + separable blur at 1/2 nebula res
     3. Stars   : GL_POINTS (sky sphere + world-space clusters) → backbuffer
     4. Composite: upsample nebula, planet/ship/meteor/star cores at FULL res,
                  grade + tonemap; blended over stars with dst*=transmittance
     5. Dust    : bokeh particles wrapped around the camera (foreground depth)
   ===================================================================== */

const $ = id => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const motionScale = () => (window.__motionPref === 'reduced' || (window.__motionPref !== 'full' && reduceMotion)) ? 0.25 : 1;

/* ---------------- colour helpers ---------------- */
const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const toLin = c => c.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const L = (h, k = 1) => toLin(hex(h)).map(v => v * k);   // linear colour, optional intensity
const D = (h, k = 1) => hex(h).map(v => v * k);          // display-space colour

/* ---------------- world path (mirrored in GLSL pathXY) ---------------- */
const SEG = 120;
const pathAt = s => [18 * Math.sin(s * 1.1), 6 * Math.sin(s * 0.7 + 0.5), -s * SEG];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => mul(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const tangent = s => norm(sub(pathAt(s + 0.01), pathAt(s - 0.01)));
// stable frame along the path, used to place set-pieces relative to the view
function frameAt(s) {
  const f = tangent(s), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  return { f, r, u, p: pathAt(s) };
}
const place = (s, fwd, right, up) => { const F = frameAt(s); return add(F.p, add(mul(F.f, fwd), add(mul(F.r, right), mul(F.u, up)))); };

/* ---------------- environments ----------------
   Each environment is a parameter set. The renderer blends two neighbours
   by the camera's path position, so travel morphs the field continuously.
   A: scale, density, threshold, softness
   B: warp, swirl (nested warp), filament(ridged) mix, cavity radius
   C: vertical stretch, emission, absorption, haze density
   D: radial colouring, radial range, large-scale mask, flow speed        */
const ENVS = [
  { key: 'drift', no: '02', name: 'The Drift',
    grad: ['#100309', '#350e20', '#7a1a3c', '#c2385f'].map(h => L(h)), accent: L('#9a2a6e'), accentAmt: 0.5, hot: L('#ffb8c4'),
    haze: L('#5a0b1c', 1.0), bg: L('#070206'), bgAmt: 0.55,
    A: [0.0040, 1.2, 0.95, 0.40], B: [0.42, 0.20, 0.62, 70], C: [1.0, 0.22, 0.025, 0.0009], D: [0.0, 200, 0.90, 0.010],
    light: { pos: place(0, 230, -85, 34), col: L('#ff3a6e', 5.0), radius: 150, scatter: 0.55, pulse: 0, core: 0.012, beam: 0, period: 8 },
    exposure: 0.62, bloom: 0.20, sat: 0.94, lift: D('#1a0309'), grain: 0.040,
    dust: { amt: 1.0, col: D('#ff3d5e'), col2: D('#ff9a8a'), focus: 7 }, starTint: D('#ff8fa0'), starAmt: 1.15,
    marble: 0.25, dark: 0.55, fog: 170, det: [0.22, 0.020, 0.0, 120], gain: D('#ffe2ea'), swirl: [0, 0.004, 1.5, 40], look: [-0.10, 0.06], off: [0, 0, 0] },

  { key: 'emerald', no: '03', name: 'The Emerald Expanse',
    grad: ['#030902', '#163f10', '#4a9a26', '#a6d84a'].map(h => L(h)), accent: L('#c4541c'), accentAmt: 0.8, hot: L('#d2f08c'),
    haze: L('#0b3a20', 1.0), bg: L('#020705'), bgAmt: 0.4,
    A: [0.0056, 1.35, 0.62, 0.40], B: [0.60, 0.42, 0.15, 44], C: [1.0, 0.30, 0.048, 0.0009], D: [0.0, 200, 0.80, 0.016],
    light: { pos: place(1, 165, 34, -4), col: L('#c4ff8e', 12.0), radius: 140, scatter: 0.75, pulse: 0, core: 0.0, beam: 0, period: 8 },
    exposure: 0.50, bloom: 0.22, sat: 1.0, lift: D('#02120a'), grain: 0.038,
    dust: { amt: 0.42, col: D('#b8f07a'), col2: D('#ffb35c'), focus: 6 }, starTint: D('#d8ffd0'), starAmt: 0.6,
    marble: 1.0, dark: 0.42, fog: 160, det: [0.16, 0.018, 0.0, 100], gain: D('#eaffd8'), swirl: [0.5, 0.0036, 1.0, 15], look: [0.10, -0.04], off: [0, 0, 0] },

  // NEW — a quiet, dark breath: a pulsar inside its own supernova remnant.
  // Two lighthouse beams sweep the filaments; the core flashes as a beam crosses you.
  { key: 'signal', no: '04', name: 'The Signal',
    grad: ['#010309', '#08192b', '#1d5574', '#86d6e6'].map(h => L(h)), accent: L('#d6efff'), accentAmt: 0.25, hot: L('#eefcff'),
    haze: L('#061a2c', 1.0), bg: L('#020307'), bgAmt: 0.3,
    A: [0.0045, 1.0, 1.00, 0.36], B: [0.50, 0.25, 0.85, 64], C: [1.0, 0.10, 0.022, 0.0012], D: [0.65, 170, 0.95, 0.010],
    light: { pos: place(2, 150, 26, 6), col: L('#c4f0ff', 6.0), radius: 90, scatter: 0.25, pulse: 0, core: 0.007, beam: 2.2, period: 8 },
    exposure: 0.56, bloom: 0.30, sat: 1.0, lift: D('#02070d'), grain: 0.040,
    dust: { amt: 0.22, col: D('#a6e4ff'), col2: D('#ffffff'), focus: 8 }, starTint: D('#d4eaff'), starAmt: 1.25,
    marble: 0.0, dark: 0.7, fog: 190, det: [0.30, 0.018, 0.0, 130], gain: D('#e4f6ff'), swirl: [0, 0.004, 1.5, 40], look: [0.09, 0.0], off: [0, 0, 0] },

  { key: 'passage', no: '05', name: 'The Celestial Passage',
    grad: ['#030814', '#123a66', '#2f86b0', '#8fd4e8'].map(h => L(h)), accent: L('#e8902e'), accentAmt: 0.8, hot: L('#ffeccc'),
    haze: L('#0a2238', 1.0), bg: L('#030510'), bgAmt: 0.7,
    A: [0.0034, 1.3, 0.92, 0.40], B: [0.38, 0.18, 0.5, 68], C: [1.9, 0.25, 0.030, 0.0008], D: [0.35, 170, 0.85, 0.012],
    light: { pos: place(3, 330, -30, 60), col: L('#cfe6ff', 8.0), radius: 170, scatter: 0.55, pulse: 1, core: 0.010, beam: 0, period: 8 },
    exposure: 0.60, bloom: 0.24, sat: 1.08, lift: D('#020814'), grain: 0.036,
    dust: { amt: 0.32, col: D('#9fd8ff'), col2: D('#ffd29a'), focus: 9 }, starTint: D('#cfe2ff'), starAmt: 1.0,
    marble: 0.5, dark: 0.65, fog: 200, det: [0.24, 0.016, 0.0, 140], gain: D('#fff2e2'), swirl: [0, 0.004, 1.5, 40], look: [-0.55, 0.02], off: [0, 0, 0] },

  // NEW — stratified golden haze under a low sun; one astronaut drifts for human scale.
  { key: 'ember', no: '06', name: 'The Ember Sea',
    grad: ['#0f0602', '#4a1e08', '#b65a1c', '#f4bc6c'].map(h => L(h)), accent: L('#a24a58'), accentAmt: 0.4, hot: L('#ffe6bc'),
    haze: L('#3d1a06', 1.0), bg: L('#080403'), bgAmt: 0.5,
    A: [0.0042, 1.15, 0.84, 0.42], B: [0.45, 0.25, 0.30, 62], C: [2.6, 0.28, 0.030, 0.0022], D: [0.25, 220, 0.85, 0.008],
    light: { pos: place(4, 280, -62, -4), col: L('#ffb36a', 9.0), radius: 210, scatter: 1.1, pulse: 0, core: 0.028, beam: 0, period: 8 },
    exposure: 0.46, bloom: 0.26, sat: 1.0, lift: D('#140703'), grain: 0.040,
    dust: { amt: 0.5, col: D('#ffb06a'), col2: D('#ffe4b8'), focus: 6 }, starTint: D('#ffe2c2'), starAmt: 0.55,
    marble: 0.35, dark: 0.5, fog: 170, det: [0.12, 0.016, 0.1, 130], gain: D('#ffeacc'), swirl: [0, 0.004, 1.5, 40], look: [-0.05, -0.02], off: [0, 0, 0] },

  { key: 'afterlight', no: '07', name: 'Afterlight',
    grad: ['#14030b', '#8e1f36', '#d8782e', '#5fb4d6'].map(h => L(h)), accent: L('#1e8a5c'), accentAmt: 0.45, hot: L('#ffe9cf'),
    haze: L('#3a1410', 1.0), bg: L('#05040a'), bgAmt: 0.8,
    A: [0.0030, 1.4, 0.88, 0.40], B: [0.48, 0.26, 0.60, 76], C: [1.0, 0.30, 0.028, 0.0008], D: [0.85, 230, 0.80, 0.010],
    light: { pos: place(5, 175, 0, 14), col: L('#f4f0ff', 8.0), radius: 130, scatter: 0.75, pulse: 0.3, core: 0.022, beam: 0, period: 8 },
    exposure: 0.40, bloom: 0.26, sat: 1.1, lift: D('#0c0408'), grain: 0.036,
    dust: { amt: 0.26, col: D('#ffc59a'), col2: D('#9fe0ff'), focus: 9 }, starTint: D('#fff0e0'), starAmt: 0.9,
    marble: 0.7, dark: 0.5, fog: 210, det: [0.20, 0.014, 0.0, 150], gain: D('#fff0e8'), swirl: [0, 0.004, 1.5, 40], look: [0.0, 0.03], off: [60, -50, 260] }, // chosen from six candidate compositions
];
if (Q.has('off')) ENVS[ENVS.length - 1].off = Q.get('off').split(',').map(Number);
const NE = ENVS.length, LAST = NE - 1;
const ENV = k => ENVS.find(e => e.key === k);
const TOTAL = String(NE + 1).padStart(2, '0');
const S_MIN = -0.42, S_MAX = LAST + 0.32;

// blend two environments (numbers / arrays / nested) by t
function blendVal(a, b, t) {
  if (typeof a === 'number') return typeof b === 'number' ? lerp(a, b, t) : a;
  if (b === undefined || b === null) return a;
  if (Array.isArray(a)) return a.map((v, i) => blendVal(v, b[i], t));
  if (a && typeof a === 'object') { const o = {}; for (const k in a) o[k] = blendVal(a[k], b[k], t); return o; }
  return t < 0.5 ? a : b;
}
// Per-frame blending writes into one persistent structure: no allocation in the render loop.
const isNumArr = v => ArrayBuffer.isView(v) || (Array.isArray(v) && v.length && v.every(x => typeof x === 'number'));
const cloneShape = v => isNumArr(v) ? Float32Array.from(v) : Array.isArray(v) ? v.map(cloneShape) : (v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'spin').map(([k, x]) => [k, cloneShape(x)])) : v;
function blendInto(out, a, b, t) {
  for (const k in out) {
    const o = out[k], x = a[k], y = b[k];
    if (typeof o === 'number') out[k] = typeof y === 'number' ? x + (y - x) * t : x;
    else if (ArrayBuffer.isView(o)) { for (let i = 0; i < o.length; i++) o[i] = x[i] + (y[i] - x[i]) * t; }
    else if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) blendInto(o[i], x[i], y[i], t); }
    else if (o && typeof o === 'object') blendInto(o, x, y, t);
    else out[k] = t < 0.5 ? x : y;
  }
}
(function typeEnvs(o) { for (const k in o) { const v = o[k]; if (k === 'spin') continue; if (isNumArr(v) && !ArrayBuffer.isView(v)) o[k] = Float32Array.from(v); else if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) typeEnvs(v); } })(ENVS);
const ENV_BLEND = { e: cloneShape(ENVS[0]), i0: 0, t: 0 };
function envAt(s) {
  const c = clamp(s, 0, ENVS.length - 1);
  const i0 = Math.min(Math.floor(c), ENVS.length - 2), f = c - i0;
  const t = smooth(0.22, 0.78, f);
  blendInto(ENV_BLEND.e, ENVS[i0], ENVS[i0 + 1], t);
  ENV_BLEND.i0 = i0; ENV_BLEND.t = t;
  return ENV_BLEND;
}
// reusable uniform scratch buffers (a small ring, so several can be live in one call)
const RING = Array.from({ length: 24 }, () => new Float32Array(4)), RING3 = Array.from({ length: 24 }, () => new Float32Array(3)), RING2 = Array.from({ length: 8 }, () => new Float32Array(2));
let r4 = 0, r3 = 0, r2 = 0;
const f4 = (a, b, c, d) => { const o = RING[r4 = (r4 + 1) % 24]; o[0] = a; o[1] = b; o[2] = c; o[3] = d; return o; };
const f3 = (a, b, c) => { const o = RING3[r3 = (r3 + 1) % 24]; o[0] = a; o[1] = b; o[2] = c; return o; };
const f2 = (a, b) => { const o = RING2[r2 = (r2 + 1) % 8]; o[0] = a; o[1] = b; return o; };
const sc3 = (v, k) => f3(v[0] * k, v[1] * k, v[2] * k);
const v4 = (v, w) => f4(v[0], v[1], v[2], w);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/* ---------------- quality tiers ---------------- */
const QUALITY = {
  low:    { label: 'LOW',  neb: 0.30, steps: 30, oct: 3, shadow: 0, sky: 7000,  world: 1600, dust: 1600, dpr: 1.0,  bokeh: 22, bloom: 1 },
  medium: { label: 'MED',  neb: 0.40, steps: 52, oct: 4, shadow: 1, sky: 13000, world: 3200, dust: 2600, dpr: 1.25, bokeh: 32, bloom: 1 },
  high:   { label: 'HIGH', neb: 0.52, steps: 60, oct: 5, shadow: 1, sky: 22000, world: 5200, dust: 3800, dpr: 1.75, bokeh: 38, bloom: 1 },
};
const QKEYS = ['low', 'medium', 'high'];

/* ---------------- GL setup ---------------- */
const canvas = $('gl');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: Q.has('shot') });
const showError = msg => { const e = $('err'); e.style.display = 'block'; e.textContent = msg; $('load').style.display = 'none'; };
if (!gl) { showError('This experience needs WebGL2, which this browser or device does not provide. Try a recent Chrome, Edge, Firefox or Safari.'); throw new Error('no webgl2'); }
let extCBF, extPar, extTimer, HDR;
// (re)enable extensions — required again after a context restore
function getExts() {
  extCBF = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  extPar = gl.getExtension('KHR_parallel_shader_compile');
  extTimer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  gl.getExtension('OES_texture_float_linear');
  HDR = !!extCBF;
}
getExts();

function detectQuality() {
  if (Q.get('q') && QUALITY[Q.get('q')]) return Q.get('q');
  let r = '';
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  if (dbg) r = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
  const coarse = matchMedia('(pointer:coarse)').matches;
  if (/swiftshader|llvmpipe|software|basic render/i.test(r)) return 'low';
  if (coarse || Math.min(screen.width, screen.height) < 600) return 'low';
  if (/nvidia|geforce|rtx|radeon rx|apple m[2-9]|apple gpu/i.test(r)) return 'high';
  return 'medium';
}

/* ---------------- shaders ---------------- */
/* shader text: the two placeholders in the .glsl files are filled in exactly as the original
   template literals did: ${GLSL_COMMON} with the shared chunk, then ${SEG} with the path segment length.
   Line endings are normalised, so a Windows checkout with CRLF compiles identical shader text. */
const glsl = (text, common = '') => text.replace(/\r\n?/g, '\n')
  .split('${GLSL_COMMON}').join(common)
  .split('${SEG}').join(String(SEG));
const VS_FS = glsl(VS_FS_SRC);

const GLSL_COMMON = glsl(GLSL_COMMON_SRC);

const FS_NEBULA = glsl(FS_NEBULA_SRC, GLSL_COMMON);

const FS_BRIGHT = glsl(FS_BRIGHT_SRC);
const FS_BLUR = glsl(FS_BLUR_SRC);

const FS_COMPOSITE = glsl(FS_COMPOSITE_SRC, GLSL_COMMON);

const VS_STARS = glsl(VS_STARS_SRC);
const FS_STARS = glsl(FS_STARS_SRC);

const VS_DUST = glsl(VS_DUST_SRC);
const FS_DUST = glsl(FS_DUST_SRC);

/* ---------------- GL helpers ---------------- */
function compile(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
function program(vs, fs) {
  const p = gl.createProgram();
  const v = compile(gl.VERTEX_SHADER, vs), f = compile(gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  return { p, v, f, u: {} };
}
function finishProgram(P, name) {
  if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) {
    const log = (gl.getShaderInfoLog(P.v) || '') + '\n' + (gl.getShaderInfoLog(P.f) || '') + '\n' + (gl.getProgramInfoLog(P.p) || '');
    console.error(name, log); throw new Error('Shader failed: ' + name);
  }
  const n = gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(P.p, i); const nm = info.name.replace(/\[0\]$/, ''); P.u[nm] = gl.getUniformLocation(P.p, info.name); }
  gl.deleteShader(P.v); gl.deleteShader(P.f);
  return P;
}
const isReady = P => !extPar || gl.getProgramParameter(P.p, extPar.COMPLETION_STATUS_KHR);
function set(P, name, v) {
  const l = P.u[name]; if (l == null) return;
  if (typeof v === 'number') gl.uniform1f(l, v);
  else if (v.length === 2) gl.uniform2fv(l, v);
  else if (v.length === 3) gl.uniform3fv(l, v);
  else if (v.length === 4) gl.uniform4fv(l, v);
  else if (v.length === 9) gl.uniformMatrix3fv(l, false, v);
}
const seti = (P, n, v) => { if (P.u[n] != null) gl.uniform1i(P.u[n], v); };
function makeTex(w, h) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  if (HDR) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}
// mrt: a second attachment carries the gas depth (light-weighted mean distance, coverage)
function makeTarget(w, h, mrt = false) {
  const tex = makeTex(w, h), tex2 = mrt ? makeTex(w, h) : null;
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (mrt) { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, tex2, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, tex2, fb, w, h };
}
const freeTarget = t => { if (t) { gl.deleteTexture(t.tex); if (t.tex2) gl.deleteTexture(t.tex2); gl.deleteFramebuffer(t.fb); } };

/* ---------------- seeded random ---------------- */
let seed = 1337;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;

/* ---------------- tileable 3D noise volume (4 independent channels) ---------------- */
const NS = 64;
function makePerm(sd) { seed = sd; const p = new Uint8Array(512); const a = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } for (let i = 0; i < 512; i++) p[i] = a[i & 255]; return p; }
const G3 = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1],[1,1,0],[-1,1,0],[0,-1,1],[0,-1,-1]];
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
function perlin(x, y, z, P, perm) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  const X0 = ((xi % P) + P) % P, Y0 = ((yi % P) + P) % P, Z0 = ((zi % P) + P) % P;
  const X1 = (X0 + 1) % P, Y1 = (Y0 + 1) % P, Z1 = (Z0 + 1) % P;
  const g = (X, Y, Z, dx, dy, dz) => { const h = G3[perm[perm[perm[X] + Y] + Z] & 15]; return h[0] * dx + h[1] * dy + h[2] * dz; };
  const n000 = g(X0, Y0, Z0, xf, yf, zf), n100 = g(X1, Y0, Z0, xf - 1, yf, zf);
  const n010 = g(X0, Y1, Z0, xf, yf - 1, zf), n110 = g(X1, Y1, Z0, xf - 1, yf - 1, zf);
  const n001 = g(X0, Y0, Z1, xf, yf, zf - 1), n101 = g(X1, Y0, Z1, xf - 1, yf, zf - 1);
  const n011 = g(X0, Y1, Z1, xf, yf - 1, zf - 1), n111 = g(X1, Y1, Z1, xf - 1, yf - 1, zf - 1);
  const x00 = lerp(n000, n100, u), x10 = lerp(n010, n110, u), x01 = lerp(n001, n101, u), x11 = lerp(n011, n111, u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}
async function buildNoise(progress) {
  const CH = [ { p: [8, 16], w: [0.66, 0.34], seed: 11 }, { p: [4, 8], w: [0.7, 0.3], seed: 23 }, { p: [4, 8], w: [0.7, 0.3], seed: 37 }, { p: [4, 8], w: [0.7, 0.3], seed: 51 } ];
  const perms = CH.map(c => makePerm(c.seed));
  const raw = CH.map(() => new Float32Array(NS * NS * NS));
  for (let z = 0; z < NS; z++) {
    for (let y = 0; y < NS; y++) for (let x = 0; x < NS; x++) {
      const i = x + y * NS + z * NS * NS;
      for (let c = 0; c < 4; c++) {
        const C = CH[c]; let v = 0;
        for (let o = 0; o < 2; o++) { const f = C.p[o] / NS; v += C.w[o] * perlin(x * f, y * f, z * f, C.p[o], perms[c]); }
        raw[c][i] = v;
      }
    }
    if ((z & 3) === 3) { progress((z + 1) / NS); await new Promise(r => setTimeout(r, 0)); }
  }
  // stretch each channel to fill 0..1 (2nd–98th percentile)
  const out = new Uint8Array(NS * NS * NS * 4);
  for (let c = 0; c < 4; c++) {
    const s = Float32Array.from(raw[c].filter((_, i) => (i & 31) === 0)).sort();
    const lo = s[Math.floor(s.length * 0.02)], hi = s[Math.floor(s.length * 0.98)];
    const k = 255 / (hi - lo);
    for (let i = 0; i < raw[c].length; i++) out[i * 4 + c] = clamp((raw[c][i] - lo) * k, 0, 255);
  }
  noiseData = out;            // cached on the CPU: a context restore re-uploads it instantly
  return uploadNoise(out);
}
let noiseData = null;
function uploadNoise(out) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, NS, NS, NS, 0, gl.RGBA, gl.UNSIGNED_BYTE, out);
  gl.generateMipmap(gl.TEXTURE_3D);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

/* ---------------- star + dust buffers ---------------- */
function buildStars() {
  const MAXS = QUALITY.high.sky, MAXW = QUALITY.high.world;
  const pos = new Float32Array((MAXS + MAXW) * 4), dat = new Float32Array((MAXS + MAXW) * 4);
  seed = 9001;
  // a galactic band: a tilted great circle that holds ~45% of sky stars
  const bandN = norm([0.25, 0.92, -0.3]);
  for (let i = 0; i < MAXS; i++) {
    let d;
    const zz = rnd() * 2 - 1, th = rnd() * Math.PI * 2, rr = Math.sqrt(1 - zz * zz);
    d = [rr * Math.cos(th), zz, rr * Math.sin(th)];
    if (rnd() < 0.45) { const k = dot(d, bandN); const g = (rnd() + rnd() + rnd() - 1.5) * 0.18; d = norm(add(sub(d, mul(bandN, k)), mul(bandN, g))); }
    pos.set([...d, 0], i * 4);
    const b = Math.pow(rnd(), 5.5) * 2.2 + 0.035 + rnd() * 0.06;
    dat.set([b, rnd(), rnd() * 6, 0], i * 4);
  }
  const clusters = Array.from({ length: 46 }, () => { const s = S_MIN + rnd() * (S_MAX - S_MIN + 0.4); const a = rnd() * 6.283; const r = 40 + rnd() * 190; return add(pathAt(s), [Math.cos(a) * r, Math.sin(a) * r * 0.7, (rnd() - 0.5) * 80]); });
  for (let i = 0; i < MAXW; i++) {
    const c = clusters[i % clusters.length], sp = 6 + rnd() * 26;
    const g = () => (rnd() + rnd() + rnd() - 1.5) * sp;
    const p = add(c, [g(), g(), g()]);
    const j = MAXS + i;
    pos.set([...p, 1], j * 4);
    dat.set([Math.pow(rnd(), 3.5) * 1.6 + 0.05, rnd(), rnd() * 6, 0], j * 4);
  }
  // interleave by buffer order: we draw first N sky + first M world as two draws
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const b0 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b0); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  const b1 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, dat, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return { vao, MAXS, MAXW };
}
function buildDust() {
  const MAX = QUALITY.high.dust; const a = new Float32Array(MAX * 4); seed = 4242;
  for (let i = 0; i < MAX; i++) a.set([rnd(), rnd(), rnd(), (i + rnd()) / MAX], i * 4);
  // shuffle w so that "amount" thresholds pick a spatially random subset
  for (let i = MAX - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = a[i * 4 + 3]; a[i * 4 + 3] = a[j * 4 + 3]; a[j * 4 + 3] = t; }
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return { vao, MAX };
}

/* ---------------- world set-pieces ---------------- */
const SHIP = (() => {
  const F = frameAt(1.0);
  const pos = place(1.0, 30, 5.5, -2.6);
  // hull axis roughly across the view so the silhouette reads in profile
  const z = norm(add(mul(F.r, 0.94), mul(F.f, -0.34)));
  const y = norm(sub(F.u, mul(z, dot(F.u, z))));
  const x = cross(y, z);
  return { pos, rot: [...x, ...y, ...z], r: 4.3, k: 0.55 };
})();
// Out of frame until the Passage: the scene's look direction pans the camera left to discover it.
const PLANET = { c: place(3.0, 100, -210, -30), r: 52 };

// astronaut: drifts slowly, tumbling, back-lit by the low ember sun
const ASTRO = { pos: place(4.0, 19, 3.4, 0.3), r: 1.15, k: 1.0 };

const ASTRO_M = new Float32Array(9), _Ry = new Float32Array(9), _Rx = new Float32Array(9), _Rz = new Float32Array(9), _T = new Float32Array(9);
function mat3mul(A, B, o) { for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) o[col * 3 + row] = A[row] * B[col * 3] + A[3 + row] * B[col * 3 + 1] + A[6 + row] * B[col * 3 + 2]; return o; }
function astroRot(t) {
  // R = Ry(a) * Rx(b) * Rz(c), column-major; written into ASTRO_M (no allocation)
  const a = t * 0.045 + 0.6, b = Math.sin(t * 0.07) * 0.35 + 0.25, c = Math.sin(t * 0.05 + 1.0) * 0.25;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  _Ry.set([ca, 0, -sa, 0, 1, 0, sa, 0, ca]); _Rx.set([1, 0, 0, 0, cb, sb, 0, -sb, cb]); _Rz.set([cc, sc, 0, -sc, cc, 0, 0, 0, 1]);
  return mat3mul(mat3mul(_Ry, _Rx, _T), _Rz, ASTRO_M);
}
// ---- EVA suits: joint positions in body space (metres; +y up, +z where the visor faces, +x the suit's right)
// Arms and legs are chains with fixed segment lengths; only the joint angles move.
const JA = new Float32Array(36), JB = new Float32Array(36);
function suitPose(out, P) {
  for (let s = 0; s < 2; s++) {
    const g = s ? -1 : 1, A = P[s], o = s * 9, h = 18 + s * 9;
    const put = (i, x, y, z) => { out[i] = x; out[i + 1] = y; out[i + 2] = z; };
    const chain = (r, ab, fl, bend, l1, l2, dir, oi) => {
      const ux = Math.sin(ab) * g, uy = -Math.cos(ab) * Math.cos(fl), uz = Math.cos(ab) * Math.sin(fl);
      let fx = -ux * uz, fy = -uy * uz, fz = 1 - uz * uz; const fl2 = Math.hypot(fx, fy, fz) || 1; fx /= fl2; fy /= fl2; fz /= fl2;
      const c = Math.cos(bend), sn = Math.sin(bend) * dir;
      const vx = ux * c + fx * sn, vy = uy * c + fy * sn, vz = uz * c + fz * sn;
      const mx = r[0] + ux * l1, my = r[1] + uy * l1, mz = r[2] + uz * l1;
      put(oi, r[0], r[1], r[2]); put(oi + 3, mx, my, mz); put(oi + 6, mx + vx * l2, my + vy * l2, mz + vz * l2);
    };
    chain([0.245 * g, 0.47, 0.0], A[0], A[1], A[2], 0.30, 0.27, 1, o);      // shoulder → elbow → wrist (elbows bend forward)
    chain([0.10 * g, -0.13, 0.0], A[3], A[4], A[5], 0.42, 0.42, -1, h);     // hip → knee → ankle (knees bend back)
  }
  return out;
}
// Free-floating astronaut: microgravity "neutral body posture" (arms drift up and forward, hips and knees flex),
// with slow, unsynchronised breathing of every joint. Values are radians.
const NBP = [0.55, 0.62, 1.35, 0.12, 0.55, 0.85], _PA = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
function astroPose(t) {
  const m = motionScale();
  for (let s = 0; s < 2; s++) { const ph = s * 2.1, P = _PA[s];
    P[0] = NBP[0] + m * 0.08 * Math.sin(t * 0.61 + ph); P[1] = NBP[1] + m * 0.10 * Math.sin(t * 0.47 + 1.3 + ph);
    P[2] = NBP[2] + m * 0.16 * Math.sin(t * 0.53 + 0.4 - ph); P[3] = NBP[3] + m * 0.04 * Math.sin(t * 0.39 + ph);
    P[4] = NBP[4] + m * 0.07 * Math.sin(t * 0.43 + 2.0 + ph); P[5] = NBP[5] + m * 0.10 * Math.sin(t * 0.57 + 0.7 + ph * 1.7); }
  return suitPose(JA, _PA);
}
// EVA crew member standing on the hull with boots in foot restraints: one hand on the tether, the other loose.
const _PB = [[0.22, 0.95, 0.95, 0.06, 0.06, 0.10], [0.24, 0.22, 0.5, 0.07, 0.04, 0.12]];
function evaPose(t) {
  const m = motionScale(); _PB[1][1] = 0.22 + m * 0.05 * Math.sin(t * 0.4); _PB[1][2] = 0.5 + m * 0.08 * Math.sin(t * 0.33 + 1);
  _PB[0][2] = 0.95 + m * 0.04 * Math.sin(t * 0.29); return suitPose(JB, _PB);
}
// The crew member is modelled in metres; one ship model unit is 6.6 m, so the vessel is ~53 m long.
const EVA_SCALE = 1 / 6.6, EVA_SITE = { p: [0.0, 0.0, 1.86], n: [0, 1, 0], yaw: 0 };
const EVA = { pos: [0, 0, 0], rot: new Float32Array(9), r: 1.2, k: SHIP.k * EVA_SCALE };
function updateEva() {
  // body up = hull normal at the work site; feet 1.06 m below the body origin
  const R = SHIP.rot, n = EVA_SITE.n, c = Math.cos(EVA_SITE.yaw), sn = Math.sin(EVA_SITE.yaw);
  const lp = [EVA_SITE.p[0] + n[0] * (0.62 + 1.06 * EVA_SCALE), EVA_SITE.p[1] + n[1] * (0.62 + 1.06 * EVA_SCALE), EVA_SITE.p[2]];
  for (let i = 0; i < 3; i++) EVA.pos[i] = SHIP.pos[i] + (R[i] * lp[0] + R[3 + i] * lp[1] + R[6 + i] * lp[2]) * SHIP.k;
  // local frame: y = hull normal, z = facing (yawed about the normal, starting from the bow), x = y × z
  const z0 = [0, 0, 1], y = n, x0 = [y[1] * z0[2] - y[2] * z0[1], y[2] * z0[0] - y[0] * z0[2], y[0] * z0[1] - y[1] * z0[0]];
  const zx = z0[0] * c + x0[0] * sn, zy = z0[1] * c + x0[1] * sn, zz = z0[2] * c + x0[2] * sn;
  const xl = [y[1] * zz - y[2] * zy, y[2] * zx - y[0] * zz, y[0] * zy - y[1] * zx];
  const cols = [xl, y, [zx, zy, zz]];
  for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) EVA.rot[k * 3 + i] = R[i] * cols[k][0] + R[3 + i] * cols[k][1] + R[6 + i] * cols[k][2];
}
// level of detail: fine parts only when a model unit spans enough pixels to resolve them
function lodFine(pos, k, minPx) { const d = Math.max(dist3(pos, cam.pos), 1e-3); return (k / d) * H / (2 * cam.tan[1]) > minPx ? 1 : 0; }
const OBJ_LIGHT = +(Q.get('objl') || 1.4);

// pulsar spin axis: 55° from the line of sight, so one beam crosses the viewer each turn
const BEAM_TILT = 55 * Math.PI / 180;
for (const e of ENVS) if (e.light.beam > 0) {
  const toCam = norm(sub(pathAt(ENVS.indexOf(e)), e.light.pos));
  const helper = Math.abs(toCam[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const perp = norm(cross(toCam, helper));
  const spin = norm(add(mul(toCam, Math.cos(BEAM_TILT)), mul(perp, Math.sin(BEAM_TILT))));
  const e1 = norm(cross(spin, helper)), e2 = cross(spin, e1);
  e.light.spin = { spin, e1, e2 };
}
const BEAM_A = [0, 0, 1], BEAM_B = [0, 0, 1];
function beamAxis(light, t, out) {
  if (!light.beam || !light.spin) { out[0] = 0; out[1] = 0; out[2] = 1; return out; }
  const w = (2 * Math.PI / light.period) * (motionScale() < 1 ? 0.3 : 1) * t, { spin, e1, e2 } = light.spin;
  const c = Math.cos(w) * Math.sin(BEAM_TILT), sn = Math.sin(w) * Math.sin(BEAM_TILT), ct = Math.cos(BEAM_TILT);
  for (let i = 0; i < 3; i++) out[i] = spin[i] * ct + e1[i] * c + e2[i] * sn;
  const l = Math.hypot(out[0], out[1], out[2]); out[0] /= l; out[1] /= l; out[2] /= l;
  return out;
}
function beamFlash(light, axis) {
  if (!light.beam) return 1;
  const dx = cam.pos[0] - light.pos[0], dy = cam.pos[1] - light.pos[1], dz = cam.pos[2] - light.pos[2], l = Math.hypot(dx, dy, dz);
  return 1 + 3 * Math.pow(Math.abs((axis[0] * dx + axis[1] * dy + axis[2] * dz) / l), 140);
}
const METEOR = { a: place(0, 120, 40, 36), b: place(0, 135, -40, 6) };
const SHIP_RIM = ENV('emerald').hot.slice(), ASTRO_RIM = ENV('ember').hot.map(v => v * 0.9), ASTRO_KEY = ENV('ember').light.pos;
const SWIRL_OVERRIDE = Q.has('sw') ? Float32Array.from(Q.get('sw').split(',').map(Number)) : null;
const MARCH_FAR = 340;
// Galaxies at infinity. Directions were found by sampling each scene's real camera for its
// clearest patch of sky (lowest gas opacity) and unprojecting that screen point.
const GAL = new Float32Array(32);
[[[-0.4962, -0.1037, -0.862], 0.020, 0.38, 0.5],    // The Signal: lower left, through the remnant's gap
 [[-0.4747, -0.2497, -0.844], 0.014, 0.55, 1.9],    // The Passage: beneath the star, beyond the clouds
 [[-0.4809, 0.0317, -0.8762], 0.017, 0.45, 2.6],    // Afterlight: the dark left flank
 [[-0.40, 0.33, -0.856], 0.008, 0.8, 0.4]]          // a small companion, high in the Passage sky
  .forEach(([dv, size, ratio, rot], i) => {
    const d = norm(dv), h = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], e1 = norm(cross(d, h)), e2 = cross(d, e1);
    const ax = norm(add(mul(e1, Math.cos(rot)), mul(e2, Math.sin(rot))));
    GAL.set([...d, size, ...ax, ratio], i * 8);
  });
const NODET = Q.has('nodet'), DBG = Q.has('dbg') ? (+Q.get('dbg') || 1) : 0;

/* ---------------- state ---------------- */
const st = {
  q: detectQuality(), adapt: 1, entered: false, muted: false,
  s: S_MIN, sTarget: S_MIN, sVel: 0, tween: null,
  mouse: [0, 0], mouseS: [0, 0], drag: [0, 0], dragV: [0, 0], dragging: false, last: [0, 0],
  yawVel: 0, prevYaw: 0, roll: 0, fade: 0, time: Number(Q.get('t') || 0) || 0,
  dustOff: [0, 0, 0], idleT: 0, scrolled: false, finaleT: 0, sceneIdx: -1, auto: false, songT: 0, cut: 0, shotW: 0,
  photoW: 0, camOff: [0, 0, 0], fovLive: 52, camStill: 0, capturing: false,
};
let P = {}, noiseTex, stars, dust, tNeb, tNebPrev, tB1, tB2, histOK = false;
// photo mode state (UI lives in the interface section)
const PH = { on: false, panelHidden: false, aspect: '16:9', res: 'hi', wm: true, guides: true, fov: 52, roll: 0, off: [0, 0, 0], keys: new Set(),
  grade: { ev: 0, con: 1, sat: 1, temp: 0, vig: 0.75, grain: 1 } };
let W = 1, H = 1, dpr = 1;

// The 3D view's box in CSS px. In photo mode with the panel shown, the view gives way to it —
// above the bottom sheet on phones, left of the side panel elsewhere — so the camera, the frame
// guides and the capture are all centred on what can actually be seen.
function viewBox() {
  const vw = innerWidth, vh = innerHeight;
  if (!PH.on || PH.panelHidden) return { w: vw, h: vh };
  const r = $('ppanel').getBoundingClientRect();
  if (vw <= 600) return { w: vw, h: Math.max(160, Math.round(vh - r.height)) };
  return { w: Math.max(240, Math.round(vw - r.width - 2 * Math.max(20, vw - r.right))), h: vh };
}
function applyViewBox() {
  const vb = viewBox(), full = vb.w === innerWidth && vb.h === innerHeight;
  Object.assign(canvas.style, full ? { width: '', height: '', right: '', bottom: '' } : { width: vb.w + 'px', height: vb.h + 'px', right: 'auto', bottom: 'auto' });
  if (raf) st.needResize = true; else resize();   // resize just before the next frame draws (never a blank frame)
  if (PH.on) { layoutMask(); syncPhotoUI(); }
}
function setPanelHidden(h) {
  PH.panelHidden = h; $('photo').classList.toggle('panelhidden', h);
  if (!st.capturing) setTimeout(applyViewBox, 0);
}
function resize() {
  if (gl.isContextLost() || st.capturing) return;
  const vb = viewBox();
  const q = QUALITY[st.q];
  dpr = Math.min(window.devicePixelRatio || 1, q.dpr) * (st.adapt < 0.75 ? 0.85 : 1);
  W = Math.max(2, Math.round(vb.w * dpr)); H = Math.max(2, Math.round(vb.h * dpr));
  if (canvas.width !== W) canvas.width = W;   // reassigning reallocates the drawing buffer: only when it changes
  if (canvas.height !== H) canvas.height = H;
  // photo mode: time is frozen, so the preview can afford a much sharper, accumulated volume
  // (the preview stays within ~2× the live cost and follows adaptive scaling; captures render natively regardless)
  const nk = Math.min(1, Math.max(q.neb * st.adapt, 0.24) * (PH.on ? 1.4 : 1));
  const nw = Math.max(64, Math.round(vb.w * nk * Math.min(dpr, 1.5))), nh = Math.max(36, Math.round(vb.h * nk * Math.min(dpr, 1.5)));
  if (!tNeb || tNeb.w !== nw || tNeb.h !== nh) {
    freeTarget(tNeb); freeTarget(tNebPrev); freeTarget(tB1); freeTarget(tB2);
    tNeb = makeTarget(nw, nh, true); tNebPrev = makeTarget(nw, nh, true); histOK = false;
    const bw = Math.max(16, nw >> 1), bh = Math.max(16, nh >> 1);
    tB1 = makeTarget(bw, bh); tB2 = makeTarget(bw, bh);
  }
}

/* ---------------- cinematography: scene-specific shots (cinematic mode) ----------------
   Each shot spans its scene's drift on the song timeline and adds offsets in the path's
   own frame (right / up / forward), rotation, lens and optional subject tracking. Shots
   overlap and cross-fade by weight through the transits; free exploration fades them out. */
const ease = x => x * x * (3 - 2 * x);
const bell = (u, c, w) => Math.exp(-((u - c) / w) * ((u - c) / w));
const SHOTS = [
  // The Drift — establishing: wide lens settling to normal, a slow pan across the red giant, a gentle rise
  { t: [9, 60], f: (u, o) => { const e = ease(u); o.fov = 9 * (1 - e); o.yaw = 0.13 - 0.19 * e; o.pitch = -0.03 + 0.05 * e; o.up = -3 + 5 * u; o.right = -5 + 7 * u; } },
  // The Emerald Expanse — a close pass beneath the survey ship, tracking it until it slides out of frame
  { t: [76, 98], f: (u, o) => { o.right = 9.5; o.up = -4.6 + 0.6 * u; o.fov = -3; o.roll = 0.035 * Math.sin(u * 3.1);
      o.track = SHIP.pos; o.trackW = 0.62 * bell(u, 0.5, 0.2); } },
  // The Signal — a slow approach with a subtle dolly-zoom: the lens tightens as we creep toward the pulsar
  { t: [112, 125], f: (u, o) => { const e = ease(u); o.fov = 3 - 7 * e; o.roll = 0.04 * e; o.pitch = 0.025; } },
  // The Celestial Passage — the planet reveal: pedestal down so it rises into frame, a lateral drift for parallax
  { t: [139, 158], f: (u, o) => { const e = ease(u); o.up = 9 - 15 * e; o.right = -10 + 14 * u; o.yaw = 0.06 - 0.09 * e; o.fov = 2 - 4 * u; } },
  // The Ember Sea — wide establishing, then a long telephoto approach to the drifting astronaut, sun behind them
  { t: [173, 222], f: (u, o) => { const e = ease(u); o.right = 1 + 5 * e; o.up = -1.5 + 2 * u; o.fov = 7 - 15 * e;
      o.track = ASTRO.pos; o.trackW = 0.55 * smooth(0.15, 0.55, u) * (1 - smooth(0.92, 1.0, u)); } },
  // Afterlight — a long lingering approach to the core; a slow upward tilt reveals the whole formation
  { t: [237, 316], f: (u, o) => { const e = ease(u); o.up = -3 + 5 * e; o.pitch = -0.035 + 0.06 * e; o.yaw = 0.04 * Math.sin(u * 2.2);
      o.fov = 6 - 9 * e; o.roll = 0.025 * Math.sin(u * 1.7); } },
];
const SHOT_KEYS = ['fwd', 'right', 'up', 'yaw', 'pitch', 'roll', 'fov'];
const SHOT = { fwd: 0, right: 0, up: 0, yaw: 0, pitch: 0, roll: 0, fov: 0, track: [0, 0, 0], trackW: 0 };
const SHOT_TMP = { fwd: 0, right: 0, up: 0, yaw: 0, pitch: 0, roll: 0, fov: 0, track: null, trackW: 0 };
function evalShots(t, gain) {
  for (const k of SHOT_KEYS) SHOT[k] = 0;
  SHOT.trackW = 0; SHOT.track[0] = SHOT.track[1] = SHOT.track[2] = 0;
  if (gain <= 0.001) return SHOT;
  let tw = 0;
  for (const sh of SHOTS) {
    const [t0, t1] = sh.t, w = smooth(t0 - 10, t0 + 2, t) * (1 - smooth(t1 - 1, t1 + 9, t)) * gain;
    if (w <= 0.001) continue;
    for (const k of SHOT_KEYS) SHOT_TMP[k] = 0;
    SHOT_TMP.track = null; SHOT_TMP.trackW = 0;
    sh.f(clamp((t - t0) / (t1 - t0), 0, 1), SHOT_TMP);
    for (const k of SHOT_KEYS) SHOT[k] += SHOT_TMP[k] * w;
    if (SHOT_TMP.track && SHOT_TMP.trackW > 0) {
      const ww = SHOT_TMP.trackW * w; tw += ww;
      for (let i = 0; i < 3; i++) SHOT.track[i] += SHOT_TMP.track[i] * ww;
    }
  }
  if (tw > 0) { for (let i = 0; i < 3; i++) SHOT.track[i] /= tw; SHOT.trackW = Math.min(tw, 0.9); }
  return SHOT;
}
const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/* ---------------- camera ---------------- */
let cam = { pos: [0, 0, 0], rot: new Float32Array(9), tan: [1, 1], fwd: [0, 0, -1] };
function updateCamera(dt) {
  const e = envAt(st.s).e;
  const t = st.time;
  const motion = motionScale();
  const F = frameAt(st.s);
  const yaw0 = Math.atan2(F.f[0], -F.f[2]), pitch0 = Math.asin(F.f[1]);
  // scene choreography: on in cinematic mode, cross-fading out when the visitor takes control
  st.shotW += ((st.auto ? 1 : 0) - st.shotW) * (1 - Math.exp(-dt / 1.8));
  const S = evalShots(st.songT, st.shotW * (motion < 1 ? 0.45 : 1));
  // slow, layered "operator" sway — never perfectly still, never busy
  const sway = motion * (0.045 * Math.sin(t * 0.071) + 0.02 * Math.sin(t * 0.137 + 1.3));
  const swayP = motion * (0.025 * Math.sin(t * 0.053 + 0.7) + 0.012 * Math.sin(t * 0.11));
  // mouse parallax eased with a soft spring
  const k = 1 - Math.exp(-dt * 2.2);
  st.mouseS[0] += (st.mouse[0] - st.mouseS[0]) * k; st.mouseS[1] += (st.mouse[1] - st.mouseS[1]) * k;
  // drag look with inertia
  if (!st.dragging) { st.drag[0] += st.dragV[0] * dt; st.drag[1] += st.dragV[1] * dt; st.dragV[0] *= Math.exp(-dt * 3); st.dragV[1] *= Math.exp(-dt * 3); }
  st.drag[1] = clamp(st.drag[1], -0.9, 0.9);
  // photo mode: weight eases 0↔1 so entering/leaving never jumps; inside it the camera is held still
  st.photoW += ((PH.on ? 1 : 0) - st.photoW) * (1 - Math.exp(-dt / (PH.on ? 0.35 : 0.9)));
  const pk = 1 - st.photoW, ko = 1 - Math.exp(-dt / (PH.on ? 0.18 : 0.9));
  for (let i = 0; i < 3; i++) st.camOff[i] += ((PH.on ? PH.off[i] : 0) - st.camOff[i]) * ko;
  const yaw = yaw0 + e.look[0] + S.yaw + (sway + st.mouseS[0] * 0.10 * motion) * pk + st.drag[0];
  const pitch = clamp(pitch0 + e.look[1] + S.pitch + (swayP - st.mouseS[1] * 0.07 * motion) * pk + st.drag[1], -1.3, 1.3);
  const yv = (yaw - st.prevYaw) / Math.max(dt, 1e-3); st.prevYaw = yaw;
  st.roll += (clamp(-yv * 0.05, -0.06, 0.06) + 0.012 * Math.sin(t * 0.05) * motion - st.roll) * (1 - Math.exp(-dt * 1.5));
  // position: path + shot offsets in the path's own frame + gentle creep + cursor parallax
  const creep = motion < 1 ? 0 : 3.2 * Math.sin(t * 0.021);
  const Fr = norm(cross(F.f, [0, 1, 0])), Fu = cross(Fr, F.f);
  let p = add(F.p, add(mul(F.f, creep + S.fwd), add(mul(Fr, S.right), mul(Fu, S.up))));
  let f = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  // subject tracking: turn part-way toward the subject (ship, astronaut), never all the way
  if (S.trackW > 0.001) f = norm(lerp3(f, norm(sub(S.track, p)), S.trackW));
  let r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  const roll = (st.roll + S.roll * motion) * pk + PH.roll * st.photoW, cr = Math.cos(roll), sr = Math.sin(roll);
  const r2 = add(mul(r, cr), mul(u, sr)), u2 = add(mul(u, cr), mul(r, -sr));
  p = add(p, add(mul(r2, st.mouseS[0] * 0.55 * motion * pk), mul(u2, -st.mouseS[1] * 0.32 * motion * pk)));
  p = add(p, st.camOff);
  // rotational damping on the final orientation: no abrupt turns from any source; direct while dragging
  const kr = 1 - Math.exp(-dt / (st.dragging ? 0.05 : 0.32));
  if (!cam.fs || dt >= 0.4) { cam.fs = f.slice(); cam.us = u2.slice(); }
  else { cam.fs = norm(lerp3(cam.fs, f, kr)); cam.us = norm(lerp3(cam.us, u2, kr)); }
  const rr = norm(cross(cam.fs, cam.us)), uu = cross(rr, cam.fs);
  cam.pos = p; cam.fwd = cam.fs;
  cam.rot.set([rr[0], rr[1], rr[2], uu[0], uu[1], uu[2], -cam.fs[0], -cam.fs[1], -cam.fs[2]]);
  const speed = Math.abs(st.sVel);
  st.fovLive = 52 + S.fov + Math.min(speed * 30, 9);
  const fovY = lerp(st.fovLive, PH.fov, st.photoW) * Math.PI / 180;
  const ty = Math.tan(fovY / 2), aspect = W / H;
  // portrait screens: keep horizontal field reasonable
  cam.tan = aspect < 1 ? [Math.tan(fovY * 0.62), Math.tan(fovY * 0.62) / aspect] : [ty * aspect, ty];
  if (INSPECT) inspectCamera();
}
/* Debug-only model inspection: ?inspect=ship|astro|eva&s=<scene>&az=&el=&d=&fov=
   The model is moved into the clear space just ahead of the path at s (so it is lit by that
   scene), and the camera orbits it. Used to judge the models at chosen distances and lights. */
const INSPECT = Q.has('inspect') ? { obj: Q.get('inspect'), az: +(Q.get('az') || 30), el: +(Q.get('el') || 10), d: +(Q.get('d') || 10), fov: +(Q.get('fov') || 40) } : null;
function inspectCamera() {
  const F = frameAt(st.s), c = add(F.p, mul(F.f, 30));
  if (INSPECT.obj === 'eva') { updateEva(); for (let i = 0; i < 3; i++) SHIP.pos[i] += c[i] - EVA.pos[i]; updateEva(); }
  else { const T = INSPECT.obj === 'ship' ? SHIP : ASTRO; T.pos[0] = c[0]; T.pos[1] = c[1]; T.pos[2] = c[2]; }
  const Fr = norm(cross(F.f, [0, 1, 0])), Fu = cross(Fr, F.f), az = INSPECT.az * Math.PI / 180, el = INSPECT.el * Math.PI / 180;
  const dir = add(mul(F.f, -Math.cos(az) * Math.cos(el)), add(mul(Fr, Math.sin(az) * Math.cos(el)), mul(Fu, Math.sin(el))));
  const p = add(c, mul(dir, INSPECT.d)), f = norm(sub(c, p)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  cam.pos = p; cam.fwd = f; cam.fs = f.slice(); cam.us = u.slice();
  cam.rot.set([r[0], r[1], r[2], u[0], u[1], u[2], -f[0], -f[1], -f[2]]);
  const ty = Math.tan(INSPECT.fov * Math.PI / 360); cam.tan = [ty * W / H, ty];
}

const _proj = [0, 0];
function projectToScreen(wp) {   // world point → screen uv (0..1), or null if behind the camera
  const dx = wp[0] - cam.pos[0], dy = wp[1] - cam.pos[1], dz = wp[2] - cam.pos[2], R = cam.rot;
  const vx = dx * R[0] + dy * R[1] + dz * R[2], vy = dx * R[3] + dy * R[4] + dz * R[5], vz = -(dx * R[6] + dy * R[7] + dz * R[8]);
  if (vz <= 0.1) return null;
  _proj[0] = vx / vz / cam.tan[0] * 0.5 + 0.5; _proj[1] = vy / vz / cam.tan[1] * 0.5 + 0.5; return _proj;
}
/* ---------------- path progression ---------------- */
const easeIO = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
function goTo(target, dur) {
  target = clamp(target, S_MIN, S_MAX);
  const d = Math.abs(target - st.s);
  st.tween = { from: st.s, to: target, t: 0, dur: dur || (reduceMotion ? 2.2 : clamp(4.5 + d * 3.2, 4.5, 13)) };
  st.sTarget = target;
}
function updatePath(dt) {
  const prev = st.s;
  if (PH.on) { st.sVel = 0; st.tween = null; st.sTarget = st.s; return; }   // photo mode holds position on the path
  if (st.auto && st.entered) {
    // follow the soundtrack's schedule; velocity is capped so any re-sync glides
    st.tween = null;
    const target = autoS(st.songT); st.sTarget = target;
    const w = 2.4, x = st.s - target;
    st.sVel = clamp(st.sVel + (-w * w * x - 2 * w * st.sVel) * dt, -0.22, 0.22);
    st.s += st.sVel * dt;
    if (st.songT > SONG_LEN + 1) setAuto(false);   // sequence complete: free exploration at the finale
    return;
  }
  if (st.tween) {
    const T = st.tween; T.t += dt / T.dur;
    const k = easeIO(Math.min(T.t, 1));
    st.s = lerp(T.from, T.to, k);
    if (T.t >= 1) st.tween = null;
  } else {
    // critically damped follow of the scroll target (the original, unhurried glide: successive wheel notches
    // blend into one drift), integrated exactly so it is the same at 30, 60 or 144 fps and never overshoots
    const w = 1.6, x = st.s - st.sTarget, k = st.sVel + w * x, ex = Math.exp(-w * dt);
    st.s = st.sTarget + (x + k * dt) * ex;
    st.sVel = (st.sVel - w * k * dt) * ex;
    // in the finale, drift ever closer to the light
    if (st.entered && st.s > LAST - 0.15 && !st.dragging && st.idleT > 6) st.sTarget = Math.min(st.sTarget + dt * 0.0035, S_MAX);
  }
  st.sVel = st.tween ? (st.s - prev) / Math.max(dt, 1e-3) : st.sVel;
}

/* ---------------- cinematic autopilot, paced to the soundtrack ----------------
   Keyframes are [song seconds, path position], placed from an analysis of the
   track's loudness and timbre: the 1:16 drop lands on the Emerald Expanse, the
   dark bass section at 1:52 on The Signal, and the final approach rides the
   peak (5:05–5:16) before the closing line appears as the song fades. */
const SONG_LEN = 331;
// Each scene is a slow drift (forward motion comes from the path), joined by faster transits.
const AUTO_KEYS = [[0, S_MIN], [9, -0.05], [60, 0.18], [76, 0.92], [98, 1.33], [112, 1.92], [125, 2.04],
  [139, 2.88], [158, 3.12], [173, 3.85], [222, 4.08], [237, 4.88], [316, S_MAX - 0.02]];
// monotone cubic (Fritsch–Carlson) slopes: continuous speed through every key, no overshoot
const AUTO_M = (() => {
  const K = AUTO_KEYS, n = K.length, d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((K[i + 1][1] - K[i][1]) / (K[i + 1][0] - K[i][0]));
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const tau = 3 / Math.sqrt(h); m[i] = tau * a * d[i]; m[i + 1] = tau * b * d[i]; }
  }
  m[0] = 0; m[n - 1] = 0;   // the opening flight eases in; the finale settles
  return m;
})();
const MESSAGE_AT = [298, 334];
function autoS(t) {
  const K = AUTO_KEYS;
  if (t <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++) {
    if (t > K[i][0]) continue;
    const [t0, s0] = K[i - 1], [t1, s1] = K[i], h = t1 - t0, x = (t - t0) / h, x2 = x * x, x3 = x2 * x;
    return (2 * x3 - 3 * x2 + 1) * s0 + (x3 - 2 * x2 + x) * h * AUTO_M[i - 1] + (-2 * x3 + 3 * x2) * s1 + (x3 - x2) * h * AUTO_M[i];
  }
  return K[K.length - 1][1];
}
// song clock: advances every frame, re-synced to the real playback position when audio is playing
const songClock = { last: 0, loops: 0 };
function updateSongTime(dt) {
  st.songT += dt;
  const el = audio.el;
  if (el && !el.paused && el.duration) {
    const c = el.currentTime;
    if (c + 2 < songClock.last) songClock.loops++;
    songClock.last = c;
    const at = songClock.loops * el.duration + c;
    if (Math.abs(at - st.songT) > 0.25) st.songT = at;
  }
}
function setAuto(on) {
  st.auto = on;
  $('btnAuto').setAttribute('aria-pressed', String(on));
  // a finished sequence restarts from the top: a soft cut to black, then the song from 0:00
  if (on && st.songT > SONG_LEN - 20) st.cut = 1.4;
}
function restartSequence() {
  st.s = st.sTarget = S_MIN; st.sVel = 0; st.tween = null;
  st.songT = 0; songClock.last = 0; songClock.loops = 0;
  if (audio.el) { try { audio.el.currentTime = 0; } catch (e) {} }
}
const takeControl = () => { if (st.auto) setAuto(false); };

/* ---------------- render ----------------
   RT holds overrides used by photo capture: an output framebuffer, scissor tiling (each tile
   is a separate submission, so no single GPU job runs long enough to trip a driver watchdog),
   a quality set, and explicit accumulation weight + jitter seed for the volume pass. */
const RT = { out: null, tiles: 0, q: null, hist: -1, seed: -1, nebOnly: false, skipNeb: false };
function drawFS(w, h) {
  if (!RT.tiles) { gl.drawArrays(gl.TRIANGLES, 0, 3); return; }
  gl.enable(gl.SCISSOR_TEST);
  for (let y = 0; y < h; y += RT.tiles) for (let x = 0; x < w; x += RT.tiles) { gl.scissor(x, y, RT.tiles, RT.tiles); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); }
  gl.disable(gl.SCISSOR_TEST);
}
let frameNo = 0;
const gpuQ = { q: null, ms: 0 };
// Photo mode previews with the capture's volume shading (octaves, self-shadowing) so what is framed is what
// is printed; only the sample count and the accumulation differ. Stars and dust stay at the live tier.
const photoQ = () => Object.assign({}, QUALITY[st.q], { oct: 5, shadow: 1, steps: Math.max(QUALITY[st.q].steps, 64) });
function render(dt) {
  const q = RT.q || (PH.on ? photoQ() : QUALITY[st.q]);
  const { e, i0, t: bt } = envAt(st.s);
  const envA = ENVS[i0], envB = ENVS[i0 + 1];
  const wA = st.s < 0 ? 1 : 1 - bt, wB = st.s < 0 ? 0 : bt;
  const LA = envA.light, LB = envB.light;
  const intro = clamp((st.s - S_MIN) / (0 - S_MIN), 0, 1);
  const time = st.time;

  // ---------- 1. nebula ----------
  const axA = beamAxis(LA, time, BEAM_A), axB = beamAxis(LB, time, BEAM_B);
  let timing = false;   // GPU timer for the P readout; read again after the block below
  if (!RT.skipNeb) {
  // swap history: last frame's result becomes uPrev
  [tNeb, tNebPrev] = [tNebPrev, tNeb];
  // history is reprojected through last frame's camera, so it can stay high while the camera moves;
  // only a cut (a jump or a snap turn) starts it over. A still photo-mode camera accumulates longer.
  const turn = Math.acos(clamp(dot(cam.fwd, cam.prevFwd || cam.fwd), -1, 1));
  cam.prevFwd = cam.fwd;
  if (!cam.prevRot) { cam.prevRot = new Float32Array(cam.rot); cam.prevPos = cam.pos.slice(); cam.prevTan = cam.tan.slice(); }
  const jump = dist3(cam.pos, cam.prevPos);
  const hcap = PH.on && st.camStill > 0.5 ? 0.9 : 0.85;
  const hist = RT.hist >= 0 ? RT.hist : histOK && jump < 8 && turn < 0.3 ? clamp(hcap - Math.abs(st.sVel) * 2.5, 0.4, hcap) : 0;
  const Pn = P.neb;
  gl.useProgram(Pn.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, tNeb.fb); gl.viewport(0, 0, tNeb.w, tNeb.h);
  gl.disable(gl.BLEND);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, noiseTex); seti(Pn, 'uNoise', 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tNebPrev.tex); seti(Pn, 'uPrev', 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tNebPrev.tex2); seti(Pn, 'uPrevD', 2);
  set(Pn, 'uReproj', RT.hist >= 0 ? 0 : 1); set(Pn, 'uPrevRot', cam.prevRot); set(Pn, 'uPrevCam', cam.prevPos); set(Pn, 'uPrevTan', cam.prevTan);
  set(Pn, 'uHist', hist); set(Pn, 'uFrame', RT.seed >= 0 ? RT.seed : frameNo % 997); set(Pn, 'uWhite', RT.seed >= 0 ? 1 : 0); set(Pn, 'uMarble', e.marble); set(Pn, 'uDark', e.dark); set(Pn, 'uOff', e.off); set(Pn, 'uFogDist', e.fog);
  set(Pn, 'uTime', time); set(Pn, 'uFar', MARCH_FAR); set(Pn, 'uShadow', q.shadow); set(Pn, 'uBgAmt', e.bgAmt); set(Pn, 'uAccentAmt', envA.accentAmt);
  seti(Pn, 'uSteps', q.steps); seti(Pn, 'uOct', q.oct);
  set(Pn, 'uCam', cam.pos); set(Pn, 'uRot', cam.rot); set(Pn, 'uTan', cam.tan);
  set(Pn, 'uG0', envA.grad[0]); set(Pn, 'uG1', envA.grad[1]); set(Pn, 'uG2', envA.grad[2]); set(Pn, 'uG3', envA.grad[3]);
  set(Pn, 'uH0', envB.grad[0]); set(Pn, 'uH1', envB.grad[1]); set(Pn, 'uH2', envB.grad[2]); set(Pn, 'uH3', envB.grad[3]);
  set(Pn, 'uAccent', envA.accent); set(Pn, 'uHot', envA.hot); set(Pn, 'uAccent2', envB.accent); set(Pn, 'uHot2', envB.hot);
  set(Pn, 'uAccentAmt2', envB.accentAmt);
  { const sc = clamp(st.s, 0, LAST), fr = sc - i0; set(Pn, 'uPal', f3(sc, 0.9 * Math.sin(Math.PI * clamp(fr, 0, 1)), i0)); } set(Pn, 'uHaze', e.haze); set(Pn, 'uBg', e.bg);
  set(Pn, 'uA', e.A); set(Pn, 'uB', e.B); set(Pn, 'uC', e.C); set(Pn, 'uD', e.D);
  set(Pn, 'uLP0', LA.pos); set(Pn, 'uLC0', sc3(LA.col, wA * AU.light)); set(Pn, 'uLX0', f4(LA.radius, LA.scatter, LA.pulse * wA, LA.core));
  set(Pn, 'uKey', f3(LA.pos[0] * wA + LB.pos[0] * wB, LA.pos[1] * wA + LB.pos[1] * wB, LA.pos[2] * wA + LB.pos[2] * wB));
  set(Pn, 'uLP1', LB.pos); set(Pn, 'uLC1', sc3(LB.col, wB * AU.light)); set(Pn, 'uLX1', f4(LB.radius, LB.scatter, LB.pulse * wB, LB.core));
  set(Pn, 'uPlanet', v4(PLANET.c, PLANET.r)); set(Pn, 'uDbg', DBG);
  set(Pn, 'uBeam0', v4(axA, LA.beam * wA)); set(Pn, 'uBeam1', v4(axB, LB.beam * wB));
  timing = !!(extTimer && !$('perf').hidden && !gpuQ.q && !RT.out);
  if (timing) { gpuQ.q = gl.createQuery(); gl.beginQuery(extTimer.TIME_ELAPSED_EXT, gpuQ.q); }
  drawFS(tNeb.w, tNeb.h);
  if (timing) gl.endQuery(extTimer.TIME_ELAPSED_EXT);
  histOK = true;
  if (RT.hist < 0) { cam.prevRot.set(cam.rot); cam.prevPos = cam.pos.slice(); cam.prevTan = cam.tan.slice(); }
  }
  if (st.stopAfter === 'neb' || RT.nebOnly) return e;
  if (gpuQ.q && !timing) {
    if (gl.getQueryParameter(gpuQ.q, gl.QUERY_RESULT_AVAILABLE)) { if (!gl.getParameter(extTimer.GPU_DISJOINT_EXT)) gpuQ.ms = gl.getQueryParameter(gpuQ.q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(gpuQ.q); gpuQ.q = null; }
  }

  // ---------- 2. bloom ----------
  gl.useProgram(P.bright.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, tB1.fb); gl.viewport(0, 0, tB1.w, tB1.h);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tNeb.tex); seti(P.bright, 'uSrc', 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tNeb.tex2); seti(P.bright, 'uSrcD', 1); gl.activeTexture(gl.TEXTURE0);
  set(P.bright, 'uTexel', f2(0.5 / tNeb.w, 0.5 / tNeb.h));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.useProgram(P.blur.p);
  for (let k = 0; k < 2; k++) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, tB2.fb); gl.bindTexture(gl.TEXTURE_2D, tB1.tex); seti(P.blur, 'uSrc', 0);
    set(P.blur, 'uDir', f2((1 + k) / tB1.w, 0)); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, tB1.fb); gl.bindTexture(gl.TEXTURE_2D, tB2.tex);
    set(P.blur, 'uDir', f2(0, (1 + k) / tB1.h)); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  if (st.stopAfter === 'bloom') return e;
  // ---------- 3. stars ----------
  gl.bindFramebuffer(gl.FRAMEBUFFER, RT.out); gl.viewport(0, 0, W, H);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  const Ps = P.stars; gl.useProgram(Ps.p);
  set(Ps, 'uCam', cam.pos); set(Ps, 'uRot', cam.rot); set(Ps, 'uTan', cam.tan); set(Ps, 'uDpr', dpr); set(Ps, 'uTime', time);
  // bodies emerge with distance instead of switching on: aerial perspective through the gas
  const shipEm = 1 - smooth(70, 170, dist3(SHIP.pos, cam.pos));
  const astroEm = 1 - smooth(40, 110, dist3(ASTRO.pos, cam.pos));
  set(Ps, 'uAmt', e.starAmt); set(Ps, 'uTint', e.starTint); set(Ps, 'uPlanet', v4(PLANET.c, PLANET.r)); set(Ps, 'uMarchFar', MARCH_FAR);
  set(Ps, 'uFade', smooth(0.05, 0.55, intro) * st.fade);
  gl.bindVertexArray(stars.vao);
  gl.drawArrays(gl.POINTS, 0, q.sky);
  gl.drawArrays(gl.POINTS, stars.MAXS, q.world);
  gl.bindVertexArray(null);

  // ---------- 4. composite (dst = stars, blended by transmittance) ----------
  gl.blendFunc(gl.ONE, gl.SRC_ALPHA);
  const Pc = P.comp; gl.useProgram(Pc.p);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tNeb.tex); seti(Pc, 'uNeb', 0);
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tNeb.tex2); seti(Pc, 'uNebD', 3);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tB1.tex); seti(Pc, 'uBloom', 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, noiseTex); seti(Pc, 'uNoise', 2);
  set(Pc, 'uRes', f2(W, H)); set(Pc, 'uNebTexel', f2(1 / tNeb.w, 1 / tNeb.h));
  set(Pc, 'uTime', time); set(Pc, 'uExposure', e.exposure); set(Pc, 'uBloomAmt', e.bloom * q.bloom);
  set(Pc, 'uSat', e.sat); set(Pc, 'uGrain', e.grain * 0.55); set(Pc, 'uLift', e.lift);   // grain: fine and quiet, enough to break banding
  set(Pc, 'uFade', smooth(0, 1, intro) * st.fade);
  set(Pc, 'uCam', cam.pos); set(Pc, 'uRot', cam.rot); set(Pc, 'uTan', cam.tan);
  set(Pc, 'uLP0', LA.pos); set(Pc, 'uLC0', sc3(LA.col, wA * beamFlash(LA, axA) * AU.light)); set(Pc, 'uLX0', f4(LA.radius, LA.scatter, LA.pulse, LA.core));
  set(Pc, 'uLP1', LB.pos); set(Pc, 'uLC1', sc3(LB.col, wB * beamFlash(LB, axB) * AU.light)); set(Pc, 'uLX1', f4(LB.radius, LB.scatter, LB.pulse, LB.core));
  set(Pc, 'uPlanet', v4(PLANET.c, PLANET.r)); set(Pc, 'uPlanetFog', 700); set(Pc, 'uMarchFar', MARCH_FAR); set(Pc, 'uPlanetLP', ENV('passage').light.pos); set(Pc, 'uPlanetLC', f3(1.15, 1.08, 1.0));
  set(Pc, 'uShip', v4(SHIP.pos, shipEm > 0.002 ? SHIP.r * SHIP.k : 0)); set(Pc, 'uShipVis', shipEm); set(Pc, 'uShipK', SHIP.k); set(Pc, 'uShipRot', SHIP.rot); set(Pc, 'uRing', time * 0.12);
  set(Pc, 'uShipRim', SHIP_RIM);
  set(Pc, 'uAstro', v4(ASTRO.pos, astroEm > 0.002 ? ASTRO.r * ASTRO.k : 0)); set(Pc, 'uAstroVis', astroEm); set(Pc, 'uAstroK', ASTRO.k);
  set(Pc, 'uAstroRot', astroRot(time));
  updateEva();
  set(Pc, 'uEva', v4(EVA.pos, shipEm > 0.002 ? EVA.r * EVA.k : 0)); set(Pc, 'uEvaK', EVA.k); set(Pc, 'uEvaRot', EVA.rot);
  gl.uniform3fv(Pc.u.uJA, astroPose(time)); gl.uniform3fv(Pc.u.uJB, evaPose(time));
  set(Pc, 'uObjLod', f4(lodFine(SHIP.pos, SHIP.k, 22), lodFine(ASTRO.pos, ASTRO.k, 55), lodFine(EVA.pos, EVA.k, 55), OBJ_LIGHT));
  set(Pc, 'uEnvLo', e.grad[1]); set(Pc, 'uEnvHi', e.grad[3]); set(Pc, 'uEnvAcc', e.accent);
  set(Pc, 'uHaze', e.haze); set(Pc, 'uOff', e.off); set(Pc, 'uDet', NODET ? f4(0, 0, 0, 1) : e.det); set(Pc, 'uAudio', f4(AU.glow, AU.light, AU.mote, 0)); set(Pc, 'uGain', e.gain); set(Pc, 'uFlatD', Q.has('flatd') ? 1 : 0); set(Pc, 'uSeed', frameNo % 65521); gl.uniform4fv(Pc.u.uGal, GAL); set(Pc, 'uSwirl', SWIRL_OVERRIDE || e.swirl); set(Pc, 'uSwirlTint', e.accent); set(Pc, 'uSky', v4(e.starTint, e.starAmt * smooth(0.05, 0.55, intro) * st.fade));
  { // lensing: only the finale core, scaled by how much of the finale is in view
    const fin = ENVS[LAST], w = envA === fin ? wA : envB === fin ? wB : 0;
    const p = projectToScreen(fin.light.pos);
    set(Pc, 'uLens', w > 0.01 && p ? f4(p[0], p[1], 0.034, w) : f4(0, 0, 0, 0)); } set(Pc, 'uDetTint', e.hot); set(Pc, 'uDbg', DBG);
  { const k = st.photoW, G = PH.grade; // photo grading eases in and out with photo mode
    set(Pc, 'uGrade', f4(lerp(1, Math.pow(2, G.ev), k), lerp(1, G.con, k), lerp(1, G.sat, k), G.temp * k));
    set(Pc, 'uLook', f2(lerp(0.75, G.vig, k), lerp(1, G.grain, k))); }
  // meteor: one every ~17 s while in the crimson field
  const mc = (time % 17) / 1.9, mw = st.s < 0.6 ? 1 - smooth(0.3, 0.6, st.s) : 0;
  set(Pc, 'uMA', v4(METEOR.a, clamp(mc, 0, 1.3))); set(Pc, 'uMB', v4(METEOR.b, mc <= 1.3 ? mw * Math.sin(Math.PI * clamp(mc / 1.3, 0, 1)) : 0));
  drawFS(W, H);

  if (st.stopAfter === 'comp') return e;
  // ---------- 5. bokeh dust ----------
  gl.blendFunc(gl.ONE, gl.ONE);
  const Pd = P.dust; gl.useProgram(Pd.p);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, noiseTex); seti(Pd, 'uNoise', 0);
  const box = st.q === 'high' ? 44 : st.q === 'medium' ? 38 : 30;
  set(Pd, 'uCam', cam.pos); set(Pd, 'uOff', st.dustOff); set(Pd, 'uRot', cam.rot); set(Pd, 'uTan', cam.tan); set(Pd, 'uRes', f2(W, H));
  set(Pd, 'uBox', box); set(Pd, 'uFocus', e.dust.focus); set(Pd, 'uDpr', dpr); set(Pd, 'uMax', q.bokeh); set(Pd, 'uAmt', e.dust.amt);
  set(Pd, 'uTime', time); set(Pd, 'uFade', smooth(0.2, 1, intro) * st.fade * AU.dust);
  set(Pd, 'uC1', e.dust.col); set(Pd, 'uC2', e.dust.col2);
  gl.bindVertexArray(dust.vao);
  gl.drawArrays(gl.POINTS, 0, q.dust);
  gl.bindVertexArray(null);
  gl.disable(gl.BLEND);
  frameNo++;
  return e;
}

/* ---------------- audio: the AFTERLIGHT soundtrack ----------------
   Streamed with byte progress (feeds the loader), decoded by the browser's
   media element, routed through Web Audio for smooth fades and an opening
   low-pass sweep. Nothing plays until the visitor clicks Enter. */
// Where the song may live, tried in order until one answers: beside this page (works on any host, including a
// GitHub Pages project site under /<repo>/), the site root ('/afterlight.mp3': a Vite public/ folder, Vercel,
// Netlify), then the capitalised name the track was supplied with (hosts are case-sensitive).
const SOUNDTRACK = ['afterlight.mp3', '/afterlight.mp3', 'Afterlight.mp3', '/Afterlight.mp3'], SOUNDTRACK_BYTES = 6493824;
let VOL = 0.9;
// Audio-reactive state. Bands are measured against their own recent average, so the
// world responds to changes in the music (a swell, a new instrument), not raw loudness.
const AU = { bass: 0, mid: 0, treble: 0, glow: 1, light: 1, dust: 1, mote: 0, react: 1 };
const BANDS = { bass: [30, 150], mid: [250, 2000], treble: [4000, 12000] };
const audio = {
  url: null, el: null, ctx: null, gain: null, lp: null, ok: false, an: null,
  avg: { bass: 0.3, mid: 0.3, treble: 0.2 },   // initialised up front: update() runs from page load
  async load(onProgress) {
    try {
      let res = null, tried = [];
      for (const c of [...new Set(SOUNDTRACK.map(p => new URL(p, document.baseURI).href))]) {
        tried.push(c);
        try { const r = await fetch(c); if (r.ok) { res = r; break; } } catch (e) {}
      }
      if (!res) throw new Error('not found at ' + tried.join(', '));
      const total = +res.headers.get('Content-Length') || SOUNDTRACK_BYTES;
      const chunks = [];
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader(); let got = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress(Math.min(got / total, 1)); }
      } else chunks.push(new Uint8Array(await res.arrayBuffer()));
      this.url = URL.createObjectURL(new Blob(chunks, { type: 'audio/mpeg' }));
      this.ok = true;
    } catch (e) { console.warn('Soundtrack unavailable:', e.message || e); }
    onProgress(1);
  },
  start() {
    if (!this.ok) return;
    try {
      if (!this.el) {
        this.el = new Audio(this.url); this.el.loop = true; this.el.preload = 'auto';
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          this.ctx = new AC();
          const src = this.ctx.createMediaElementSource(this.el);
          this.lp = this.ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 0.5;
          this.gain = this.ctx.createGain(); this.gain.gain.value = 0;
          src.connect(this.lp); this.lp.connect(this.gain); this.gain.connect(this.ctx.destination);
          // analysis taps the signal before the volume control, so muting keeps the world alive
          this.an = this.ctx.createAnalyser(); this.an.fftSize = 2048; this.an.smoothingTimeConstant = 0.6;
          src.connect(this.an);
          this.freq = new Uint8Array(this.an.frequencyBinCount);
          const hz = this.ctx.sampleRate / this.an.fftSize;
          this.bins = {}; for (const k in BANDS) this.bins[k] = [Math.max(1, Math.round(BANDS[k][0] / hz)), Math.round(BANDS[k][1] / hz)];
          this.avg = { bass: 0.3, mid: 0.3, treble: 0.2 };
        }
      }
      if (this.ctx) {
        this.ctx.resume();
        const t = this.ctx.currentTime;
        this.gain.gain.cancelScheduledValues(t); this.gain.gain.setValueAtTime(0, t);
        this.gain.gain.linearRampToValueAtTime(st.muted ? 0 : VOL, t + 4);
        // heard first through the hull, then opening to the full mix as the universe appears
        this.lp.frequency.cancelScheduledValues(t); this.lp.frequency.setValueAtTime(420, t);
        this.lp.frequency.exponentialRampToValueAtTime(20000, t + (motionScale() < 1 ? 3 : 9));
      } else this.el.volume = st.muted ? 0 : VOL;
      const p = this.el.play(); if (p && p.catch) p.catch(e => console.warn('Playback blocked:', e.message || e));
    } catch (e) { console.warn('Audio start failed:', e.message || e); }
  },
  setVolume(v) {
    VOL = v;
    if (!this.el || st.muted) return;
    if (this.ctx) { const t = this.ctx.currentTime; this.gain.gain.cancelScheduledValues(t); this.gain.gain.setTargetAtTime(VOL, t, 0.08); }
    else this.el.volume = VOL;
  },
  setMuted(m) {
    if (!this.el) return;
    if (this.ctx) { const t = this.ctx.currentTime; this.gain.gain.cancelScheduledValues(t); this.gain.gain.setTargetAtTime(m ? 0 : VOL, t, 0.35); }
    else this.el.volume = m ? 0 : VOL;
  },
  update(dt) {
    const live = this.an && this.el && !this.el.paused;
    if (live) this.an.getByteFrequencyData(this.freq);
    for (const k in BANDS) {
      let e = 0;
      if (live) { const [a, b] = this.bins[k]; for (let i = a; i < b; i++) e += this.freq[i]; e /= (b - a) * 255; }
      this.avg[k] += (e - this.avg[k]) * Math.min(1, dt / 6);                 // slow running average (~6 s)
      const lift = clamp((e - this.avg[k] * 0.92) / (this.avg[k] + 0.06), 0, 1.4); // excess over the recent level
      const tau = lift > AU[k] ? 0.09 : 0.55;                                  // quick attack, slow release
      AU[k] += (lift - AU[k]) * Math.min(1, dt / tau);
    }
    const r = AU.react * (motionScale() < 1 ? 0.5 : 1);
    AU.glow = 1 + 0.10 * AU.bass * r;     // bright gas breathes with the low end
    AU.light = 1 + 0.14 * AU.mid * r;     // stellar light and its shafts swell with the mids
    AU.dust = 1 + 0.45 * AU.treble * r;   // fine particles glint with the highs
    AU.mote = AU.treble * r;
  },
  suspend() { if (this.el) this.el.pause(); },
  resume() { if (this.el && st.entered) { const p = this.el.play(); if (p && p.catch) p.catch(() => {}); } },
};

/* ---------------- interface ---------------- */
const hud = $('hud'), nav = $('nav');
nav.innerHTML = ENVS.map((e, i) => `<button type="button" data-i="${i}" aria-label="${e.name}"><span>${e.no} · ${e.name.toUpperCase()}</span></button>`).join('');
const hideHint = () => { if (!st.scrolled) { st.scrolled = true; $('hint').style.opacity = 0; } };
nav.addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { takeControl(); goTo(+b.dataset.i); poke(); hideHint(); } });
$('btnAuto').onclick = () => { setAuto(!st.auto); poke(); };
const SOUND_ON = '<svg viewBox="0 0 16 16"><path d="M2 8h1.5M5 5v6M7.5 3v10M10 5.5v5M12.5 7v2"/></svg>';
const SOUND_OFF = '<svg viewBox="0 0 16 16"><path d="M2 8h12"/></svg>';
function syncSound() { const off = st.muted || (st.audioChecked && !audio.ok); $('btnSound').innerHTML = off ? SOUND_OFF : SOUND_ON; $('btnSound').title = st.audioChecked && !audio.ok ? 'Soundtrack unavailable' : 'Sound (M)'; $('btnSound').setAttribute('aria-pressed', String(!off)); $('btnSound').setAttribute('aria-label', st.muted ? 'Unmute sound' : 'Mute sound'); }
$('btnSound').onclick = () => { st.muted = !st.muted; audio.setMuted(st.muted); syncSound(); };
const toggleFs = () => {
  try {
    const d = document, el = d.documentElement;
    if (fsEl()) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else { const r = (el.requestFullscreen || el.webkitRequestFullscreen).call(el); if (r && r.catch) r.catch(() => toast('Fullscreen unavailable here')); }
  } catch (e) { toast('Fullscreen unavailable here'); }
};
$('btnFs').onclick = toggleFs;
$('btnFs').setAttribute('aria-label', 'Enter fullscreen');
/* ---- preferences: persisted per viewer; everything works when storage is unavailable ---- */
const PREF = { q: 'auto', motion: 'system', vol: 90 };
try { Object.assign(PREF, JSON.parse(localStorage.getItem('afterlight.prefs') || '{}')); } catch (e) {}
const savePrefs = () => { try { localStorage.setItem('afterlight.prefs', JSON.stringify(PREF)); } catch (e) {} };
const AUTO_Q = st.q;   // the tier detected from this device
function applyQuality(v) {
  PREF.q = QKEYS.includes(v) || v === 'auto' ? v : 'auto';
  st.q = PREF.q === 'auto' ? AUTO_Q : PREF.q; st.adapt = 1;
  if (P.neb) { if (raf) st.needResize = true; else resize(); }
  syncSeg('segQ', PREF.q);
}
function applyMotion(v) { PREF.motion = v; window.__motionPref = v; syncSeg('segM', v); }
function applyVolume(v) { PREF.vol = clamp(Math.round(v), 0, 100); $('vol').value = PREF.vol; $('volv').textContent = PREF.vol; audio.setVolume(PREF.vol / 100 * 0.95); }
function syncSeg(id, v) { $(id).querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === v))); }
// radio groups: click, or arrow keys inside the group
for (const [id, fn] of [['segQ', applyQuality], ['segM', applyMotion]]) {
  const g = $(id);
  g.addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { fn(b.dataset.v); savePrefs(); } });
  g.addEventListener('keydown', ev => {
    if (!/^Arrow(Left|Right)$/.test(ev.key)) return;
    const bs = [...g.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
    const nb = bs[(i + (ev.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length]; nb.focus(); fn(nb.dataset.v); savePrefs(); ev.preventDefault();
  });
}
$('vol').addEventListener('input', e => { applyVolume(+e.target.value); });
$('vol').addEventListener('change', savePrefs);
applyMotion(PREF.motion); applyQuality(Q.has('q') ? 'auto' : PREF.q);   // a ?q= URL parameter wins over the saved preference VOL = clamp(PREF.vol, 0, 100) / 100 * 0.95; $('vol').value = PREF.vol; $('volv').textContent = PREF.vol;

/* ---- settings panel ---- */
const setBtn = $('btnSet'), setPanel = $('settings');
function openSettings(open) {
  if (open === setPanel.classList.contains('open')) return;
  setBtn.setAttribute('aria-expanded', String(open));
  if (open) { setPanel.hidden = false; requestAnimationFrame(() => setPanel.classList.add('open')); setPanel.querySelector('[aria-checked=true]')?.focus(); }
  else { setPanel.classList.remove('open'); setTimeout(() => { if (!setPanel.classList.contains('open')) setPanel.hidden = true; }, 360); setBtn.focus(); }
}
setBtn.onclick = () => openSettings(!setPanel.classList.contains('open'));
addEventListener('pointerdown', e => { if (setPanel.classList.contains('open') && !setPanel.contains(e.target) && !setBtn.contains(e.target)) openSettings(false); });

/* ---- photo mode ----
   Composition guides match the capture exactly: the capture renders the framed region's own
   frustum at its own resolution. Every pass is re-rendered natively at the output size — the gas
   volume at full output resolution, averaged over several jittered passes — nothing is upscaled. */
const ASPECTS = { '16:9': 16 / 9, '21:9': 21 / 9, '1:1': 1 };
const CAP_PASSES = 6;
const MAXDIM = (() => { const vd = gl.getParameter(gl.MAX_VIEWPORT_DIMS); return Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), vd[0], vd[1]); })();
const PSL = [ // slider id, output id, getter, setter, formatter
  ['pFov', 'oFov', () => PH.fov, v => PH.fov = v, v => Math.round(v) + '°'],
  ['pRoll', 'oRoll', () => PH.roll * 57.2958, v => PH.roll = v / 57.2958, v => (v > 0 ? '+' : '') + v.toFixed(1) + '°'],
  ['pEv', 'oEv', () => PH.grade.ev, v => PH.grade.ev = v, v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2)],
  ['pCon', 'oCon', () => PH.grade.con * 100, v => PH.grade.con = v / 100, v => Math.round(v) + '%'],
  ['pSat', 'oSat', () => PH.grade.sat * 100, v => PH.grade.sat = v / 100, v => Math.round(v) + '%'],
  ['pTemp', 'oTemp', () => PH.grade.temp * 100, v => PH.grade.temp = v / 100, v => (v > 0 ? 'warm ' : v < 0 ? 'cool ' : '') + Math.abs(Math.round(v))],
  ['pVig', 'oVig', () => PH.grade.vig * 100, v => PH.grade.vig = v / 100, v => Math.round(v)],
  ['pGrain', 'oGrain', () => PH.grade.grain * 100, v => PH.grade.grain = v / 100, v => Math.round(v) + '%'],
];
for (const [id, oid, get, setv, fmt] of PSL) {
  $(id).addEventListener('input', e => { setv(+e.target.value); $(oid).textContent = fmt(+e.target.value); });
}
function syncPhotoUI() {
  for (const [id, oid, get, , fmt] of PSL) { const v = get(); $(id).value = v; $(oid).textContent = fmt(+$(id).value); }
  syncSeg('segA', PH.aspect); syncSeg('segR', PH.res);
  $('pWm').setAttribute('aria-pressed', String(PH.wm)); $('pGd').setAttribute('aria-pressed', String(PH.guides));
  $('photo').classList.toggle('noguides', !PH.guides);
  const c = captureSize(); $('pRes').textContent = `${c.w} × ${c.h} px · rendered natively${c.limited ? ` · capped by this GPU (${MAXDIM}px max)` : ''}`;
}
// the framed region in CSS pixels, centred in the viewport
function frameRect() {
  const A = ASPECTS[PH.aspect], vb = viewBox(), vw = vb.w, vh = vb.h;
  let w = vw, h = vw / A; if (h > vh) { h = vh; w = vh * A; }
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}
function layoutMask() {
  const r = frameRect(), vb = viewBox(), vw = vb.w, vh = vb.h, px = v => Math.round(v) + 'px', S = (id, l, t, w, h) => Object.assign($(id).style, { left: px(l), top: px(t), width: px(w), height: px(h) });
  S('pmT', 0, 0, vw, r.y); S('pmB', 0, r.y + r.h, vw, vh - r.y - r.h); S('pmL', 0, r.y, r.x, r.h); S('pmR', r.x + r.w, r.y, vw - r.x - r.w, r.h); S('pframe', r.x, r.y, r.w, r.h);
}
function captureSize() {
  const A = ASPECTS[PH.aspect], r = frameRect(), sh = Math.round(r.h * (window.devicePixelRatio || 1));
  let w, h;
  if (PH.res === 'hi') { if (A >= 1) { w = 3840; h = Math.round(3840 / A); } else { h = 3840; w = Math.round(3840 * A); } }
  else { const k = PH.res === '2x' ? 2 : 1; h = sh * k; w = Math.round(h * A); }
  let limited = false; const m = Math.max(w, h);
  if (m > MAXDIM) { const s = MAXDIM / m; w = Math.floor(w * s); h = Math.floor(h * s); limited = true; }
  return { w: Math.max(2, w), h: Math.max(2, h), limited };
}
const prevPhoto = { react: 1 };
function enterPhoto() {
  if (!st.entered || PH.on) return;
  if (st.s < -0.05) { toast('Photo mode opens once the flight has arrived', 2200); return; }   // still fading up from black
  if (setPanel.classList.contains('open')) openSettings(false);
  PH.on = true; if (st.auto) setAuto(false);
  st.tween = null; st.sTarget = st.s; st.sVel = 0;
  PH.fov = Math.round(st.fovLive); PH.roll = 0; PH.off = st.camOff.slice();
  prevPhoto.react = AU.react; AU.react = 0;            // a still frame: no audio pulsing
  hud.classList.add('off'); $('photo').hidden = false; PH.panelHidden = false; $('photo').classList.remove('panelhidden');
  applyViewBox();
  $('segA').querySelector('[aria-checked=true]').focus();
  toast('Photo mode · time is frozen', 1800);
}
function exitPhoto() {
  if (!PH.on || st.capturing) return;
  PH.on = false; PH.keys.clear(); AU.react = prevPhoto.react;
  $('photo').hidden = true; $('presult').hidden = true; applyViewBox();
  hud.classList.toggle('off', !!st.uiHidden);
  $('btnPhoto').focus();
}
function resetPhoto() {
  Object.assign(PH.grade, { ev: 0, con: 1, sat: 1, temp: 0, vig: 0.75, grain: 1 });
  PH.fov = Math.round(st.fovLive); PH.roll = 0; PH.off = [0, 0, 0]; st.drag[0] = st.drag[1] = 0; st.dragV = [0, 0];
  syncPhotoUI();
}
// free-fly: W/S along the view, A/D strafe, Q/E down/up, Shift ×4; kept within the authored volume
function photoMove(dt) {
  if (!PH.keys.size) return;
  const K = PH.keys, sp = (K.has('shift') ? 24 : 6) * dt;
  const f = cam.fwd, r = [cam.rot[0], cam.rot[1], cam.rot[2]], u = [cam.rot[3], cam.rot[4], cam.rot[5]];
  const ax = (K.has('d') || K.has('arrowright') ? 1 : 0) - (K.has('a') || K.has('arrowleft') ? 1 : 0);
  const az = (K.has('w') || K.has('arrowup') ? 1 : 0) - (K.has('s') || K.has('arrowdown') ? 1 : 0);
  const ay = (K.has('e') ? 1 : 0) - (K.has('q') ? 1 : 0);
  for (let i = 0; i < 3; i++) PH.off[i] += (f[i] * az + r[i] * ax + u[i] * ay) * sp;
  const l = Math.hypot(PH.off[0], PH.off[1], PH.off[2]); if (l > 160) for (let i = 0; i < 3; i++) PH.off[i] *= 160 / l;
}
$('btnPhoto').onclick = () => (PH.on ? exitPhoto() : enterPhoto());
$('pClose').onclick = exitPhoto;
$('pReset').onclick = resetPhoto;
$('pWm').onclick = () => { PH.wm = !PH.wm; syncPhotoUI(); };
$('pGd').onclick = () => { PH.guides = !PH.guides; syncPhotoUI(); };
for (const [id, key] of [['segA', 'aspect'], ['segR', 'res']]) {
  const g = $(id);
  g.addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { PH[key] = b.dataset.v; layoutMask(); syncPhotoUI(); } });
  g.addEventListener('keydown', ev => {
    if (!/^Arrow(Left|Right)$/.test(ev.key)) return;
    const bs = [...g.querySelectorAll('button')], i = bs.indexOf(document.activeElement), nb = bs[(i + (ev.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length];
    nb.focus(); PH[key] = nb.dataset.v; layoutMask(); syncPhotoUI(); ev.preventDefault(); ev.stopPropagation();
  });
}
addEventListener('resize', () => { if (PH.on) applyViewBox(); });
addEventListener('keyup', e => PH.keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => PH.keys.clear());

// ---- capture ----
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
function makeTarget8(w, h) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fb, w, h };
}
let lastShot = null;
async function capturePhoto() {
  if (!PH.on || st.capturing) return;
  const { w: cw, h: ch, limited } = captureSize(), A = cw / ch;
  // the framed region's frustum, taken from the live camera
  const lt = cam.tan.slice(); let tx, ty;
  if (A >= lt[0] / lt[1]) { tx = lt[0]; ty = tx / A; } else { ty = lt[1]; tx = ty * A; }
  const cropCssH = frameRect().h;
  st.capturing = true; $('pdev').hidden = false; $('photo').classList.add('panelhidden');
  const prog = (k, t) => { $('pdevFill').style.transform = `scaleX(${k})`; if (t) $('pdevTxt').textContent = t; };
  prog(0, 'Developing'); await nextFrame();
  const sv = { W, H, dpr, tNeb, tNebPrev, tB1, tB2, histOK, tan: cam.tan };
  const made = [];
  let pixels = null, err = null;
  try {
    const mk = (w, h, kind) => { const t = kind === 'eight' ? makeTarget8(w, h) : makeTarget(w, h, kind === 'mrt'); made.push(t);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!ok || gl.getError() === gl.OUT_OF_MEMORY) throw new Error('not enough graphics memory for ' + cw + ' × ' + ch); return t; };
    while (gl.getError() !== gl.NO_ERROR) {}
    const out = mk(cw, ch, 'eight');
    tNeb = mk(cw, ch, 'mrt'); tNebPrev = mk(cw, ch, 'mrt');
    // bloom keeps the live view's screen-space proportion, so the glow matches what was framed
    const bw = Math.max(16, Math.round(cw * sv.tB1.w / sv.W)), bh = Math.max(16, Math.round(ch * sv.tB1.h / sv.H));
    tB1 = mk(bw, bh); tB2 = mk(bw, bh);
    W = cw; H = ch; dpr = ch / cropCssH; cam.tan = [tx, ty];
    // only the volume's sampling is upgraded; stars, dust and bokeh stay as framed (live tier)
    RT.q = Object.assign(photoQ(), { steps: 96 });
    RT.tiles = 512;
    for (let k = 0; k < CAP_PASSES; k++) {        // progressive mean of jittered volume passes
      RT.hist = k / (k + 1); RT.seed = 101 + k * 37; RT.nebOnly = true;
      render(0); gl.flush();
      if (gl.isContextLost()) throw new Error('the graphics context was lost');
      prog((k + 1) / (CAP_PASSES + 2), `Developing · pass ${k + 1} of ${CAP_PASSES}`); await nextFrame();
    }
    RT.nebOnly = false; RT.skipNeb = true; RT.out = out.fb;
    render(0);
    prog((CAP_PASSES + 1) / (CAP_PASSES + 2), 'Printing'); await nextFrame();
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
    pixels = new Uint8Array(cw * ch * 4);
    gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (gl.isContextLost()) throw new Error('the graphics context was lost');
  } catch (e) { err = e; }
  finally {
    Object.assign(RT, { out: null, tiles: 0, q: null, hist: -1, seed: -1, nebOnly: false, skipNeb: false });
    ({ W, H, dpr, tNeb, tNebPrev, tB1, tB2, histOK } = sv); cam.tan = sv.tan;
    if (!gl.isContextLost()) for (const t of made) freeTarget(t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    st.capturing = false;
  }
  if (err) { $('pdev').hidden = true; $('photo').classList.toggle('panelhidden', PH.panelHidden); toast('Capture failed: ' + err.message, 4200); console.warn('AFTERLIGHT capture:', err); return; }
  // flip rows (GL is bottom-up), force opaque, then watermark on a 2D canvas
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const cx = cv.getContext('2d'), img = cx.createImageData(cw, ch), row = cw * 4;
  for (let y = 0; y < ch; y++) img.data.set(pixels.subarray((ch - 1 - y) * row, (ch - y) * row), y * row);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  cx.putImageData(img, 0, 0);
  const env = ENVS[clamp(Math.round(st.s), 0, LAST)];
  if (PH.wm) await drawWatermark(cx, cw, ch, env);
  prog(1, 'Printing');
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  $('pdev').hidden = true;
  if (!blob) { $('photo').classList.toggle('panelhidden', PH.panelHidden); toast('Could not encode the PNG on this device', 4000); return; }
  if (lastShot) URL.revokeObjectURL(lastShot.url);
  lastShot = { blob, url: URL.createObjectURL(blob), name: `afterlight-${env.key}-${cw}x${ch}.png` };
  $('pimg').src = lastShot.url;
  $('pinfo').textContent = `${cw} × ${ch} PNG · ${(blob.size / 1048576).toFixed(1)} MB · rendered natively at this size, gas volume averaged over ${CAP_PASSES} passes${limited ? ` · capped by this GPU's ${MAXDIM}px limit` : ''}`;
  $('presult').hidden = false; $('pSave').focus();
}
async function drawWatermark(cx, w, h, env) {
  const big = Math.round(h * 0.026), small = Math.max(9, Math.round(h * 0.0125)), m = Math.round(h * 0.045);
  try { await Promise.all([document.fonts.load(`300 ${big}px "Cormorant Garamond"`), document.fonts.load(`400 ${small}px "IBM Plex Mono"`)]); } catch (e) {}
  const spaced = (txt, font, sp, x, y) => { cx.font = font;
    if ('letterSpacing' in cx) { cx.letterSpacing = sp + 'px'; cx.fillText(txt, x - sp, y); cx.letterSpacing = '0px'; return; }
    let cxp = x; for (const ch of [...txt].reverse()) { const cw2 = cx.measureText(ch).width; cxp -= cw2; cx.fillText(ch, cxp, y); cxp -= sp; } };
  cx.save(); cx.textAlign = 'right'; cx.textBaseline = 'alphabetic';
  cx.shadowColor = 'rgba(0,0,0,.45)'; cx.shadowBlur = big * 0.6;
  cx.fillStyle = 'rgba(241,231,218,.78)';
  if (!('letterSpacing' in cx)) cx.textAlign = 'left';
  spaced('AFTERLIGHT', `300 ${big}px "Cormorant Garamond", Georgia, serif`, big * 0.42, w - m, h - m - small * 1.9);
  cx.fillStyle = 'rgba(233,225,211,.52)';
  spaced(`${env.no} · ${env.name.toUpperCase()}`, `400 ${small}px "IBM Plex Mono", ui-monospace, monospace`, small * 0.2, w - m, h - m);
  cx.restore();
}
// saving: the published page uses its downloads permission; a standalone copy downloads directly
let dlCap = null;
if (window.claude && typeof window.claude.use === 'function') window.claude.use('downloads').then(d => { dlCap = d; }).catch(() => {});
async function savePhoto() {
  if (!lastShot) return;
  if (dlCap) {
    try { await dlCap.save({ filename: lastShot.name, data: lastShot.blob }); toast('Photograph saved', 2200); }
    catch (e) {
      const c = e && e.code;
      toast(c === 'declined' ? 'Save cancelled' : c === 'rate_limited' ? 'A save prompt is already open' : c === 'too_large' ? 'Too large to save here; try a smaller resolution' : 'Saving is not available in this view', 3200);
    }
    return;
  }
  const a = document.createElement('a'); a.href = lastShot.url; a.download = lastShot.name; document.body.appendChild(a); a.click(); a.remove();
  toast(window.claude ? 'If nothing downloads, open the page in claude.ai to save' : 'Photograph saved', 3200);
}
$('pShot').onclick = capturePhoto;
$('pSave').onclick = savePhoto;
$('pDiscard').onclick = () => { $('presult').hidden = true; $('photo').classList.toggle('panelhidden', PH.panelHidden); $('pShot').focus(); };

/* ---- toast + hide interface ---- */
let toastTimer = 0;
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms); }
const coarse = matchMedia('(pointer:coarse)').matches;
function setUiHidden(h) {
  st.uiHidden = h; hud.classList.toggle('off', h);
  if (h) { openSettings(false); toast(coarse ? 'Interface hidden · double-tap to show' : 'Interface hidden · press H to show'); }
  else toast('Interface shown', 1200);
}
$('btnHide').onclick = () => setUiHidden(true);

/* ---- fullscreen (standard + WebKit), hidden where unsupported ---- */
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
const fsOK = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
const FS_IN = '<svg viewBox="0 0 16 16"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
const FS_OUT = '<svg viewBox="0 0 16 16"><path d="M6 2v4H2M14 6h-4V2M10 14v-4h4M2 10h4v4"/></svg>';
function syncFs() { const on = !!fsEl(); $('btnFs').innerHTML = on ? FS_OUT : FS_IN; $('btnFs').setAttribute('aria-label', on ? 'Exit fullscreen' : 'Enter fullscreen'); }
if (!fsOK) $('btnFs').hidden = true;
document.addEventListener('fullscreenchange', syncFs); document.addEventListener('webkitfullscreenchange', syncFs);
syncSound(); syncFs();

function poke() { st.idleT = 0; hud.classList.remove('idle'); document.body.classList.remove('nocursor'); }
function updateHud(dt) {
  st.idleT += dt;
  if (st.idleT > 4.5 && !setPanel.classList.contains('open')) { hud.classList.add('idle'); if (st.entered) document.body.classList.add('nocursor'); }
  if (st.entered && st.time - (st.enterAt || 0) > 16) hideHint();
  const idx = clamp(Math.round(st.s), 0, LAST);
  if (idx !== st.sceneIdx && st.entered) {
    st.sceneIdx = idx;
    const sc = $('scene'); sc.style.opacity = 0;
    setTimeout(() => { $('sceneNo').textContent = `${ENVS[idx].no} / ${TOTAL}`; $('sceneName').textContent = ENVS[idx].name; sc.style.opacity = 1; }, 700);
    nav.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-current', String(i === idx)));
  }
  // coordinates derived from the camera — they drift as you travel
  if (frameNo % 6 === 0) {
    const p = cam.pos, ra = ((Math.atan2(cam.fwd[0], -cam.fwd[2]) / (2 * Math.PI) + 1) % 1) * 24, dec = Math.asin(clamp(cam.fwd[1], -1, 1)) * 57.2958;
    const h = Math.floor(ra), m = Math.floor((ra - h) * 60), s = Math.floor(((ra - h) * 60 - m) * 60);
    const ly = Math.round(4170 + (-p[2]) * 9.73);
    const pad = n => String(n).padStart(2, '0');
    $('coords').innerHTML = `RA ${pad(h)}h ${pad(m)}m ${pad(s)}s<br>DEC ${dec < 0 ? '−' : '+'}${pad(Math.floor(Math.abs(dec)))}° ${pad(Math.floor((Math.abs(dec) % 1) * 60))}′<br>${ly.toLocaleString('en-US')} LY FROM ORIGIN`;
  }
  // finale message
  if (st.s > LAST - 0.18) st.finaleT += dt; else st.finaleT = 0;
  const msgOn = st.auto ? (st.songT > MESSAGE_AT[0] && st.songT < MESSAGE_AT[1] && st.s > LAST - 0.15) : (st.finaleT > 2.5 && st.finaleT < 12);
  $('finale').classList.toggle('on', msgOn);
  if (!CRED.shown && ((st.auto && st.songT > MESSAGE_AT[0] + 10) || (!st.auto && st.finaleT > 12.5))) showCredits(false);
}

/* ---------------- input ---------------- */
addEventListener('pointermove', e => {
  st.mouse = [(e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1]; poke();
  if (st.dragging && st.entered && touches.size < 2) {
    const dx = (e.clientX - st.last[0]) / innerWidth, dy = (e.clientY - st.last[1]) / innerHeight;
    st.drag[0] -= dx * 1.6; st.drag[1] += dy * 1.1;
    st.dragV = [-dx * 1.6 * 60, dy * 1.1 * 60];
    st.last = [e.clientX, e.clientY];
  }
}, { passive: true });
// Touch: one finger looks around; two fingers swiped vertically drift along the journey;
// a double-tap shows or hides the interface.
const touches = new Map(); let pinchY = null, lastTap = { t: 0, x: 0, y: 0 };
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 2) { st.dragging = false; pinchY = [...touches.values()].reduce((a, p) => a + p[1], 0) / 2; return; }
    const now = performance.now();
    if (st.entered && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 28) { if (PH.on) setPanelHidden(!PH.panelHidden); else setUiHidden(!st.uiHidden); lastTap.t = 0; }
    else lastTap = { t: now, x: e.clientX, y: e.clientY };
  }
  st.dragging = true; st.last = [e.clientX, e.clientY]; st.dragV = [0, 0]; canvas.classList.add('drag'); try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (touches.size === 2 && pinchY !== null && st.entered) {
    const y = [...touches.values()].reduce((a, p) => a + p[1], 0) / 2, dy = y - pinchY; pinchY = y;
    if (PH.on) { for (let i = 0; i < 3; i++) PH.off[i] -= cam.fwd[i] * dy * 0.08; return; }
    if (st.auto) { setAuto(false); st.sTarget = st.s; }
    st.tween = null; st.sTarget = clamp(st.sTarget - dy * 0.006, 0, S_MAX); hideHint(); poke();
  }
}, { passive: true });
const endTouch = e => { touches.delete(e.pointerId); if (touches.size < 2) pinchY = null; };
canvas.addEventListener('pointercancel', endTouch);
addEventListener('pointerup', e => { endTouch(e); if (touches.size === 0) { st.dragging = false; canvas.classList.remove('drag'); } });
addEventListener('wheel', e => {
  if (!st.entered) return; e.preventDefault(); poke();
  if (PH.on) { if (!$('ppanel').contains(e.target)) { PH.fov = clamp(PH.fov + clamp(e.deltaY, -120, 120) * 0.03, 15, 100); syncPhotoUI(); } return; }
  if (st.auto) { setAuto(false); st.sTarget = st.s; }
  st.tween = null;
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1;   // lines / pages → pixels
  st.sTarget = clamp(st.sTarget + clamp(e.deltaY * unit, -120, 120) * 0.0011, 0, S_MAX);
  if (!st.scrolled) { st.scrolled = true; $('hint').style.opacity = 0; }
}, { passive: false });
addEventListener('keydown', e => {
  if (PH.on) { photoKey(e); return; }
  if (e.key === 'Escape' && CRED.open) { hideCredits(); return; }
  if ((e.key === 'i' || e.key === 'I') && st.entered && !e.metaKey && !e.ctrlKey && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) { CRED.open ? hideCredits() : showCredits(true); return; }
  if (e.key === 'Escape' && setPanel.classList.contains('open')) { openSettings(false); return; }
  if (!st.entered) return; poke();
  // keys typed into a control (the volume slider, a radio group) belong to that control
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || (setPanel.contains(e.target) && /^Arrow/.test(e.key))) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ' && !(tag === 'BUTTON')) { e.preventDefault(); $('btnAuto').click(); return; }
  if (e.key === 'h' || e.key === 'H') { setUiHidden(!st.uiHidden); return; }
  if (e.key === 'c' || e.key === 'C') { enterPhoto(); return; }
  if (e.key === 's' || e.key === 'S' || e.key === '?') { if (st.uiHidden) setUiHidden(false); openSettings(!setPanel.classList.contains('open')); return; }
  const cur = clamp(Math.round(st.s), 0, LAST);
  if (/^(Arrow|Page|[1-9]$)/.test(e.key)) { hideHint(); takeControl(); }
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') goTo(Math.min(cur + 1, LAST));
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') goTo(Math.max(cur - 1, 0));
  else if (/^[1-9]$/.test(e.key) && +e.key <= NE) goTo(+e.key - 1);
  else if (e.key === 'm' || e.key === 'M') $('btnSound').click();
  else if (e.key === 'f' || e.key === 'F') toggleFs();
  else if (e.key === 'q' || e.key === 'Q') { const order = ['auto', 'low', 'medium', 'high']; applyQuality(order[(order.indexOf(PREF.q) + 1) % 4]); savePrefs(); toast('Graphics · ' + (PREF.q === 'auto' ? 'Auto (' + QUALITY[st.q].label + ')' : QUALITY[st.q].label), 1600); }
  else if (e.key === 'p' || e.key === 'P') $('perf').hidden = !$('perf').hidden;
  else if (e.key === 'a' || e.key === 'A') $('btnAuto').click();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; audio.suspend(); } else { audio.resume(); lastT = performance.now(); if (!raf && !st.lost) raf = requestAnimationFrame(loop); } });
addEventListener('resize', () => { if (raf) st.needResize = true; else resize(); });   // applied at the start of the next frame, before drawing

function photoKey(e) {
  const k = e.key.toLowerCase(), tag = e.target && e.target.tagName;
  if (st.capturing) { e.preventDefault(); return; }
  if (!$('presult').hidden) { if (k === 'escape') $('pDiscard').click(); return; }
  if (k === 'escape' || k === 'c') { exitPhoto(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (tag === 'INPUT' && /^arrow/.test(k)) return;              // sliders keep their arrows
  // radios change with arrows, so Enter on them (or a slider) captures; on a real button it presses that button
  if (k === 'enter' && !(tag === 'BUTTON' && e.target.getAttribute('role') !== 'radio')) { e.preventDefault(); capturePhoto(); return; }
  if (k === 'h') { setPanelHidden(!PH.panelHidden); return; }
  if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    if (/^arrow/.test(k) && $('photo').contains(document.activeElement) && document.activeElement.closest('.seg')) return;
    PH.keys.add(k); e.preventDefault();
  }
}
/* ---------------- main loop + adaptive resolution ---------------- */
let raf = 0, lastT = performance.now(), win = { n: 0, sum: 0, good: 0, need: 4, lastUp: -1e9 };
function loop(now) {
  raf = requestAnimationFrame(loop);
  const dt = Math.min((now - lastT) / 1000, 0.1); lastT = now;
  if (st.capturing) return;           // a photo capture owns the GPU until it finishes
  if (st.needResize) { st.needResize = false; resize(); }
  // adaptive resolution: keep near 60 fps by scaling the nebula buffer. Applied before this frame is drawn:
  // resizing clears the canvas, and a clear after drawing would put a black frame on screen.
  win.n++; win.sum += dt;
  if (win.n >= 45 && !PH.on) {
    const avg = win.sum / win.n * 1000;
    // step down quickly; step up slowly, and wait twice as long each time a step up had to be undone
    if (avg > 21 && st.adapt > 0.55) { st.adapt = Math.max(0.55, st.adapt * 0.88); resize(); win.good = 0; if (now - win.lastUp < 8000) win.need = Math.min(32, win.need * 2); }
    else if (avg < 17.6) { if (++win.good >= win.need && st.adapt < 1) { st.adapt = Math.min(1, st.adapt * 1.05); resize(); win.good = 0; win.lastUp = now; } }
    if (!$('perf').hidden) $('perf').textContent = `FPS     ${(1000 / avg).toFixed(1)}\nFRAME   ${avg.toFixed(2)} ms\nNEBULA  ${gpuQ.ms ? gpuQ.ms.toFixed(2) + ' ms (gpu)' : 'n/a'}\nQUALITY ${st.q}${PREF.q === 'auto' ? ' (auto)' : ''}  adapt ${st.adapt.toFixed(2)}\nBUFFER  ${tNeb.w}×${tNeb.h} / ${W}×${H}\nSTEPS   ${QUALITY[st.q].steps}  OCT ${QUALITY[st.q].oct}\nS       ${st.s.toFixed(3)}  SONG ${st.songT.toFixed(1)}s ${st.auto ? 'AUTO' : 'FREE'}\nAUDIO   bass ${AU.bass.toFixed(2)} mid ${AU.mid.toFixed(2)} high ${AU.treble.toFixed(2)}`;
    win.n = 0; win.sum = 0;
  }
  if (!PH.on) st.time += dt;          // photo mode freezes the moment
  if (PH.on) photoMove(dt);
  if (st.entered) updateSongTime(dt);
  if (st.cut > 0) {
    st.cut -= dt; st.fade = clamp(st.cut / 1.4, 0, 1);
    if (st.cut <= 0) { restartSequence(); st.fade = 1; }
  }
  updatePath(dt);
  updateCamera(dt);
  const e = envAt(st.s).e;
  // dust drifts gently past the lens — the feeling of forward motion
  const dk = PH.on ? 0 : -(0.55 + Math.abs(st.sVel) * 40) * (motionScale() < 1 ? 0.3 : 1) * dt;
  { const mv = Math.hypot(cam.fwd[0] - (st.lastF || cam.fwd)[0], cam.fwd[1] - (st.lastF || cam.fwd)[1], cam.fwd[2] - (st.lastF || cam.fwd)[2]) / Math.max(dt, 1e-3);
    st.lastF = cam.fwd.slice(); st.camStill += ((mv < 0.02 ? 1 : 0) - st.camStill) * Math.min(1, dt * 4); }
  st.dustOff[0] += cam.fwd[0] * dk; st.dustOff[1] += cam.fwd[1] * dk; st.dustOff[2] += cam.fwd[2] * dk;
  render(dt);
  audio.update(dt);
  updateHud(dt);
  if (!st.entered) {
    st.fade = Math.min(1, st.fade + dt * 0.15);
  }
}

/* ---------------- boot with real progress ---------------- */
const setProg = (k, task) => { const pct = Math.round(k * 100); $('loadfill').style.transform = `scaleX(${k})`; $('loadpct').textContent = String(pct).padStart(3, '0') + '%'; $('load').setAttribute('aria-valuenow', pct); if (task) $('loadtask').textContent = task; };
const bootAt = performance.now();
async function boot() {
  try {
    setProg(0.02, 'Compiling optics');
    const pending = {
      neb: program(VS_FS, FS_NEBULA), bright: program(VS_FS, FS_BRIGHT), blur: program(VS_FS, FS_BLUR),
      comp: program(VS_FS, FS_COMPOSITE), stars: program(VS_STARS, FS_STARS), dust: program(VS_DUST, FS_DUST),
    };
    const part = { noise: 0, audio: 0 };
    const show = task => setProg(0.04 + part.noise * 0.40 + part.audio * 0.26, task);
    const audioP = audio.load(k => { part.audio = k; show(part.noise < 1 ? null : 'Receiving signal'); });
    noiseTex = await buildNoise(k => { part.noise = k; show('Synthesising gas volume'); });
    if (part.audio < 1) show('Receiving signal');
    await audioP; st.audioChecked = true; syncSound();
    setProg(0.70, 'Seeding starfield'); await new Promise(r => setTimeout(r, 0));
    stars = buildStars(); dust = buildDust();
    setProg(0.74, 'Compiling nebula shaders');
    const names = Object.keys(pending);
    for (let tries = 0; tries < 600; tries++) {
      const ready = names.filter(n => isReady(pending[n])).length;
      setProg(0.74 + 0.18 * ready / names.length);
      if (ready === names.length) break;
      await new Promise(r => setTimeout(r, 30));
    }
    for (const n of names) P[n] = finishProgram(pending[n], n);
    setProg(0.93, 'Warming the pipeline');
    resize(); updateCamera(0.016); render(0.016); gl.finish();
    setProg(1, 'Ready');
    window.__afterlight = { st, PH, capturePhoto, enterPhoto, exitPhoto, captureSize, frameRect, PREF, autoS, updatePath, evalShots, goTo, render, updateCamera, resize, QUALITY, ENVS, gl, bench, audio, cam, SHIP, PLANET, AU, envAt, projectToScreen, place, GAL, ready: true };
    if (Q.has('auto')) { enter(true); return; }
    const wait = reduceMotion ? 0 : Math.max(0, 6800 - (performance.now() - bootAt));
    setTimeout(() => $('enter').classList.add('ready'), wait);
    raf = requestAnimationFrame(loop);
  } catch (err) { console.error(err); showError('The renderer could not start on this device (' + err.message + '). Try another browser, or a device with WebGL2 support.'); }
}
// Context loss (driver reset, GPU switch, sleep): stop cleanly, then rebuild every GPU
// resource from CPU-side data. No regeneration of the noise volume, no page reload.
const SHADERS = { neb: [() => VS_FS, () => FS_NEBULA], bright: [() => VS_FS, () => FS_BRIGHT], blur: [() => VS_FS, () => FS_BLUR],
  comp: [() => VS_FS, () => FS_COMPOSITE], stars: [() => VS_STARS, () => FS_STARS], dust: [() => VS_DUST, () => FS_DUST] };
function rebuildGPU() {
  getExts();
  for (const n in SHADERS) P[n] = finishProgram(program(SHADERS[n][0](), SHADERS[n][1]()), n);
  noiseTex = uploadNoise(noiseData);
  stars = buildStars(); dust = buildDust();
  tNeb = tNebPrev = tB1 = tB2 = null; histOK = false; gpuQ.q = null;
  resize();
}
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault(); st.lost = true;
  cancelAnimationFrame(raf); raf = 0;
  $('notice').hidden = false;
  console.warn('AFTERLIGHT: WebGL context lost; waiting for the browser to restore it.');
});
canvas.addEventListener('webglcontextrestored', () => {
  try {
    rebuildGPU(); st.lost = false; $('notice').hidden = true;
    lastT = performance.now();
    if (!raf && !Q.has('shot')) raf = requestAnimationFrame(loop);
    console.info('AFTERLIGHT: context restored, GPU resources rebuilt.');
  } catch (err) { console.error(err); showError('The display could not be restored (' + err.message + '). Reload the page to continue.'); }
});
function enter(instant) {
  if (st.entered) return;
  st.entered = true;
  $('intro').classList.add('gone');
  setTimeout(() => { $('intro').hidden = true; }, 3400);
  hud.classList.add('on');
  st.fade = 1;
  if (instant) {
    $('intro').hidden = true;
    const s0 = Q.has('s') ? Number(Q.get('s')) : 0;
    st.s = st.sTarget = s0; st.tween = null;
    if (Q.has('hud') && Q.get('hud') === '0') hud.style.display = 'none';
    if (Q.has('yaw')) st.drag[0] = Number(Q.get('yaw'));
    if (Q.has('pitch')) st.drag[1] = Number(Q.get('pitch'));
    if (Q.has('mx')) st.mouse = st.mouseS = [Number(Q.get('mx')), Number(Q.get('my') || 0)];
    if (!raf && !Q.has('shot')) raf = requestAnimationFrame(loop);
    return;
  }
  st.enterAt = st.time;
  audio.start();
  st.songT = 0;
  setAuto(true);
  $('hint').textContent = coarse ? 'SWIPE TWO FINGERS TO TAKE CONTROL' : 'CINEMATIC SEQUENCE · SCROLL TO TAKE CONTROL';
}
$('enter').addEventListener('click', () => enter(false));

/* ---------------- benchmark: ?bench — per-env, per-quality frame cost ---------------- */
function bench(frames = 4, qualities = QKEYS) {
  // readPixels forces a true GPU sync (gl.finish alone can return early on some drivers)
  const px = new Uint8Array(4);
  const sync = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
  const time = stop => {
    st.stopAfter = stop; render(0.016); sync();
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) { st.time += 0.016; updateCamera(0.016); render(0.016); }
    sync(); st.stopAfter = null;
    return (performance.now() - t0) / frames;
  };
  const out = [];
  for (const qk of qualities) {
    st.q = qk; st.adapt = 1; resize();
    for (let s = 0; s < NE; s++) {
      st.s = st.sTarget = s; st.tween = null; updateCamera(0.016);
      const neb = time('neb'), bloom = time('bloom'), comp = time('comp'), full = time(null);
      out.push({ q: qk, env: ENVS[s].key, full: +full.toFixed(1), nebula: +neb.toFixed(1), bloom: +(bloom - neb).toFixed(1),
        starsComposite: +(comp - bloom).toFixed(1), dust: +(full - comp).toFixed(1), buf: `${tNeb.w}x${tNeb.h}`, screen: `${W}x${H}` });
    }
  }
  return out;
}
// render one still for screenshots: ?shot&s=1&t=40
window.__shot = (s, t) => { st.s = st.sTarget = s; st.time = t; st.fade = 1; st.tween = null; for (let i = 0; i < 3; i++) updateCamera(0.5); for (let i = 0; i < 6; i++) { cam.prevFwd = cam.fwd; render(0.016); } gl.finish(); return true; };

/* ---------------- End credits ----------------
   The journey closes on its maker. Edit CREDIT below: the name and three profile links (https only).
   The credits rise on their own at the end (autopilot: as the song ends; free flight: after lingering
   at the final environment), and any time from the CREDITS control or the I key. */
const CREDIT = {
  name: 'Ojas Srivastava',
  links: [   // handle: the line shown under each label (optional; otherwise taken from the URL)
    { label: 'LinkedIn', url: 'https://www.linkedin.com/in/ojas-srivastava-246b24385/', handle: 'Ojas Srivastava' },
    { label: 'Instagram', url: 'https://www.instagram.com/sojaojass/', handle: '@sojaojass' },
    { label: 'GitHub', url: 'https://github.com/Ojey22', handle: '@Ojey22' },
  ],
};
const CRED = { shown: false, open: false, last: null };
(function renderCredits() {
  $('crName').textContent = CREDIT.name;
  const nav = $('crLinks');
  for (const l of CREDIT.links) {
    let u; try { u = new URL(l.url); } catch (e) { continue; }
    if (u.protocol !== 'https:') continue;
    const handle = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    const a = document.createElement('a'); a.href = u.href; a.target = '_blank'; a.rel = 'noopener noreferrer me';
    a.setAttribute('aria-label', `${l.label} — ${l.handle || handle} (opens in a new tab)`);
    const t = document.createElement('span'); t.textContent = l.label; const h = document.createElement('small'); h.textContent = l.handle || ((l.label === 'LinkedIn' ? 'in/' : '@') + handle);
    a.append(t, h); nav.appendChild(a);
  }
})();
function showCredits(now) {
  CRED.shown = true; if (CRED.open) return; CRED.open = true; CRED.last = document.activeElement;
  const c = $('credits'); c.hidden = false; document.body.classList.add('cred'); $('btnCred').setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => requestAnimationFrame(() => c.classList.add('on')));
  if (now) setTimeout(() => { const f = c.querySelector('.c-links a') || $('crStay'); f.focus({ preventScroll: true }); }, 60);
}
function hideCredits() {
  if (!CRED.open) return; CRED.open = false;
  const c = $('credits'); c.classList.remove('on'); document.body.classList.remove('cred'); $('btnCred').setAttribute('aria-expanded', 'false');
  setTimeout(() => { if (!c.classList.contains('on')) c.hidden = true; }, 1200);
  if (CRED.last && CRED.last.focus && c.contains(document.activeElement)) CRED.last.focus({ preventScroll: true });
}
$('btnCred').addEventListener('click', () => (CRED.open ? hideCredits() : showCredits(true)));
$('crStay').addEventListener('click', hideCredits);
// from the top: a soft cut to black, then the sequence and the song from 0:00 on autopilot
$('crAgain').addEventListener('click', () => { hideCredits(); CRED.shown = false; st.cut = 1.4; setAuto(true); });
boot();
}
