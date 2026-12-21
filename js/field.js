/* The background: a field of typewriter glyphs with a tesseract drawn into it.
   The tesseract turns in four planes that involve w; colour follows each point's w coordinate. */
HB.init.push(() => {
  const cv = document.getElementById('field');
  const cx = cv.getContext('2d');
  const hero = document.getElementById('top');
  const CW = 11, CH = 18;
  const BG = '#131417';
  const G = "/\\|-+:;.,'`_~";
  const FONT = '13px "Courier Prime", "Courier New", monospace';
  const R = HB.rng(11);
  let W = 0, H = 0, dpr = 1, cols = 0, rows = 0, base, bctx, bch = [], ba, inten, glyph, wv, marked = [];
  let px = -999, py = -999, need = true, lastShim = 0;
  // relief: a spring height field under the pointer. Glyphs rise, swell, catch a light from the top left, then settle.
  const RAD = 150, RAMP = '.:-=+*x#%@', LX = 0.62, LY = 0.78;
  let hgt = new Float32Array(0), vel = new Float32Array(0), act = new Set();

  const V = [];
  for (let i = 0; i < 16; i++) V.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
  const E = [];
  for (let i = 0; i < 16; i++) for (const b of [1, 2, 4, 8]) if (!(i & b)) E.push([i, i | b]);
  const A = { xw: 0.7, yw: 0.2, zw: 0.35, xy: 0.1, xz: 0.45, yz: 0.32 };
  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
  let vxw = 0, vyw = 0, dragging = null;

  const rot = (p, a, i, j) => {
    const c = Math.cos(a), s = Math.sin(a), x = p[i], y = p[j];
    p[i] = x * c - y * s;
    p[j] = x * s + y * c;
  };
  const proj = v => {
    const p = v.slice();
    rot(p, A.xw, 0, 3); rot(p, A.yw, 1, 3); rot(p, A.zw, 2, 3);
    rot(p, A.xy, 0, 1); rot(p, A.xz + tilt.x, 0, 2); rot(p, A.yz + tilt.y, 1, 2);
    const k = 1 / (3 - p[3] * 0.9);
    const x = p[0] * k, y = p[1] * k, z = p[2] * k;
    const f = 1 / (2.4 - z);
    return [x * f, y * f, z, p[3]];
  };
  const glyphFor = (dx, dy) => {
    let a = Math.atan2(dy / CH, dx / CW);
    if (a < 0) a += Math.PI;
    const e = Math.PI / 8;
    if (a < e || a > 7 * e) return '-';
    if (a > 3 * e && a < 5 * e) return '|';
    return a < 3 * e ? '\\' : '/';
  };

  const paintBase = i => {
    const x = (i % cols) * CW, y = Math.floor(i / cols) * CH;
    bctx.fillStyle = BG;
    bctx.fillRect(x, y, CW, CH);
    bctx.fillStyle = `rgba(228,228,225,${ba[i].toFixed(3)})`;
    bctx.fillText(bch[i], x, y + 2);
  };

  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cols = Math.ceil(W / CW) + 1; rows = Math.ceil(H / CH) + 1;
    const n = cols * rows;
    bch = new Array(n); ba = new Float32Array(n);
    inten = new Float32Array(n); glyph = new Array(n); wv = new Float32Array(n); marked = [];
    hgt = new Float32Array(n); vel = new Float32Array(n); act = new Set();
    base = document.createElement('canvas');
    base.width = cv.width; base.height = cv.height;
    bctx = base.getContext('2d');
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.fillStyle = BG;
    bctx.fillRect(0, 0, W, H);
    bctx.font = FONT;
    bctx.textBaseline = 'top';
    for (let i = 0; i < n; i++) {
      bch[i] = G[Math.floor(R() * G.length)];
      ba[i] = 0.03 + R() * R() * 0.09;
      paintBase(i);
    }
    cx.font = FONT;
    cx.textBaseline = 'top';
    need = true;
  };

  const lime = [201, 242, 107], iris = [142, 146, 255];
  const draw = () => {
    cx.drawImage(base, 0, 0, W, H);
    const sy = window.scrollY;
    const fade = HB.clamp(1 - sy / (H * 1.15), 0, 1);
    if (fade > 0) {
    for (const i of marked) inten[i] = 0;
    marked = [];
    const S = Math.min(W * 0.95, H * 1.25);
    const ox = W / 2, oy = H * 0.44 - sy * 0.3;
    const P = V.map(proj).map(q => [ox + q[0] * S, oy + q[1] * S, q[2], q[3]]);
    const mark = (x, y, I, ch, w) => {
      const c = Math.floor(x / CW), r = Math.floor(y / CH);
      if (c < 0 || r < 0 || c >= cols || r >= rows) return;
      const i = r * cols + c;
      if (inten[i] === 0) marked.push(i);
      if (I > inten[i]) { inten[i] = I; glyph[i] = ch; wv[i] = w; }
    };
    for (const [a, b] of E) {
      const p = P[a], q = P[b], dx = q[0] - p[0], dy = q[1] - p[1];
      const n = Math.ceil(Math.max(Math.abs(dx) / CW, Math.abs(dy) / CH) * 1.4) + 1;
      const ch = glyphFor(dx, dy);
      for (let s = 0; s <= n; s++) {
        const t = s / n;
        const z = p[2] + (q[2] - p[2]) * t;
        mark(p[0] + dx * t, p[1] + dy * t, 0.32 + 0.55 * (z + 0.7) / 1.4, ch, p[3] + (q[3] - p[3]) * t);
      }
    }
    P.forEach(p => mark(p[0], p[1], 1, p[2] > 0 ? '@' : 'o', p[3]));
    for (const i of marked) {
      const x = (i % cols) * CW, y = Math.floor(i / cols) * CH;
      const t = HB.clamp((wv[i] + 1.3) / 2.6, 0, 1);
      const a = HB.clamp(inten[i], 0, 1) * fade * 0.78;
      cx.fillStyle = BG;
      cx.fillRect(x, y, CW, CH);
      cx.fillStyle = `rgba(${Math.round(iris[0] + (lime[0] - iris[0]) * t)},${Math.round(iris[1] + (lime[1] - iris[1]) * t)},${Math.round(iris[2] + (lime[2] - iris[2]) * t)},${a.toFixed(3)})`;
      cx.fillText(glyph[i], x, y + 2);
    }
    }
    drawRelief();
  };

  const relief = dt => {
    const f = Math.min(3, dt * 60);
    if (px > -900) {
      const c0 = Math.max(0, Math.floor((px - RAD) / CW)), c1 = Math.min(cols - 1, Math.floor((px + RAD) / CW));
      const r0 = Math.max(0, Math.floor((py - RAD) / CH)), r1 = Math.min(rows - 1, Math.floor((py + RAD) / CH));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) act.add(r * cols + c);
    }
    const s2 = RAD * RAD * 0.36;
    for (const i of act) {
      let tgt = 0;
      if (px > -900) {
        const dx = (i % cols) * CW + CW / 2 - px, dy = ((i / cols) | 0) * CH + CH / 2 - py, q = (dx * dx + dy * dy) / s2;
        if (q < 6) tgt = Math.exp(-q);
      }
      if (HB.reduced) { hgt[i] = tgt; vel[i] = 0; }
      else {
        vel[i] += ((tgt - hgt[i]) * 0.085 - vel[i] * 0.2) * f;
        hgt[i] += vel[i] * f;
      }
      if (tgt === 0 && Math.abs(hgt[i]) < 0.004 && Math.abs(vel[i]) < 0.004) { hgt[i] = vel[i] = 0; act.delete(i); }
    }
  };

  const drawRelief = () => {
    if (!act.size) return;
    const up = [];
    for (const i of act) {
      const x = (i % cols) * CW, y = ((i / cols) | 0) * CH, h = hgt[i];
      cx.fillStyle = BG;
      cx.fillRect(x, y, CW, CH);
      if (h > 0.03) up.push(i);
      else {
        // the rim and any overshoot below zero read as a shallow trench
        const a = ba[i] * HB.clamp(1 + h * 9, 0.15, 1.4);
        cx.fillStyle = `rgba(228,228,225,${a.toFixed(3)})`;
        cx.fillText(bch[i], x, y + 2);
      }
    }
    up.sort((a, b) => hgt[a] - hgt[b]);
    for (const i of up) {
      const c = i % cols, r = (i / cols) | 0, h = hgt[i];
      const gx = ((c < cols - 1 ? hgt[i + 1] : 0) - (c > 0 ? hgt[i - 1] : 0)) * 0.5;
      const gy = ((r < rows - 1 ? hgt[i + cols] : 0) - (r > 0 ? hgt[i - cols] : 0)) * 0.5;
      const lit = HB.clamp(0.5 + (gx * LX + gy * LY) * 7, 0, 1);
      const sc = 1 + h * 0.95;
      const ox = c * CW + CW / 2 - gx * 95, oy = r * CH + CH / 2 - gy * 95 - h * 9;
      const ch = h > 0.22 ? RAMP[Math.min(RAMP.length - 1, Math.floor((0.35 + lit * 0.65) * h * RAMP.length))] : bch[i];
      // a soft drop shadow down and to the right sells the height
      cx.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * (ox + h * 3 - CW / 2 * sc), dpr * (oy + h * 5 - CH / 2 * sc + 2));
      cx.fillStyle = `rgba(0,0,0,${(0.55 * h).toFixed(3)})`;
      cx.fillText(ch, 0, 0);
      let cr = 228, cg = 228, cb = 225;
      if (lit > 0.58) { const t = Math.min(1, (lit - 0.58) * 2.4) * Math.min(1, h * 1.4); cr += (lime[0] - cr) * t; cg += (lime[1] - cg) * t; cb += (lime[2] - cb) * t; }
      else if (lit < 0.42) { const t = Math.min(1, (0.42 - lit) * 2.4); cr += (iris[0] - cr) * t; cg += (iris[1] - cg) * t; cb += (iris[2] - cb) * t; }
      const a = HB.clamp(ba[i] + h * (0.3 + lit * 0.62), 0, 1);
      cx.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * (ox - CW / 2 * sc), dpr * (oy - CH / 2 * sc + 2));
      cx.fillStyle = `rgba(${cr | 0},${cg | 0},${cb | 0},${a.toFixed(3)})`;
      cx.fillText(ch, 0, 0);
    }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  let last = performance.now(), lastY = -1;
  const loop = now => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const inHero = window.scrollY < H * 1.2;
    if (!HB.reduced) {
      if (now - lastShim > 160) {
        lastShim = now;
        for (let k = 0; k < 26; k++) {
          const i = Math.floor(R() * bch.length);
          bch[i] = G[Math.floor(R() * G.length)];
          paintBase(i);
        }
        need = true;
      }
      if (inHero) {
        if (!dragging) {
          A.xw += (0.21 + vxw) * dt; A.yw += vyw * dt; A.zw += 0.11 * dt; A.xy += 0.04 * dt;
          vxw *= 0.96; vyw *= 0.96;
        }
        tilt.x += (tilt.tx - tilt.x) * 0.06; tilt.y += (tilt.ty - tilt.y) * 0.06;
        need = true;
      }
    } else if (dragging) need = true;
    if (window.scrollY !== lastY) { lastY = window.scrollY; need = true; }
    if (act.size || px > -900) { relief(dt); need = true; }
    if (!need) return;
    need = false;
    draw();
  };

  addEventListener('resize', resize);
  addEventListener('pointermove', e => {
    px = e.clientX; py = e.clientY; need = true;
    tilt.tx = (e.clientX / W - 0.5) * 0.7;
    tilt.ty = (e.clientY / H - 0.5) * 0.5;
    if (dragging) {
      const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
      dragging.x = e.clientX; dragging.y = e.clientY;
      A.xw += dx * 0.009; A.yw += dy * 0.009;
      vxw = dx * 0.25; vyw = dy * 0.25;
    }
  }, { passive: true });
  const away = () => { px = py = -999; need = true; };
  document.documentElement.addEventListener('mouseleave', away);
  addEventListener('blur', away);
  addEventListener('touchstart', e => { const t = e.touches[0]; if (t) { px = t.clientX; py = t.clientY; need = true; } }, { passive: true });
  addEventListener('touchmove', e => { const t = e.touches[0]; if (t) { px = t.clientX; py = t.clientY; need = true; } }, { passive: true });
  addEventListener('touchend', e => { if (!e.touches.length) away(); }, { passive: true });
  addEventListener('touchcancel', away, { passive: true });
  hero.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return;
    const t = e.target;
    if (!(t === hero || t.classList.contains('wrap') || t.classList.contains('hint'))) return;
    dragging = { x: e.clientX, y: e.clientY };
    hero.classList.add('turning');
    e.preventDefault();
  });
  addEventListener('pointerup', () => { dragging = null; hero.classList.remove('turning'); });
  addEventListener('scroll', () => { A.zw += 0.004; }, { passive: true });

  resize();
  if (document.fonts) document.fonts.ready.then(resize);
  requestAnimationFrame(loop);
});
