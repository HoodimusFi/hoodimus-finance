/* The Borough: a hex city where ground is a hood's share of chain liquidity, scrubbable over 30 days */
HB.init.push(() => {
  const T = THREE, { $, esc } = HB;
  const host = $('#bstage'), tip = $('#btip');
  const RAD = 13, SZ = 0.62, BG = 0x0f1012;
  const cells = [];
  const R = HB.rng(29);
  for (let q = -RAD; q <= RAD; q++) for (let r = -RAD; r <= RAD; r++) {
    if (Math.abs(q + r) > RAD) continue;
    cells.push({ x: Math.sqrt(3) * (q + r / 2) * SZ, z: 1.5 * r * SZ, n: R() });
  }
  const N = cells.length;
  let day = HB.DAYS - 1, hov = null, playing = null;

  // neighbours by side: side k of a cell faces the cell one apothem pair away at angle (k + 0.5) * 60°
  const kOf = (x, z) => Math.round(x * 40) + ',' + Math.round(z * 40);
  const at = new Map(cells.map((cl, j) => [kOf(cl.x, cl.z), j]));
  const nbr = cells.map(cl => [0, 1, 2, 3, 4, 5].map(k => {
    const a = (k + 0.5) * Math.PI / 3, j = at.get(kOf(cl.x + Math.sin(a) * Math.sqrt(3) * SZ, cl.z + Math.cos(a) * Math.sqrt(3) * SZ));
    return j == null ? -1 : j;
  }));

  const S3 = HB.stage(host, {
    az: 0.55, el: 0.84, r: 42, target: [0, 0.4, 0], fov: 34, fitW: 24, fitD: 4, spin: 0.05, bg: BG, fog: [34, 74],
    lim: { el0: 0.22, el1: 1.42, r0: 16, r1: 64 },
    hover, leave: () => { tip.hidden = true; setHov(null); }, click, tick, frame,
  });
  const scene = S3.scene;
  HB.glyph(S3, { cell: [9, 14], near: 2, far: 160, tint: [40, 84], raw: 0.16, field: 0.045, bg: BG, farInk: 0x4a4d70, edge: 0.6, gain: 1.2 });
  const uT = { value: 0 };

  // the terrain: hex towers set as strata of type; walls facing another hood are inked, roofs carry a border
  const geo = new T.CylinderGeometry(SZ, SZ, 1, 6);
  geo.translate(0, 0.5, 0);
  const aState = new T.InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const aColor = new T.InstancedBufferAttribute(new Float32Array(N * 3), 3);
  aState.setUsage(T.DynamicDrawUsage);
  aColor.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('aState', aState);
  geo.setAttribute('aColor', aColor);
  const mesh = new T.InstancedMesh(geo, HB.gfx.mat({
    inst: true, uniforms: { uTime: uT, uSz: { value: SZ } }, head: 'uniform float uSz;',
    body: `
    vec3 n = normalize(vN);
    float mask = vS.x, flag = vS.y, nz = vS.z;
    float sel = mod(flag, 2.0), hov = mod(floor(flag / 2.0), 2.0), fr = mod(floor(flag / 4.0), 2.0);
    vec3 col = vC;
    float l = shade(n);
    float top = step(0.5, n.y);
    float ang = atan(vL.x, vL.z);
    float side = mod(floor(ang / 1.0471976) + 6.0, 6.0);
    float bit = mod(floor(mask / pow(2.0, side) + 0.001), 2.0);
    float sa = (side + 0.5) * 1.0471976;
    float e = dot(vec2(vL.x, vL.z), vec2(sin(sa), cos(sa))) / (uSz * 0.8660254);
    if (top < 0.5) {
      l *= 0.68 + 0.32 * step(0.22, fract(vW.y * 3.1 + nz * 0.7));
      l *= mix(0.45, 1.0, smoothstep(0.0, 0.9, vW.y));
      l *= 1.0 - 0.72 * bit;
    } else {
      l *= 1.12 + 0.16 * step(0.62, hash12(floor(vec2(vL.x, vL.z) * 5.0) + nz * 17.0));
      float ink = bit * smoothstep(0.74, 0.88, e);
      col = mix(col, vec3(0.03), ink);
      l = mix(l, 0.25, ink);
    }
    if (fr > 0.5) { col = vec3(0.5, 0.52, 0.62); l *= 0.3; }
    if (sel > 0.5) l *= 1.0 + 0.38 * (0.5 + 0.5 * sin(uTime * 2.3 - vW.y * 1.5));
    if (hov > 0.5) l *= 1.16;
    gl_FragColor = vec4(col * l, 1.0);`,
  }), N);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const ground = new T.Mesh(new T.CircleGeometry(RAD * SZ * 2.7, 120), HB.gfx.mat({
    uniforms: { uTime: uT, uR: { value: RAD * SZ } }, head: 'uniform float uR;',
    body: `
    float r = length(vW.xz) / uR, a = atan(vW.z, vW.x);
    float ring = 0.0;
    ring += 1.0 - smoothstep(0.004, 0.016, abs(r - 1.95));
    ring += 0.7 * (1.0 - smoothstep(0.004, 0.014, abs(r - 2.25)));
    ring += 0.45 * (1.0 - smoothstep(0.004, 0.012, abs(r - 2.6)));
    float spoke = (1.0 - smoothstep(0.0, 0.012, abs(fract(a / 6.2831853 * 36.0 + 0.5) - 0.5) / 36.0 * 6.2831853 * r)) * step(1.95, r) * step(r, 2.6);
    float l = 0.045 + 0.07 * ring + 0.035 * spoke;
    l *= smoothstep(2.7, 2.2, r);
    gl_FragColor = vec4(vec3(0.6, 0.62, 0.8) * l, 1.0);`,
  }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.01;
  scene.add(ground);

  const owner = new Int16Array(N), rankIn = new Float32Array(N);
  const h = new Float32Array(N), th = new Float32Array(N), c = new Float32Array(N * 3), tc = new Float32Array(N * 3);
  const dummy = new T.Object3D(), col = new T.Color(), free = new T.Color(0x3a3b44), bgc = new T.Color(0x16171b), white = new T.Color(0xffffff);
  const orders = new Map();
  const seedOf = i => {
    const a = i * 2.39996 + 0.6, rr = RAD * SZ * 1.5 * 0.74 * Math.sqrt((i + 0.6) / 14);
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    let best = 0, bd = 1e9;
    cells.forEach((cl, j) => { const d = (cl.x - x) ** 2 + (cl.z - z) ** 2; if (d < bd) { bd = d; best = j; } });
    return best;
  };
  const order = (hd, i) => {
    if (!orders.has(hd.id)) {
      const s = cells[seedOf(i)], rr = HB.rng(i * 97 + 5);
      const jit = cells.map(() => 0.75 + rr() * 0.5);
      const idx = cells.map((_, j) => j);
      idx.sort((a, b) => Math.hypot(cells[a].x - s.x, cells[a].z - s.z) * jit[a] - Math.hypot(cells[b].x - s.x, cells[b].z - s.z) * jit[b]);
      orders.set(hd.id, { idx, seed: seedOf(i) });
    }
    return orders.get(hd.id);
  };
  const quota = [];
  let freeShare = 0, breathing = false;

  function assign() {
    const hs = HB.hoods, tv = HB.tvl[day];
    owner.fill(-1);
    // No pledged value yet (a new hood, an empty day) means no land, not NaN: NaN never satisfies got >= q and would spin forever.
    const q = hs.map(hd => (tv > 0 && hd.hist[day] > 0) ? Math.min(N, Math.round(N * hd.hist[day] / tv)) : 0);
    const ptr = hs.map(() => 0), got = hs.map(() => 0);
    const maxQ = Math.max(1, ...q);
    let more = true;
    while (more) {
      more = false;
      hs.forEach((hd, i) => {
        if (got[i] >= q[i]) return;
        more = true;
        const L = order(hd, i).idx;
        let picks = Math.max(1, Math.round(3 * q[i] / maxQ));
        while (picks-- > 0 && got[i] < q[i]) {
          while (ptr[i] < N && owner[L[ptr[i]]] !== -1) ptr[i]++;
          if (ptr[i] >= N) { got[i] = q[i]; break; }
          const j = L[ptr[i]++];
          owner[j] = i;
          rankIn[j] = got[i]++;
        }
      });
    }
    hs.forEach((hd, i) => { quota[i] = got[i]; });
    freeShare = 1 - got.reduce((a, b) => a + b, 0) / N;
    targets();
  }
  function targets() {
    const hs = HB.hoods;
    for (let j = 0; j < N; j++) {
      const i = owner[j], cl = cells[j];
      if (i < 0) {
        th[j] = 0.14 + cl.n * 0.14;
        col.copy(free);
      } else {
        const hd = hs[i], f = rankIn[j] / Math.max(1, quota[i]);
        const top = 0.6 + 5.4 * Math.sqrt(hd.hist[day] / 1e7);
        th[j] = 0.3 + top * (1 - f) ** 1.7 * (0.72 + 0.56 * cl.n);
        col.set(hd.color).lerp(bgc, f * 0.42);
        if (hd.id === HB.sel || (hov && hov === hd.id)) col.lerp(white, hd.id === HB.sel ? 0.22 : 0.14);
      }
      tc[j * 3] = col.r; tc[j * 3 + 1] = col.g; tc[j * 3 + 2] = col.b;
    }
    const si = HB.hoods.findIndex(hd => hd.id === HB.sel);
    breathing = si >= 0 && quota[si] > 0;
    for (let j = 0; j < N; j++) {
      const i = owner[j];
      let m = 0;
      if (i >= 0) for (let k = 0; k < 6; k++) { const o = nbr[j][k]; if (o < 0 || owner[o] !== i) m += 1 << k; }
      const hd = i >= 0 ? hs[i] : null;
      const fl = (hd && hd.id === HB.sel ? 1 : 0) + (hd && hov === hd.id ? 2 : 0) + (i < 0 ? 4 : 0);
      aState.setXYZW(j, m, fl, cells[j].n, 0);
    }
    aState.needsUpdate = true;
    labels();
    readout();
    S3.kick();
  }

  let init = false;
  function tick(dt, now) {
    if (!HB.reduced) uT.value = now / 1000;
    const k = Math.min(1, dt * (playing ? 9 : 5));
    let busy = false;
    for (let j = 0; j < N; j++) {
      let ch = !init;
      const d = th[j] - h[j];
      if (Math.abs(d) > 0.003) { h[j] += d * k; ch = true; }
      for (let a = 0; a < 3; a++) {
        const dc = tc[j * 3 + a] - c[j * 3 + a];
        if (Math.abs(dc) > 0.002) { c[j * 3 + a] += dc * k; ch = true; }
      }
      if (!ch) continue;
      busy = true;
      dummy.position.set(cells[j].x, 0, cells[j].z);
      dummy.scale.set(1, Math.max(0.01, h[j]), 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(j, dummy.matrix);
      aColor.setXYZ(j, c[j * 3], c[j * 3 + 1], c[j * 3 + 2]);
    }
    init = true;
    if (busy) {
      mesh.instanceMatrix.needsUpdate = true;
      aColor.needsUpdate = true;
    }
    return busy || (breathing && !HB.reduced);
  }

  /* labels in place, one per hood with ground */
  const lab = new Map();
  function labels() {
    HB.hoods.forEach((hd, i) => {
      if (!lab.has(hd.id)) {
        const d = document.createElement('button');
        d.className = 'blbl';
        d.type = 'button';
        d.addEventListener('click', () => { HB.sel = hd.id; HB.emit('select', hd.id); });
        host.appendChild(d);
        lab.set(hd.id, d);
      }
      const d = lab.get(hd.id), share = HB.ground(HB.hoods[i], day);
      d.innerHTML = `${HB.avatar(hd.name, { kind: 'hood', color: hd.color, size: 20 })}<b>${esc(hd.name)}</b> <span>${HB.n(share * 100, 1)}%</span>`;
      d.hidden = quota[i] < 1;
      d.classList.toggle('on', hd.id === HB.sel);
      d.classList.toggle('sm', share < 0.03);
      d.setAttribute('aria-label', `${hd.name}, ${HB.n(share * 100, 1)} percent of the ground`);
    });
  }
  const v3 = new T.Vector3();
  function frame() {
    HB.hoods.forEach((hd, i) => {
      const d = lab.get(hd.id);
      if (!d || quota[i] < 1) return;
      const sj = order(hd, i).seed, s = cells[sj];
      let top = 0;
      const L = order(hd, i).idx;
      for (let k = 0; k < 4; k++) if (owner[L[k]] === i) top = Math.max(top, h[L[k]]);
      v3.set(s.x, Math.max(top, h[sj]) + 0.5, s.z);
      const p = S3.proj(v3);
      d.style.transform = `translate(${p.x}px,${p.y}px) translate(-50%,-100%)`;
      d.style.zIndex = hd.id === HB.sel ? 999 : 3 + Math.round(p.y / 4);
      d.style.visibility = p.ok ? '' : 'hidden';
    });
  }

  function readout() {
    const back = HB.DAYS - 1 - day;
    $('#bdate').textContent = back === 0 ? `Today, ${HB.day(0)}` : `${HB.day(back)} · ${back} ${back === 1 ? 'day' : 'days'} ago`;
    const held = HB.hoods.filter((_, i) => quota[i] > 0).length;
    const hoodsN = `${held} ${held === 1 ? 'hood holds' : 'hoods hold'}`;
    $('#bfree').textContent = held ? `${hoodsN} ${HB.n((1 - freeShare) * 100, 0)}% · ${HB.n(freeShare * 100, 0)}% free ground · chain liquidity ${HB.usd(HB.tvl[day])}` : 'All ground is free: no hood has pledged a position yet.';
    if (day === HB.DAYS - 1) $('#pillt').textContent = held ? `${hoodsN} ${HB.n((1 - freeShare) * 100, 0)}% of the ground` : HB.hoods.length ? `${HB.hoods.length} ${HB.hoods.length === 1 ? 'hood' : 'hoods'}, all ground still free` : 'All ground is free. Found the first hood';
  }

  function pick(e) {
    const hit = S3.ray(e).intersectObject(mesh, false)[0];
    return hit && hit.instanceId != null ? hit.instanceId : -1;
  }
  function setHov(id) {
    if (hov === id) return;
    hov = id;
    targets();
  }
  function hover(e) {
    const j = pick(e);
    if (j < 0) { tip.hidden = true; setHov(null); host.style.cursor = ''; return; }
    const i = owner[j];
    if (i < 0) {
      tip.innerHTML = '<b>Free ground</b><span>Liquidity on chain that no hood has pledged.</span>';
      setHov(null);
      host.style.cursor = '';
    } else {
      const hd = HB.hoods[i];
      tip.innerHTML = `<b>${HB.avatar(hd.name, { kind: 'hood', color: hd.color, size: 22 })}${esc(hd.name)}</b><span>${day === HB.DAYS - 1 ? 'Today' : HB.day(HB.DAYS - 1 - day)}</span>
        <dl><dt>Pledged</dt><dd>${HB.usd(hd.hist[day])}</dd><dt>Ground</dt><dd>${HB.n(HB.ground(hd, day) * 100, 1)}% · ${quota[i]} hexes</dd><dt>Seats</dt><dd>${hd.members} of 64</dd></dl>`;
      setHov(hd.id);
      host.style.cursor = 'pointer';
    }
    const r = host.getBoundingClientRect();
    tip.style.left = Math.min(e.clientX - r.left, r.width - 230) + 'px';
    tip.style.top = Math.min(e.clientY - r.top, r.height - 140) + 'px';
    tip.hidden = false;
  }
  function click(e) {
    const j = pick(e);
    if (j >= 0 && owner[j] >= 0) { HB.sel = HB.hoods[owner[j]].id; HB.emit('select', HB.sel); }
  }

  /* time */
  const dayIn = $('#bday');
  const setDay = d => {
    d = HB.clamp(Math.round(d), 0, HB.DAYS - 1);
    if (d === day) return;
    day = d;
    dayIn.value = d;
    assign();
  };
  dayIn.addEventListener('input', () => { stop(); setDay(+dayIn.value); });
  const stop = () => {
    if (!playing) return;
    cancelAnimationFrame(playing.raf);
    playing = null;
    $('#bplay').textContent = 'Play 30 days';
  };
  $('#bplay').addEventListener('click', () => {
    if (playing) { stop(); return; }
    const t0 = performance.now(), dur = 7500;
    playing = {};
    $('#bplay').textContent = 'Pause';
    setDay(0);
    const step = now => {
      const f = HB.clamp((now - t0) / dur, 0, 1);
      setDay(f * (HB.DAYS - 1));
      if (f < 1) playing.raf = requestAnimationFrame(step);
      else stop();
    };
    playing.raf = requestAnimationFrame(step);
  });
  host.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => S3.zoom(b.dataset.z === 'in' ? 0.84 : 1.19)));
  $('#bspin').addEventListener('click', e => {
    S3.spin = !S3.spin;
    e.currentTarget.setAttribute('aria-pressed', S3.spin);
    e.currentTarget.textContent = S3.spin ? 'Turning' : 'Still';
  });
  if (HB.reduced) { S3.spin = false; $('#bspin').textContent = 'Still'; $('#bspin').setAttribute('aria-pressed', 'false'); }

  HB.on('hoods', () => { day = HB.DAYS - 1; dayIn.value = day; assign(); });
  HB.on('select', targets);
  HB.on('sync', assign);
  assign();
});
