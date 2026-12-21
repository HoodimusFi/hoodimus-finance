/* hoodimus core: helpers, key-curve maths and a small 3D stage */
window.HB = (() => {
  const ev = {};
  const HB = {
    init: [],
    on: (k, f) => (ev[k] = ev[k] || []).push(f),
    emit: (k, d) => (ev[k] || []).forEach(f => f(d)),
  };

  HB.$ = (s, r = document) => r.querySelector(s);
  HB.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  HB.esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  HB.rng = seed => () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  HB.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  HB.clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  const nfc = {};
  const nf = d => nfc[d] || (nfc[d] = new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  HB.n = (x, d = 2) => nf(d).format(x);
  HB.int = x => nf(0).format(Math.round(x));
  HB.usd = x => {
    const a = Math.abs(x), s = x < 0 ? '−$' : '$';
    if (a >= 1e9) return s + HB.n(a / 1e9, 2) + 'B';
    if (a >= 1e6) return s + HB.n(a / 1e6, 2) + 'M';
    if (a >= 1e4) return s + HB.n(a / 1e3, 1) + 'K';
    return s + HB.n(a, 2);
  };
  HB.px = x => {
    const a = Math.abs(x);
    if (a === 0) return '0';
    if (a >= 1) return HB.n(x, 2);
    if (a >= 0.0001) return HB.n(x, 6).replace(/0+$/, '').replace(/\.$/, '');
    const z = -Math.floor(Math.log10(a)) - 1;
    return (x < 0 ? '−' : '') + a.toFixed(Math.min(20, z + 4)).replace(/0+$/, '');
  };
  HB.amt = x => {
    const a = Math.abs(x);
    if (a === 0) return '0';
    if (a >= 1000) return HB.n(x, 2);
    if (a >= 1) return HB.n(x, 4);
    if (a >= 0.001) return HB.n(x, 6);
    return HB.px(x);
  };
  HB.short = a => a.slice(0, 6) + '…' + a.slice(-4);
  HB.hex = (r, n = 40) => '0x' + Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(r() * 16)]).join('');
  HB.ago = m => m < 1 ? 'now' : m < 60 ? Math.round(m) + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
  HB.day = back => {
    const d = new Date();
    d.setDate(d.getDate() - back);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  let tt;
  HB.toast = msg => {
    const t = HB.$('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(tt);
    tt = setTimeout(() => t.classList.remove('on'), 3600);
  };

  /* ---------- key curve, exact in wei ---------- */
  const WEI = 10n ** 18n;
  const S = k => k <= 0n ? 0n : k * (k + 1n) * (2n * k + 1n) / 6n;
  HB.kp = (s, n) => {
    s = BigInt(s); n = BigInt(n);
    if (n <= 0n || s < 0n) return 0n;
    return (S(s + n - 1n) - S(s - 1n)) * WEI / 16000n;
  };
  HB.eth = w => Number(w) / 1e18;

  /* ---------- sample market data ---------- */
  HB.EQ = ['TSLA', 'NVDA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'COIN', 'PLTR', 'AMD', 'NFLX', 'SPY', 'QQQ'];
  HB.pools = [
    { id: 'eth-usdg', t0: 'ETH', t1: 'USDG', d0: 18, d1: 6, v: 4, fee: 0.01, sp: 1, price: 1492.03, vol: 0.034 },
    { id: 'weth-usdg', t0: 'WETH', t1: 'USDG', d0: 18, d1: 6, v: 4, fee: 0.30, sp: 60, price: 1491.87, vol: 0.034 },
  ];

  HB.palette = ['#c9f26b', '#8e92ff', '#ff8a4c', '#5fd4c4', '#f28bb3', '#e8c872', '#6fb6ff', '#d95dc4', '#ff5a5a', '#c3a3ff', '#b5835a', '#9fb3c8', '#f4f1de', '#e5a3e0', '#a7f0d2', '#f6b38e'];

  const DAYS = 30;
  HB.DAYS = DAYS;
  // Hoods, pledges and history all come from HoodimusKeys on chain (hoods.js fills these).
  HB.hoods = [];
  HB.tvl = new Array(DAYS).fill(0);
  HB.launches = [];
  HB.pledgedNow = h => h.hist[DAYS - 1];
  HB.totalPledged = () => HB.hoods.reduce((a, h) => a + h.hist[DAYS - 1], 0);
  HB.ground = (h, d = DAYS - 1) => HB.tvl[d] > 0 ? h.hist[d] / HB.tvl[d] : 0;
  HB.early = h => h.members < 8 && (h.peak != null ? h.peak : h.supply) < 25;
  HB.hood = id => HB.hoods.find(h => h.id === id);
  HB.sel = null;

  /* ---------- wallet: set by chain.js when a real wallet connects ---------- */
  HB.wallet = null;
  HB.need = () => {
    if (HB.wallet) return true;
    HB.$('#dlg-connect').showModal();
    return false;
  };

  /* ---------- a 3D stage: renderer, camera, orbit with inertia, picking ---------- */
  HB.stage = (host, o) => {
    const T = THREE;
    const cv = document.createElement('canvas');
    host.prepend(cv);
    const gl = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: !o.bg });
    gl.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    if (o.shadow) { gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap; }
    const scene = new T.Scene();
    if (o.bg) { scene.background = new T.Color(o.bg); scene.fog = new T.Fog(o.bg, o.fog[0], o.fog[1]); }
    const cam = new T.PerspectiveCamera(o.fov || 35, 1, 0.1, 400);
    const v = { az: o.az, el: o.el, r: o.r }, g = { az: o.az, el: o.el, r: o.r };
    const tgt = new T.Vector3(...o.target);
    const lim = o.lim || {};
    const rc = new T.Raycaster(), nd = new T.Vector2();
    let vaz = 0, vel = 0, drag = null, idle = 9, vis = false, dirty = 3, W = 1, H = 1, fs = 1, last = performance.now();
    const clamp = () => {
      g.el = HB.clamp(g.el, lim.el0 ?? 0.06, lim.el1 ?? 1.45);
      if (lim.az0 != null) g.az = HB.clamp(g.az, lim.az0, lim.az1);
      g.r = HB.clamp(g.r, lim.r0 ?? 4, lim.r1 ?? 90);
    };
    const api = { gl, scene, cam, rc, host, cv, g, v, tgt, spin: !!o.spin };
    api.kick = () => { dirty = 3; };
    api.view = (az, el, r) => { g.az = az; g.el = el; if (r) g.r = r; clamp(); dirty = 3; };
    api.zoom = f => { g.r *= f; clamp(); dirty = 3; };
    api.ray = e => {
      const b = cv.getBoundingClientRect();
      nd.set((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1);
      rc.setFromCamera(nd, cam);
      return rc;
    };
    api.proj = p => {
      const q = p.clone().project(cam);
      return { x: (q.x + 1) / 2 * W, y: (1 - q.y) / 2 * H, ok: q.z < 1 && q.z > -1 };
    };
    const size = () => {
      W = host.clientWidth || 1; H = host.clientHeight || 1;
      gl.setSize(W, H, false);
      cam.aspect = W / H;
      cam.updateProjectionMatrix();
      if (o.fitW) {
        const hf = 2 * Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect);
        fs = Math.max(1, (o.fitW / 2 / Math.tan(hf / 2) + (o.fitD || 0)) / o.r);
      }
      dirty = 3;
    };
    const ro = new ResizeObserver(size);
    ro.observe(host);
    const io = new IntersectionObserver(es => { vis = es[0].isIntersecting; if (vis) dirty = 3; }, { rootMargin: '120px' });
    io.observe(host);
    cv.style.touchAction = 'pan-y';
    cv.addEventListener('pointerdown', e => {
      idle = 0;
      if (o.down && o.down(e)) { drag = { own: true, x: e.clientX, y: e.clientY, m: 0 }; cv.setPointerCapture(e.pointerId); return; }
      drag = { own: false, x: e.clientX, y: e.clientY, m: 0 };
      cv.setPointerCapture(e.pointerId);
      vaz = vel = 0;
    });
    cv.addEventListener('pointermove', e => {
      if (!drag) { if (o.hover) o.hover(e); return; }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY; drag.m += Math.abs(dx) + Math.abs(dy);
      idle = 0;
      if (drag.own) { if (o.move) o.move(e); dirty = 3; return; }
      vaz = -dx * 0.0065; vel = dy * 0.0045;
      g.az += vaz; g.el += vel; clamp();
      dirty = 3;
    });
    const up = e => {
      if (!drag) return;
      if (drag.own) { if (o.up) o.up(e); }
      else if (drag.m < 6 && o.click) o.click(e);
      drag = null;
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', e => { if (!drag && o.leave) o.leave(e); });
    const loop = now => {
      requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!vis) return;
      if (!drag) {
        if (Math.abs(vaz) > 1e-4 || Math.abs(vel) > 1e-4) {
          g.az += vaz; g.el += vel; vaz *= 0.92; vel *= 0.92; clamp(); dirty = 2;
        }
        idle += dt;
        if (api.spin && o.spin && idle > 2.5 && !HB.reduced) { g.az += o.spin * dt; dirty = 2; }
      }
      let moving = false;
      for (const k of ['az', 'el', 'r']) {
        const d = g[k] - v[k];
        if (Math.abs(d) > 1e-4) { v[k] += d * Math.min(1, dt * 8); moving = true; } else v[k] = g[k];
      }
      const busy = o.tick ? o.tick(dt, now) : false;
      if (!(dirty > 0 || moving || busy)) return;
      dirty = Math.max(0, dirty - 1);
      const rr = v.r * fs;
      cam.position.set(
        tgt.x + rr * Math.cos(v.el) * Math.sin(v.az),
        tgt.y + rr * Math.sin(v.el),
        tgt.z + rr * Math.cos(v.el) * Math.cos(v.az));
      cam.lookAt(tgt);
      cam.updateMatrixWorld();
      if (o.frame) o.frame();
      gl.render(scene, cam);
    };
    requestAnimationFrame(loop);
    return api;
  };

  HB.lights = (scene, o = {}) => {
    const T = THREE;
    scene.add(new T.HemisphereLight(0xe4e6ff, 0x101114, o.hemi ?? 0.62));
    const d = new T.DirectionalLight(0xffffff, o.key ?? 0.9);
    d.position.set(-10, 18, 12);
    scene.add(d);
    const rim = new T.DirectionalLight(0x8e92ff, o.rim ?? 0.35);
    rim.position.set(10, 6, -14);
    scene.add(rim);
    return d;
  };

  /* ---------- snapshot for live reloads ---------- */
  HB.snapshot = () => ({
    v: 1,
    f: HB.$$('main input[id], main select[id], main textarea[id]').map(e => [e.id, /checkbox|radio/.test(e.type) ? e.checked : e.value]),
    w: HB.wallet, hoods: HB.hoods, tvl: HB.tvl, launches: HB.launches, sel: HB.sel,
  });
  HB.restore = d => {
    if (!d || d.v !== 1) return;
    if (Array.isArray(d.hoods) && d.hoods.length) HB.hoods = d.hoods;
    if (Array.isArray(d.tvl)) HB.tvl = d.tvl;
    if (Array.isArray(d.launches)) HB.launches = d.launches;
    if (d.sel) HB.sel = d.sel;
    HB.saved = d.f || [];
  };
  HB.applyFields = () => {
    (HB.saved || []).forEach(([id, val]) => {
      const e = document.getElementById(id);
      if (!e) return;
      if (/checkbox|radio/.test(e.type)) e.checked = !!val; else e.value = val;
    });
  };

  return HB;
})();
