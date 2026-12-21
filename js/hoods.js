/* Hoods: the board, a hood's key market (with its 3D key staircase), posts, founding and pledging */
HB.init.push(() => {
  const T = THREE, { $, $$, esc } = HB;
  const D = HB.DAYS - 1;
  const cur = () => HB.hood(HB.sel) || HB.hoods[0];
  const nextKey = h => HB.eth(HB.kp(h.supply, 1));
  const live = () => HB.keys && HB.keys.mode === 'live';
  const held = h => h.mine || 0;

  /* ---------- board ---------- */
  function board() {
    const q = $('#hq').value.trim().toLowerCase(), s = $('#hsort').value;
    const ranked = [...HB.hoods].sort((a, b) => b.hist[D] - a.hist[D]);
    const rank = new Map(ranked.map((h, i) => [h.id, i + 1]));
    let L = ranked.filter(h => h.name.toLowerCase().includes(q));
    if (s === 'key') L.sort((a, b) => b.supply - a.supply);
    if (s === 'early') L.sort((a, b) => (HB.early(b) - HB.early(a)) || (b.hist[D] - a.hist[D]));
    $('#htab tbody').innerHTML = L.map(h => `<tr data-id="${h.id}" class="${h.id === HB.sel ? 'on' : ''}" tabindex="0" aria-selected="${h.id === HB.sel}">
      <td class="mono">${rank.get(h.id)}</td>
      <td>${HB.avatar(h.name, { kind: 'hood', color: h.color, size: 24 })}<b>${esc(h.name)}</b>${HB.early(h) ? ' <span class="tag">early</span>' : ''}${HB.wallet && h.owner === HB.wallet.addr ? ' <span class="tag you">yours</span>' : ''}</td>
      <td class="mono">${h.members}/64</td>
      <td class="mono">${HB.usd(h.hist[D])}</td>
      <td class="mono">${HB.n(HB.ground(h) * 100, 1)}%</td>
      <td class="mono">${HB.amt(nextKey(h))}</td></tr>`).join('') || `<tr><td colspan="6" class="mute">${q ? 'No hood by that name.' : HB.chain && HB.chain.head ? 'No hoods on chain yet.' : 'Reading hoods from Robinhood Chain…'}</td></tr>`;
  }
  $('#htab').addEventListener('click', e => { const r = e.target.closest('tr[data-id]'); if (r) select(r.dataset.id); });
  $('#htab').addEventListener('keydown', e => {
    const r = e.target.closest('tr[data-id]');
    if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(r.dataset.id); }
  });
  $('#hq').addEventListener('input', board);
  $('#hsort').addEventListener('change', board);

  function select(id) {
    HB.sel = id;
    HB.emit('select', id);
  }

  /* ---------- the key staircase: one tread per key, climbing the curve (k-1)²/16000 ---------- */
  const host = $('#kstage'), ktip = $('#ktip');
  const KMAX = 180, SWEEP = Math.PI * 1.32, A0 = -Math.PI * 0.18;
  const S3 = HB.stage(host, {
    az: 0.6, el: 0.5, r: 15, target: [0, 1.7, 0], fov: 36, fitW: 12, fitD: 2, spin: 0.16,
    lim: { el0: 0.05, el1: 1.3, r0: 7, r1: 22 },
    hover: e => khover(e), leave: () => { ktip.hidden = true; khov = -1; ktargets(); }, tick: ktick,
  });
  S3.scene.userData.overlay = true;
  HB.glyph(S3, { cell: [6, 10], near: 1, far: 70, tint: [11, 26], raw: 0.16, field: 0.03, farInk: 0x50537a });
  const kU = { uTime: { value: 0 }, uHood: { value: new T.Color(0xc9f26b) } };
  const kgeo = new T.BoxGeometry(1, 1, 1);
  kgeo.translate(0, 0.5, 0);
  const kst = new T.InstancedBufferAttribute(new Float32Array(KMAX * 4), 4);
  kst.setUsage(T.DynamicDrawUsage);
  kgeo.setAttribute('aState', kst);
  kgeo.setAttribute('aColor', new T.InstancedBufferAttribute(new Float32Array(KMAX * 3).fill(1), 3));
  const kmesh = new T.InstancedMesh(kgeo, HB.gfx.mat({
    inst: true, uniforms: kU, head: 'uniform vec3 uHood;',
    body: `
    vec3 n = normalize(vN);
    float st = vS.x, k = vS.y;
    float l = shade(n);
    vec3 col = uHood;
    if (st > 0.5 && st < 1.5) { col = vec3(1.0, 0.78, 0.55); l = 0.85 + 0.4 * (0.5 + 0.5 * sin(uTime * 3.2)); }
    else if (st > 1.5 && st < 2.5) { col = vec3(0.5, 0.52, 0.68); l *= 0.34; }
    else if (st > 2.5 && st < 3.5) { col = vec3(1.0, 0.54, 0.3); l *= 1.12; }
    else if (st > 3.5) { col = vec3(1.0, 0.42, 0.42); l *= 1.08; }
    if (abs(n.y) < 0.5) l *= 0.76 + 0.24 * step(0.32, fract(vW.y * 4.6));
    // the outer face carries this key's bitting: five pins, each cut to its own depth
    if (vL.x > 0.49) {
      float pin = floor((vL.z + 0.5) * 5.0);
      float depth = 0.12 + 0.5 * hash11(pin * 3.1 + k * 7.13);
      l *= 1.0 - 0.55 * step(1.0 - depth, vL.y) * step(0.12, fract((vL.z + 0.5) * 5.0));
    }
    if (n.y > 0.5) l *= 1.28;
    if (vS.w > 0.5) l *= 1.4;
    if (vS.z > 0.5 && n.y > 0.5) col = mix(col, vec3(1.0), 0.35);
    gl_FragColor = vec4(col * l, 1.0);`,
  }), KMAX);
  kmesh.frustumCulled = false;
  S3.scene.add(kmesh);
  const disc = new T.Mesh(new T.CircleGeometry(6.6, 72), HB.gfx.mat({
    uniforms: { uTime: kU.uTime },
    body: `
    float r = length(vW.xz), a = atan(vW.z, vW.x);
    float l = 0.045 + 0.05 * (1.0 - smoothstep(0.03, 0.08, abs(fract(r * 0.75) - 0.5) * 1.33));
    l += 0.03 * (1.0 - smoothstep(0.02, 0.05, abs(fract(a / 6.2831853 * 24.0) - 0.5) / 24.0 * 6.28 * r));
    l *= smoothstep(6.6, 5.4, r);
    gl_FragColor = vec4(vec3(0.62, 0.64, 0.82) * l, 1.0);`,
  }));
  disc.rotation.x = -Math.PI / 2;
  S3.scene.add(disc);
  // the curve itself, traced over the tread tops: solid where keys exist, dotted where they could
  const CN = KMAX + 1;
  const mkLine = m => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(CN * 3), 3)); const l = new T.Line(g, m); l.layers.set(1); l.frustumCulled = false; S3.scene.add(l); return l; };
  const cSolid = mkLine(new T.LineBasicMaterial({ color: 0xff8a4c, transparent: true, opacity: 0.9 }));
  const cGhost = mkLine(new T.LineDashedMaterial({ color: 0x9a9ba1, dashSize: 0.12, gapSize: 0.12, transparent: true, opacity: 0.7 }));
  const kh = new Float32Array(KMAX), kt = new Float32Array(KMAX), kstate = new Float32Array(KMAX);
  const dummy = new T.Object3D();
  let kshow = 26, khov = -1, kinit = false, sup = 1;
  const pathAt = (k, ks) => {
    const t = (k - 1) / Math.max(1, ks - 1), a = A0 + t * SWEEP, rr = 2.0 + t * 3.6;
    return { x: Math.cos(a) * rr, z: Math.sin(a) * rr, a, w: SWEEP * rr / ks * 0.9 };
  };
  function ktargets() {
    if (!cur()) return;
    const h = cur(), q = quote();
    sup = h.supply;
    const ks = HB.clamp(Math.max(h.supply + (q.side === 'buy' ? q.n : 0) + 20, 26), 26, KMAX);
    if (ks !== kshow) { kshow = ks; kinit = false; }
    const pmax = HB.eth(HB.kp(kshow - 1, 1)) || 1;
    kU.uHood.value.set(h.color);
    for (let i = 0; i < KMAX; i++) {
      const k = i + 1;
      let s = k <= h.supply ? 0 : 2;
      if (k === h.supply + 1) s = 1;
      if (q.side === 'buy' && k > h.supply && k <= h.supply + q.n) s = 3;
      if (q.side === 'sell' && q.ok && k > h.supply - q.n && k <= h.supply) s = 4;
      kstate[i] = s;
      kt[i] = k > kshow ? 0 : 0.1 + 4.5 * HB.eth(HB.kp(k - 1, 1)) / pmax;
      kst.setXYZW(i, s, k, k === 1 ? 1 : 0, i === khov ? 1 : 0);
    }
    kst.needsUpdate = true;
    const top = HB.eth(HB.kp(h.supply, 1));
    $('#kcap').textContent = `Key #${h.supply + 1} is next at ${HB.amt(top)} ETH. Each tread is one key; its height is the price.`;
    S3.kick();
  }
  function ktick(dt, now) {
    let busy = false;
    if (!HB.reduced) kU.uTime.value = now / 1000;
    const k = Math.min(1, dt * 6);
    for (let i = 0; i < KMAX; i++) {
      const d = kt[i] - kh[i];
      let ch = !kinit;
      if (Math.abs(d) > 0.002) { kh[i] += d * k; ch = true; } else if (kh[i] !== kt[i]) { kh[i] = kt[i]; ch = true; }
      if (!ch) continue;
      busy = true;
      const p = pathAt(i + 1, kshow), on = i < kshow && kh[i] > 0.005;
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, -p.a, 0);
      dummy.scale.set(on ? 1.05 : 0.0001, Math.max(0.0001, kh[i]), on ? p.w : 0.0001);
      dummy.updateMatrix();
      kmesh.setMatrixAt(i, dummy.matrix);
    }
    if (busy || !kinit) {
      kmesh.instanceMatrix.needsUpdate = true;
      const ps = cSolid.geometry.attributes.position, pg = cGhost.geometry.attributes.position;
      const n = Math.min(kshow, KMAX);
      for (let i = 0; i < n; i++) {
        const p = pathAt(i + 1, kshow), y = kh[i] + 0.03;
        ps.setXYZ(i, p.x, y, p.z);
        pg.setXYZ(i, p.x, y, p.z);
      }
      const ns = Math.max(1, Math.min(sup, n));
      cSolid.geometry.setDrawRange(0, ns);
      cGhost.geometry.setDrawRange(ns - 1, Math.max(0, n - ns + 1));
      ps.needsUpdate = pg.needsUpdate = true;
      cGhost.computeLineDistances();
    }
    kinit = true;
    return busy || (!HB.reduced && vis());
  }
  const vis = () => { const r = host.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  function khover(e) {
    const h = S3.ray(e).intersectObject(kmesh, false)[0];
    const id = h && h.instanceId != null && h.instanceId < kshow ? h.instanceId : -1;
    if (id !== khov) { khov = id; ktargets(); }
    if (id < 0) { ktip.hidden = true; return; }
    const hd = cur(), k = id + 1;
    const p = HB.eth(HB.kp(k - 1, 1));
    const state = k === 1 ? 'Minted free to the founder' : k <= hd.supply ? 'In circulation' : k === hd.supply + 1 ? 'The next key' : 'Not yet bought';
    ktip.innerHTML = `<b>Key #${k}</b><span>${state}</span><dl><dt>Curve price</dt><dd>${HB.amt(p)} ETH</dd><dt>With fees</dt><dd>${HB.amt(p * 1.1)} ETH</dd></dl>`;
    const r = host.getBoundingClientRect();
    ktip.style.left = Math.min(e.clientX - r.left, r.width - 210) + 'px';
    ktip.style.top = Math.min(e.clientY - r.top, r.height - 120) + 'px';
    ktip.hidden = false;
  }

  /* ---------- trade ---------- */
  function quote() {
    const h = cur(), side = $('#ks-sell').checked ? 'sell' : 'buy';
    const n = HB.clamp(Math.floor(+$('#kamt').value || 1), 1, 1000);
    if (side === 'buy') {
      const p = HB.kp(h.supply, n), fee = p * 5n / 100n;
      return { side, n, p, fee, total: p + 2n * fee };
    }
    const ok = h.supply - n >= 1;
    const p = ok ? HB.kp(h.supply - n, n) : 0n, fee = p * 5n / 100n;
    return { side, n, p, fee, total: p - 2n * fee, ok };
  }
  function trade() {
    if (!cur()) return;
    const h = cur(), q = quote(), w = HB.wallet;
    const per = HB.eth(q.fee) / Math.max(1, h.members);
    const rows = [
      ['Curve price', `${HB.amt(HB.eth(q.p))} ETH`],
      ['Protocol, 5%', `${HB.amt(HB.eth(q.fee))} ETH`],
      [`Hood, 5% over ${h.members} ${h.members > 1 ? 'members' : 'member'}`, `${HB.amt(per)} ETH each`],
      [q.side === 'buy' ? 'You pay' : 'You receive', `<b>${HB.amt(HB.eth(q.total))} ETH</b>`],
    ];
    if (q.side === 'sell') rows.push(['Least you accept, 99%', `${HB.amt(HB.eth(q.total) * 0.99)} ETH`]);
    $('#kq').innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
    const btn = $('#ktrade'), why = $('#kwhy');
    let msg = '', dis = false;
    if (!w) { btn.textContent = 'Connect to trade'; why.textContent = ''; btn.disabled = false; return; }
    const mine = held(h);
    if (q.side === 'buy' && w.bal.ETH != null && w.bal.ETH < HB.eth(q.total)) { dis = true; msg = `Your wallet holds ${HB.amt(w.bal.ETH)} ETH.`; } // unread balance: the wallet and the simulation decide
    if (q.side === 'sell') {
      if (!q.ok) { dis = true; msg = 'Supply never reaches zero: the last key cannot be sold.'; }
      else if (mine < q.n) { dis = true; msg = `You hold ${mine} ${mine === 1 ? 'key' : 'keys'} of ${h.name}.`; }
      else if (h.owner === w.addr && mine - q.n < 1) { dis = true; msg = 'As the owner you must keep at least one key.'; }
    }
    btn.textContent = `${q.side === 'buy' ? 'Buy' : 'Sell'} ${q.n} ${q.n === 1 ? 'key' : 'keys'}`;
    btn.disabled = dis;
    why.textContent = msg || (mine ? `You hold ${mine} ${mine === 1 ? 'key' : 'keys'}.` : '');
  }
  $('#ktrade').addEventListener('click', async () => {
    if (!HB.need() || !cur()) return;
    const h = cur(), q = quote(), w = HB.wallet, e = HB.eth(q.total);
    if (live()) {
      const btn = $('#ktrade');
      btn.disabled = true;
      try { await (q.side === 'buy' ? HB.keys.buy(h.id, q.n) : HB.keys.sell(h.id, q.n)); }
      catch (x) { HB.toast(x.message || String(x)); }
      btn.disabled = false;
      await HB.liveHoods();
    }
  });
  const amt = $('#kamt');
  $('#kminus').addEventListener('click', () => { amt.value = Math.max(1, (+amt.value || 1) - 1); refresh(); });
  $('#kplus').addEventListener('click', () => { amt.value = Math.min(1000, (+amt.value || 1) + 1); refresh(); });
  amt.addEventListener('input', refresh);
  $$('input[name=kside]').forEach(r => r.addEventListener('change', refresh));
  function refresh() { trade(); ktargets(); }

  /* ---------- panel ---------- */
  function panel() {
    const h = cur();
    $('#hp').classList.toggle('none', !h);
    $('#hfound').hidden = !!h;
    if (!h) {
      $('#hsw').innerHTML = HB.avatar('empty', { kind: 'hood', size: 46 });
      $('#hname').textContent = 'No hoods yet';
      $('#hown').textContent = 'HoodimusKeys is live and empty. Found the first hood: key #1 and the first seat are yours.';
      $('#hearly').hidden = true;
      $('#hmet').innerHTML = '';
      $('#posts').innerHTML = '<li class="mute">No posts yet.</li>';
      return;
    }
    $('#hsw').innerHTML = HB.avatar(h.name, { kind: 'hood', color: h.color, size: 46 });
    $('#hname').textContent = h.name;
    $('#hown').textContent = `Owner ${HB.short(h.owner)} · founded ${h.founded < 1 ? 'today' : HB.ago(h.founded * 1440)}`;
    $('#hearly').hidden = !HB.early(h);
    const claimable = h.accrued - h.claimed;
    $('#hmet').innerHTML = [
      ['Pledged', HB.usd(h.hist[D])],
      ['Ground', HB.n(HB.ground(h) * 100, 1) + '%'],
      ['Seats', `${h.members} of 64`],
      ['Key supply', HB.int(h.supply)],
      ['Fees accrued', HB.amt(h.accrued) + ' ETH'],
      ['Claimable', HB.amt(claimable) + ' ETH'],
    ].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
    posts();
    refresh();
  }

  /* ---------- posts ---------- */
  function posts() {
    if (!cur()) return;
    const h = cur(), now = Date.now() / 60000;
    $('#posts').innerHTML = h.posts.map(p => `<li><div class="ph"><b class="mono">${HB.short(p.a)}</b><span>${HB.ago(now - p.m)}</span></div><p>${esc(p.t)}</p><span class="mono tx">tx ${HB.short(p.tx)}</span></li>`).join('') || '<li class="mute">No posts yet.</li>';
    const w = HB.wallet, can = w && held(h) > 0;
    const ta = $('#ptext');
    ta.disabled = !can;
    $('#psend').disabled = !can;
    ta.placeholder = !w ? 'Connect a wallet, then hold one key to post' : can ? `Write to ${h.name}. Posts are public and permanent.` : `Hold one ${h.name} key to post here`;
  }
  $('#pform').addEventListener('submit', e => {
    e.preventDefault();
    const h = cur(), t = $('#ptext').value.trim();
    if (!h || !t || !HB.wallet || held(h) < 1) return;
    if (new TextEncoder().encode(t).length > 280) { HB.toast('Posts are capped at 280 bytes.'); return; }
    if (live()) {
      HB.keys.post(h.id, t).then(r => { if (r) { $('#ptext').value = ''; HB.liveHoods(); } }).catch(x => HB.toast(x.message || String(x)));
    }
  });

  /* ---------- founding ---------- */
  const fd = $('#dlg-found');
  $('#hfound').addEventListener('click', () => $('#found').click());
  $('#found').addEventListener('click', () => {
    if (!HB.need()) return;
    $('#fname').value = '';
    $('#ferr').textContent = '';
    fd.showModal();
    $('#fname').focus();
  });
  $('#fgo').addEventListener('click', e => {
    e.preventDefault();
    const name = $('#fname').value.trim().replace(/\s+/g, ' ');
    const err = name.length < 2 || name.length > 32 ? 'Use 2 to 32 characters.' : HB.hoods.some(h => h.name.toLowerCase() === name.toLowerCase()) ? 'A hood already uses that name.' : '';
    if (err) { $('#ferr').textContent = err; return; }
    if (live()) {
      fd.close();
      HB.keys.found(name).then(async r => { if (!r) return; await HB.liveHoods(); const h = HB.hoods.find(x => x.name === name && x.owner.toLowerCase() === (HB.chain.account || '').toLowerCase()); if (h) select(h.id); }).catch(x => HB.toast(x.message || String(x)));
    }
  });

  // Pledging is a HoodimusKeys transaction; the hood's ground updates from the chain afterwards.
  HB.pledge = (pos, id) => HB.keys.pledge(id, pos.v, pos.tokenId).then(() => HB.liveHoods()).catch(x => HB.toast(x.message || String(x)));

  /* ---------- hoods from HoodimusKeys on Robinhood Chain ---------- */
  let liveBusy = false, liveSel = '';
  HB.liveHoods = async () => {
    if (!live() || liveBusy) return;
    liveBusy = true;
    try {
      const acc = HB.chain.account;
      const list = (await HB.keys.list()).filter(x => x.kind === 'hood');
      const prev = Object.fromEntries(HB.hoods.map(h => [h.id, h]));
      const out = [];
      for (const [i, x] of list.entries()) {
        const ps = x.pledgeCount ? await HB.keys.pledges(x.id).catch(() => []) : [];
        // a pledge counts only while its pledger still owns the position, and only for what can be priced
        const usd = ps.reduce((a, p) => a + (p.priced && p.owner && p.member && p.owner.toLowerCase() === p.member.toLowerCase() ? p.usd || 0 : 0), 0);
        const age = HB.chain.l1AgeDays(x.created); // createdBlock is an L1 block number on Arbitrum Orbit
        const o = prev[x.id] || {};
        out.push({ ...o, id: x.id, name: x.name, owner: x.owner, color: HB.palette[i % HB.palette.length], members: x.members, supply: x.supply, peak: x.peak,
          accrued: x.accrued, claimed: x.claimed, founded: age, hist: Array.from({ length: HB.DAYS }, (_, d) => HB.DAYS - 1 - d <= age ? usd : 0),
          posts: o.posts || [], mine: o.mine || 0, live: true, unpriced: ps.filter(p => !p.priced).length });
      }
      HB.hoods.splice(0, HB.hoods.length, ...out);
      for (let d = 0; d < HB.DAYS; d++) HB.tvl[d] = out.reduce((a, h) => a + h.hist[d], 0);
      if (!HB.hood(HB.sel) && out.length) HB.sel = out[0].id;
      liveSel = HB.sel;
      // The list is on screen as soon as it is read: a busy RPC on the extras below must not hide the hoods.
      HB.emit('hoods');
      const h = cur();
      if (h) {
        const [mine, r] = await Promise.allSettled([acc ? HB.keys.keysOf(h.id, acc) : 0, HB.keys.posts(h.id)]);
        if (mine.status === 'fulfilled') h.mine = mine.value;
        if (r.status === 'fulfilled') h.posts = r.value.posts.map(p => ({ a: p.author, t: p.text, m: p.t / 60000, tx: p.tx }));
        else console.warn('hoods: posts read failed, will retry', r.reason);
        HB.emit('hoods');
      }
    } catch (e) { console.warn('hoods: live read failed', e); }
    finally { liveBusy = false; }
  };
  HB.on('keys-mode', m => { if (m === 'live') HB.liveHoods(); });
  HB.on('account', () => HB.liveHoods());
  HB.on('select', () => { if (live() && HB.sel !== liveSel) HB.liveHoods(); });
  if (HB.keys && HB.keys.ready) HB.keys.ready.then(m => { if (m === 'live') HB.liveHoods(); });
  setInterval(() => { if (live() && !document.hidden) HB.liveHoods(); }, 20000);
  HB.on('select', () => { board(); panel(); });
  HB.on('hoods', () => { board(); panel(); });
  HB.on('wallet', () => { board(); panel(); });
  HB.on('sync', () => { board(); panel(); });
  board();
  panel();
});
