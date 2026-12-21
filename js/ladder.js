/* The ladder terminal: tick maths, bin funding, the fox who runs it, the bin strip and the seven-day price walk */
HB.init.push(() => {
  const T = THREE, { $, $$, esc } = HB;
  const host = $('#lstage'), tip = $('#ltip'), sel = $('#pool');
  const fillPools = () => {
    const cur = sel.value;
    sel.innerHTML = HB.pools.map(p => `<option value="${esc(p.id)}">${esc(p.t0)} / ${esc(p.t1)} · v${p.v} · ${p.fee.toFixed(2)}%</option>`).join('');
    if (cur && HB.pools.some(p => p.id === cur)) sel.value = cur;
  };
  fillPools();
  const st = { pool: HB.pools[0], min: 0, max: 0, bins: 24, shape: 'spot', a0: 1, a1: 1500 };
  HB.L = st;
  const notes = {
    spot: 'Even across the whole range. No view on where price settles.',
    curve: 'Heaviest in the middle, about ten times the edges. For a price you expect to stay near here.',
    bidask: 'Heaviest far from the price, up to fifty times the nearest bin. It converts as price walks into it, like resting orders.',
  };
  const W3 = 12;
  let plan = null, fr = { c: 0, span: 1 }, frg = { c: 0, span: 1 }, dragH = null, hoverI = -1, walk = null;

  /* ---------- maths ---------- */
  const kOf = P => 10 ** (P.d1 - P.d0);
  const tickOf = (P, p) => Math.log(p * kOf(P)) / Math.log(1.0001);
  const priceOf = (P, t) => 1.0001 ** t / kOf(P);
  const amtsAt = (b, P, p) => {
    if (!(b.L > 0)) return [0, 0];
    const s = HB.clamp(Math.sqrt(p * kOf(P)), b.sa, b.sb);
    return [b.L * (1 / s - 1 / b.sb) / 10 ** P.d0, b.L * (s - b.sa) / 10 ** P.d1];
  };

  function build(s) {
    const P = s.pool, sp = P.sp;
    if (!(s.min > 0) || !(s.max > s.min)) return { err: 'Set a minimum above zero and a maximum above it.' };
    let lo = Math.floor(tickOf(P, s.min) / sp) * sp, hi = Math.ceil(tickOf(P, s.max) / sp) * sp;
    if (hi - lo < sp) hi = lo + sp;
    const steps = Math.round((hi - lo) / sp);
    const want = s.bins || 40, n = Math.max(1, Math.min(want, steps));
    const tc = Math.floor(tickOf(P, P.price));
    const bins = [];
    let prev = lo;
    for (let i = 1; i <= n; i++) {
      const t = lo + Math.round(i * steps / n) * sp;
      if (t > prev) bins.push({ tl: prev, tu: t });
      prev = t;
    }
    const mid = (lo + hi) / 2, half = (hi - lo) / 2;
    let dB = 0, dA = 0;
    bins.forEach((b, i) => {
      b.i = i;
      b.m = (b.tl + b.tu) / 2;
      b.side = b.tu <= tc ? 1 : b.tl > tc ? 0 : 2;
      if (b.side === 1) dB = Math.max(dB, tc - b.m);
      if (b.side === 0) dA = Math.max(dA, b.m - tc);
    });
    bins.forEach(b => {
      const u = (b.m - mid) / (half || 1);
      if (s.shape === 'curve') b.w = 1 + 9 * Math.max(0, 1 - u * u);
      else if (s.shape === 'bidask') b.w = b.side === 2 ? 1 : 1 + 49 * (Math.abs(b.m - tc) / ((b.side ? dB : dA) || 1)) ** 2;
      else b.w = 1;
    });
    const both = s.a0 > 0 && s.a1 > 0;
    const side1 = bins.filter(b => b.side === 1 || (b.side === 2 && both));
    const side0 = bins.filter(b => b.side === 0 || (b.side === 2 && both));
    const w1 = side1.reduce((a, b) => a + b.w, 0), w0 = side0.reduce((a, b) => a + b.w, 0);
    bins.forEach(b => { b.a0 = 0; b.a1 = 0; });
    side1.forEach(b => { b.a1 = s.a1 * b.w / w1; });
    side0.forEach(b => { b.a0 = s.a0 * b.w / w0; });
    const f0 = 10 ** P.d0, f1 = 10 ** P.d1, sc = Math.sqrt(P.price * kOf(P));
    const sq = t => 1.0001 ** (t / 2);
    bins.forEach(b => {
      const sa = sq(b.tl), sb = sq(b.tu);
      Object.assign(b, { sa, sb, pl: priceOf(P, b.tl), pu: priceOf(P, b.tu) });
      if (b.side === 1) b.L = b.a1 * f1 / (sb - sa);
      else if (b.side === 0) b.L = b.a0 * f0 * sa * sb / (sb - sa);
      else if (!both) { b.L = 0; b.drop = true; }
      else b.L = Math.min(b.a0 * f0 * sc * sb / (sb - sc), b.a1 * f1 / (sc - sa));
      [b.u0, b.u1] = amtsAt(b, P, P.price);
      b.idle = !(b.L > 0);
    });
    const live = bins.filter(b => !b.idle);
    const used0 = live.reduce((a, b) => a + b.u0, 0), used1 = live.reduce((a, b) => a + b.u1, 0);
    const widths = bins.map(b => b.tu - b.tl);
    return {
      P, lo, hi, tc, steps, want, n: bins.length, bins, live,
      below: bins.filter(b => b.side === 1 && !b.idle).length,
      above: bins.filter(b => b.side === 0 && !b.idle).length,
      strad: bins.filter(b => b.side === 2 && !b.idle).length,
      dropped: bins.filter(b => b.drop).length,
      idle: bins.filter(b => b.idle && !b.drop).length,
      used0, used1, ref0: Math.max(0, s.a0 - used0), ref1: Math.max(0, s.a1 - used1),
      value: used0 * P.price + used1,
      wMin: Math.min(...widths), wMax: Math.max(...widths),
      maxV: Math.max(1e-9, ...live.map(b => b.u0 * P.price + b.u1)),
    };
  }

  /* ---------- the fox who runs the ladder ----------
     One signed-distance body (torso, deep chest, neck, a head with a long snout and tall ears, four legs of three
     segments and a paw, a brush tail of ten nodes) raymarched inside a box that follows it. It is shaded lime where
     the light falls and iris in shadow and on the far side, its fur shimmers with 4D value noise sliced along a
     turning w axis, and the glyph pass prints it. Every joint is a uniform worked out in JS each frame. */
  const FOX_VS = `
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
  const FOX_FS = `
uniform float uTime; uniform mat4 uVP; uniform vec3 uB0; uniform vec3 uB1; uniform float uTc;
uniform vec4 uS[6]; uniform vec3 uL[20]; uniform vec4 uLr[4]; uniform vec4 uLb[4]; uniform vec4 uT[10]; uniform vec4 uTB;
uniform vec3 uHc; uniform mat3 uHm; uniform vec2 uEar; uniform float uW; uniform vec3 uLit; uniform vec4 uFlash;
varying vec3 vW;
const vec3 LIME = vec3(0.79, 0.95, 0.42), IRIS = vec3(0.56, 0.57, 1.0);
const float HS = 1.32;
float smin(float a, float b, float k){ float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float dot2(vec3 v){ return dot(v, v); }
float sdRC(vec3 p, vec3 a, vec3 b, float r1, float r2){
  vec3 ba = b - a; float l2 = dot(ba, ba), rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1.0 / l2;
  vec3 pa = p - a; float y = dot(pa, ba), z = y - l2;
  float x2 = dot2(pa * l2 - ba * y), y2 = y * y * l2, z2 = z * z * l2, k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
float sdCap(vec3 p, vec3 a, vec3 b){ vec3 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
float sdEll(vec3 p, vec3 r){ float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / max(k1, 1e-5); }
float ear(vec3 h, float s, float a){
  vec3 q = h - vec3(-0.035, 0.085, 0.075 * s), tip = vec3(-sin(a) * 0.29, cos(a) * 0.29, 0.04 * s);
  q.z *= 1.8; tip.z *= 1.8;
  return sdRC(q, vec3(0.0), tip, 0.074, 0.007) / 1.8;
}
float head(vec3 h){
  float d = sdEll(h, vec3(0.165, 0.135, 0.14));
  d = smin(d, sdEll(h - vec3(-0.03, -0.055, 0.0), vec3(0.135, 0.09, 0.165)), 0.05);
  d = smin(d, sdRC(h, vec3(0.06, -0.015, 0.0), vec3(0.33, -0.068, 0.0), 0.078, 0.03), 0.06);
  d = smin(d, sdRC(h, vec3(0.04, -0.07, 0.0), vec3(0.27, -0.092, 0.0), 0.05, 0.02), 0.03);
  d = min(d, length(h - vec3(0.336, -0.066, 0.0)) - 0.03);
  d = smin(d, min(ear(h, 1.0, uEar.x), ear(h, -1.0, uEar.y)), 0.03);
  return min(d, length(vec3(h.x, h.y, abs(h.z)) - vec3(0.112, 0.034, 0.086)) - 0.026);
}
float tail(vec3 p){
  float d = sdRC(p, uT[0].xyz, uT[1].xyz, uT[0].w, uT[1].w);
  for (int i = 1; i < 9; i++) d = smin(d, sdRC(p, uT[i].xyz, uT[i + 1].xyz, uT[i].w, uT[i + 1].w), 0.05);
  return d;
}
float map(vec3 p){
  vec3 q = vec3(p.x, p.y, p.z * 1.22);
  float d = sdRC(q, uS[0].xyz, uS[1].xyz, uS[0].w, uS[1].w);
  d = smin(d, sdRC(q, uS[1].xyz, uS[2].xyz, uS[1].w, uS[2].w), 0.09);
  d = smin(d, sdRC(q, uS[2].xyz, uS[3].xyz, uS[2].w * 0.72, uS[3].w), 0.08) * 0.82;
  d = smin(d, sdRC(p, uS[4].xyz, uS[5].xyz, uS[4].w, uS[5].w), 0.08);
  for (int i = 0; i < 4; i++){
    float bd = length(p - uLb[i].xyz) - uLb[i].w;
    if (bd > 0.08) { d = min(d, bd); continue; }
    vec4 r = uLr[i];
    float l = sdRC(p, uL[i * 5], uL[i * 5 + 1], r.x, r.y);
    l = smin(l, sdRC(p, uL[i * 5 + 1], uL[i * 5 + 2], r.y, r.z), 0.03);
    l = smin(l, sdRC(p, uL[i * 5 + 2], uL[i * 5 + 3], r.z, r.w), 0.025);
    l = smin(l, sdRC(p, uL[i * 5 + 3], uL[i * 5 + 4], r.w, r.w * 0.72), 0.03);
    d = smin(d, l, 0.07);
  }
  vec3 h = uHm * (p - uHc);
  float hb = length(h - vec3(0.06, 0.08, 0.0)) - 0.45;
  d = hb > 0.06 ? min(d, hb * HS) : smin(d, head(h) * HS, 0.07);
  float tb = length(p - uTB.xyz) - uTB.w;
  return tb > 0.08 ? min(d, tb) : smin(d, tail(p), 0.07);
}
vec3 nrm(vec3 p){
  const vec2 k = vec2(1.0, -1.0); const float e = 0.0035;
  return normalize(k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) + k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
}
float h4(vec4 p){ p = fract(p * vec4(0.1031, 0.103, 0.0973, 0.1099)); p += dot(p, p.wzxy + 33.33); return fract((p.x + p.y) * (p.z + p.w)); }
float n3(vec4 i, vec3 f){
  return mix(mix(mix(h4(i), h4(i + vec4(1.0, 0.0, 0.0, 0.0)), f.x), mix(h4(i + vec4(0.0, 1.0, 0.0, 0.0)), h4(i + vec4(1.0, 1.0, 0.0, 0.0)), f.x), f.y),
             mix(mix(h4(i + vec4(0.0, 0.0, 1.0, 0.0)), h4(i + vec4(1.0, 0.0, 1.0, 0.0)), f.x), mix(h4(i + vec4(0.0, 1.0, 1.0, 0.0)), h4(i + vec4(1.0, 1.0, 1.0, 0.0)), f.x), f.y), f.z);
}
float n4(vec4 p){ vec4 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(n3(i, f.xyz), n3(i + vec4(0.0, 0.0, 0.0, 1.0), f.xyz), f.w); }
void main(){
  vec3 ro = cameraPosition, rd = normalize(vW - ro);
  vec3 tx = max((uB0 - ro) / rd, (uB1 - ro) / rd);
  float t1 = min(min(tx.x, tx.y), tx.z), t = length(vW - ro);
  bool hit = false;
  for (int i = 0; i < 90; i++){
    float d = map(ro + rd * t);
    if (d < 0.0018) { hit = true; break; }
    t += d * 0.86;
    if (t > t1) break;
  }
  if (!hit) discard;
  vec3 p = ro + rd * t, n = nrm(p), V = -rd, h = uHm * (p - uHc), ha = vec3(h.x, h.y, abs(h.z));
  // fur: a slice through 4D value noise, the w axis turning in the xw and yw planes
  float c1 = cos(uW), s1 = sin(uW), c2 = cos(uW * 0.71 + 1.3), s2 = sin(uW * 0.71 + 1.3);
  vec4 q = vec4(p * 7.0, uTime * 0.35);
  q = vec4(c1 * q.x - s1 * q.w, q.y, q.z, s1 * q.x + c1 * q.w);
  q = vec4(q.x, c2 * q.y - s2 * q.w, q.z, s2 * q.y + c2 * q.w);
  float fur = n4(q);
  float wrap = clamp(0.5 + 0.5 * dot(n, uLit), 0.0, 1.0);
  float ao = clamp(0.35 + map(p + n * 0.09) / 0.09 * 0.65, 0.0, 1.0);
  float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
  float lit = clamp(wrap * wrap * 1.15 * ao + 0.22 * rim, 0.0, 1.0);
  // black stockings below the knees, a dark nose and ear tips, a white muzzle, bib and tail tip, a white eye
  float dark = 0.0;
  for (int i = 0; i < 4; i++){
    float dl = min(sdCap(p, uL[i * 5 + 1], uL[i * 5 + 2]), sdCap(p, uL[i * 5 + 2], uL[i * 5 + 4])) - uLr[i].y - 0.03;
    dark = max(dark, 1.0 - smoothstep(-0.01, 0.02, dl));
  }
  dark = max(dark, 1.0 - smoothstep(0.03, 0.045, length(h - vec3(0.336, -0.066, 0.0))));
  dark = max(dark, smoothstep(0.25, 0.31, h.y));
  float eye = 1.0 - smoothstep(0.022, 0.03, length(ha - vec3(0.112, 0.034, 0.086)));
  float white = smoothstep(-0.03, -0.075, h.y) * smoothstep(-0.12, 0.0, h.x) * step(length(h), 0.5);
  white = max(white, (1.0 - smoothstep(0.12, 0.24, length(p - mix(uS[3].xyz, uS[4].xyz, 0.55)))) * smoothstep(-0.2, 0.3, dot(n, vec3(0.86, -0.51, 0.0))));
  white = max(white, 1.0 - smoothstep(0.16, 0.26, length(p - uT[9].xyz)));
  float c = smoothstep(0.3, 0.62, lit);
  vec3 hue = mix(IRIS, LIME, c);
  float L = (0.14 + 0.86 * lit) * (0.8 + 0.4 * fur);
  hue = mix(hue, mix(IRIS, vec3(0.94, 1.0, 0.84), c), white); L = mix(L, L * 1.12 + 0.08, white);
  hue = mix(hue, IRIS, dark); L = mix(L, 0.1 + 0.16 * lit, dark);
  hue = mix(hue, vec3(1.0), eye); L = mix(L, 1.0, eye);
  // depth-aware: the far side thins out and goes iris
  float far = smoothstep(-0.05, 0.3, t - uTc);
  L *= 1.0 - 0.45 * far; hue = mix(hue, IRIS, far * 0.5);
  // the tesseract flash: the slice through 4D brightens for a moment
  L += uFlash.a * (0.25 + 0.6 * fur); hue = mix(hue, uFlash.rgb, uFlash.a * 0.6);
  gl_FragColor = vec4(hue * clamp(L, 0.0, 1.25), 1.0);
#ifdef FD
  vec4 cp = uVP * vec4(p, 1.0);
  gl_FragDepthEXT = cp.z / cp.w * 0.5 + 0.5;
#endif
}`;

  const S3 = HB.stage(host, {
    az: 0.12, el: 0.08, r: 10, target: [0, 0.6, 0], fov: 24,
    lim: { el0: -0.05, el1: 1.1, az0: -0.61, az1: 0.61, r0: 10, r1: 10 },
    down: () => false, hover: stageHover, leave: () => { look.pt = null; }, tick, frame,
  });
  const scene = S3.scene, cam = S3.cam, gl = S3.gl;
  const DPR = Math.min(2, window.devicePixelRatio || 1), RES0 = Math.min(1, 0.72 / DPR);
  scene.userData.overlay = true;
  const GLY = HB.glyph(S3, {
    cell: [6, 10], near: 5, far: 24, tint: [9.8, 10.5], raw: 0.24, field: 0.016, farInk: 0x6c70d6, gain: 1.15, edge: 0.8,
    res: RES0, ramp: ['.', ':', '-', '=', '+', '*', '#', '%'],
  });
  const FD = gl.capabilities.isWebGL2 || !!gl.extensions.get('EXT_frag_depth');
  const vecs = (n, V) => Array.from({ length: n }, () => new V());
  const FU = {
    uTime: { value: 0 }, uVP: { value: new T.Matrix4() }, uB0: { value: new T.Vector3() }, uB1: { value: new T.Vector3() }, uTc: { value: 10 },
    uS: { value: vecs(6, T.Vector4) }, uL: { value: vecs(20, T.Vector3) }, uLr: { value: vecs(4, T.Vector4) }, uLb: { value: vecs(4, T.Vector4) },
    uT: { value: vecs(10, T.Vector4) }, uTB: { value: new T.Vector4() },
    uHc: { value: new T.Vector3() }, uHm: { value: new T.Matrix3() }, uEar: { value: new T.Vector2() },
    uW: { value: 0 }, uLit: { value: new T.Vector3(-0.32, 0.82, 0.48).normalize() }, uFlash: { value: new T.Vector4(0, 0, 0, 0) },
  };
  const foxMesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.ShaderMaterial({
    uniforms: FU, vertexShader: FOX_VS, fragmentShader: FOX_FS, defines: FD ? { FD: 1 } : {}, extensions: { fragDepth: FD },
  }));
  foxMesh.frustumCulled = false;
  foxMesh.layers.enable(2);
  scene.add(foxMesh);
  scene.userData.ownDepth = [foxMesh];

  /* the overlay, drawn crisp over the glyphs: the price line, the range rails, the octahedron at the price head,
     the tesseract when price leaves the range; puffs of lime or iris when a bin converts go through the glyph pass */
  const EMBER = new T.Color(0xff8a4c), LIME = new T.Color(0xc9f26b), IRIS = new T.Color(0x8e92ff);
  const over = m => { m.layers.set(1); m.frustumCulled = false; scene.add(m); return m; };
  const LN = 200;
  const lineGeo = new T.BufferGeometry();
  lineGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(LN * 12), 3));
  {
    const ix = [];
    for (let i = 0; i < LN - 1; i++) { const a = i * 4, b = a + 4; ix.push(a, a + 1, b + 1, a, b + 1, b, a + 2, a + 3, b + 3, a + 2, b + 3, b + 2); }
    lineGeo.setIndex(ix);
  }
  over(new T.Mesh(lineGeo, new T.MeshBasicMaterial({ color: EMBER, side: T.DoubleSide })));
  function ribbon(pts, w) {
    const n = Math.min(LN, pts.length / 2), a = lineGeo.attributes.position.array;
    for (let i = 0; i < n; i++) {
      const x = pts[2 * i], y = pts[2 * i + 1], j0 = Math.max(0, i - 1), j1 = Math.min(n - 1, i + 1);
      const tx = pts[2 * j1] - pts[2 * j0], ty = pts[2 * j1 + 1] - pts[2 * j0 + 1], tl = Math.hypot(tx, ty) || 1;
      const nx = -ty / tl * w, ny = tx / tl * w, o = i * 12;
      a[o] = x + nx; a[o + 1] = y + ny; a[o + 2] = 0;
      a[o + 3] = x - nx; a[o + 4] = y - ny; a[o + 5] = 0;
      a[o + 6] = x; a[o + 7] = y; a[o + 8] = w;
      a[o + 9] = x; a[o + 10] = y; a[o + 11] = -w;
    }
    lineGeo.setDrawRange(0, Math.max(0, n - 1) * 12);
    lineGeo.attributes.position.needsUpdate = true;
  }
  // sticks: segments as two crossed thin quads, so a wireframe keeps a pixel or two of width from any angle
  function sticks(n, col) {
    const g = new T.BufferGeometry(), ix = [], c = new Float32Array(n * 24);
    for (let i = 0; i < n; i++) {
      const o = i * 8, k = col(i);
      ix.push(o, o + 1, o + 2, o, o + 2, o + 3, o + 4, o + 5, o + 6, o + 4, o + 6, o + 7);
      for (let j = 0; j < 8; j++) c.set([k.r, k.g, k.b], (o + j) * 3);
    }
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 24), 3));
    g.setAttribute('color', new T.BufferAttribute(c, 3));
    g.setIndex(ix);
    return over(new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, side: T.DoubleSide, depthWrite: false })));
  }
  const _d = new T.Vector3(), _q1 = new T.Vector3(), _q2 = new T.Vector3(), AZ = new T.Vector3(0, 0, 1), AY = new T.Vector3(0, 1, 0);
  function setSticks(m, P, segs, w) {
    const a = m.geometry.attributes.position.array;
    segs.forEach(([i, j], s) => {
      const A = P[i], Z = P[j];
      _d.set(Z[0] - A[0], Z[1] - A[1], Z[2] - A[2]).normalize();
      _q1.crossVectors(_d, Math.abs(_d.z) > 0.9 ? AY : AZ).normalize().multiplyScalar(w);
      _q2.crossVectors(_d, _q1).normalize().multiplyScalar(w);
      let o = s * 24;
      for (const q of [_q1, _q2]) {
        for (const [X, sg] of [[A, 1], [A, -1], [Z, -1], [Z, 1]]) { a[o] = X[0] + q.x * sg; a[o + 1] = X[1] + q.y * sg; a[o + 2] = X[2] + q.z * sg; o += 3; }
      }
    });
    m.geometry.attributes.position.needsUpdate = true;
  }
  const railLo = sticks(1, () => IRIS), railHi = sticks(1, () => LIME);
  railLo.material.opacity = railHi.material.opacity = 0.5;
  const OV = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const OE = [];
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) if (j !== (i ^ 1)) OE.push([i, j]);
  const octa = sticks(OE.length, () => EMBER);
  const TV = Array.from({ length: 16 }, (_, i) => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
  const TE = [];
  for (let i = 0; i < 16; i++) for (let b = 0; b < 4; b++) { const j = i ^ (1 << b); if (j > i) TE.push([i, j, b]); }
  const tess = sticks(TE.length, e => (TE[e][2] === 3 ? EMBER : TV[TE[e][0]][3] > 0 ? LIME : IRIS));
  // a tesseract turning in the xw, yw and zw planes, projected from 4D in perspective, then turned slowly in 3D
  function setTess(cx, cy, cz, s, t, w) {
    const P = TV.map(v => {
      let [x, y, z, q] = v, c = Math.cos(t * 0.7), n = Math.sin(t * 0.7);
      [x, q] = [x * c - q * n, x * n + q * c];
      c = Math.cos(t * 0.43); n = Math.sin(t * 0.43);
      [y, q] = [y * c - q * n, y * n + q * c];
      c = Math.cos(t * 0.31); n = Math.sin(t * 0.31);
      [z, q] = [z * c - q * n, z * n + q * c];
      const k = s / (2.6 - q), a = t * 0.2, ca = Math.cos(a), sa = Math.sin(a);
      return [cx + (x * ca + z * sa) * k, cy + y * k, cz + (z * ca - x * sa) * k];
    });
    setSticks(tess, P, TE, w);
  }
  const PN = 48, puffs = new T.InstancedMesh(new T.IcosahedronGeometry(1, 1), new T.MeshBasicMaterial(), PN);
  const PZ = new T.Matrix4().makeScale(0, 0, 0), PM = new T.Matrix4();
  for (let i = 0; i < PN; i++) { puffs.setMatrixAt(i, PZ); puffs.setColorAt(i, LIME); }
  puffs.frustumCulled = false;
  scene.add(puffs);
  const PS = Array.from({ length: PN }, () => ({ life: 0 }));
  let pNext = 0;
  function puff(x, y, col, n, sp = 1) {
    for (let k = 0; k < n; k++) {
      const s = PS[pNext], a = Math.random() * Math.PI, b = (Math.random() - 0.5) * 1.6, v = (0.9 + Math.random() * 0.8) * sp;
      Object.assign(s, { life: 1, dur: 0.5 + Math.random() * 0.25, x, y, z: (Math.random() - 0.5) * 0.3, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.9, vz: b, r: 0.026 + Math.random() * 0.022 });
      puffs.setColorAt(pNext, col);
      pNext = (pNext + 1) % PN;
    }
    puffs.instanceColor.needsUpdate = true;
  }

  /* ---------- the bins: a crisp strip under the fox, drawn in 2D ---------- */
  const TRN = 169;
  const MONO = (getComputedStyle(document.documentElement).getPropertyValue('--mono') || '').trim() || 'monospace';
  const walkRow = host.querySelector('.walk');
  const strip = document.createElement('div');
  strip.className = 'lbars';
  const bc = document.createElement('canvas');
  bc.setAttribute('role', 'img');
  bc.setAttribute('aria-label', 'The ladder bins: iris holds the quote token, lime holds the base token');
  strip.appendChild(bc);
  host.appendChild(strip);
  const bx = bc.getContext('2d');
  const B = { w: 1, h: 1, d: 1, px: 16, y0: 30, y1: 100, bot: -1 };
  const bsize = () => {
    const w = strip.clientWidth || 1, h = strip.clientHeight || 1, d = Math.min(2, window.devicePixelRatio || 1);
    if (w === B.w && h === B.h && d === B.d) return;
    Object.assign(B, { w, h, d, y0: 30, y1: h - 40 });
    bc.width = Math.round(w * d);
    bc.height = Math.round(h * d);
  };
  new ResizeObserver(() => { bsize(); drawBars(); }).observe(strip);
  const xOf = t => B.px + (t - fr.c + fr.span / 2) / fr.span * (B.w - 2 * B.px);
  const tOf = x => fr.c - fr.span / 2 + (x - B.px) / (B.w - 2 * B.px) * fr.span;
  const C = { iris: '#8e92ff', irisH: '#babcff', lime: '#c9f26b', limeH: '#e3ffa8', ember: '#ff8a4c', ink: '#e6e6e2', mute: '#8b8c93', dim: '#686973', idle: '#34353d' };
  const rrect = (x, y, w, h, r) => {
    bx.beginPath();
    bx.moveTo(x + r, y); bx.lineTo(x + w - r, y); bx.quadraticCurveTo(x + w, y, x + w, y + r);
    bx.lineTo(x + w, y + h - r); bx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    bx.lineTo(x + r, y + h); bx.quadraticCurveTo(x, y + h, x, y + h - r);
    bx.lineTo(x, y + r); bx.quadraticCurveTo(x, y, x + r, y);
    bx.closePath();
  };
  const pill = (x, y, txt, col, bg, line) => {
    const tw = bx.measureText(txt).width + 14, l = HB.clamp(x - tw / 2, 2, B.w - tw - 2);
    rrect(l, y - 10, tw, 20, 6);
    bx.fillStyle = bg; bx.fill();
    bx.strokeStyle = line; bx.lineWidth = 1; bx.stroke();
    bx.fillStyle = col; bx.textAlign = 'center';
    bx.fillText(txt, l + tw / 2, y + 0.5);
  };
  function drawBars() {
    bsize();
    const { w, h, d, y0, y1 } = B;
    bx.setTransform(d, 0, 0, d, 0, 0);
    bx.clearRect(0, 0, w, h);
    bx.font = `12px ${MONO}`;
    bx.textBaseline = 'middle';
    if (!plan || plan.err) {
      bx.fillStyle = C.mute; bx.textAlign = 'center';
      bx.fillText(plan && plan.err ? 'No bins yet: set a minimum and a maximum.' : '', w / 2, h / 2);
      return;
    }
    const P = plan.P, p = walk ? walk.p : P.price, now = performance.now(), bh = y1 - y0;
    const xl = xOf(plan.lo), xh = xOf(plan.hi);
    bx.fillStyle = 'rgba(255,255,255,0.035)';
    bx.fillRect(xl, y0 - 6, xh - xl, bh + 6);
    bx.fillStyle = 'rgba(255,255,255,0.14)';
    bx.fillRect(B.px, y1, w - 2 * B.px, 1);
    plan.bins.forEach(b => {
      let a = xOf(b.tl), z = xOf(b.tu);
      if (z < 0 || a > w) return;
      const gap = z - a > 6 ? 2 : z - a > 3 ? 1 : 0;
      a += gap / 2; z -= gap / 2;
      const bw = Math.max(1, z - a);
      if (b.idle) { bx.fillStyle = C.idle; bx.fillRect(a, y1 - 3, bw, 3); return; }
      const [q0, q1] = amtsAt(b, P, p), v = q0 * p + q1;
      const hh = Math.max(2, Math.min(1, v / plan.maxV) * (bh - 4)), cut = v > 0 ? HB.clamp(q1 / v, 0, 1) : 0, on = b.i === hoverI;
      bx.fillStyle = on ? C.irisH : C.iris;
      bx.fillRect(a, y1 - hh * cut, bw, hh * cut);
      bx.fillStyle = on ? C.limeH : C.lime;
      bx.fillRect(a, y1 - hh, bw, hh * (1 - cut));
      if (b._fl && now - b._fl < 800) {
        bx.fillStyle = `rgba(255,255,255,${(0.7 * (1 - (now - b._fl) / 800)).toFixed(3)})`;
        bx.fillRect(a, y1 - hh, bw, hh);
      }
      if (on) { bx.strokeStyle = C.ink; bx.lineWidth = 1; bx.strokeRect(a - 0.5, y1 - hh - 0.5, bw + 1, hh + 1); }
    });
    if (walk) {
      const n = Math.min(TRN - 1, Math.floor(walk.f));
      bx.beginPath();
      for (let s = 0; s <= n + 1; s++) {
        const last = s > n, pp = last ? walk.p : walk.path[s];
        const x = HB.clamp(xOf(tickOf(P, pp)), B.px, w - B.px), y = y0 + bh * (last ? walk.f : s) / (TRN - 1);
        if (s) bx.lineTo(x, y); else bx.moveTo(x, y);
      }
      bx.strokeStyle = 'rgba(255,138,76,0.95)'; bx.lineWidth = 1.5; bx.stroke();
    }
    [[xl, 'lo'], [xh, 'hi']].forEach(([x, k]) => {
      bx.fillStyle = 'rgba(230,230,226,0.72)';
      bx.fillRect(Math.round(x) - 0.5, y0 - 8, 1, bh + 12);
      const ky = y0 + bh / 2 - 12;
      rrect(x - 5, ky, 10, 24, 3);
      bx.fillStyle = dragH === k ? '#ffffff' : C.ink; bx.fill();
      bx.fillStyle = '#1a1b20';
      bx.fillRect(x - 2, ky + 8, 1, 8); bx.fillRect(x + 1, ky + 8, 1, 8);
    });
    const xn = HB.clamp(xOf(tickOf(P, p)), B.px, w - B.px);
    bx.fillStyle = C.ember;
    bx.fillRect(Math.round(xn) - 1, y0 - 6, 2, bh + 6);
    if (walk) { bx.beginPath(); bx.arc(xn, y0 + bh * walk.f / (TRN - 1), 3.5, 0, 7); bx.fill(); }
    pill(xn, 14, (walk ? 'price ' : 'now ') + HB.px(p), C.ember, 'rgba(255,138,76,0.13)', 'rgba(255,138,76,0.45)');
    // min and max under their handles, the token sides under their bins
    const sMin = HB.px(priceOf(P, plan.lo)), sMax = HB.px(priceOf(P, plan.hi));
    const wMin = bx.measureText(sMin).width, wMax = bx.measureText(sMax).width, ly = y1 + 13;
    let cMin = HB.clamp(xl, B.px + wMin / 2, w - B.px - wMin / 2), cMax = HB.clamp(xh, B.px + wMax / 2, w - B.px - wMax / 2);
    if (cMax - cMin < (wMin + wMax) / 2 + 10) { const mid = (cMin + cMax) / 2; cMin = mid - wMin / 2 - 5; cMax = mid + wMax / 2 + 5; }
    bx.fillStyle = C.ink; bx.textAlign = 'center';
    bx.fillText(sMin, cMin, ly);
    bx.fillText(sMax, cMax, ly);
    const side = (arr, txt) => {
      if (!arr.length) return;
      const c = HB.clamp((xOf(arr[0].tl) + xOf(arr[arr.length - 1].tu)) / 2, B.px + 40, w - B.px - 40);
      bx.fillStyle = C.dim; bx.fillText(txt, c, y1 + 29);
    };
    side(plan.bins.filter(b => b.side === 1 && !b.idle), P.t1 + ' only');
    side(plan.bins.filter(b => b.side === 0 && !b.idle), P.t0 + ' only');
  }

  const X = xOf;
  const fitFrame = p => {
    const lo = Math.min(p.lo, p.tc), hi = Math.max(p.hi, p.tc + 1);
    frg = { c: (lo + hi) / 2, span: Math.max(hi - lo, p.P.sp) * 1.28 };
  };
  function layout() { drawBars(); }

  /* ---------- interaction: the strip owns the range, the stage owns the view ---------- */
  const look = { pt: null, bar: null };
  const bloc = e => { const r = bc.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const handleAt = x => {
    if (!plan || plan.err) return null;
    const dl = Math.abs(x - X(plan.lo)), dh = Math.abs(x - X(plan.hi));
    return Math.min(dl, dh) > 12 ? null : dl < dh ? 'lo' : 'hi';
  };
  const binAt = x => (plan && !plan.err ? plan.bins.find(b => !b.idle && x >= X(b.tl) - 0.5 && x <= X(b.tu) + 0.5) : null) || null;
  function dragTo(x) {
    const P = st.pool, p = +priceOf(P, tOf(HB.clamp(x, 0, B.w))).toPrecision(6);
    if (dragH === 'lo') st.min = HB.clamp(p, P.price * 0.02, st.max * 0.998);
    else st.max = Math.max(p, st.min * 1.002);
    $('#pmin').value = st.min;
    $('#pmax').value = st.max;
    recompute(false);
  }
  function setHover(i) {
    if (i === hoverI) return;
    hoverI = i;
    drawBars();
  }
  function showTip(b, e) {
    const P = plan.P, p = walk ? walk.p : P.price;
    const [q0, q1] = amtsAt(b, P, p);
    const where = b.side === 1 ? 'Below the price' : b.side === 0 ? 'Above the price' : 'Contains the price';
    tip.innerHTML = `<b>Bin ${b.i + 1} of ${plan.n}</b><span>${where}</span>
      <dl><dt>Ticks</dt><dd>${HB.int(b.tl)} → ${HB.int(b.tu)}</dd>
      <dt>Price</dt><dd>${HB.px(b.pl)} – ${HB.px(b.pu)}</dd>
      <dt>${esc(P.t0)}</dt><dd>${HB.amt(q0)}</dd><dt>${esc(P.t1)}</dt><dd>${HB.amt(q1)}</dd>
      <dt>Weight</dt><dd>${HB.n(b.w, 1)}×</dd></dl>`;
    const r = host.getBoundingClientRect();
    tip.style.left = Math.max(4, Math.min(e.clientX - r.left - 110, r.width - 270)) + 'px';
    tip.style.top = Math.max(4, e.clientY - r.top - 205) + 'px';
    tip.hidden = false;
  }
  bc.addEventListener('pointerdown', e => {
    if (walk) return;
    const k = handleAt(bloc(e).x);
    if (!k) return;
    dragH = k;
    hoverI = -1;
    bc.setPointerCapture(e.pointerId);
    host.classList.add('dragging');
    tip.hidden = true;
    e.preventDefault();
    drawBars();
  });
  bc.addEventListener('pointermove', e => {
    const { x } = bloc(e);
    look.bar = x;
    hot = 1;
    if (dragH) { dragTo(x); return; }
    bc.style.cursor = handleAt(x) && !walk ? 'ew-resize' : '';
    const b = binAt(x);
    setHover(b ? b.i : -1);
    if (b) showTip(b, e); else tip.hidden = true;
  });
  const bup = () => {
    if (!dragH) return;
    dragH = null;
    host.classList.remove('dragging');
    recompute(true);
  };
  bc.addEventListener('pointerup', bup);
  bc.addEventListener('pointercancel', bup);
  bc.addEventListener('pointerleave', () => { if (dragH) return; look.bar = null; tip.hidden = true; setHover(-1); });
  function stageHover(e) {
    const r = host.getBoundingClientRect();
    look.pt = { x: e.clientX - r.left, y: e.clientY - r.top };
    hot = 1;
  }

  /* ---------- the fox moves: gait, spine, head, ears and tail, worked out here and sent as uniforms ----------
     The fox's nose runs NOSE ahead of its body centre; the price line ends at the octahedron in front of it. During
     the walk, world x is distance run (a step is longer where price moves faster) and y is price, so the speed of
     the run comes from the price's rate of change and the paws land on the orange line. */
  const NOSE = 1.55, TAU = Math.PI * 2;
  const LEG = [   // near hind, near fore, far hind, far fore; phase offsets for walk, trot, rotary gallop
    { hind: 1, z: 0.1, l: [0.34, 0.36, 0.25], r: [0.13, 0.068, 0.05, 0.046], off: [0, 0, 0] },
    { hind: 0, z: 0.09, l: [0.3, 0.34, 0.13], r: [0.095, 0.06, 0.047, 0.042], off: [0.25, 0.5, 0.62] },
    { hind: 1, z: -0.1, l: [0.34, 0.36, 0.25], r: [0.13, 0.068, 0.05, 0.046], off: [0.5, 0.5, 1.12] },
    { hind: 0, z: -0.09, l: [0.3, 0.34, 0.13], r: [0.095, 0.06, 0.047, 0.042], off: [0.75, 1, 1.5] },
  ];
  LEG.forEach((L, i) => FU.uLr.value[i].set(...L.r));
  const TR = [0.07, 0.1, 0.138, 0.168, 0.188, 0.198, 0.198, 0.186, 0.152, 0.085], TSEG = 0.13, HS = 1.32;
  const F = {
    x: 0, v: 0, ph: 0, g: 0, hipY: 0.86, hipYV: 0, shY: 0.8, shYV: 0, hox: 0.27, hoxV: 0, hoy: 0.42, hoyV: 0,
    yaw: 0, yawV: 0, pit: 0, pitV: 0, lyaw: 0, lpit: 0, sit: 0, sniff: 0, sniffAt: 4, sniffTo: 0, idleT: 0, att: 0,
    hop: -1, hopH: 0, lastHop: 0, ex: 0, br: 0, gy: 0, gyV: 0, cx: 0, cxV: 0, cy: 0.6, cyV: 0, flash: 0, inR: true,
    ears: [{ a: 0.15, v: 0 }, { a: 0.15, v: 0 }], flickAt: 2, init: false,
    tail: TR.map(() => ({ p: new T.Vector3(), o: new T.Vector3() })),
  };
  const spring = (o, k, to, w, dt) => { o[k + 'V'] += (w * w * (to - o[k]) - 2 * w * o[k + 'V']) * dt; o[k] += o[k + 'V'] * dt; };
  const lerpA = (a, f) => { const i = Math.floor(f), j = Math.min(a.length - 1, i + 1); return a[i] + (a[j] - a[i]) * (f - i); };

  // the walked line, smoothed, in world units; null when idle (the line is then flat at the current price)
  let WL = null;
  function ground(x) {
    if (!WL) return F.gy;
    const xs = WL.xs, ys = WL.ys, n = xs.length - 1;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n]) return ys[n];
    let a = 0, b = n;
    while (b - a > 1) { const m = (a + b) >> 1; if (xs[m] <= x) a = m; else b = m; }
    return ys[a] + (ys[b] - ys[a]) * (x - xs[a]) / (xs[b] - xs[a]);
  }
  // price to height: the range spans 2.3 units, or the replayed path's spread if that is wider
  const kOfRange = (lo, hi, span = 0) => 2.3 / Math.max(hi - lo, span * 1.15, 1);
  const gauss = (a, s) => {
    const r = Math.ceil(s * 2.5), w = [];
    for (let k = -r; k <= r; k++) w.push(Math.exp(-k * k / (2 * s * s)));
    return a.map((_, i) => { let num = 0, den = 0; for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= a.length) continue; num += a[j] * w[k + r]; den += w[k + r]; } return num / den; });
  };
  function walkLine() {
    const P = walk.P, tc = tickOf(P, P.price), tk = walk.path.map(p => tickOf(P, p));
    const k = kOfRange(plan.lo, plan.hi, Math.max(...tk) - Math.min(...tk));
    const ys = gauss(tk.map(t => (t - tc) * k), 1.2);
    const dx = gauss(ys.map((y, i) => (i ? 0.07 + 1.25 * Math.abs(y - ys[i - 1]) : 0)), 2);
    dx[0] = 0;
    const xs = [F.x + NOSE];
    for (let i = 1; i < ys.length; i++) xs.push(xs[i - 1] + dx[i]);
    WL = { xs, ys, tc, k, yLo: (plan.lo - tc) * k, yHi: (plan.hi - tc) * k };
  }

  const rcg = new T.Raycaster(), ndc = new T.Vector2(), lookPlane = new T.Plane(new T.Vector3(0, 0, 1), -0.9), lookW = new T.Vector3();
  function pointerWorld() {
    let sx, sy;
    if (look.pt) { sx = look.pt.x; sy = look.pt.y; }
    else if (look.bar != null) { sx = strip.offsetLeft + look.bar; sy = strip.offsetTop + B.y0; }
    else return null;
    ndc.set(sx / (host.clientWidth || 1) * 2 - 1, -(sy / (host.clientHeight || 1)) * 2 + 1);
    rcg.setFromCamera(ndc, cam);
    return rcg.ray.intersectPlane(lookPlane, lookW);
  }
  // a bin converts: a puff of its new colour and, at most every half second, a hop
  function convert(col, now) {
    puff(F.x + 0.05, ground(F.x) + 0.12, col, 4, 0.8);
    const t = now / 1000;
    if (!HB.reduced && F.hop < 0 && t - F.lastHop > 0.55) { F.hop = t; F.lastHop = t; F.hopH = 0.2 + 0.07 * Math.min(1, F.v / 3); }
  }

  function sim(dt, t) {
    const R = HB.reduced, first = !F.init;
    const ax = WL && walk ? lerpA(WL.xs, walk.f) : F.x + NOSE;
    const vx = dt > 1e-4 ? (ax - NOSE - F.x) / dt : 0;
    F.x = ax - NOSE;
    F.v += (Math.max(0, vx) - F.v) * (R || first ? 1 : Math.min(1, dt * 5));
    const v = F.v, mv = R ? 0 : HB.clamp(v / 0.6, 0, 1), runW = R ? 0 : HB.clamp(v / 1.5, 0, 1);
    if (!WL) { if (R || first) F.gy = 0; else spring(F, 'gy', 0, 6, dt); }
    // idle: stand, look at the pointer, sniff the line now and then, sit after a while
    const calm = !walk || walk.done;
    const pw = calm && !R ? pointerWorld() : null;
    F.att += ((pw ? 1 : 0) - F.att) * Math.min(1, dt * 4);
    F.idleT = calm && !pw && v < 0.1 ? F.idleT + dt : 0;
    const sitT = !R && F.idleT > 9 ? 1 : 0;
    F.sit += (sitT - F.sit) * Math.min(1, dt * (sitT ? 1.4 : 3));
    if (!R && calm && !pw && F.sit < 0.1 && v < 0.1) F.sniffAt -= dt;
    if (F.sniffAt < 0) { F.sniffTo = t + 1.7; F.sniffAt = 5 + Math.random() * 4; }
    F.sniff += ((t < F.sniffTo && !pw ? 1 : 0) - F.sniff) * Math.min(1, dt * 3.5);
    // the gait: walk, trot, then a rotary gallop, blended by speed
    F.g += (HB.clamp((v - 1.2) / 0.9, 0, 1) + HB.clamp((v - 3.3) / 1.1, 0, 1) - F.g) * Math.min(1, dt * 2.5);
    const g = F.g, gw = Math.min(1, g), gg = Math.max(0, g - 1);
    const beta = g < 1 ? 0.64 - 0.18 * g : 0.46 - 0.14 * gg, freq = HB.clamp(0.95 + 0.47 * v, 0.95, 3.3);
    if (mv > 0) F.ph += freq * dt;
    const ph = F.ph, flex = gg * Math.sin(TAU * (ph + 0.3)) * mv, Ls = v * beta / freq;
    // the spine: hips and shoulders over the line, bobbing with the gait, flexing at a gallop
    const span = 1.05 * (1 - 0.06 * flex), sitF = F.sit;
    const hipX = F.x - span * 0.52 + 0.14 * sitF, shX = F.x + span * 0.48;
    const gh = (ground(hipX - 0.08) + ground(hipX + 0.1)) / 2, gs = (ground(shX - 0.06) + ground(shX + 0.1)) / 2;
    const crouch = 0.04 * gw + 0.07 * gg;
    const hipT = gh + 0.86 - crouch - 0.52 * sitF - 0.05 * F.sniff, shT = gs + 0.8 - crouch * 0.7 + 0.08 * sitF - 0.1 * F.sniff;
    if (R || first) { F.hipY = hipT; F.shY = shT; } else { spring(F, 'hipY', hipT, 15, dt); spring(F, 'shY', shT, 15, dt); }
    const c4 = Math.cos(2 * TAU * ph), lo = (1 - gw) * 0.012 * c4 + gw * (1 - gg) * 0.03 * c4;
    const bobH = mv * (lo + gg * 0.065 * Math.sin(TAU * (ph + 0.05))), bobS = mv * (lo + gg * 0.065 * Math.sin(TAU * (ph + 0.55)));
    let hop = 0, hk = 0;
    if (F.hop >= 0) { const u = (t - F.hop) / 0.38; if (u >= 1) F.hop = -1; else { hk = Math.sin(Math.PI * u); hop = F.hopH * 4 * u * (1 - u); } }
    F.ex += (Math.min(1, v / 4) - F.ex) * dt * (v > 0.5 ? 0.6 : 0.12);
    if (!R) F.br += dt * TAU * (0.38 + 1.3 * F.ex);
    const breath = Math.sin(F.br) * (0.006 + 0.01 * F.ex);
    const hipY = F.hipY + bobH + hop, shY = F.shY + bobS + hop;
    const Hc = [hipX - 0.04, hipY + 0.02], Cc = [shX - 0.03, shY + 0.02];
    const pitch = Math.atan2(Cc[1] - Hc[1], Cc[0] - Hc[0]), fx = Math.cos(pitch), fy = Math.sin(pitch), ux = -fy, uy = fx;
    const S = FU.uS.value;
    S[0].set(Hc[0], Hc[1], 0, 0.172);
    S[1].set((Hc[0] + Cc[0]) / 2 + ux * (0.01 + 0.05 * flex), (Hc[1] + Cc[1]) / 2 + uy * (0.01 + 0.05 * flex) - 0.01, 0, 0.138 + breath * 0.5);
    S[2].set(Cc[0], Cc[1], 0, 0.192 + breath);
    S[3].set(Cc[0] + fx * 0.06 - ux * 0.15, Cc[1] + fy * 0.06 - uy * 0.15, 0, 0.112);
    S[4].set(Cc[0] + fx * 0.1 + ux * 0.1, Cc[1] + fy * 0.1 + uy * 0.1, 0, 0.122);
    // the head: level and forward at a run (it rides out the bob), up when standing, down to the line to sniff,
    // turned to the pointer when there is one, with a curious tilt
    let rx = 0.27 + 0.09 * runW, ry = 0.42 - 0.17 * runW + 0.06 * sitF, hp = -0.02 - 0.18 * runW, hy = 0;
    rx += (0.48 - rx) * F.sniff; ry += (ground(shX + 0.62) + 0.2 - F.shY - ry) * F.sniff; hp += (-0.8 - hp) * F.sniff;
    if (pw) {
      const dx = pw.x - (shX + rx + 0.1), dy = pw.y - (F.shY + ry), dz = pw.z;
      F.lyaw = HB.clamp(Math.atan2(dz, dx), -2.1, 2.1);
      F.lpit = HB.clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.75, 0.6);
    }
    hy += (F.lyaw - hy) * F.att; hp += (F.lpit - hp) * F.att;
    if (!R && F.sniff > 0.5) hp += 0.035 * Math.sin(t * 47) * F.sniff;
    if (R || first) { F.hox = rx; F.hoy = ry; F.yaw = hy; F.pit = hp; }
    else { spring(F, 'hox', rx, 9, dt); spring(F, 'hoy', ry, 9, dt); spring(F, 'yaw', hy, 9, dt); spring(F, 'pit', hp, 9, dt); }
    const roll = 0.2 * F.att, cyw = Math.cos(F.yaw), syw = Math.sin(F.yaw), cp = Math.cos(F.pit), sp = Math.sin(F.pit);
    const f = [cp * cyw, sp, cp * syw];
    let rl = Math.hypot(f[2], f[0]) || 1, r = [-f[2] / rl, 0, f[0] / rl];
    let u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const cr = Math.cos(roll), sr = Math.sin(roll);
    [u, r] = [u.map((x, i) => x * cr + r[i] * sr), r.map((x, i) => x * cr - u[i] * sr)];
    FU.uHm.value.set(f[0], f[1], f[2], u[0], u[1], u[2], r[0], r[1], r[2]).multiplyScalar(1 / HS);
    const pv = [shX + F.hox - 0.1 * (1 - cyw), F.shY + hop + 0.35 * bobS + F.hoy, 0.1 * syw];
    FU.uHc.value.set(pv[0] + f[0] * 0.13 + u[0] * 0.06, pv[1] + f[1] * 0.13 + u[1] * 0.06, pv[2] + f[2] * 0.13 + u[2] * 0.06);
    S[5].set(pv[0] - f[0] * 0.03, pv[1] - f[1] * 0.03, pv[2] - f[2] * 0.03, 0.088);
    // ears: up and forward when alert, back at speed, a flick now and then
    const earT = 0.12 + 0.3 * runW + 0.3 * gg + 0.1 * F.sniff - 0.12 * F.att;
    F.flickAt -= dt;
    if (F.flickAt < 0) { if (!R && calm) F.ears[Math.random() < 0.5 ? 0 : 1].v += 13; F.flickAt = 2 + Math.random() * 4; }
    F.ears.forEach(E => { if (R || first) { E.a = earT; E.v = 0; return; } E.v += (676 * (earT - E.a) - 18.2 * E.v) * dt; E.a += E.v * dt; });
    FU.uEar.value.set(F.ears[0].a, F.ears[1].a);
    // legs: the paw's place relative to its hip or shoulder comes from the gait phase (it moves back at exactly the
    // body's speed while down, so it does not slide), then a two-bone reach from the joint to the ankle
    const Lv = FU.uL.value;
    LEG.forEach((L, i) => {
      const jx = L.hind ? hipX + 0.02 : shX + 0.04, jy = L.hind ? hipY - 0.02 : shY - 0.06;
      const off = g < 1 ? L.off[0] + (L.off[1] - L.off[0]) * g : L.off[1] + (L.off[2] - L.off[1]) * gg;
      const ug = ((ph + off) % 1 + 1) % 1;
      let rel, lift = 0, sw = -1, spg = 0.5;
      if (ug < beta) { spg = ug / beta; rel = Ls * (0.5 - spg); }
      else { sw = (ug - beta) / (1 - beta); rel = Ls * (sw * sw * (3 - 2 * sw) - 0.5); lift = (0.05 + 0.05 * gw + 0.06 * gg) * (L.hind ? 1 : 1.3) * Math.sin(Math.PI * sw); }
      if (mv < 0.3) { sw = -1; spg = 0.5; }
      let px = jx + (L.hind ? -0.03 + 0.3 * sitF : 0.03) + rel * mv, py = ground(px) + lift * mv;
      if (hk > 0) { px += (jx + (L.hind ? 0.1 : -0.02) - px) * hk * 0.55; py += hop * 0.85 + 0.1 * hk; }
      // the metapodial: the hock leans back and lifts with the heel; the fore wrist folds hard in the swing
      let a, ta;
      if (L.hind) { a = sw >= 0 ? 0.45 + 0.75 * Math.sin(Math.PI * sw) : 0.32 + 0.38 * spg; a += (1.42 - a) * sitF; ta = sw >= 0 ? -1.0 * Math.sin(Math.PI * sw) : 0; }
      else { const k = sw >= 0 ? Math.sin(Math.PI * Math.min(1, sw * 1.2)) : 0; a = sw >= 0 ? -1.35 * k : -0.05 - 0.4 * spg; ta = -2.4 * k; }
      const rp = L.r[3], hz = L.z * 0.72, l1 = L.l[0], l2 = L.l[1], l3 = L.l[2];
      let hx = px, hy2 = py + rp, tx = hx + Math.cos(ta) * 0.075, ty = hy2 + Math.sin(ta) * 0.075;
      let kx2 = hx - Math.sin(a) * l3, ky2 = hy2 + Math.cos(a) * l3;
      let dx = kx2 - jx, dy = ky2 - jy, dd = Math.hypot(dx, dy);
      const reach = l1 + l2 - 0.004;
      if (dd > reach) {
        const nx = jx + dx / dd * reach, ny = jy + dy / dd * reach, ox = nx - kx2, oy = ny - ky2;
        kx2 = nx; ky2 = ny; hx += ox; hy2 += oy; tx += ox; ty += oy; dx = kx2 - jx; dy = ky2 - jy; dd = reach;
      }
      dd = Math.max(dd, Math.abs(l1 - l2) + 0.02);
      const A = Math.acos(HB.clamp((l1 * l1 + dd * dd - l2 * l2) / (2 * l1 * dd), -1, 1)) * (L.hind ? 1 : -1), base = Math.atan2(dy, dx);
      const kx = jx + Math.cos(base + A) * l1, ky = jy + Math.sin(base + A) * l1, o = i * 5;
      Lv[o].set(jx, jy, L.z); Lv[o + 1].set(kx, ky, L.z * 0.94); Lv[o + 2].set(kx2, ky2, L.z * 0.8); Lv[o + 3].set(hx, hy2, hz); Lv[o + 4].set(tx, ty, hz);
      const cx = (jx + hx) / 2, cy = (jy + hy2) / 2;
      let br = 0;
      for (let k = 0; k < 5; k++) br = Math.max(br, Math.hypot(Lv[o + k].x - cx, Lv[o + k].y - cy));
      FU.uLb.value[i].set(cx, cy, L.z * 0.85, br + 0.15);
    });
    // the tail: a chain of damped springs toward a rest curve (down and curled when idle, streaming at a run),
    // swaying side to side; the chain lags and overshoots as the body moves
    const a0 = (1 - runW) * (-0.62 + 0.25 * F.att) + runW * (0.1 + 0.1 * gg) - 0.5 * sitF;
    const curl = (1 - runW) * 0.05 - runW * 0.01 + 0.06 * sitF;
    const N = F.tail;
    N[0].p.set(Hc[0] - fx * 0.17 + ux * 0.07, Hc[1] - fy * 0.17 + uy * 0.07, 0);
    N[0].o.copy(N[0].p);
    const nS = R || first ? 1 : Math.max(1, Math.ceil(dt * 120)), h = dt / nS, damp = Math.exp(-3.5 * h);
    for (let s = 0; s < nS; s++) {
      for (let i = 1; i < 10; i++) {
        const al = a0 + curl * i + runW * (0.06 + 0.1 * gg) * Math.sin(TAU * ph - i * 0.55) + (R ? 0 : (1 - runW) * 0.05 * Math.sin(t * 0.9 - i * 0.3));
        const ps = R ? 0 : (1 - runW) * (0.22 + 0.25 * F.att) * Math.sin(t * (1.1 + 2.2 * F.att) - i * 0.35) + runW * 0.05 * Math.sin(TAU * ph - i * 0.5);
        const ca = Math.cos(al), sa = Math.sin(al), cps = Math.cos(ps), Q = N[i - 1].p;
        const gx = Q.x + (-fx * ca + ux * sa) * cps * TSEG, gyy = Q.y + (-fy * ca + uy * sa) * cps * TSEG, gz = Q.z + Math.sin(ps) * TSEG;
        const P = N[i].p, O = N[i].o;
        if (R || first) { P.set(gx, gyy, gz); O.copy(P); continue; }
        const k = (520 - 40 * i) * h * h, vx2 = (P.x - O.x) * damp, vy2 = (P.y - O.y) * damp, vz2 = (P.z - O.z) * damp;
        O.copy(P);
        P.set(P.x + vx2 + (gx - P.x) * k, P.y + vy2 + (gyy - P.y) * k - 1.2 * h * h, P.z + vz2 + (gz - P.z) * k);
        const ex = P.x - Q.x, ey = P.y - Q.y, ez = P.z - Q.z, el = Math.hypot(ex, ey, ez) || 1;
        P.set(Q.x + ex / el * TSEG, Q.y + ey / el * TSEG, Q.z + ez / el * TSEG);
        const fl = ground(P.x) + TR[i] * 0.85;
        if (P.y < fl) P.y = fl;
      }
    }
    let mx = 0, my = 0, mz = 0;
    N.forEach((n, i) => { FU.uT.value[i].set(n.p.x, n.p.y, n.p.z, TR[i]); mx += n.p.x / 10; my += n.p.y / 10; mz += n.p.z / 10; });
    let tr = 0;
    N.forEach((n, i) => { tr = Math.max(tr, Math.hypot(n.p.x - mx, n.p.y - my, n.p.z - mz) + TR[i]); });
    FU.uTB.value.set(mx, my, mz, tr + 0.02);
    // the box the body is marched in
    const b0 = FU.uB0.value.set(1e9, 1e9, 1e9), b1 = FU.uB1.value.set(-1e9, -1e9, -1e9);
    const grow = (x, y, z, r) => { b0.set(Math.min(b0.x, x - r), Math.min(b0.y, y - r), Math.min(b0.z, z - r)); b1.set(Math.max(b1.x, x + r), Math.max(b1.y, y + r), Math.max(b1.z, z + r)); };
    S.forEach(s => grow(s.x, s.y, s.z, s.w + 0.1));
    Lv.forEach(p => grow(p.x, p.y, p.z, 0.16));
    FU.uT.value.forEach(p => grow(p.x, p.y, p.z, p.w + 0.06));
    const H = FU.uHc.value;
    grow(H.x, H.y, H.z, 0.66);
    foxMesh.position.set((b0.x + b1.x) / 2, (b0.y + b1.y) / 2, (b0.z + b1.z) / 2);
    foxMesh.scale.set(b1.x - b0.x, b1.y - b0.y, b1.z - b0.z);
    // the range: leaving it flashes a tesseract around the fox and through its fur
    let inR = true;
    if (plan && !plan.err) { const tk = tickOf(plan.P, walk ? walk.p : plan.P.price); inR = tk >= plan.lo && tk <= plan.hi; }
    if (F.inR && !inR && !first) { F.flash = 1; puff(F.x + 0.6, ground(F.x + 0.6) + 0.15, EMBER, 6, 1.3); }
    F.inR = inR;
    F.flash = R ? 0 : Math.max(0, F.flash - dt * 0.8);
    // the camera follows, leading by its own lag so a running fox stays in the middle
    const vy = (ground(F.x + 0.4) - ground(F.x - 0.4)) / 0.8 * v;
    const tgx = F.x + 0.3 + v / 3, tgy = ground(F.x) + 0.6 + 0.08 * sitF + vy / 2;
    if (R || first) { F.cx = tgx; F.cy = tgy; } else { spring(F, 'cx', tgx, 6, dt); spring(F, 'cy', tgy, 4, dt); }
    S3.tgt.set(F.cx, F.cy, 0);
    // puffs
    let alive = 0;
    PS.forEach((s, i) => {
      if (s.life <= 0) return;
      s.life -= dt / s.dur;
      if (s.life <= 0) { puffs.setMatrixAt(i, PZ); return; }
      alive++;
      s.vy -= 2.4 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      const sc = s.r * Math.min(1, s.life * 2.2) * (1 + 0.6 * (1 - s.life));
      PM.makeScale(sc, sc, sc).setPosition(s.x, s.y, s.z);
      puffs.setMatrixAt(i, PM);
    });
    puffs.instanceMatrix.needsUpdate = true;
    F.init = true;
    return mv > 0 || alive > 0 || F.hop >= 0 || F.flash > 0 || Math.abs(F.cxV) + Math.abs(F.cyV) > 0.01 || Math.abs(F.gyV) > 0.01;
  }

  /* ---------- framing: the stage above the strip, the overlay sized in pixels ---------- */
  let cellK = '';
  const LP = [];
  function frame() {
    const W = host.clientWidth || 1, H = host.clientHeight || 1;
    const wb = (walkRow ? walkRow.offsetHeight : 40) + 22;
    if (wb !== B.bot) { B.bot = wb; strip.style.bottom = wb + 'px'; }
    const nar = W < 560, ck = nar ? '5,8' : '6,10';
    if (ck !== cellK) { cellK = ck; GLY.setCell(ck.split(',').map(Number)); }
    const y0 = nar ? 56 : 16, y1 = Math.max(y0 + 160, H - wb - strip.offsetHeight - 8), x0 = 8, x1 = W - 8;
    const pw = x1 - x0, ph = y1 - y0, ppu = Math.min(ph / 3.3, pw / (nar ? 3.9 : 4.3));
    const vh = 2 * S3.v.r * Math.tan(cam.fov * Math.PI / 360);
    cam.zoom = ppu * vh / H;
    const cx = x0 + pw * 0.5, cy = y0 + ph * 0.54;
    cam.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);
    const t = performance.now() / 1000;
    if (!HB.reduced) {
      // a slow parallax drift around wherever the camera has been put
      const az = S3.v.az + 0.05 * Math.sin(t * 0.13), el = S3.v.el + 0.025 * Math.sin(t * 0.19 + 1), tg = S3.tgt, rr = S3.v.r;
      cam.position.set(tg.x + rr * Math.cos(el) * Math.sin(az), tg.y + rr * Math.sin(el), tg.z + rr * Math.cos(el) * Math.cos(az));
      cam.lookAt(tg);
    }
    cam.updateMatrixWorld();
    FU.uVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const dc = cam.position.distanceTo(foxMesh.position);
    FU.uTc.value = dc;
    GLY.U.uTint.value.set(dc - 0.2, dc + 0.45);
    const rs = Math.min(1, RES0 * PERF.f * (nar ? 1.3 : 1));
    if (Math.abs(GLY.res() - rs) > 1e-3) GLY.setRes(rs);
    if (!HB.reduced) { FU.uTime.value = t; FU.uW.value = t * 0.21; }
    const fc = F.inR ? LIME : IRIS;
    FU.uFlash.value.set(fc.r, fc.g, fc.b, F.flash * F.flash);
    // the price line: what has been walked, ending at the price head in front of the nose
    const px = 1 / ppu, ax = F.x + NOSE, ay = WL && walk ? lerpA(WL.ys, walk.f) : F.gy;
    LP.length = 0;
    if (WL && walk) {
      LP.push(WL.xs[0] - 30, WL.ys[0]);
      const n = Math.min(WL.xs.length - 1, Math.floor(walk.f));
      for (let i = 0; i <= n; i++) LP.push(WL.xs[i], WL.ys[i]);
      LP.push(ax, ay);
    } else LP.push(F.x - 30, F.gy, ax, F.gy);
    ribbon(LP, 1.2 * px);
    // the range rails
    let yLo = null, yHi = null;
    if (WL) { yLo = WL.yLo; yHi = WL.yHi; }
    else if (plan && !plan.err) { const P = plan.P, tc = tickOf(P, P.price), k = kOfRange(plan.lo, plan.hi); yLo = (plan.lo - tc) * k + F.gy; yHi = (plan.hi - tc) * k + F.gy; }
    railLo.visible = railHi.visible = yLo != null;
    if (yLo != null) {
      setSticks(railLo, [[F.cx - 30, yLo, 0], [F.cx + 30, yLo, 0]], [[0, 1]], 0.7 * px);
      setSticks(railHi, [[F.cx - 30, yHi, 0], [F.cx + 30, yHi, 0]], [[0, 1]], 0.7 * px);
    }
    // the octahedron hovers at the price head, at nose height; the tesseract flashes when the price leaves the range
    const oy = ay + 0.92 + (HB.reduced ? 0 : 0.04 * Math.sin(t * 2.1)), os = 0.11, oa = HB.reduced ? 0.6 : t * 1.3;
    setSticks(octa, OV.map(([x, y, z]) => [ax + 0.05 + (x * Math.cos(oa) + z * Math.sin(oa)) * os, oy + y * os * 1.3, (z * Math.cos(oa) - x * Math.sin(oa)) * os]), OE, 0.8 * px);
    tess.visible = F.flash > 0.01;
    if (tess.visible) {
      const k = F.flash;
      tess.material.opacity = Math.min(1, k * 1.6);
      setTess(F.x + 0.25, ground(F.x) + 0.7, 0, 0.62 + 0.3 * (1 - k), t, 0.9 * px);
    }
    drawBars();
  }

  /* ---------- the loop ---------- */
  let hot = 0, idleAcc = 0;
  // a slow GPU gets a coarser scene target: if busy frames keep running long, the target scale steps down
  const PERF = { n: 0, slow: 0, last: 0, f: 1 };
  function pace(dt, now) {
    if (dt > 0.1 || now - PERF.last < 400) return;
    PERF.n++;
    if (dt > 0.026) PERF.slow++;
    if (PERF.n >= 45) {
      if (PERF.slow > 30 && PERF.f > 0.55) { PERF.f *= 0.82; PERF.last = now; }
      PERF.n = PERF.slow = 0;
    }
  }
  function tick(dt, now) {
    let busy = false;
    if (!document.hidden) pace(dt, now);
    dt = Math.min(dt, 0.05);
    const k = Math.min(1, dt * 7);
    if (Math.abs(frg.c - fr.c) > 0.01 || Math.abs(frg.span / fr.span - 1) > 0.001) {
      fr.c += (frg.c - fr.c) * k;
      fr.span += (frg.span - fr.span) * k;
      busy = true;
    } else fr = { ...frg };
    if (walk && !walk.done) {
      const f = HB.clamp((now - walk.t0) / walk.dur * (TRN - 1), 0, TRN - 1);
      const i = Math.floor(f), j = Math.min(TRN - 1, i + 1);
      walk.p = walk.path[i] * (walk.path[j] / walk.path[i]) ** (f - i);
      walk.f = f;
      // a bin that the price walks all the way through has converted: lime when it is all base token now, iris when all quote
      plan.live.forEach((b, n) => {
        const s = walk.p <= b.pl ? 0 : walk.p >= b.pu ? 1 : 2;
        if (s !== walk.st[n]) {
          if (s === 0) convert(LIME, now); else if (s === 1) convert(IRIS, now);
          if (s !== 2) b._fl = now;
          walk.st[n] = s;
        }
      });
      walkStatus();
      if (f >= TRN - 1) { walk.done = true; $('#walk').textContent = 'Back to now'; }
      busy = true;
    }
    if (sim(dt, now / 1000)) busy = true;
    if (hot > 0) { hot -= dt; busy = true; }
    if (!HB.reduced) { idleAcc += dt; if (idleAcc > 1 / 24) { idleAcc = 0; busy = true; } }
    return busy;
  }

  /* ---------- walk ---------- */
  const IDLE_TXT = 'Drag the pale handles on the bins to move the range. Drag the stage to circle the fox.';
  $('#walkst').textContent = IDLE_TXT;
  const VIEWS = { front: ['Side', 0.12, 0.08], iso: ['Three-quarter', 0.6, 0.22], top: ['Top', 0.25, 1.05] };
  const vgrp = host.querySelector('.views');
  if (vgrp) vgrp.setAttribute('aria-label', 'Camera angle');
  /* the replay: the selected pool's last seven days of hourly closes from GeckoTerminal, oldest to newest, ending
     at the live price. Without them the button is off and says why; nothing is made up in their place. */
  const WALK_TXT = 'Replay the last 7 days', wbtn = $('#walk');
  wbtn.textContent = WALK_TXT;
  const hist = {};
  const poolAddr = P => (P && P.live && (P.live.address || P.live.id)) || '';
  async function loadHist(P) {
    if (!P) return;
    const h = hist[P.id];
    if (h && (h.busy || Date.now() - h.t < (h.px ? 600000 : 60000))) return;
    const addr = poolAddr(P);
    if (!addr || !(HB.chain && HB.chain.geckoOhlcv)) { walkUi(); return; }
    const e = hist[P.id] = { t: Date.now(), busy: true, ts: null, px: null, err: '' };
    walkUi();
    try {
      const c = ((await HB.chain.geckoOhlcv(addr, 'hour', 1, 168)) || []).filter(r => r[4] > 0 && isFinite(r[4]));
      if (c.length < 12) e.err = 'GeckoTerminal has too little hourly history for this pool';
      else {
        let px = c.map(r => r[4]);
        const last = px[px.length - 1];
        // closes are quote per base as GeckoTerminal orders the pair; turn them round if that is the other way
        if (P.price > 0 && Math.abs(Math.log(1 / last / P.price)) < Math.abs(Math.log(last / P.price))) px = px.map(x => 1 / x);
        e.ts = c.map(r => Math.min(r[0] + 3600, Date.now() / 1000));
        e.px = px;
      }
    } catch (er) { e.err = 'GeckoTerminal did not answer'; }
    e.busy = false;
    walkUi();
  }
  function walkUi() {
    if (walk) return;
    const P = st.pool, h = P && hist[P.id], ok = !!(h && h.px);
    wbtn.disabled = !ok;
    wbtn.textContent = WALK_TXT;
    const why = ok ? '' : !poolAddr(P) ? 'Replay needs a pool that GeckoTerminal indexes' : !h || h.busy ? 'Loading hourly closes from GeckoTerminal' : h.err;
    wbtn.title = why;
    $('#walkst').textContent = ok ? IDLE_TXT : `${why}. ${IDLE_TXT}`;
  }
  ['pools', 'sync', 'prices'].forEach(k => HB.on(k, () => loadHist(st.pool)));
  function walkStatus() {
    const P = walk.P, p = walk.p;
    let d0 = 0, d1 = 0, crossed = 0;
    plan.live.forEach(b => {
      const [q0, q1] = amtsAt(b, P, p);
      d0 += q0 - b.u0; d1 += q1 - b.u1;
      if ((b.side === 0 && p >= b.pu) || (b.side === 1 && p <= b.pl)) crossed++;
    });
    const sg = x => (x >= 0 ? '+' : '−') + HB.amt(Math.abs(x));
    const avg = Math.abs(d0) > 1e-12 ? ` at an average ${HB.px(-d1 / d0)}` : '';
    const t = lerpA(walk.tt, walk.f), day = Math.min(7, Math.floor((t - walk.tt[0]) / 86400) + 1);
    const when = new Date(t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    $('#walkst').textContent = `Day ${day} · ${when} · ${P.t1} ${HB.px(p)} · ${crossed} of ${plan.live.length} bins crossed · ${sg(d0)} ${P.t0}, ${sg(d1)} ${P.t1}${avg} · from GeckoTerminal hourly closes`;
  }
  // the closes and then the live price, laid on the walk's even steps in time (each step is about an hour)
  function replayPath(h, P) {
    const ts = h.ts.slice(), px = h.px.slice(), now = Date.now() / 1000;
    if (now > ts[ts.length - 1] + 60) { ts.push(now); px.push(P.price); }
    const a = ts[0], z = ts[ts.length - 1], path = [], tt = [];
    let j = 0;
    for (let i = 0; i < TRN; i++) {
      const t = a + (z - a) * i / (TRN - 1);
      while (j < ts.length - 2 && ts[j + 1] < t) j++;
      const u = HB.clamp((t - ts[j]) / ((ts[j + 1] - ts[j]) || 1), 0, 1);
      path.push(px[j] * (px[j + 1] / px[j]) ** u);
      tt.push(t);
    }
    return { path, tt };
  }
  function startWalk() {
    if (!plan || plan.err) return;
    if (walk) { stopWalk(); return; }
    const P = plan.P, h = hist[P.id];
    if (!h || !h.px) { walkUi(); return; }
    const { path, tt } = replayPath(h, P), p0 = path[0];
    const st0 = plan.live.map(b => (p0 <= b.pl ? 0 : p0 >= b.pu ? 1 : 2));
    walk = { P, path, tt, p: p0, f: 0, t0: performance.now(), dur: HB.reduced ? 1 : 7000, done: false, st: st0 };
    walkLine();
    if (!HB.reduced) { F.hop = performance.now() / 1000; F.hopH = 0.24; }
    wbtn.textContent = 'Stop';
    S3.view(0.12, 0.08);
    host.classList.add('walking');
    S3.kick();
  }
  function stopWalk() {
    if (WL) { F.gy = ground(F.x); F.gyV = 0; WL = null; }
    walk = null;
    plan && plan.bins && plan.bins.forEach(b => { b._fl = 0; });
    $('#walkst').textContent = IDLE_TXT;
    walkUi();
    host.classList.remove('walking');
    layout();
    S3.kick();
  }

  /* ---------- form ---------- */
  function read() {
    st.pool = HB.pools.find(p => p.id === sel.value) || HB.pools[0];
    st.min = parseFloat($('#pmin').value);
    st.max = parseFloat($('#pmax').value);
    st.bins = +$('#bins').value;
    st.shape = ($('input[name=shape]:checked') || {}).value || 'spot';
    st.a0 = Math.max(0, parseFloat($('#a0').value) || 0);
    st.a1 = Math.max(0, parseFloat($('#a1').value) || 0);
  }
  function poolUi() {
    const P = st.pool;
    $('#pnow').textContent = HB.px(P.price);
    $('#punit').textContent = `${P.t1} per ${P.t0}`;
    $('#poolnote').textContent = `Uniswap v${P.v} · ${P.fee.toFixed(2)}% · tick spacing ${P.sp}`;
    const w = HB.wallet;
    $('#a0l').textContent = P.t0 + (w ? ` · balance ${HB.amt(w.bal[P.t0] || 0)}` : '');
    $('#a1l').textContent = P.t1 + (w ? ` · balance ${HB.amt(w.bal[P.t1] || 0)}` : '');
  }
  function onPool() {
    read();
    const P = st.pool;
    $('#pmin').value = +(P.price * 0.9).toPrecision(6);
    $('#pmax').value = +(P.price * 1.1).toPrecision(6);
    $('#a0').value = +(1500 / P.price).toPrecision(3);
    $('#a1').value = 1500;
    if (walk) stopWalk();
    recompute(true);
    walkUi();
    loadHist(st.pool);
  }
  function recompute(refit) {
    read();
    poolUi();
    if (walk && !dragH) stopWalk();
    const p = build(st);
    $('#shapenote').textContent = notes[st.shape];
    $('#binsv').textContent = st.bins;
    if (p.err) {
      plan = p;
      $('#lsum').textContent = p.err;
      $('#review').disabled = true;
      layout();
      S3.kick();
      HB.plan = p;
      HB.emit('ladder', p);
      return;
    }
    plan = p;
    $('#binsc').textContent = p.n < p.want ? `capped at ${HB.int(p.n)}, one per tick spacing` : `of ${HB.int(p.steps)} possible`;
    if (refit || !dragH) fitFrame(p);
    if (fr.span === 1) fr = { ...frg };
    const parts = [];
    if (p.below) parts.push(`${p.below} below`);
    if (p.strad) parts.push(`${p.strad} straddling`);
    if (p.above) parts.push(`${p.above} above`);
    let extra = '';
    if (p.dropped) extra = ' The bin on the price needs both tokens, so it is left out.';
    else if (p.idle) extra = ` ${p.idle} unfunded ${p.idle > 1 ? 'bins mint' : 'bin mints'} nothing.`;
    $('#lsum').textContent = `${p.live.length} positions · ${parts.join(' · ') || 'nothing funded'} · ≈ ${HB.usd(p.value)} in one signature.${extra}`;
    $('#review').disabled = !p.live.length;
    layout();
    S3.kick();
    HB.plan = p;
    HB.emit('ladder', p);
  }

  sel.addEventListener('change', onPool);
  ['#pmin', '#pmax', '#a0', '#a1'].forEach(s => $(s).addEventListener('input', () => recompute(false)));
  ['#pmin', '#pmax'].forEach(s => $(s).addEventListener('change', () => recompute(true)));
  $('#bins').addEventListener('input', () => recompute(false));
  $$('input[name=shape]').forEach(r => r.addEventListener('change', () => recompute(false)));
  $$('[data-pre]').forEach(b => b.addEventListener('click', () => {
    const P = st.pool, v = b.dataset.pre;
    const r = v === 'below' ? [0.8, 0.995] : v === 'above' ? [1.005, 1.2] : [1 - v / 100, 1 + v / 100];
    $('#pmin').value = +(P.price * r[0]).toPrecision(6);
    $('#pmax').value = +(P.price * r[1]).toPrecision(6);
    recompute(true);
  }));
  $$('[data-v]').forEach(b => {
    const v = VIEWS[b.dataset.v];
    if (!v) return;
    b.textContent = v[0];
    b.addEventListener('click', () => S3.view(v[1], v[2]));
  });
  $('#walk').addEventListener('click', startWalk);

  /* tabs */
  $$('.tabs [data-tab]').forEach(b => b.addEventListener('click', () => {
    $$('.tabs [data-tab]').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
    $('#tp-build').hidden = b.dataset.tab !== 'build';
    $('#tp-pos').hidden = b.dataset.tab !== 'pos';
    if (b.dataset.tab === 'build') S3.kick();
  }));

  /* ---------- review and mint ---------- */
  const dlg = $('#dlg-review');
  $('#review').addEventListener('click', () => {
    if (!plan || plan.err) return;
    const p = plan, P = p.P;
    const call = P.v === 4 ? 'PositionManager.modifyLiquidities' : 'NonfungiblePositionManager.multicall';
    $('#rv-sum').innerHTML = [
      ['Market', `${esc(P.t0)} / ${esc(P.t1)} · v${P.v} · ${P.fee.toFixed(2)}%`],
      ['Range', `${HB.px(priceOf(P, p.lo))} – ${HB.px(priceOf(P, p.hi))} · ticks ${HB.int(p.lo)} → ${HB.int(p.hi)}`],
      ['Shape', `${{ spot: 'Spot', curve: 'Curve', bidask: 'Bid-Ask' }[st.shape]} · ${p.live.length} positions`],
      ['Deposits', `${HB.amt(p.used0)} ${esc(P.t0)} + ${HB.amt(p.used1)} ${esc(P.t1)}`],
      ['Returned', `${HB.amt(p.ref0)} ${esc(P.t0)} + ${HB.amt(p.ref1)} ${esc(P.t1)}`],
      ['Call', `${call}, one transaction`],
    ].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
    $('#rv-bins').innerHTML = p.live.map(b => `<tr><td>${b.i + 1}</td><td>${HB.int(b.tl)} → ${HB.int(b.tu)}</td><td>${HB.px(b.pl)} – ${HB.px(b.pu)}</td><td>${HB.amt(b.u0)}</td><td>${HB.amt(b.u1)}</td></tr>`).join('');
    $('#rv-t0').textContent = P.t0;
    $('#rv-t1').textContent = P.t1;
    $('#rv-sign').textContent = HB.wallet ? 'Sign and mint' : 'Connect to sign';
    dlg.showModal();
  });
  $('#rv-sign').addEventListener('click', e => {
    e.preventDefault();
    if (!HB.wallet) { dlg.close(); HB.need(); return; }
    const p = plan, P = p.P;
    if (!P.live) { HB.toast('This market has no pool on Robinhood Chain to mint into.'); return; }
    const btn = $('#rv-sign'); btn.disabled = true;
    HB.chain.mintLadder(p, st).then(ok => { if (ok) dlg.close(); }).catch(x => HB.chain.fail('Mint', x)).finally(() => { btn.disabled = false; });
  });

  /* ---------- positions tab ---------- */
  function positions() {
    const w = HB.wallet, box = $('#poslist');
    $('#poscnt').textContent = w ? w.pos.length : 0;
    if (!w || !w.pos.length) {
      box.innerHTML = `<div class="empty"><p>${w ? 'No ladders yet. Build one and sign it; each bin lands in your wallet as its own position.' : 'Connect a wallet to mint ladders and pledge them to a hood.'}</p></div>`;
      return;
    }
    const mine = HB.hoods.filter(h => h.owner === w.addr);
    box.innerHTML = w.pos.map((p, i) => {
      const h = p.hood && HB.hood(p.hood);
      const act = h ? `<span class="pl"><span class="sw" style="--c:${h.color}"></span>Pledged to ${esc(h.name)}</span>`
        : mine.length ? `<select data-ps="${i}" aria-label="Hood">${mine.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select><button class="btn sm" data-pg="${i}">Pledge</button>`
          : `<button class="btn sm" data-fh="1">Found a hood to pledge</button>`;
      return `<article class="pos"><div><b>${esc(p.pair)}</b> <span class="mute">${p.n} bins · ${{ spot: 'Spot', curve: 'Curve', bidask: 'Bid-Ask' }[p.shape]}</span><p>${HB.px(p.min)} – ${HB.px(p.max)} · ${HB.usd(p.value)} · <span class="mono">tx ${HB.short(p.tx)}</span></p></div><div class="pa">${act}</div></article>`;
    }).join('');
  }
  $('#poslist').addEventListener('click', e => {
    const g = e.target.closest('[data-pg]'), f = e.target.closest('[data-fh]');
    if (f) { $('#found').click(); return; }
    if (!g) return;
    const i = +g.dataset.pg, id = $(`[data-ps="${i}"]`).value;
    HB.pledge(HB.wallet.pos[i], id);
  });
  HB.on('positions', positions);
  HB.on('wallet', () => { positions(); poolUi(); });
  HB.on('hoods', positions);

  HB.setPool = id => {
    sel.value = id;
    onPool();
    $('#tab-build').click();
    $('#ladder').scrollIntoView({ behavior: HB.reduced ? 'auto' : 'smooth', block: 'start' });
  };
  HB.on('sync', () => recompute(true));
  HB.on('pools', () => { fillPools(); poolUi(); });
  HB.on('prices', () => { if (!walk && !dragH) recompute(false); });

  onPool();
  positions();
});
