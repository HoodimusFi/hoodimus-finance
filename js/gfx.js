/* hoodimus.finance: the typewriter renderer and the glyph characters.

   HB.glyph(stage, o)   turns an HB.stage into a typewriter. The scene is drawn to a target, then a cell pass
                        reads it once per character cell (colour, linear depth, depth and ink gradients) and picks
                        a glyph: an edge glyph (- | / \) where the depth or ink breaks, otherwise a density glyph by
                        luminance with an ordered Bayer dither between levels. A second pass prints the glyphs from
                        an atlas set in Courier Prime at the exact device pixel size of a cell, over a faint copy of
                        the shaded scene. Objects on layer 1 are drawn raw on top, depth-tested against layer 0.
                        A mesh listed in scene.userData.ownDepth (and on layer 2) keeps its own shader for that
                        depth test, so a raymarched body that writes its true depth hides what is behind it.
                        o.res scales the scene target; setRes changes it live.
   HB.gfx.mat(o)        a ShaderMaterial with the shared glyph-ready shading (instanced or not).
   HB.gfx.scoop(k, R)   the unit slab of a constant-product curve, extruded: x -0.5..0.5, y 0..1, z 0..1 (z 0 = back).
   HB.avatar(seed, o)   an inline SVG character made of typewriter glyphs. o.kind: hood | trader | stock | coin. */
(() => {
  const T = window.THREE;
  if (!T) return;

  /* ---------- glyph atlas, one per device cell size ---------- */
  const RAMP = ['.', '`', ',', ':', ';', '~', '=', '+', '*', 'i', 'c', 'r', 'v', 'x', 'o', 's', 'z', 'n', 'e', 'a', 'w', '%', '&', '8', '$', '#', '@', 'M', 'W'];
  const EDGE = ['-', '|', '/', '\\'];
  const LEVELS = 13;
  const atlases = new Map();
  const fontOf = (cw, ch) => `700 ${Math.min(ch * 0.9, cw / 0.6).toFixed(1)}px "Courier Prime","Courier New",monospace`;
  function drawAtlas(A) {
    const { cw, ch } = A, font = fontOf(cw, ch), base = Math.round(ch * 0.76);
    const m = document.createElement('canvas');
    m.width = cw; m.height = ch;
    const mx = m.getContext('2d', { willReadFrequently: true });
    mx.font = font; mx.textAlign = 'center'; mx.textBaseline = 'alphabetic';
    const cov = g => {
      mx.clearRect(0, 0, cw, ch);
      mx.fillStyle = '#fff';
      mx.fillText(g, cw / 2, base);
      const d = mx.getImageData(0, 0, cw, ch).data;
      let s = 0;
      for (let i = 3; i < d.length; i += 4) s += d[i];
      return s / (cw * ch * 255);
    };
    // order the candidates by the ink they actually put down in this font, then keep evenly spaced levels
    const ms = (A.ramp || RAMP).map(g => [g, cov(g)]).filter(x => x[1] > 0.004).sort((a, b) => a[1] - b[1]);
    const pick = [];
    if (ms.length) {
      const lo = ms[0][1], hi = ms[ms.length - 1][1];
      for (let i = 0; i < LEVELS - 1; i++) {
        const t = lo + (hi - lo) * Math.pow(i / (LEVELS - 2), 1.15);
        let best = null, bd = 9;
        ms.forEach(x => { if (pick.includes(x)) return; const d = Math.abs(x[1] - t); if (d < bd) { bd = d; best = x; } });
        if (best) pick.push(best);
      }
      pick.sort((a, b) => a[1] - b[1]);
    }
    const glyphs = [' ', ...pick.map(x => x[0]), ...EDGE];
    const cv = A.cv;
    cv.width = glyphs.length * cw; cv.height = ch;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#000';
    cx.fillRect(0, 0, cv.width, ch);
    cx.fillStyle = '#fff';
    cx.font = font; cx.textAlign = 'center'; cx.textBaseline = 'alphabetic';
    glyphs.forEach((g, i) => cx.fillText(g, i * cw + cw / 2, base));
    Object.assign(A, { glyphs, levels: 1 + pick.length, e0: 1 + pick.length });
    if (A.tex) A.tex.needsUpdate = true;
  }
  function atlas(cw, ch, ramp) {
    const key = cw + 'x' + ch + (ramp ? ':' + ramp.join('') : '');
    if (atlases.has(key)) return atlases.get(key);
    const A = { cw, ch, ramp, cv: document.createElement('canvas') };
    drawAtlas(A);
    const tx = new T.CanvasTexture(A.cv);
    tx.minFilter = tx.magFilter = T.NearestFilter;
    tx.generateMipmaps = false;
    tx.wrapS = tx.wrapT = T.ClampToEdgeWrapping;
    A.tex = tx;
    atlases.set(key, A);
    return A;
  }
  const stages = [];
  if (document.fonts && document.fonts.load) {
    Promise.all([document.fonts.load('700 20px "Courier Prime"'), document.fonts.ready]).then(() => {
      atlases.forEach(drawAtlas);
      stages.forEach(s => s.kick());
    }).catch(() => {});
  }

  /* ---------- the two passes ---------- */
  const QUAD_VS = 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const CELL_FS = `
uniform sampler2D tColor; uniform sampler2D tDepth;
uniform vec2 uRes; uniform vec2 uCell; uniform vec2 uNF; uniform vec2 uTint;
uniform float uLevels; uniform float uE0; uniform float uHasDepth; uniform float uEdge; uniform float uGain;
uniform vec3 uFar; uniform float uField; uniform float uOpaque;
#define B2(a) fract(dot(floor(a), vec2(0.5, floor(a).y * 0.75)))
#define B4(a) (B2(0.5 * (a)) * 0.25 + B2(a))
float lin(float d){ float z = d * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec4 at(vec2 p){ return texture2D(tColor, p / uRes); }
void main(){
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 cc = (cell + 0.5) * uCell;
  vec2 q = uCell * 0.25;
  vec4 s = (at(cc + vec2(-q.x, -q.y)) + at(cc + vec2(q.x, -q.y)) + at(cc + vec2(-q.x, q.y)) + at(cc + vec2(q.x, q.y))) * 0.25;
  vec2 ex = vec2(uCell.x, 0.0), ey = vec2(0.0, uCell.y);
  float L0 = lum(s.rgb);
  float lgx = lum(at(cc + ex).rgb) - lum(at(cc - ex).rgb);
  float lgy = lum(at(cc + ey).rgb) - lum(at(cc - ey).rgb);
  float solid = uOpaque > 0.5 ? 1.0 : step(0.5, s.a);
  float dc = uNF.y, gx = 0.0, gy = 0.0, lap = 0.0;
  if (uHasDepth > 0.5) {
    float d = texture2D(tDepth, cc / uRes).r;
    solid = step(d, 0.99999);
    dc = lin(d);
    float dl = lin(texture2D(tDepth, (cc - ex) / uRes).r), dr = lin(texture2D(tDepth, (cc + ex) / uRes).r);
    float dd = lin(texture2D(tDepth, (cc - ey) / uRes).r), du = lin(texture2D(tDepth, (cc + ey) / uRes).r);
    gx = (dr - dl) / dc; gy = (du - dd) / dc;
    lap = abs(dl + dr + dd + du - 4.0 * dc) / dc;
  }
  float gi = 0.0;
  vec3 ink = uFar * 0.45;
  if (solid > 0.5) {
    float eDepth = min(length(vec2(gx, gy)) * 2.6, 4.0) + lap * 6.0;
    float eInk = length(vec2(lgx, lgy)) * 2.6;
    float e = max(eDepth, eInk) * uEdge;
    float L = clamp(pow(L0 * uGain, 0.82), 0.0, 1.0);
    float mx = max(max(s.r, s.g), max(s.b, 0.002));
    ink = s.rgb / mx * (0.46 + 0.72 * L);
    float t = smoothstep(uTint.x, uTint.y, dc);
    ink = mix(ink, uFar * (0.4 + 0.6 * L), t * 0.72);
    if (e > 1.0) {
      vec2 g = eDepth >= eInk ? vec2(gx, gy) : vec2(lgx, lgy);
      float ax = abs(g.x), ay = abs(g.y);
      float o = ax > 2.2 * ay ? 1.0 : ay > 2.2 * ax ? 0.0 : (g.x * g.y > 0.0 ? 3.0 : 2.0);
      gi = uE0 + o;
      ink = ink * 1.2 + 0.05;
    } else {
      float lev = floor(L * (uLevels - 1.0) + B4(cell) * 0.98);
      gi = clamp(lev, 1.0, uLevels - 1.0);
    }
  } else {
    float h = hash(cell);
    if (h < uField) gi = h < uField * 0.4 ? 2.0 : 1.0;
  }
  gl_FragColor = vec4(clamp(ink, 0.0, 1.0), (gi + 0.5) / 255.0);
}`;
  const PRINT_FS = `
uniform sampler2D tCell; uniform sampler2D tAtlas; uniform sampler2D tColor;
uniform vec2 uRes; uniform vec2 uCell; uniform vec2 uGrid; uniform float uAtlasW;
uniform float uRaw; uniform vec3 uBg; uniform float uOpaque;
void main(){
  vec2 px = floor(gl_FragCoord.xy);
  vec2 cell = floor(px / uCell);
  vec2 lp = px - cell * uCell;
  vec4 cd = texture2D(tCell, (cell + 0.5) / uGrid);
  float gi = floor(cd.a * 255.0 + 0.5);
  float a = gi > 0.5 ? texture2D(tAtlas, vec2((gi * uCell.x + lp.x + 0.5) / uAtlasW, (lp.y + 0.5) / uCell.y)).r : 0.0;
  vec4 sc = texture2D(tColor, gl_FragCoord.xy / uRes);
  float ua = uOpaque > 0.5 ? uRaw : uRaw * sc.a;
  vec3 rgb = cd.rgb * a + sc.rgb * ua * (1.0 - a);
  float A = a + ua * (1.0 - a);
  if (uOpaque > 0.5) { rgb += uBg * (1.0 - A); A = 1.0; }
  gl_FragColor = vec4(rgb, A);
}`;

  HB.glyph = (S3, o = {}) => {
    const gl = S3.gl, raw = gl.render.bind(gl), cam = S3.cam;
    const cssCell = (o.cell || [8, 13]).slice();
    let res = o.res || 1, rk = res;
    cam.near = o.near || 1; cam.far = o.far || 160; cam.updateProjectionMatrix();
    const isGL2 = gl.capabilities.isWebGL2;
    const hasDepth = isGL2 || !!gl.extensions.get('WEBGL_depth_texture');
    const sceneRT = new T.WebGLRenderTarget(1, 1, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, depthBuffer: true, stencilBuffer: false });
    if (hasDepth) {
      sceneRT.depthTexture = new T.DepthTexture(1, 1);
      sceneRT.depthTexture.type = T.UnsignedIntType;
    }
    const cellRT = new T.WebGLRenderTarget(1, 1, { minFilter: T.NearestFilter, magFilter: T.NearestFilter, format: T.RGBAFormat, depthBuffer: false, stencilBuffer: false });
    cellRT.texture.generateMipmaps = false;
    const opaque = o.bg != null ? 1 : 0;
    const bg = new T.Color(o.bg != null ? o.bg : 0x000000);
    const far3 = new T.Color(o.farInk != null ? o.farInk : 0x575a80);
    const U = {
      tColor: { value: sceneRT.texture }, tDepth: { value: hasDepth ? sceneRT.depthTexture : null },
      uRes: { value: new T.Vector2(1, 1) }, uCell: { value: new T.Vector2(8, 13) }, uNF: { value: new T.Vector2(cam.near, cam.far) },
      uTint: { value: new T.Vector2(...(o.tint || [12, 40])) }, uLevels: { value: LEVELS }, uE0: { value: LEVELS },
      uHasDepth: { value: hasDepth ? 1 : 0 }, uEdge: { value: o.edge ?? 1 }, uGain: { value: o.gain ?? 1.1 },
      uFar: { value: new T.Vector3(far3.r, far3.g, far3.b) }, uField: { value: o.field ?? 0.04 }, uOpaque: { value: opaque },
      tCell: { value: cellRT.texture }, tAtlas: { value: null }, uGrid: { value: new T.Vector2(1, 1) }, uAtlasW: { value: 1 },
      uRaw: { value: o.raw ?? 0.14 }, uBg: { value: new T.Vector3(bg.r, bg.g, bg.b) },
    };
    const mk = fs => new T.ShaderMaterial({ uniforms: U, vertexShader: QUAD_VS, fragmentShader: fs, depthTest: false, depthWrite: false });
    const passA = mk(CELL_FS), passB = mk(PRINT_FS);
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2), passA);
    quad.frustumCulled = false;
    const qs = new T.Scene(), qc = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    qs.add(quad);
    const depthOnly = new T.MeshBasicMaterial({ colorWrite: false });
    const v2 = new T.Vector2();
    let W = 0, H = 0, cw = 0, ch = 0, A = null;
    const fit = () => {
      gl.getDrawingBufferSize(v2);
      const dpr = gl.getPixelRatio();
      const ncw = Math.max(4, Math.round(cssCell[0] * dpr)), nch = Math.max(6, Math.round(cssCell[1] * dpr));
      if (v2.x === W && v2.y === H && ncw === cw && nch === ch && rk === res) return;
      W = v2.x; H = v2.y; cw = ncw; ch = nch; rk = res;
      sceneRT.setSize(Math.max(1, Math.round(W * res)), Math.max(1, Math.round(H * res)));
      const cols = Math.ceil(W / cw), rows = Math.ceil(H / ch);
      cellRT.setSize(cols, rows);
      A = atlas(cw, ch, o.ramp);
      U.uRes.value.set(W, H);
      U.uCell.value.set(cw, ch);
      U.uGrid.value.set(cols, rows);
    };
    gl.render = (scene, camera) => {
      fit();
      U.tAtlas.value = A.tex;
      U.uAtlasW.value = A.cv.width;
      U.uLevels.value = A.levels;
      U.uE0.value = A.e0;
      U.uNF.value.set(camera.near, camera.far);
      const mask = camera.layers.mask;
      camera.layers.set(0);
      gl.setRenderTarget(sceneRT);
      raw(scene, camera);
      quad.material = passA;
      gl.setRenderTarget(cellRT);
      raw(qs, qc);
      quad.material = passB;
      gl.setRenderTarget(null);
      raw(qs, qc);
      if (scene.userData.overlay) {
        const ac = gl.autoClear, b = scene.background;
        gl.autoClear = false;
        scene.background = null;
        gl.clearDepth();
        const own = scene.userData.ownDepth || [];
        own.forEach(m => { m.visible = false; });
        scene.overrideMaterial = depthOnly;
        raw(scene, camera);
        scene.overrideMaterial = null;
        if (own.length) {
          own.forEach(m => { m.visible = true; m.material.colorWrite = false; });
          camera.layers.set(2);
          raw(scene, camera);
          own.forEach(m => { m.material.colorWrite = true; });
        }
        camera.layers.set(1);
        raw(scene, camera);
        scene.background = b;
        gl.autoClear = ac;
      }
      camera.layers.mask = mask;
    };
    stages.push(S3);
    return { U, atlas: () => A, setCell: c => { cssCell[0] = c[0]; cssCell[1] = c[1]; }, setRes: r => { res = r; }, res: () => res };
  };

  /* ---------- shared object shading ---------- */
  const VS = inst => `
${inst ? 'attribute vec4 aState; attribute vec3 aColor;' : 'uniform vec4 uState; uniform vec3 uColor;'}
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec4 vS; varying vec3 vC; varying vec3 vSc;
void main(){
  vec3 n = normal; vec4 p = vec4(position, 1.0);
  vSc = vec3(1.0);
#ifdef USE_INSTANCING
  vec3 s2 = vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz));
  vSc = sqrt(s2);
  n = mat3(instanceMatrix) * (n / max(s2, vec3(1e-8)));
  p = instanceMatrix * p;
#endif
  vec4 w = modelMatrix * p;
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n); vL = position;
  ${inst ? 'vS = aState; vC = aColor;' : 'vS = uState; vC = uColor;'}
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
  const FS_HEAD = `
uniform float uTime;
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec4 vS; varying vec3 vC; varying vec3 vSc;
float shade(vec3 n){
  vec3 k = normalize(vec3(-0.5, 0.86, 0.48)), r = normalize(vec3(0.72, 0.28, -0.64));
  return 0.13 + 0.68 * max(dot(n, k), 0.0) + 0.22 * max(dot(n, r), 0.0) + 0.08 * max(n.y, 0.0);
}
float hash11(float x){ return fract(sin(x * 127.1 + 1.7) * 43758.5453); }
float hash12(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;
  const mat = o => {
    const u = Object.assign({ uTime: { value: 0 } }, o.uniforms || {});
    if (!o.inst) { u.uState = u.uState || { value: new T.Vector4() }; u.uColor = u.uColor || { value: new T.Color(1, 1, 1) }; }
    const m = new T.ShaderMaterial({
      uniforms: u,
      vertexShader: VS(o.inst),
      fragmentShader: FS_HEAD + (o.head || '') + '\nvoid main(){\n' + o.body + '\n}',
      side: o.side ?? T.FrontSide, transparent: !!o.transparent, depthWrite: o.depthWrite ?? true,
      blending: o.blending ?? T.NormalBlending,
    });
    return m;
  };

  /* the slab of a constant-product curve: the virtual reserves hyperbola from (z 1, y 0) to (z 0, y 1), solid beneath */
  const scoop = (K = 28, R = 5.5) => {
    const c = [];
    for (let i = 0; i <= K; i++) { const u = i / K, s = 1 + u * (R - 1); c.push([(1 / s - 1 / R) / (1 - 1 / R), u]); }
    const nrm = i => {
      const a = c[Math.max(0, i - 1)], b = c[Math.min(K, i + 1)];
      const tz = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tz, ty) || 1;
      return [0, -tz / l, ty / l];
    };
    const P = [], N = [];
    const v = (x, y, z, n) => { P.push(x, y, z); N.push(...n); };
    for (let i = 0; i < K; i++) {
      const [z0, y0] = c[i], [z1, y1] = c[i + 1], n0 = nrm(i), n1 = nrm(i + 1);
      v(-0.5, y0, z0, n0); v(0.5, y0, z0, n0); v(0.5, y1, z1, n1);
      v(-0.5, y0, z0, n0); v(0.5, y1, z1, n1); v(-0.5, y1, z1, n1);
      v(0.5, 0, 0, [1, 0, 0]); v(0.5, y1, z1, [1, 0, 0]); v(0.5, y0, z0, [1, 0, 0]);
      v(-0.5, 0, 0, [-1, 0, 0]); v(-0.5, y0, z0, [-1, 0, 0]); v(-0.5, y1, z1, [-1, 0, 0]);
    }
    const dn = [0, -1, 0], bk = [0, 0, -1];
    v(-0.5, 0, 0, dn); v(0.5, 0, 0, dn); v(0.5, 0, 1, dn); v(-0.5, 0, 0, dn); v(0.5, 0, 1, dn); v(-0.5, 0, 1, dn);
    v(-0.5, 0, 0, bk); v(-0.5, 1, 0, bk); v(0.5, 1, 0, bk); v(-0.5, 0, 0, bk); v(0.5, 1, 0, bk); v(0.5, 0, 0, bk);
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(N, 3));
    return g;
  };

  HB.gfx = { atlas, mat, scoop };

  /* ---------- characters made of typewriter glyphs ---------- */
  const PAL = ['#c9f26b', '#8e92ff', '#ff8a4c', '#5fd4c4', '#f28bb3', '#e8c872', '#6fb6ff', '#d95dc4', '#ff5a5a', '#c3a3ff', '#b5835a', '#9fb3c8', '#f4f1de', '#e5a3e0', '#a7f0d2', '#f6b38e'];
  const hstr = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const rngOf = s => { let a = hstr(s) || 1; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
  const pickR = (r, a) => a[Math.floor(r() * a.length)];
  const fit7 = s => (s + '       ').slice(0, 7);
  // hand-set characters: rows of glyphs and a matching colour key (a body, b accent, w eyes, d dim)
  const STOCK = {
    TSLA: { c: ['#ff5a5a', '#c9f26b'], g: ['  z z  ', ' .===. ', ' |o-o| ', ' |=~=| ', " '---' ", '  / \\  '], k: ['  b b  ', ' aaaaa ', ' awwwa ', ' abbba ', ' aaaaa ', '  d d  '] },
    NVDA: { c: ['#c9f26b', '#5fd4c4'], g: [' ||||| ', '-[###]-', '-[o o]-', '-[ v ]-', ' ||||| ', '       '], k: [' ddddd ', 'daaaaad', 'dawbwad', 'da b ad', ' ddddd ', '       '] },
    HOOD: { c: ['#a7f0d2', '#ff8a4c'], g: ['   ^   ', '  / \\  ', ' /o o\\ ', ' | - | ', ' /|=|\\ ', '  -->  '], k: ['   a   ', '  a a  ', ' awdwa ', ' a b a ', ' aabaa ', '  bbb  '] },
    AAPL: { c: ['#9fb3c8', '#f4f1de'], g: ['       ', '  .-.  ', ' (- -) ', ' ( . ) ', "  `-'  ", '       '], k: ['       ', '  aaa  ', ' awdwa ', ' a b a ', '  aaa  ', '       '] },
    AMZN: { c: ['#b5835a', '#e8c872'], g: [' _____ ', '|__+__|', '| v v |', '|  o  |', '|_____|', ' d   b '], k: [' aaaaa ', 'abbbbba', 'a w w a', 'a  b  a', 'aaaaaaa', ' d   d '] },
    META: { c: ['#6fb6ff', '#c3a3ff'], g: ['  ___  ', ' /   \\ ', '[=o=o=]', ' \\ - / ', '  | |  ', ' _| |_ '], k: ['  aaa  ', ' a   a ', 'bbwbwbb', ' a d a ', '  a a  ', ' dd dd '] },
    MSFT: { c: ['#5fd4c4', '#e6e6e2'], g: [' _____ ', '|>_   |', '| o o |', '|  =  |', '|_____|', '  |_|  '], k: [' aaaaa ', 'abb   a', 'a w w a', 'a  b  a', 'aaaaaaa', '  ddd  '] },
    GOOGL: { c: ['#e8c872', '#6fb6ff'], g: ['  ?    ', ' .---. ', ' |O o| ', ' | - | ', " '---'\\", '      \\'], k: ['  b    ', ' aaaaa ', ' awdwa ', ' a b a ', ' aaaaad', '      d'] },
    COIN: { c: ['#6fb6ff', '#e8c872'], g: ['  ___  ', ' ($ $) ', ' ( u ) ', ' (___) ', ' (___) ', ' (___) '], k: ['  aaa  ', ' abdba ', ' a w a ', ' aaaaa ', ' ddddd ', ' ddddd '] },
    PLTR: { c: ['#c3a3ff', '#e6e6e2'], g: ['  .-.  ', ' ( @ ) ', "  '-'  ", '  /|\\  ', ' /_|_\\ ', '       '], k: ['  aaa  ', ' a w a ', '  aaa  ', '  ddd  ', ' ddddd ', '       '] },
    AMD: { c: ['#ff5a5a', '#ff8a4c'], g: [' ~ ~ ~ ', ' /\\_/\\ ', ' (> <) ', ' (vvv) ', '  | |  ', ' _/ \\_ '], k: [' b b b ', ' aaaaa ', ' awdwa ', ' abbba ', '  a a  ', ' dd dd '] },
    NFLX: { c: ['#f28bb3', '#ff5a5a'], g: [' (o)(o)', ' _____ ', '|[o o]|', '|  =  |', '|#####|', ' v   v '], k: [' bbbbbb', ' aaaaa ', 'aawdwaa', 'a  b  a', 'addddda', ' d   d '] },
    SPY: { c: ['#f4f1de', '#8e92ff'], g: ['  ___  ', '_/___\\_', ' (=-=) ', '  (_)  ', ' /| |\\ ', '  ^ ^  '], k: ['  aaa  ', 'aaaaaaa', ' abwba ', '  aaa  ', ' aa aa ', '  d d  '] },
    QQQ: { c: ['#8e92ff', '#c9f26b'], g: [' Q Q Q ', ' . . . ', '  \\|/  ', ' (===) ', ' (   ) ', '  d b  '], k: [' a a a ', ' w w w ', '  ddd  ', ' abbba ', ' a   a ', '  d d  '] },
  };
  const PARTS = {
    top: { hood: ['^v^v^', '/\\/\\/\\', 'i i i', '\\|/', '_/^\\_', '*^*', '<|>', ')^('], trader: ['\\ /', ' | ', '~~~', '" "', '/ \\', ' o ', '`. ,`', ' ^ '], coin: ['.---.', ' ___ ', '.-=-.', ' .-. '], stock: ['\\|/', ' $ ', '/^\\', '~~~'] },
    head: ['.---.', '/~~~\\', '[===]', '(---)', '{"""}', '<--->', '|___|', '/^^^\\'],
    eyes: ['o o', '0 0', '@ @', '* *', '^ ^', '- -', 'x x', 'O o', '. .', '> <', '= =', 'q p', 'd b', '6 6', 'e e', 'u u'],
    side: [['|', '|'], ['(', ')'], ['[', ']'], ['{', '}'], ['<', '>'], ['/', '\\'], [':', ':']],
    nose: [' > ', ' ^ ', ' . ', ' v ', ' ; ', ' = ', ' : '],
    mouth: ['\\_w_/', '\\___/', '(___)', ' --- ', '[vvv]', ' ~~~ ', ' =o= ', ' ___ ', '\\/\\/\\', ' [_] '],
    feet: [' d b ', '/| |\\', ' ^ ^ ', ' " " ', '_/ \\_', ' | | ', '/   \\'],
  };
  const center = (s, n = 7) => { const l = Math.floor((n - s.length) / 2); return (' '.repeat(Math.max(0, l)) + s + '       ').slice(0, n); };
  function build(seed, kind) {
    const up = String(seed).toUpperCase();
    if (kind === 'stock' && STOCK[up]) return STOCK[up];
    const r = rngOf(kind + ':' + seed);
    const a = pickR(r, PAL);
    let b = pickR(r, PAL);
    if (b === a) b = PAL[(PAL.indexOf(a) + 5) % PAL.length];
    const sd = pickR(r, PARTS.side), eyes = kind === 'stock' && up.length ? `${up[0]} ${up[up.length - 1]}` : pickR(r, PARTS.eyes);
    const tops = PARTS.top[kind] || PARTS.top.trader;
    const g = [center(pickR(r, tops)), center(pickR(r, PARTS.head)), center(sd[0] + eyes + sd[1]), center(sd[0] + pickR(r, PARTS.nose) + sd[1]), center(pickR(r, PARTS.mouth)), center(pickR(r, PARTS.feet))];
    if (kind === 'coin') { g[1] = center('.---.'); g[2] = center('(' + eyes + ')'); g[3] = center('( $ )'); g[4] = center("'---'"); g[5] = '       '; }
    if (kind === 'stock') g[0] = center(up.slice(0, 5));
    const k = g.map((row, i) => row.replace(/\S/g, () => (i === 0 ? 'b' : i === 2 ? 'w' : i === 4 ? 'b' : i === 5 ? 'd' : 'a')));
    k[2] = g[2].split('').map((ch, j) => (ch === ' ' ? ' ' : (j === 0 || j === 6 || ch === sd[0] || ch === sd[1]) && j !== 3 ? 'a' : 'w')).join('');
    return { c: [a, b], g, k };
  }
  const XML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const cache = new Map();
  HB.avatar = (seed, o = {}) => {
    const kind = o.kind || 'trader', size = o.size || 32;
    const ck = kind + '|' + seed + '|' + size + '|' + (o.color || '');
    if (cache.has(ck)) return cache.get(ck);
    const d = build(seed == null ? '' : seed, kind);
    const ca = o.color || d.c[0], cb = d.c[1];
    const colOf = { a: ca, b: cb, w: '#f4f1de', d: '#6c6e77' };
    const mini = size < 30;
    let rows = d.g, keys = d.k, cols = 7;
    if (mini) {
      // the face alone: crown, eyes, mouth, cropped to the middle three columns where they live
      const mid = r => r.slice(2, 5);
      const eye = d.g[2], ek = d.k[2];
      const nz = s => s.replace(/ /g, '') ? s : null;
      rows = [mid(d.g[0]) , eye[2] + (eye[3] === ' ' ? ' ' : eye[3]) + eye[4], nz(mid(d.g[4])) || ' o '];
      keys = [mid(d.k[0]), 'w' + (ek[3] || 'w') + 'w', nz(mid(d.g[4])) ? mid(d.k[4]).replace(/[^ ]/g, 'b') : ' b '];
      cols = 3;
    }
    const cwid = mini ? 13 : 10, rh = mini ? 16 : 13, pad = mini ? 4 : 3, Wv = cols * cwid + pad * 2, Hv = rows.length * rh + pad * 2 + 2;
    let t = '';
    rows.forEach((row, i) => {
      for (let j = 0; j < cols; j++) {
        const ch = row[j];
        if (!ch || ch === ' ') continue;
        const c = colOf[keys[i][j]] || ca;
        t += `<text x="${pad + j * cwid + cwid / 2}" y="${pad + (i + 1) * rh - 3}" fill="${c}">${XML[ch] || ch}</text>`;
      }
    });
    const lab = o.title ? `<title>${String(o.title).replace(/[&<>"']/g, c => XML[c])}</title>` : '';
    const svg = `<svg class="av av-${kind}" width="${size}" height="${Math.round(size * Hv / Wv)}" viewBox="0 0 ${Wv} ${Hv}" role="img" aria-hidden="${o.title ? 'false' : 'true'}">${lab}<rect x="0.5" y="0.5" width="${Wv - 1}" height="${Hv - 1}" rx="${mini ? 8 : 7}" fill="${mini ? ca : '#141519'}" fill-opacity="${mini ? 0.16 : 1}" stroke="${ca}" stroke-opacity="${mini ? 0.7 : 0.38}"/><g font-family="Courier Prime,Courier New,monospace" font-weight="700" font-size="${mini ? 17 : 13}" text-anchor="middle">${t}</g></svg>`;
    if (cache.size > 800) cache.clear();
    cache.set(ck, svg);
    return svg;
  };
})();
