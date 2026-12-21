/* hoodimus.finance: markets and candles, stakes, the hood desk, trader profiles, notes, activity and contract deployment.
   Reads go through HB.chain and HB.keys. A figure that cannot be derived shows an em dash with the reason beside it. */
HB.init.push(() => {
  const { $, $$, esc } = HB;
  const K = HB.keys, C = window.HB_CONFIG || {};
  const lc = a => String(a || '').toLowerCase();
  const STOCK = {};
  (window.HB_STOCKS || []).forEach(s => { STOCK[lc(s.a)] = s; });
  const blockSec = C.blockTime || 0.11;

  /* ---------- small helpers ---------- */
  const na = why => `<span class="pg-na" title="${esc(why)}">—<i>${esc(why)}</i></span>`;
  const ava = (seed, kind, label) => {
    try {
      if (typeof HB.avatar === 'function') {
        const r = HB.avatar(String(seed), { kind, size: 32, label });
        if (typeof r === 'string' && r) return /^data:|^blob:/.test(r) ? `<img class="pg-av" src="${esc(r)}" alt="">` : `<span class="pg-av" aria-hidden="true">${r}</span>`;
        if (r && r.outerHTML) return `<span class="pg-av" aria-hidden="true">${r.outerHTML}</span>`;
      }
    } catch (e) {}
    const g = (String(label || seed).replace(/^0x/i, '').match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase();
    return `<span class="pg-av pg-g" aria-hidden="true">${esc(g)}</span>`;
  };
  const me = () => K.account();
  const tag = (t, c = '') => `<span class="tag ${c}">${esc(t)}</span>`;
  const ethv = x => `${HB.amt(x)} ETH`;
  const ago = t => HB.ago((Date.now() - t) / 60000);
  const pct = x => `<span class="${x >= 0 ? 'up' : 'dn'}">${x >= 0 ? '+' : '−'}${HB.n(Math.abs(x), 2)}%</span>`;
  const later = (() => { const q = new Set(); let on = false; return f => { q.add(f); if (on) return; on = true; requestAnimationFrame(() => { on = false; const fs = [...q]; q.clear(); fs.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } }); }); }; })();
  async function act(btn, fn, ok) {
    if (btn) btn.disabled = true;
    try {
      const r = await fn();
      if (ok && r !== null) HB.toast(typeof ok === 'function' ? ok(r) : ok);
      return r;
    } catch (e) {
      HB.toast(e && e.rule ? e.message : (e && (e.shortMessage || e.reason || e.message)) || 'That did not go through.');
      return null;
    } finally { if (btn) btn.disabled = false; }
  }
  const modeHtml = () => K.mode === 'live'
    ? `<b class="live">Live</b> Read from HoodimusKeys <span class="mono">${esc(HB.short(K.address))}</span> on Robinhood Chain${HB.chain && HB.chain.head ? ` at block <span class="mono">#${HB.int(HB.chain.head)}</span>` : ''}.`
    : `<b>Waiting</b> ${esc(K.reason || 'HoodimusKeys has not answered yet')}. Nothing is shown until it does.`;
  const modes = () => $$('[data-mode]').forEach(e => { e.innerHTML = modeHtml(); e.classList.toggle('on', K.mode === 'live'); });
  let subjCache = [];
  const subjName = id => (subjCache.find(s => s.id === String(id)) || {}).name || (K.name && K.name(id)) || (id ? `#${id}` : '');
  async function subjects() { try { subjCache = await K.list(); } catch (e) { console.warn(e); } return subjCache; }

  /* ================= markets ================= */
  const mk = { rows: [], sel: null, tf: '1m', data: [], src: '', hover: -1, at: 0, gecko: false };
  const feeTxt = (f, name) => {
    let v = f;
    if (v == null && name) { const m = String(name).match(/(\d+(?:\.\d+)?)\s*%/); if (m) v = +m[1]; else return ''; }
    if (v == null || isNaN(v)) return '';
    return `${HB.n(v > 1 ? v / 10000 : v, 2)}%`;
  };
  const fromGecko = p => {
    const b = p.base || {}, q = p.quote || {};
    const cm = (HB.chain && HB.chain.markets || []).find(m => lc(m.id) === lc(p.address || p.id) || lc(m.address) === lc(p.address));
    return {
      id: lc(p.address || p.id), key: cm ? cm.key : null, address: p.address || p.id, base: b, quote: q,
      pair: `${b.symbol || '?'} / ${q.symbol || '?'}`, v: p.v, fee: feeTxt(p.fee, p.name), dex: p.dex || '',
      price: p.priceQuote != null ? +p.priceQuote : null, usd: p.priceUsd != null ? +p.priceUsd : null,
      vol24: p.vol24 != null ? +p.vol24 : null, tvl: p.tvl != null ? +p.tvl : null, ch24: p.ch24 != null ? +p.ch24 : null, src: 'gecko',
    };
  };
  const fromChain = m => ({
    id: lc(m.id), key: m.key, address: m.address || m.id, base: { address: m.c0, symbol: m.s0 }, quote: { address: m.c1, symbol: m.s1 },
    pair: `${m.s0} / ${m.s1}`, v: m.v, fee: feeTxt(m.fee), dex: `Uniswap v${m.v}`,
    price: m.price != null && isFinite(m.price) ? +m.price : null, usd: m.usd != null ? +m.usd : null,
    vol24: m.vol24 != null ? +m.vol24 : null, tvl: m.tvl != null ? +m.tvl : null, ch24: m.ch24 != null ? +m.ch24 : null, src: 'chain',
  });
  async function loadMarkets() {
    const built = ((HB.chain && HB.chain.markets) || C.markets || []).map(fromChain);
    let g = [];
    try { if (HB.chain && HB.chain.geckoPools) g = (await HB.chain.geckoPools(1)) || []; } catch (e) { g = []; }
    mk.gecko = g.length > 0;
    const rows = g.map(fromGecko);
    built.forEach(b => {
      const r = rows.find(x => x.id === b.id);
      if (r) { r.key = b.key; if (r.price == null) r.price = b.price; }
      else rows.push(b);
    });
    mk.rows = rows;
    HB.mkRows = rows;
    HB.emit('markets', rows);
    // Real liquidity behind the hero line while no hood has pledged yet.
    const priced = rows.filter(r => r.tvl > 0);
    HB.liq = { tvl: priced.reduce((a, r) => a + r.tvl, 0), vol: rows.reduce((a, r) => a + (r.vol24 > 0 ? r.vol24 : 0), 0), n: priced.length, gecko: mk.gecko };
    HB.emit('liq', HB.liq);
    if (!mk.sel || !rows.some(r => r.id === mk.sel.id)) mk.sel = rows.find(r => r.key === 'eth-usdg') || rows[0] || null;
    else mk.sel = rows.find(r => r.id === mk.sel.id);
    $('#mk-src').textContent = mk.gecko ? 'Pool list: GeckoTerminal, prices to sign against: the chain' : HB.chain ? 'Pool list: built-in markets, read from the chain' : 'The chain layer has not answered yet';
    table();
    chart(true);
  }
  function table() {
    const q = lc($('#mk-q').value.trim()), sort = $('#mk-sort').value, kind = $('#mk-kind').value;
    let L = mk.rows.filter(r => {
      const st = STOCK[lc(r.base.address)] || STOCK[lc(r.quote.address)];
      if (kind === 'stock' && !st) return false;
      if (kind === 'eth' && !/ETH/.test(r.pair)) return false;
      return !q || lc(r.pair).includes(q) || lc(r.address).includes(q) || (st && lc(st.n).includes(q));
    });
    const val = (r, k) => (r[k] == null ? -Infinity : r[k]);
    L = L.slice().sort((a, b) => sort === 'ch' ? val(b, 'ch24') - val(a, 'ch24') : sort === 'tvl' ? val(b, 'tvl') - val(a, 'tvl') : val(b, 'vol24') - val(a, 'vol24'));
    const why = mk.gecko ? 'GeckoTerminal lists no figure' : 'Only GeckoTerminal reports this, and it did not answer';
    $('#mk-tab tbody').innerHTML = L.map(r => {
      const st = STOCK[lc(r.base.address)] || STOCK[lc(r.quote.address)];
      return `<tr data-id="${esc(r.id)}" tabindex="0" class="${mk.sel && mk.sel.id === r.id ? 'on' : ''}" aria-selected="${!!(mk.sel && mk.sel.id === r.id)}">
        <td><span class="pg-pair">${ava(st ? st.s : r.base.symbol || r.id, st ? 'stock' : 'coin', r.base.symbol)}<span><b>${esc(r.pair)}${r.key ? ' ' + tag('indexed', 'you') : ''}</b><small>${[st ? esc(st.n) : '', r.v ? `v${esc(r.v)}` : '', esc(r.fee)].filter(Boolean).join(' · ')}</small></span></span></td>
        <td class="mono">${r.price != null ? HB.px(r.price) : na('no price read yet')}<small class="mk-ch">${r.ch24 != null ? pct(r.ch24) : ''}</small></td>
        <td class="mono">${r.vol24 != null ? HB.usd(r.vol24) : na(why)}</td>
        <td class="mono">${r.tvl != null ? HB.usd(r.tvl) : na(why)}</td></tr>`;
    }).join('') || `<tr><td colspan="4" class="mute">No pool matches.</td></tr>`;
    $('#mk-note').textContent = `${HB.int(L.length)} of ${HB.int(mk.rows.length)} pools. Indexed pools also carry 5 and 30 second candles built here from Swap events.`;
  }
  const pick = id => { const r = mk.rows.find(x => x.id === id); if (!r) return; mk.sel = r; table(); chart(true); };
  $('#mk-tab').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) pick(tr.dataset.id); });
  $('#mk-tab').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { const tr = e.target.closest('tr[data-id]'); if (tr) { e.preventDefault(); pick(tr.dataset.id); } } });
  ['#mk-q', '#mk-sort', '#mk-kind'].forEach(s => $(s).addEventListener('input', table));
  $$('input[name=mktf]').forEach(r => r.addEventListener('change', () => { mk.tf = r.value; chart(true); }));

  const TF = { '5s': [5], '30s': [30], '1m': [60, 'minute', 1], '5m': [300, 'minute', 5], '15m': [900, 'minute', 15], '1h': [3600, 'hour', 1] };
  const watched = new Set();
  const watch = key => { if (!key || watched.has(key) || !(HB.chain && HB.chain.watch)) return; watched.add(key); try { const r = HB.chain.watch(key); if (r && r.catch) r.catch(() => watched.delete(key)); } catch (e) { watched.delete(key); } };
  async function chart(reload) {
    const r = mk.sel;
    $('#mk-pair').innerHTML = r ? `${ava((STOCK[lc(r.base.address)] || {}).s || r.base.symbol || r.id, STOCK[lc(r.base.address)] ? 'stock' : 'coin', r.base.symbol)}<span><b class="serif">${esc(r.pair)}</b><small class="mute">${r.v ? 'Uniswap v' + esc(r.v) : ''} ${esc(r.fee)} · <span class="mono">${esc(HB.short(r.address || ''))}</span></small></span>` : '';
    $('#mk-exp').href = r ? `${C.explorer || 'https://robinhoodchain.blockscout.com'}/${String(r.address).length === 42 ? 'address' : 'search?q='}${String(r.address).length === 42 ? '/' : ''}${encodeURIComponent(r.address)}` : '#';
    $('#mk-ladder').disabled = !r;
    if (!r) { mk.data = []; empty('No market selected.'); return; }
    const [sec, tf, agg] = TF[mk.tf];
    let data = [], src = '';
    if (!tf) {
      if (!r.key || !(HB.chain && HB.chain.candles)) { mk.data = []; empty(r.key ? 'The chain layer is not answering, so there is no on-chain index yet.' : 'Only the built-in markets are indexed here. Pick 1m or longer for this pool.'); setSrc(''); return; }
      watch(r.key);
      data = HB.chain.candles(r.key, sec) || [];
      src = `On-chain index: Swap events read from Robinhood Chain by this page, ${mk.tf} candles`;
    } else {
      if (reload || Date.now() - mk.at > 55000) {
        try { if (HB.chain && HB.chain.geckoOhlcv) data = (await HB.chain.geckoOhlcv(r.address, tf, agg, 200)) || []; } catch (e) { data = []; }
        mk.at = Date.now();
        data = data.map(a => Array.isArray(a) ? { t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5] } : a).filter(c => isFinite(c.c)).sort((a, b) => a.t - b.t);
        if (data.length) src = `GeckoTerminal, ${mk.tf} candles`;
        else if (r.key && HB.chain && HB.chain.candles) {
          watch(r.key);
          data = HB.chain.candles(r.key, sec) || [];
          src = `On-chain index: GeckoTerminal did not answer, so these ${mk.tf} candles come from Swap events read here`;
        }
      } else { data = mk.data; src = mk.src; }
    }
    if (mk.sel !== r) return;
    mk.data = data; mk.src = src;
    setSrc(src);
    if (!data.length) { empty(tf ? 'GeckoTerminal did not answer and this pool has no on-chain index here.' : 'No swaps seen yet. The index fills as swaps land, about one block every 0.1 seconds.'); return; }
    $('#mk-empty').hidden = true;
    const last = data[data.length - 1], first = data[0];
    $('#mk-last').textContent = HB.px(last.c);
    $('#mk-ch').innerHTML = first.o ? pct((last.c - first.o) / first.o * 100) + `<span class="mute"> over the chart</span>` : '';
    draw();
  }
  const setSrc = s => { $('#mk-csrc').textContent = s ? `Source: ${s}.` : ''; };
  function empty(msg) {
    $('#mk-empty').hidden = false; $('#mk-empty').textContent = msg;
    $('#mk-last').textContent = '—'; $('#mk-ch').textContent = '';
    draw();
  }
  const cv = $('#mk-cv'), ctx = cv.getContext('2d'), tipEl = $('#mk-tip');
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function draw() {
    const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const D = mk.data, padR = 70, padB = 24, vh = Math.max(24, h * 0.16), pw = w - padR, ph = h - padB - vh - 6;
    ctx.font = `11px ${css('--mono') || 'monospace'}`;
    const line = css('--line') || '#2a2b32', mute = css('--dim') || '#6c6e77', lime = css('--lime') || '#c9f26b', ember = css('--ember') || '#ff8a4c', iris = css('--iris') || '#8e92ff';
    if (!D.length) {
      ctx.strokeStyle = line; ctx.setLineDash([2, 4]);
      for (let i = 1; i < 4; i++) { const y = Math.round(ph * i / 4) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); }
      ctx.setLineDash([]);
      return;
    }
    const n = Math.min(D.length, Math.max(12, Math.floor(pw / 7))), V = D.slice(-n), cw = pw / n;
    let lo = Infinity, hi = -Infinity, vmax = 0;
    V.forEach(c => { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); vmax = Math.max(vmax, c.v || 0); });
    if (hi === lo) { hi *= 1.001; lo *= 0.999; }
    const pad = (hi - lo) * 0.08; hi += pad; lo -= pad;
    const Y = p => ph - (p - lo) / (hi - lo) * ph;
    ctx.fillStyle = mute; ctx.strokeStyle = line; ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const p = lo + (hi - lo) * i / 4, y = Math.round(Y(p)) + 0.5;
      ctx.beginPath(); ctx.setLineDash([2, 4]); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillText(HB.px(p), pw + 8, y);
    }
    ctx.textBaseline = 'alphabetic';
    const tick = Math.max(1, Math.round(n / Math.max(2, Math.floor(pw / 110))));
    V.forEach((c, i) => {
      const x = i * cw + cw / 2, up = c.c >= c.o, col = up ? lime : ember, bw = Math.max(1, cw * 0.62);
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, Y(c.h)); ctx.lineTo(Math.round(x) + 0.5, Y(c.l)); ctx.stroke();
      const y0 = Y(Math.max(c.o, c.c)), y1 = Y(Math.min(c.o, c.c));
      if (up) { ctx.globalAlpha = 0.92; ctx.fillRect(x - bw / 2, y0, bw, Math.max(1, y1 - y0)); }
      else { ctx.globalAlpha = 1; ctx.strokeRect(Math.round(x - bw / 2) + 0.5, Math.round(y0) + 0.5, Math.max(1, Math.round(bw) - 1), Math.max(1, Math.round(y1 - y0))); }
      if (vmax > 0 && c.v) { ctx.globalAlpha = 0.28; ctx.fillRect(x - bw / 2, h - padB - c.v / vmax * vh, bw, c.v / vmax * vh); }
      ctx.globalAlpha = 1;
      if (i % tick === 0) { ctx.fillStyle = mute; ctx.fillText(new Date(c.t * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: mk.tf.endsWith('s') ? '2-digit' : undefined, hour12: false }), Math.min(pw - 60, Math.max(0, x - 24)), h - 6); }
    });
    const last = V[V.length - 1], ly = Math.round(Y(last.c)) + 0.5;
    ctx.strokeStyle = iris; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(pw, ly); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = iris; ctx.fillRect(pw + 2, ly - 9, padR - 4, 18); ctx.fillStyle = '#131417'; ctx.textBaseline = 'middle'; ctx.fillText(HB.px(last.c), pw + 7, ly); ctx.textBaseline = 'alphabetic';
    if (mk.hover >= 0 && mk.hover < V.length) {
      const c = V[mk.hover], x = Math.round(mk.hover * cw + cw / 2) + 0.5;
      ctx.strokeStyle = '#ffffff40'; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h - padB); ctx.stroke();
      tipEl.hidden = false;
      tipEl.innerHTML = `<b>${esc(new Date(c.t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))}</b><dl><dt>Open</dt><dd>${HB.px(c.o)}</dd><dt>High</dt><dd>${HB.px(c.h)}</dd><dt>Low</dt><dd>${HB.px(c.l)}</dd><dt>Close</dt><dd>${HB.px(c.c)}</dd>${c.v ? `<dt>Volume</dt><dd>${HB.amt(c.v)}</dd>` : ''}${c.n ? `<dt>Swaps</dt><dd>${HB.int(c.n)}</dd>` : ''}</dl>`;
      tipEl.style.left = Math.min(w - 170, Math.max(4, x + 12)) + 'px';
    } else tipEl.hidden = true;
  }
  cv.addEventListener('pointermove', e => {
    const rc = cv.getBoundingClientRect(), n = Math.min(mk.data.length, Math.max(12, Math.floor((rc.width - 70) / 7)));
    const i = Math.floor((e.clientX - rc.left) / ((rc.width - 70) / n));
    mk.hover = i >= 0 && i < n && e.clientX - rc.left < rc.width - 70 ? i : -1;
    later(draw);
  });
  cv.addEventListener('pointerleave', () => { mk.hover = -1; later(draw); });
  const mkRO = new ResizeObserver(() => later(draw)); mkRO.observe(cv);
  $('#mk-ladder').addEventListener('click', () => {
    const r = mk.sel; if (!r) return;
    const p = HB.pools.find(x => x.id === r.key || lc(x.id) === r.id || (x.live && (x.live.key === r.key || lc(x.live.id) === r.id || lc(x.live.address) === r.id)));
    if (p && HB.setPool) HB.setPool(p.id);
    else HB.toast('The ladder takes the indexed markets for now. This pool is listed for reading only.');
  });
  HB.on('swap', e => { if (mk.sel && e && e.key === mk.sel.key && TF[mk.tf].length === 1) later(() => chart(false)); });
  HB.on('pools', () => later(loadMarkets));
  HB.on('prices', () => {
    (HB.chain && HB.chain.markets || []).forEach(m => { const r = mk.rows.find(x => x.id === lc(m.id)); if (r && m.price != null) r.price = +m.price; });
    later(table);
  });
  let mkVis = false;
  const mkIO = new IntersectionObserver(es => { mkVis = es.some(x => x.isIntersecting); if (mkVis) later(() => chart(false)); }, { rootMargin: '200px' });
  mkIO.observe($('#markets'));
  setInterval(() => { if (mkVis && !document.hidden) chart(false); }, 5000);

  /* ================= stakes ================= */
  const stake = { list: [], targets: [] };
  async function loadStakes() {
    const box = $('#st-list'), w = HB.wallet;
    const real = !!(w && w.real && HB.chain && HB.chain.account);
    $('#st-add').hidden = !real;
    if (!w) { box.innerHTML = `<div class="empty"><p>Connect a wallet to see your Uniswap positions on Robinhood Chain and pledge them.</p></div>`; return; }
    let list = [];
    if (real) {
      box.innerHTML = `<div class="empty"><p>Reading positions for <span class="mono">${esc(HB.short(HB.chain.account))}</span>…</p></div>`;
      try { list = ((await HB.chain.positions(HB.chain.account)) || []).map(p => ({ ...p, id: String(p.tokenId), pair: `${p.s0 || '?'} / ${p.s1 || '?'}` })); }
      catch (e) { box.innerHTML = `<div class="empty"><p>Positions could not be read: ${esc(e.shortMessage || e.message || 'the chain did not answer')}.</p></div>`; return; }
    }
    const subs = await subjects(), a = me();
    const tg = [];
    for (const s of subs) {
      if (s.kind === 'hood' && a && await K.isMember(s.id, a).catch(() => false)) tg.push(s);
      if (s.kind === 'trader' && lc(s.owner) === lc(a)) tg.push(s);
    }
    stake.targets = tg;
    if (K.mode === 'live') for (const p of list) p.pledged = await K.pledgedTo(p.v, p.tokenId).catch(() => null);
    stake.list = list;
    const keysReady = K.mode === 'live';
    box.innerHTML = list.map((p, i) => {
      const range = p.min != null ? `${HB.px(p.min)} – ${HB.px(p.max)}` : p.tickLower != null ? `ticks ${HB.int(p.tickLower)} → ${HB.int(p.tickUpper)}` : '';
      const amts = p.amount0 != null ? `${HB.amt(p.amount0)} ${esc(p.s0 || '')} + ${HB.amt(p.amount1)} ${esc(p.s1 || '')}` : p.bins ? `${p.bins} bins` : '';
      const val = p.priced === false || p.usd == null ? na('unpriced pair: counted, not valued') : HB.usd(p.usd);
      let side;
      if (p.pledged) side = `<span class="pl">Pledged to <b>${esc(subjName(p.pledged))}</b></span><button class="btn sm" data-sun="${i}" type="button">Unpledge</button>`;
      else if (!keysReady) side = `<span class="mute">Pledging opens when HoodimusKeys is deployed.</span>`;
      else if (tg.length) side = `<select data-sps="${i}" aria-label="Pledge to">${tg.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${s.kind === 'trader' ? ' (your profile)' : ''}</option>`).join('')}</select><button class="btn sm" data-spg="${i}" type="button">Pledge</button>`;
      else side = `<span class="mute">Join a hood or claim a profile to pledge.</span> <a class="btn sm" href="#traders">Claim a profile</a>`;
      return `<article class="card st">
        <div class="st-h">${ava(p.pair, 'coin', p.pair)}<div><b>${esc(p.pair)}</b> <span class="mute">v${esc(p.v)} · #${esc(HB.short(String(p.tokenId)).length < String(p.tokenId).length ? HB.short(String(p.tokenId)) : String(p.tokenId))}${p.demo ? ' · demo' : ''}</span>
        <p class="mono">${esc(range)}</p></div>${p.inRange == null ? '' : p.inRange ? tag('in range', 'you') : tag('out of range')}</div>
        <dl class="st-m"><div><dt>Holds</dt><dd class="mono">${amts || na('not read')}</dd></div><div><dt>Value</dt><dd class="mono">${val}</dd></div></dl>
        <div class="pa">${side}</div></article>`;
    }).join('') || `<div class="empty"><p>${real ? 'No positions found for this address. v3 positions are listed from the position manager; v4 positions minted here appear on their own, and you can add any other by id below.' : 'Positions appear here once this wallet connects.'}</p></div>`;
  }
  $('#st-list').addEventListener('click', async e => {
    const g = e.target.closest('[data-spg]'), u = e.target.closest('[data-sun]');
    if (g) { const p = stake.list[+g.dataset.spg], id = $(`[data-sps="${g.dataset.spg}"]`, $('#st-list')).value; await act(g, () => K.pledge(id, p.v, p.tokenId), r => `Pledged to ${subjName(id)}.`); loadStakes(); }
    if (u) { const p = stake.list[+u.dataset.sun]; await act(u, () => K.unpledge(p.v, p.tokenId), 'Unpledged. The position stays in your wallet.'); loadStakes(); }
  });
  const stIdOk = () => /^\d+$/.test($('#st-id').value.trim());
  $('#st-id').addEventListener('input', () => { $('#st-addb').disabled = !stIdOk(); });
  $('#st-add').addEventListener('submit', async e => {
    e.preventDefault();
    const v = $('#st-id').value.trim();
    if (!stIdOk()) { $('#st-id').focus(); return; }
    if (!(HB.chain && HB.chain.addPosition)) { HB.toast('The chain layer cannot add positions yet.'); return; }
    await act($('#st-addb'), async () => HB.chain.addPosition(4, v), `Added v4 position #${v}.`);
    $('#st-id').value = '';
    $('#st-addb').disabled = true;
    loadStakes();
  });

  /* ================= hood desk ================= */
  let deskId = null;
  async function loadDesk() {
    const subs = await subjects(), hoods = subs.filter(s => s.kind === 'hood');
    const selEl = $('#dk-hood');
    if (!deskId || !hoods.some(h => h.id === deskId)) deskId = hoods.some(h => h.id === HB.sel) ? HB.sel : (hoods[0] || {}).id || null;
    selEl.innerHTML = hoods.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join('');
    if (deskId) selEl.value = deskId;
    $('#dk').hidden = !deskId; $('#dk-none').hidden = !!deskId;
    if (!deskId) return;
    const id = deskId, a = me();
    const [s, mem, pend, wd] = await Promise.all([K.get(id), K.members(id), a ? K.pendingRevenue(id, a) : 0, a ? K.withdrawable(a) : 0]);
    if (id !== deskId) return;
    const owner = a && lc(a) === lc(s.owner), member = a && mem.some(m => lc(m.addr) === lc(a));
    const claimable = Math.max(0, s.accrued - s.claimed), seats = mem.length;
    const share = seats ? 100 / seats : 0;
    $('#dk-head').innerHTML = `${ava(s.id + ':' + s.name, 'hood', s.name)}<div><h3 class="serif">${esc(s.name)}</h3><p class="mute">Owner <span class="mono">${esc(HB.short(s.owner))}</span>${owner ? ' · you' : member ? ' · you are a member' : ''}</p></div>${s.early ? tag('early') : ''}`;
    $('#dk-rev').innerHTML = [
      ['Accrued', ethv(s.accrued), 'Every subject fee this hood has earned. Only goes up.'],
      ['Claimed', ethv(s.claimed), 'Taken by members with Claim, or settled when a member was removed.'],
      ['Claimable', ethv(claimable), 'Accrued minus claimed: still in the contract for members.'],
      ['Your share', a ? (member ? ethv(pend) : na('not a member')) : na('connect a wallet'), 'Accumulator now minus your debt from the block you joined.'],
      ['Withdrawable', a ? ethv(wd) : na('connect a wallet'), 'Settled revenue and trader fees owed to you, in any hood.'],
      ['Seats', `${seats} of ${K.rules.MAX_MEMBERS} · ${HB.n(share, 1)}% each`, 'The hood\'s 5% splits evenly over the seats taken, for future fees only.'],
    ].map(([k, v, t]) => `<div title="${esc(t)}"><dt>${k}</dt><dd class="mono">${v}</dd></div>`).join('');
    $('#dk-claim').disabled = !member || !(pend > 0);
    $('#dk-wd').disabled = !(wd > 0);
    $('#dk-early').textContent = s.early
      ? `Early: ${seats} of 64 seats are taken and the key supply has never passed ${K.rules.EARLY_SUPPLY} (its peak is ${s.peak}). The marker grants nothing; it reads the contract's own state.`
      : `Not early: the marker needs fewer than 8 seats taken and a key supply that never reached 25. This hood has ${seats} ${seats === 1 ? 'seat' : 'seats'} and a peak supply of ${s.peak}.`;
    $('#dk-mt').innerHTML = mem.map(m => {
      const you = a && lc(m.addr) === lc(a);
      return `<tr><td><span class="pg-pair">${ava(m.addr, 'trader', m.addr.slice(2))}<span class="mono">${esc(HB.short(m.addr))}</span></span>${m.owner ? ' ' + tag('owner') : ''}${you ? ' ' + tag('you', 'you') : ''}</td>
        <td class="mono" title="Ethereum L1 block, as the contract records it">${m.joined ? '#' + HB.int(m.joined) : na('not read')}</td><td class="mono">${ethv(m.pending || 0)}</td>
        <td>${owner && !m.owner ? `<button class="btn sm" data-rm="${esc(m.addr)}" type="button">Remove</button>` : ''}</td></tr>`;
    }).join('');
    $('#dk-own').hidden = !owner;
    $('#dk-notown').hidden = !!owner;
    $('#dk-notown').textContent = a ? 'Only the owner adds, removes and hands on seats. Members claim their own share.' : 'Connect a wallet to manage a hood you own or claim a share of one you sit in.';
    $('#dk-to').innerHTML = mem.filter(m => !m.owner).map(m => `<option value="${esc(m.addr)}">${esc(HB.short(m.addr))}</option>`).join('') || '<option value="">No other members yet</option>';
    $('#dk-hand').disabled = !mem.some(m => !m.owner);
    $('#dk-add').disabled = seats >= K.rules.MAX_MEMBERS;
  }
  $('#dk-hood').addEventListener('change', e => { deskId = e.target.value; loadDesk(); });
  $('#dk-claim').addEventListener('click', async e => { await act(e.currentTarget, () => K.claim(deskId), 'Your share was paid to your wallet.'); loadDesk(); });
  $('#dk-wd').addEventListener('click', async e => { await act(e.currentTarget, () => K.withdraw(), 'Withdrawn to your wallet.'); loadDesk(); });
  $('#dk-mt').addEventListener('click', async e => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    await act(b, () => K.removeMember(deskId, b.dataset.rm), `Removed ${HB.short(b.dataset.rm)}. Their share was settled to them and their pledges left with them.`);
    loadDesk();
  });
  $('#dk-addf').addEventListener('submit', async e => {
    e.preventDefault();
    const v = $('#dk-addr').value.trim();
    const r = await act($('#dk-add'), () => K.addMember(deskId, v), `Added ${HB.short(v || '0x0000000000')}. They earn from the next trade on.`);
    if (r !== null) $('#dk-addr').value = '';
    loadDesk();
  });
  $('#dk-handf').addEventListener('submit', async e => {
    e.preventDefault();
    const v = $('#dk-to').value; if (!v) return;
    await act($('#dk-hand'), () => K.handOwnership(deskId, v), `Ownership handed to ${HB.short(v)}.`);
    loadDesk();
  });

  /* ================= traders ================= */
  const tr = { id: null, side: 'buy' };
  async function loadTraders() {
    const subs = await subjects(), q = lc($('#tr-q').value.trim());
    const T = subs.filter(s => s.kind === 'trader');
    if (!tr.id || !T.some(t => t.id === tr.id)) tr.id = (T[0] || {}).id || null;
    const L = T.filter(t => !q || lc(t.name).includes(q) || lc(t.owner).includes(q)).sort((a, b) => b.supply - a.supply);
    $('#tr-ol').innerHTML = L.map(t => `<li><button type="button" data-tr="${esc(t.id)}" class="${t.id === tr.id ? 'on' : ''}" aria-pressed="${t.id === tr.id}">${ava(t.id + ':' + t.name, 'trader', t.name)}<span><b>${esc(t.name)}</b><small class="mono">${esc(HB.short(t.owner))}</small></span><span class="mono">${HB.int(t.supply)} keys<small>next ${HB.amt(HB.eth(HB.kp(t.supply, 1)))} ETH</small></span></button></li>`).join('') || '<li class="mute">No profile matches.</li>';
    const a = me();
    const mine = a ? await K.profileOf(a).catch(() => null) : null;
    $('#tr-claim').textContent = mine ? 'Your profile' : 'Claim your profile';
    $('#tr-claim').dataset.mine = mine || '';
    await profile();
  }
  async function profile() {
    $('#tr-body').hidden = !tr.id; $('#tr-none').hidden = !!tr.id;
    if (!tr.id) return;
    const id = tr.id, a = me();
    const [s, held] = await Promise.all([K.get(id), a ? K.keysOf(id, a) : 0]);
    const isMe = a && lc(a) === lc(s.owner);
    const wd = isMe ? await K.withdrawable(a) : 0;
    const n = Math.max(1, Math.min(1000, Math.floor(+$('#tr-n').value || 1)));
    let q = null, qerr = '';
    try { q = tr.side === 'buy' ? await K.quoteBuy(id, n) : await K.quoteSell(id, n); } catch (e) { qerr = e.message; }
    if (id !== tr.id) return;
    $('#tr-head').innerHTML = `${ava(s.id + ':' + s.name, 'trader', s.name)}<div><h3 class="serif">${esc(s.name)}</h3><p class="mute">Trader <span class="mono">${esc(HB.short(s.owner))}</span>${isMe ? ' · you' : ''}</p></div>`;
    $('#tr-met').innerHTML = [
      ['Key supply', HB.int(s.supply)], ['Peak supply', HB.int(s.peak)],
      ['Next key', `${HB.amt(HB.eth(HB.kp(s.supply, 1)))} ETH`], ['Fees earned', ethv(s.accrued)],
      ['You hold', a ? `${HB.int(held)} ${held === 1 ? 'key' : 'keys'}` : na('connect a wallet')],
      ['Since L1 block', s.created ? '#' + HB.int(s.created) : na('not read')],
    ].map(([k, v]) => `<div><dt>${k}</dt><dd class="mono">${v}</dd></div>`).join('');
    const rows = q ? [
      ['Curve price', ethv(q.price)], ['Protocol, 5%', ethv(q.protoFee)], ['Trader, 5%', ethv(q.subjFee)],
      [tr.side === 'buy' ? 'You pay' : 'You receive', `<b>${ethv(q.total)}</b>`],
      ...(tr.side === 'sell' && q.ok ? [['Least you accept, 99%', ethv(q.min)]] : []),
    ] : [];
    $('#tr-q2').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd class="mono">${v}</dd>`).join('');
    let why = qerr, dis = !!qerr;
    if (q && !q.ok) { why = q.reason; dis = true; }
    else if (tr.side === 'sell' && a && held < n) { why = `You hold ${held} ${held === 1 ? 'key' : 'keys'}.`; dis = true; }
    else if (tr.side === 'sell' && isMe && held - n < 1) { why = 'As the trader you must keep at least one key.'; dis = true; }
    $('#tr-go').textContent = !a ? 'Connect to trade' : `${tr.side === 'buy' ? 'Buy' : 'Sell'} ${n} ${n === 1 ? 'key' : 'keys'}`;
    $('#tr-go').disabled = !!a && dis;
    $('#tr-why').textContent = why || (q && q.chain ? 'Quoted by the contract.' : 'Quoted by the same curve the contract runs.');
    $('#tr-wdr').hidden = !isMe;
    $('#tr-wdv').textContent = ethv(wd);
    $('#tr-wd').disabled = !(wd > 0);
    // chat
    const ps = await K.posts(id).catch(() => ({ posts: [] }));
    $('#tr-posts').innerHTML = (ps.posts || []).slice().sort((x, y) => x.t - y.t).slice(-30).map(p => `<li><div class="ph"><b class="mono">${esc(HB.short(p.author || ''))}</b><span>${ago(p.t)}${p.block ? ` · #${HB.int(p.block)}` : ''}</span></div><p>${esc(p.text)}</p></li>`).join('') || '<li class="mute">No posts yet.</li>';
    const cp = await K.canPost(id, a).catch(() => ({ ok: false, why: '' }));
    $('#tr-text').disabled = !cp.ok; $('#tr-send').disabled = !cp.ok;
    $('#tr-text').placeholder = cp.ok ? `Write to ${s.name}'s holders. Public and permanent.` : cp.why || '';
    tb();
  }
  const tb = () => { const b = K.bytes($('#tr-text').value.trim()); $('#tr-bytes').textContent = `${b} / 280 bytes`; $('#tr-bytes').classList.toggle('err', b > 280); };
  $('#tr-text').addEventListener('input', tb);
  $('#tr-ol').addEventListener('click', e => { const b = e.target.closest('[data-tr]'); if (!b) return; tr.id = b.dataset.tr; loadTraders(); });
  $('#tr-q').addEventListener('input', loadTraders);
  $$('input[name=trside]').forEach(r => r.addEventListener('change', () => { tr.side = r.value; profile(); }));
  $('#tr-n').addEventListener('input', () => later(profile));
  $('#tr-minus').addEventListener('click', () => { $('#tr-n').value = Math.max(1, (+$('#tr-n').value || 1) - 1); profile(); });
  $('#tr-plus').addEventListener('click', () => { $('#tr-n').value = Math.min(1000, (+$('#tr-n').value || 1) + 1); profile(); });
  $('#tr-go').addEventListener('click', async e => {
    if (!me()) { HB.need(); return; }
    const n = Math.floor(+$('#tr-n').value || 1);
    await act(e.currentTarget, () => tr.side === 'buy' ? K.buy(tr.id, n) : K.sell(tr.id, n), `${tr.side === 'buy' ? 'Bought' : 'Sold'} ${n} ${n === 1 ? 'key' : 'keys'} of ${subjName(tr.id)}.`);
    loadTraders();
  });
  $('#tr-wd').addEventListener('click', async e => { await act(e.currentTarget, () => K.withdraw(), 'Fees withdrawn to your wallet.'); profile(); });
  $('#tr-form').addEventListener('submit', async e => {
    e.preventDefault();
    const t = $('#tr-text').value;
    const r = await act($('#tr-send'), () => K.post(tr.id, t), 'Posted. It is on chain and cannot be edited.');
    if (r !== null) $('#tr-text').value = '';
    profile();
  });
  const dc = $('#dlg-claim');
  $('#tr-claim').addEventListener('click', () => {
    const mine = $('#tr-claim').dataset.mine;
    if (mine) { tr.id = mine; loadTraders(); return; }
    if (!me()) { HB.need(); return; }
    $('#cl-name').value = ''; $('#cl-err').textContent = ''; $('#cl-b').textContent = '0 / 64 bytes';
    dc.showModal(); $('#cl-name').focus();
  });
  $('#cl-name').addEventListener('input', () => { const b = K.bytes($('#cl-name').value.trim()); $('#cl-b').textContent = `${b} / 64 bytes`; $('#cl-b').classList.toggle('err', b > 64); });
  $('#cl-go').addEventListener('click', async e => {
    e.preventDefault();
    try { K.checkName($('#cl-name').value); } catch (er) { $('#cl-err').textContent = er.message; return; }
    const r = await act(e.currentTarget, () => K.claimProfile($('#cl-name').value), 'Profile claimed. Key #1 is yours and cost nothing.');
    if (r !== null) { dc.close(); tr.id = (r && r.id) || (await K.profileOf(me()).catch(() => null)) || tr.id; loadTraders(); }
  });
  dc.addEventListener('click', e => { if (e.target.closest('[data-close]')) { e.preventDefault(); dc.close(); } });

  /* ================= notes ================= */
  const nt = { id: 'all', back: 0 };
  async function loadNotes(back) {
    const subs = await subjects(), selEl = $('#nt-subj');
    const opts = `<option value="all">Every hood and trader</option>` + subs.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${s.kind === 'trader' ? ' · trader' : ''}</option>`).join('');
    if (selEl.dataset.sig !== String(subs.length) + subs.map(s => s.id).join()) { selEl.innerHTML = opts; selEl.dataset.sig = String(subs.length) + subs.map(s => s.id).join(); }
    if (![...selEl.options].some(o => o.value === nt.id)) nt.id = 'all';
    selEl.value = nt.id;
    let posts = [], info = null;
    if (nt.id === 'all') {
      if (K.mode === 'live') { info = await K.activity(back).catch(() => ({ items: [] })); posts = (info.items || []).filter(x => x.k === 'Post').map(x => ({ author: x.who, text: x.text, t: x.t, block: x.block, subject: x.subject })); }
      else for (const s of subs) { const r = await K.posts(s.id); (r.posts || []).forEach(p => posts.push({ ...p, subject: s.id })); }
    } else { info = await K.posts(nt.id, back).catch(() => ({ posts: [] })); posts = (info.posts || []).map(p => ({ ...p, subject: nt.id })); }
    posts.sort((a, b) => a.t - b.t);
    $('#nt-list').innerHTML = posts.slice(-60).map(p => `<li>${ava(p.author || '?', 'trader', (p.author || '').slice(2))}<div><div class="ph"><b class="mono">${esc(HB.short(p.author || '0x0000000000'))}</b>${nt.id === 'all' ? `<span class="nt-s">in ${esc(subjName(p.subject))}</span>` : ''}<span>${ago(p.t)}${p.block ? ` · #${HB.int(p.block)}` : ''}</span></div><p>${esc(p.text)}</p></div></li>`).join('') || `<li class="mute">No posts ${K.mode === 'live' ? 'in the blocks read so far' : 'yet'}.</li>`;
    const L = $('#nt-list'); L.scrollTop = L.scrollHeight;
    const more = $('#nt-more');
    more.hidden = K.mode !== 'live' || !info || info.all;
    $('#nt-src').textContent = K.mode === 'live' && info ? `Post events from block #${HB.int(info.from || 0)} to the head. The free RPC returns 100 blocks per request, so older posts are read on request.` : '';
    composer();
  }
  async function composer() {
    const id = nt.id, a = me(), t = $('#nt-text');
    let ok = false, why = '';
    if (id === 'all') why = 'Pick a hood or trader to write to.';
    else { const c = await K.canPost(id, a).catch(() => ({ ok: false, why: '' })); ok = c.ok; why = c.ok ? `Posting to ${subjName(id)}. Anyone can read it, nothing can edit or delete it.` : c.why; }
    t.disabled = !ok; $('#nt-send').disabled = !ok;
    $('#nt-who').textContent = why;
    nb();
  }
  const nb = () => { const b = K.bytes($('#nt-text').value.trim()); $('#nt-bytes').textContent = `${b} / 280 bytes`; $('#nt-bytes').classList.toggle('err', b > 280); $('#nt-send').disabled = $('#nt-text').disabled || b < 1 || b > 280; };
  $('#nt-text').addEventListener('input', nb);
  $('#nt-subj').addEventListener('change', e => { nt.id = e.target.value; loadNotes(); });
  $('#nt-more').addEventListener('click', e => act(e.currentTarget, () => loadNotes(true)));
  $('#nt-form').addEventListener('submit', async e => {
    e.preventDefault();
    const r = await act($('#nt-send'), () => K.post(nt.id, $('#nt-text').value), 'Posted. It lives in the transaction\'s receipt now.');
    if (r !== null) $('#nt-text').value = '';
    loadNotes();
  });

  /* ================= activity ================= */
  const GROUP = { trade: 'keys', keys: 'keys', Trade: 'keys', post: 'posts', Post: 'posts', found: 'seats', member: 'seats', profile: 'seats', SubjectCreated: 'seats', MemberAdded: 'seats', MemberRemoved: 'seats', OwnershipHanded: 'seats', claim: 'revenue', withdraw: 'revenue', Claimed: 'revenue', Withdrawn: 'revenue', pledge: 'pledges', Pledged: 'pledges', Unpledged: 'pledges' };
  let acFilter = 'all';
  const liveTxt = x => {
    const nm = esc(subjName(x.subject));
    switch (x.k) {
      case 'Trade': return [`${x.isBuy ? 'bought' : 'sold'} ${x.n} ${nm} ${x.n === 1 ? 'key' : 'keys'}`, ethv(x.eth)];
      case 'Post': return [`posted in ${nm}`, ''];
      case 'SubjectCreated': return [x.kind === 'trader' ? `claimed the profile ${esc(x.name)}` : `founded ${esc(x.name)}`, ''];
      case 'MemberAdded': return [`took a seat in ${nm}`, ''];
      case 'MemberRemoved': return [`left ${nm}`, x.eth ? ethv(x.eth) + ' settled' : ''];
      case 'OwnershipHanded': return [`handed ${nm} to ${esc(HB.short(x.to))}`, ''];
      case 'Claimed': return [`claimed from ${nm}`, ethv(x.eth)];
      case 'Withdrawn': return ['withdrew', ethv(x.eth)];
      case 'Pledged': return [`pledged v${x.v} #${esc(x.tokenId)} to ${nm}`, ''];
      case 'Unpledged': return [`unpledged v${x.v} #${esc(x.tokenId)} from ${nm}`, ''];
      default: return [esc(x.k), ''];
    }
  };
  HB.liveTxt = liveTxt;
  async function loadActivity(back) {
    const r = await K.activity(back).catch(() => ({ items: [] }));
    const items = (r.items || []).filter(x => acFilter === 'all' || GROUP[x.k] === acFilter).slice(0, 60);
    $('#ac-list').innerHTML = items.map(x => {
      const [txt, v] = x.src === 'live' ? liveTxt(x) : [esc(x.txt || ''), esc(x.v || '')];
      return `<li>${ava(x.who || x.k, 'trader', (x.who || '').slice(2))}<div><p><b class="mono">${esc(x.who ? HB.short(x.who) : '')}</b> ${txt}</p><span class="mute">${ago(x.t)}${x.block ? ` · #${HB.int(x.block)}` : ''}${x.tx ? ` · <a class="mono" href="${esc((C.explorer || '') + '/tx/' + x.tx)}" rel="noopener">tx</a>` : ''}</span></div>${v ? `<span class="mono ac-v">${v}</span>` : ''}</li>`;
    }).join('') || `<li class="mute">Nothing ${acFilter === 'all' ? '' : 'of this kind '}${K.mode === 'live' ? 'in the blocks read so far' : 'yet'}.</li>`;
    $('#ac-src').textContent = K.mode === 'live' ? `HoodimusKeys events from block #${HB.int(r.from || 0)} on, newest first.` : 'Waiting for HoodimusKeys on Robinhood Chain.';
    $('#ac-more').hidden = K.mode !== 'live' || r.all;
  }
  $$('input[name=acf]').forEach(x => x.addEventListener('change', () => { acFilter = x.value; loadActivity(); }));
  $('#ac-more').addEventListener('click', e => act(e.currentTarget, () => loadActivity(true)));

  /* ================= deploy ================= */
  const DEP = [
    ['keys', 'HoodimusKeys', 'Key markets, member revenue, pledges and chat. The one contract that holds funds: the ETH behind every key and fees not yet claimed.'],
    ['launch', 'HoodimusLaunch', 'One call deploys a fixed-supply coin, creates its Uniswap v3 pool against any pair and mints one full-range position.'],
    ['router', 'HoodimusRouter', 'A single-hop Uniswap v3 swap router with no owner and no fee. It holds nothing between calls.'],
  ];
  const artOf = k => {
    const A = window.HB_ABI || {}, a = A[k];
    const abi = a && (Array.isArray(a) ? a : a.abi);
    const bc = (A.bytecode && A.bytecode[k]) || (a && (a.bytecode && (a.bytecode.object || a.bytecode)));
    return { abi, bc: typeof bc === 'string' && /^0x[0-9a-fA-F]{10,}$/.test(bc) ? bc : null };
  };
  const argFor = (inp, acct) => {
    const n = lc(inp.name).replace(/^_+/, '');
    if (inp.type !== 'address') throw new Error(`The constructor asks for ${inp.type} ${inp.name}, which this page does not fill in.`);
    if (n.includes('poolmanager')) return C.v4.poolManager;
    if (n.includes('posm') || n.includes('v4')) return C.v4.posm;
    if (n.includes('npm') || n.includes('nonfungible') || n.includes('v3')) return C.v3.npm;
    if (n.includes('factory')) return C.v3.factory;
    if (n.includes('weth')) return C.WETH;
    if (n.includes('usdg')) return C.USDG;
    if (n.includes('permit2')) return C.permit2;
    if (n.includes('fee') || n.includes('destination') || n.includes('treasury')) return acct;
    throw new Error(`The constructor asks for an address named ${inp.name}, which this page does not know how to fill in.`);
  };
  async function loadDeploy() {
    const H = C.hoodimus || {}, real = !!(HB.wallet && HB.wallet.real && HB.chain && HB.chain.account);
    const rows = await Promise.all(DEP.map(async ([k, name, what]) => {
      const addr = H[k];
      let st = '<span class="mute">Not deployed</span>';
      if (addr) {
        try { st = HB.chain && HB.chain.code ? ((await HB.chain.code(addr)) ? tag('code found', 'you') : tag('no code at this address')) : na('the chain layer is not answering'); }
        catch (e) { st = na('the chain did not answer'); }
      }
      const art = artOf(k);
      const why = !art.bc ? 'Compiled bytecode is not in js/abi.js yet.' : !real ? 'Connect a wallet to deploy.' : '';
      return `<tr><td><b>${name}</b><small class="mute">${esc(what)}</small></td><td class="mono">${addr ? `<a href="${esc(C.explorer + '/address/' + addr)}" rel="noopener">${esc(HB.short(addr))}</a>` : '—'}</td><td>${st}</td>
        <td>${addr ? '' : `<button class="btn sm" data-dep="${k}" type="button" ${why ? 'disabled' : ''}>Deploy</button>${why ? `<small class="mute">${esc(why)}</small>` : ''}`}</td></tr>`;
    }));
    $('#dp-tab tbody').innerHTML = rows.join('');
    $('#dp-reset').hidden = !localStorage.getItem('hb.deploy');
    const v = C.v4 || {}, v3 = C.v3 || {};
    $('#dp-uni').innerHTML = [['Uniswap v4 PositionManager', v.posm], ['Uniswap v4 PoolManager', v.poolManager], ['Uniswap v4 StateView', v.stateView], ['Uniswap v3 NonfungiblePositionManager', v3.npm], ['Uniswap v3 Factory', v3.factory], ['WETH', C.WETH], ['USDG', C.USDG], ['Permit2', C.permit2]]
      .filter(x => x[1]).map(([k, a]) => `<li><span>${k}</span><a class="mono" href="${esc(C.explorer + '/address/' + a)}" rel="noopener">${esc(HB.short(a))}</a></li>`).join('');
  }
  let depKey = null, depData = null;
  const dd = $('#dlg-deploy');
  $('#dp-tab').addEventListener('click', e => {
    const b = e.target.closest('[data-dep]'); if (!b) return;
    const k = b.dataset.dep, [, name] = DEP.find(d => d[0] === k), art = artOf(k), acct = HB.chain && HB.chain.account;
    try {
      const I = new ethers.Interface(art.abi || []);
      const inputs = (I.deploy && I.deploy.inputs) || [];
      const args = inputs.map(inp => argFor(inp, acct));
      depData = art.bc + I.encodeDeploy(args).slice(2);
      depKey = k;
      $('#dd-h').textContent = `Deploy ${name}`;
      $('#dd-sum').innerHTML = [['From', acct], ['Network', `${C.name || 'Robinhood Chain'}, chain id ${C.chainId || 4663}`], ...inputs.map((inp, i) => [`Constructor ${inp.name}`, args[i]]), ['Bytecode', `${HB.int((art.bc.length - 2) / 2)} bytes`]]
        .map(([a, v]) => `<dt>${esc(a)}</dt><dd class="mono">${esc(v)}</dd>`).join('');
      dd.showModal();
    } catch (er) { HB.toast(er.message); }
  });
  $('#dd-go').addEventListener('click', async e => {
    e.preventDefault();
    const k = depKey, [, name] = DEP.find(d => d[0] === k);
    const rc = await act(e.currentTarget, () => HB.chain.send({ data: depData, label: `Deploy ${name}` }));
    if (!rc) return;
    const addr = rc.contractAddress;
    if (!addr) { HB.toast('The receipt names no contract address.'); return; }
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('hb.deploy') || '{}') || {}; } catch (er) {}
    saved[k] = addr;
    if (k === 'keys') saved.keysBlock = Number(rc.blockNumber) || 0;
    try { localStorage.setItem('hb.deploy', JSON.stringify(saved)); } catch (er) {}
    dd.close();
    HB.toast(`${name} is at ${HB.short(addr)}. Reloading to read it.`);
    setTimeout(() => location.reload(), 1400);
  });
  dd.addEventListener('click', e => { if (e.target.closest('[data-close]')) { e.preventDefault(); dd.close(); } });
  $('#dp-reset').addEventListener('click', () => { try { localStorage.removeItem('hb.deploy'); } catch (e) {} location.reload(); });

  /* ================= wiring ================= */
  const all = () => { modes(); loadStakes(); loadDesk(); loadTraders(); loadNotes(); loadActivity(); loadDeploy(); };
  HB.on('wallet', () => later(all));
  HB.on('hoods', () => { later(loadDesk); later(loadTraders); later(loadActivity); later(loadStakes); });
  HB.on('positions', () => later(loadStakes));
  HB.on('select', id => { if (subjCache.some(s => s.id === id && s.kind === 'hood')) { deskId = id; later(loadDesk); } });
  HB.on('keys-mode', () => later(all));
  let lastPoll = 0;
  HB.on('chain', () => {
    later(modes);
    if (K.mode !== 'live' || Date.now() - lastPoll < 5000) return;
    lastPoll = Date.now();
    loadActivity(); loadNotes();
  });
  addEventListener('claude:export', e => {
    try { e.detail.setRows('#mk-tab', mk.rows.map(r => ({ Pair: r.pair, Pool: `v${r.v || ''} ${r.fee}`, Address: r.address, Price: r.price ?? '', '24h volume': r.vol24 ?? '', TVL: r.tvl ?? '', '24h change %': r.ch24 ?? '' }))); } catch (er) {}
  });
  HB.on('sync', () => {
    mk.tf = ($('input[name=mktf]:checked') || {}).value || mk.tf;
    tr.side = ($('input[name=trside]:checked') || {}).value || tr.side;
    later(() => chart(true)); later(profile);
  });
  all();
  loadMarkets();
});
