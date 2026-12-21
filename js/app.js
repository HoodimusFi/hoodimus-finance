/* Page wiring: wallet, block counter, activity ticker, anatomy rows, equities, manual, boot */
HB.init.push(() => {
  const { $, $$, esc } = HB;

  /* ---------- wallet: real wallets through HB.chain ---------- */
  const dc = $('#dlg-connect'), K = HB.chain;
  const icon = w => /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/i.test(w.info.icon || '') ? `<img src="${esc(w.info.icon)}" alt="" width="28" height="28">` : `<b class="wg">${esc((w.info.name || '?').slice(0, 1))}</b>`;
  const fillWallets = () => {
    const list = K && K.walletList ? K.walletList() : [];
    $('#cw-list').innerHTML = list.map(w => `<button class="wbtn" type="button" data-w="${esc(w.info.uuid)}">${icon(w)}<span>${esc(w.info.name || 'Wallet')}</span><em>Connect</em></button>`).join('');
    $('#cw-none').hidden = list.length > 0;
  };
  const fillOn = () => {
    const w = HB.wallet;
    $('#cw-kind').textContent = `${K.walletName || 'Wallet'} on Robinhood Chain`;
    $('#cw-addr').textContent = w.addr;
    $('#cw-bal').innerHTML = Object.entries(w.bal).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${HB.amt(v)}</dd></div>`).join('') || '<div><dt>ETH</dt><dd>reading…</dd></div>';
    $('#cw-exp').hidden = !w.real;
    $('#cw-exp').href = w.real ? `${K.C.explorer}/address/${w.addr}` : '#';
    K && K.provider && w.real && K.provider.request({ method: 'eth_chainId' }).then(c => { $('#cw-net').hidden = String(c).toLowerCase() === K.C.chainHex; }).catch(() => {});
  };
  const openConnect = () => {
    $('#cw-off').hidden = !!HB.wallet;
    $('#cw-on').hidden = !HB.wallet;
    if (HB.wallet) fillOn(); else fillWallets();
    if (!dc.open) dc.showModal();
  };
  $('#connect').addEventListener('click', openConnect);
  HB.need = () => { if (HB.wallet) return true; openConnect(); return false; };
  HB.on('wallets', () => { if (dc.open && !HB.wallet) fillWallets(); });
  $('#cw-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    b.disabled = true;
    const a = await K.connect(b.dataset.w);
    b.disabled = false;
    if (a) { dc.close(); HB.toast(`Connected ${HB.short(a)} on Robinhood Chain.`); }
  });
  const rpcRow = () => { $('#cw-rpc').hidden = !(HB.wallet && K.walletRpcOk === false); };
  HB.on('walletRpc', rpcRow);
  HB.on('wallet', rpcRow);
  $('#cw-fixrpc').addEventListener('click', async e => {
    const b = e.currentTarget;
    b.disabled = true;
    try { await K.fixWalletRpc(); } finally { b.disabled = false; rpcRow(); }
  });
  $('#cw-switch').addEventListener('click', async e => { e.preventDefault(); try { await K.ensureChain(); fillOn(); } catch (x) { HB.toast(x.message || 'The wallet did not switch.'); } });
  $('#cw-out').addEventListener('click', e => {
    e.preventDefault();
    dc.close();
    K.disconnect();
  });
  const walletUi = () => {
    const b = $('#connect'), w = HB.wallet;
    b.classList.toggle('on', !!w);
    b.innerHTML = w ? `<i></i>${esc(HB.short(w.addr))}` : 'Connect';
    if (dc.open && w) { $('#cw-off').hidden = true; $('#cw-on').hidden = false; fillOn(); }
  };
  HB.on('wallet', walletUi);
  HB.on('account', walletUi);
  $$('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
  $$('[data-close]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); b.closest('dialog').close(); }));

  /* ---------- the chain chip: live, terminal live or offline, as Pontimus defines them ---------- */
  const chip = $('#chip'), blk = $('#blk'), chipt = $('#chipt');
  const chipUi = () => {
    if (!chip) return;
    const s = K ? K.status : 'offline', reading = s === 'connecting';
    chip.dataset.s = s;
    chipt.textContent = { live: 'Live', terminal: 'Terminal live', offline: 'Offline', connecting: 'Connecting' }[s];
    blk.textContent = K && K.head ? '#' + HB.int(K.head) : '—';
    chip.title = reading ? 'Asking Robinhood Chain (4663) for its latest block.' : s === 'offline' ? 'Robinhood Chain did not answer from this page. Figures marked sample stay samples until it does.'
      : `Reading Robinhood Chain (4663) at block ${HB.int(K.head)}.` + (s === 'live' ? ' HoodimusKeys is deployed.' : ' HoodimusKeys is not deployed yet, so hood pages are previews.');
  };
  HB.on('chain', chipUi);
  // $HOODIMUS contract address: copy on click, with a fallback for browsers without the async clipboard
  const caBtn = document.getElementById('ca');
  if (caBtn) caBtn.addEventListener('click', async () => {
    const ca = caBtn.dataset.ca;
    let ok = false;
    try { await navigator.clipboard.writeText(ca); ok = true; } catch (e) {
      const t = document.createElement('textarea'); t.value = ca; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); try { ok = document.execCommand('copy'); } catch (x) {} t.remove();
    }
    HB.toast(ok ? `Copied the $HOODIMUS contract address ${ca}.` : `$HOODIMUS contract address: ${ca}`);
    caBtn.classList.add('ok'); setTimeout(() => caBtn.classList.remove('ok'), 1200);
  });
  chipUi();

  let SPX = {};
  /* ---------- hero numbers ---------- */
  const heroNums = () => {
    const pl = HB.totalPledged(), n = HB.hoods.length, L = HB.liq, K = HB.chain, on = K && K.head > 0;
    const hoodsTxt = n === 1 ? '1 hood' : `${n} hoods`;
    if (pl > 0) {
      $('#stpl').textContent = HB.usd(pl);
      $('#stem').textContent = `pledged across ${hoodsTxt}`;
    } else if (L && L.tvl > 0) {
      $('#stpl').textContent = HB.usd(L.tvl);
      $('#stem').textContent = `in ${L.n} Uniswap pools on Robinhood Chain, ready to ladder`;
    } else if (on) {
      $('#stpl').textContent = '#' + HB.int(K.head);
      $('#stem').textContent = 'blocks on Robinhood Chain, read live';
    }
    const vol = L && L.vol > 0 ? ` · ${HB.usd(L.vol)} traded in 24 hours` : '';
    $('#stsrc').innerHTML = !K || K.status === 'offline' ? 'Robinhood Chain has not answered from this page yet. Figures appear when it does.'
      : !on ? 'Asking Robinhood Chain (4663) for its latest block.'
      : `<span class="live-tag">Live</span> Read from Robinhood Chain (4663)${vol}. HoodimusKeys, Launch and Router are deployed and source-verified. `
        + (n ? `${hoodsTxt} on chain${pl > 0 ? '' : ', none pledged yet'}. <a href="#hoods">See them</a>.` : 'No hood yet: <a href="#hoods">found the first</a>.');
    const live = HB.pools[0].live;
    $('#chips').innerHTML = `<span><b>ETH</b> ${live ? HB.px(HB.pools[0].price) : 'reading…'}</span>`
      + ['TSLA', 'NVDA', 'SPY'].filter(k => SPX[k]).map(k => `<span><b>${k}</b> $${HB.px(SPX[k].usd)}</span>`).join('')
      + `<span><b>Blocks</b> ${HB.chain && HB.chain.head ? '#' + HB.int(HB.chain.head) : 'about 0.1 s'}</span>`;
  };
  HB.on('hoods', heroNums);
  HB.on('liq', heroNums);
  HB.on('chain', heroNums);

  /* ---------- ticker: only what happened on Robinhood Chain. Swaps on the built-in markets, and your own confirmed transactions ---------- */
  const tk = $('#tk');
  const TICK = ['weth-usdg-v3'];
  const seen = new Set();
  const fromSwap = s => {
    const m = HB.chain && HB.chain.market && HB.chain.market(s.key);
    if (!m || !s.tx) return null;
    const sell = s.a0 > 0, b = Math.abs(s.a0), q = Math.abs(s.a1);
    return { k: sell ? 'sell' : 'buy', who: s.sender, tx: s.tx, t: s.t,
      txt: `${sell ? 'sold' : 'bought'} ${HB.amt(b)} ${m.s0} ${sell ? 'for' : 'with'} ${HB.amt(q)} ${m.s1}`, v: '@ ' + HB.px(s.price) };
  };
  const item = ev => {
    const el = document.createElement(ev.tx ? 'a' : 'span');
    el.className = 'ti k-' + ev.k;
    el.dataset.t = (ev.t ? ev.t * 1000 : Date.now());
    if (ev.tx) { el.href = HB_CONFIG.explorer + '/tx/' + ev.tx; el.target = '_blank'; el.rel = 'noopener'; el.title = 'Open this transaction on the explorer'; }
    el.innerHTML = `${HB.avatar ? HB.avatar(ev.who, { kind: 'trader', size: 20 }) : '<i></i>'}<b class="mono">${HB.short(ev.who)}</b> ${esc(ev.txt)}${ev.v ? ` <em>${esc(ev.v)}</em>` : ''} <span class="ta"></span>`;
    return el;
  };
  const age = el => { el.querySelector('.ta').textContent = HB.ago(Math.max(0, Date.now() - +el.dataset.t) / 60000); };
  tk.innerHTML = '<span class="ti mute" data-wait>Reading swaps from Robinhood Chain…</span>';
  let x = 0, lastT = performance.now();
  const view = $('.tkv');
  const push = (ev, fresh) => {
    if (!ev || (ev.tx && seen.has(ev.tx + ev.txt))) return;
    if (ev.tx) seen.add(ev.tx + ev.txt);
    const w = tk.querySelector('[data-wait]');
    if (w) w.remove();
    const el = item(ev);
    age(el);
    if (fresh) el.classList.add('new');
    const vw = view.clientWidth;
    const after = [...tk.children].find(c => c.offsetLeft + x > vw);
    if (after) tk.insertBefore(el, after); else tk.appendChild(el);
    while (tk.children.length > 40) tk.removeChild(tk.lastElementChild);
  };
  // your own confirmed transactions, as chain.js reports them
  HB.on('event', ev => { if (ev && ev.live) push(ev, true); });
  HB.on('swap', s => {
    if (!TICK.includes(s.key)) return;
    if (s.backfill) { HB.chain.swaps(s.key).slice(-10).forEach(w => push(fromSwap({ key: s.key, ...w }), false)); return; }
    push(fromSwap(s), true);
  });
  let ticking = false;
  HB.on('pools', () => {
    if (ticking || !HB.chain || !HB.chain.watch) return;
    ticking = true;
    TICK.forEach(k => { try { const r = HB.chain.watch(k, 900); if (r && r.catch) r.catch(() => {}); } catch (e) {} });
  });
  HB.on('chain', st => {
    const w = tk.querySelector('[data-wait]');
    if (w && HB.chain.status === 'offline') w.textContent = 'Robinhood Chain did not answer. Swaps show here when it does.';
  });
  const roll = now => {
    requestAnimationFrame(roll);
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    if (HB.reduced || view.matches(':hover') || tk.scrollWidth <= view.clientWidth) return;
    x -= 38 * dt;
    const f = tk.firstElementChild;
    if (f && -x > f.offsetWidth + 40) {
      x += f.offsetWidth + 40;
      age(f);
      tk.appendChild(f);
    }
    tk.style.transform = `translateX(${x}px)`;
  };
  requestAnimationFrame(roll);
  setInterval(() => { if (!document.hidden) [...tk.children].forEach(el => el.querySelector('.ta') && age(el)); }, 30000);

  /* ---------- anatomy rows follow the ladder ---------- */
  const anatomy = p => {
    const box = $('#rows');
    if (!p) return;
    if (p.err) { box.innerHTML = `<div class="row"><div class="rl"><b>${esc(p.err)}</b></div></div>`; return; }
    const P = p.P, st = HB.L;
    const k = 10 ** (P.d1 - P.d0), pr = t => 1.0001 ** t / k;
    const strad = p.bins.find(b => b.side === 2);
    const rows = [
      [`${HB.px(st.min)} – ${HB.px(st.max)}`, `${P.t1} per ${P.t0}, as typed`, 'snap', `ticks ${HB.int(p.lo)} → ${HB.int(p.hi)}`, `low end rounds down, high end up, to spacing ${P.sp}; you get ${HB.px(pr(p.lo))} – ${HB.px(pr(p.hi))}`],
      [`${HB.int(p.hi - p.lo)} ticks`, `${HB.int(p.steps)} grid steps`, 'slice', `${p.n} bins`, p.n < p.want ? `you asked for ${p.want}; the grid allows ${p.steps}` : `${p.wMin === p.wMax ? p.wMin : p.wMin + '–' + p.wMax} ticks each`],
      [`${p.below} below the price`, 'entirely under it', 'fund', `${P.t1} only`, `${HB.amt(p.bins.filter(b => b.side === 1).reduce((a, b) => a + b.u1, 0))} ${P.t1}`],
      [`${strad ? 1 : 0} on the price`, strad ? `ticks ${HB.int(strad.tl)} → ${HB.int(strad.tu)}` : 'the range does not contain it', 'fund',
        !strad ? 'nothing to split' : strad.drop ? 'left out' : `${P.t0} and ${P.t1}`,
        !strad ? 'every bin is one-sided' : strad.drop ? 'it needs both tokens and you funded one side; sending it would revert' : `${HB.amt(strad.u0)} ${P.t0} + ${HB.amt(strad.u1)} ${P.t1}`],
      [`${p.above} above the price`, 'entirely over it', 'fund', `${P.t0} only`, `${HB.amt(p.bins.filter(b => b.side === 0).reduce((a, b) => a + b.u0, 0))} ${P.t0}`],
      [`${p.live.length} mints`, P.v === 4 ? 'one modifyLiquidities call' : 'one multicall', 'sign', '1 transaction', `positions minted to you; ${HB.amt(p.ref0)} ${P.t0} and ${HB.amt(p.ref1)} ${P.t1} come back; 15-minute deadline`],
    ];
    box.innerHTML = rows.map(([l, ls, c, r, rs]) => `<div class="row"><div class="rl"><b>${esc(l)}</b><span>${esc(ls)}</span></div><div class="rc" aria-hidden="true"><i></i><span>${c}</span><i></i></div><div class="rr"><b>${esc(r)}</b><span>${esc(rs)}</span></div></div>`).join('');
  };
  HB.on('ladder', anatomy);
  anatomy(HB.plan);

  /* ---------- equities: real stock tokens on Robinhood Chain, priced by their Chainlink feeds ---------- */
  const eq = $('#eq'), EQ = (window.HB_STOCKS || []).filter(t => HB.EQ.includes(t.s)).sort((a, b) => HB.EQ.indexOf(a.s) - HB.EQ.indexOf(b.s));
  const poolFor = sym => HB.pools.find(p => p.live && (p.t0 === sym || p.t1 === sym));
  const eqUi = () => {
    eq.innerHTML = EQ.map(t => {
      const px = SPX[t.s], pool = poolFor(t.s);
      const age = px ? Math.max(0, Date.now() / 1000 - px.updated) / 60 : 0;
      return `<article class="card eqc"><div class="eqh">${HB.avatar ? HB.avatar(t.s, { kind: 'stock', size: 48 }) : ''}<b class="serif">${esc(t.s)}</b><span>${esc(t.n)}</span></div>
      <div class="eqp"><b class="mono">${px ? '$' + HB.px(px.usd) : '—'}</b><span class="mute">${px ? `feed, ${HB.ago(age)}` : 'feed not read yet'}</span></div>
      <p class="mute">${pool ? `Uniswap v${pool.v} · ${esc(pool.t0)}/${esc(pool.t1)} · ${pool.fee.toFixed(2)}%` : 'No Uniswap pool found for it yet'} · <a class="mono" href="${HB_CONFIG.explorer}/token/${t.a}" target="_blank" rel="noopener">${HB.short(t.a)}</a></p>
      <div class="eqa">${pool ? `<button class="btn sm" data-lad="${esc(pool.id)}">Ladder it</button>` : ''}<button class="btn sm" data-pair="${esc(t.s)}">Price a launch in it</button></div></article>`;
    }).join('');
  };
  const eqRead = async () => {
    if (!HB.chain || !HB.chain.stockPrices || !HB.chain.head) return;
    try {
      SPX = await HB.chain.stockPrices(HB.EQ);
      HB.emit('stocks', Object.fromEntries(Object.entries(SPX).map(([k, v]) => [k, v.usd])));
      eqUi();
      heroNums();
    } catch (e) {}
  };
  eqUi();
  HB.on('pools', eqUi);
  HB.on('chain', () => { if (!Object.keys(SPX).length) eqRead(); });
  setInterval(() => { if (!document.hidden) eqRead(); }, 60000);
  eq.addEventListener('click', e => {
    const l = e.target.closest('[data-lad]'), q = e.target.closest('[data-pair]');
    if (l) HB.setPool(l.dataset.lad);
    if (q) HB.pairWith(q.dataset.pair);
  });

  /* ---------- manual: the curve table, computed ---------- */
  $('#ctab tbody').innerHTML = [1, 5, 10, 25, 50, 100].map(s => {
    const nx = HB.eth(HB.kp(s, 1));
    const sell = s > 1 ? HB.amt(HB.eth(HB.kp(s - 1, 1)) * 0.9) : '—';
    return `<tr><td>${s}</td><td>${HB.amt(nx)}</td><td>${HB.amt(nx * 1.1)}</td><td>${sell}</td></tr>`;
  }).join('');
  const C = HB_CONFIG, X = C.explorer + '/address/';
  const cons = [
    ['USDG, the dollar quote asset (6 decimals)', C.USDG], ['WETH', C.WETH],
    ['Uniswap v3 Factory', C.v3.factory], ['Uniswap v3 NonfungiblePositionManager', C.v3.npm],
    ['Uniswap v4 PoolManager', C.v4.poolManager], ['Uniswap v4 PositionManager', C.v4.posm], ['Uniswap v4 StateView', C.v4.stateView],
    ['Permit2', C.permit2], ['Multicall3', C.multicall3], ['WETH/USDG v3 0.01%, the ETH/USD reference', C.ethUsdPool],
  ];
  const ours = [['HoodimusKeys', C.hoodimus.keys], ['HoodimusLaunch', C.hoodimus.launch], ['HoodimusRouter', C.hoodimus.router]];
  $('#cons').innerHTML = cons.map(([n, a]) => `<li><span>${esc(n)}</span><a class="mono" href="${X}${a}" target="_blank" rel="noopener">${HB.short(a)}</a></li>`).join('')
    + ours.map(([n, a]) => {
      const ok = a && (C.verified || []).some(v => v.toLowerCase() === a.toLowerCase());
      const tag = ok ? ` <a class="vtag" href="${X}${esc(a)}?tab=contract" target="_blank" rel="noopener" title="Source verified on Blockscout">verified</a><a class="vtag" href="https://repo.sourcify.dev/4663/${esc(a)}" target="_blank" rel="noopener" title="Source verified on Sourcify">sourcify</a>` : '';
      return `<li><span>${n}</span>${a ? `<span><a class="mono" href="${X}${esc(a)}" target="_blank" rel="noopener">${esc(HB.short(a))}</a>${tag}</span>` : '<span class="mono mute">not deployed yet</span>'}</li>`;
    }).join('')
    + `<li><span>Stock tokens</span><span class="mono mute">${(window.HB_STOCKS || []).length} read back from their contracts</span></li>`;

  /* ---------- views: one page per section, as on Pontimus, routed on the hash so each can be bookmarked ---------- */
  const VIEWS = {
    ladder: ['top', 'anatomy'], dashboard: ['dashboard'], markets: ['markets'], hoods: ['hoods', 'desk'], borough: ['borough'], stakes: ['stakes'],
    traders: ['traders'], notes: ['notes'], launch: ['launch'], equities: ['equities'], manual: ['manual', 'deploy'],
  };
  const secs = $$('main > section');
  const viewOf = id => {
    if (VIEWS[id]) return id;
    for (const [v, l] of Object.entries(VIEWS)) if (l.includes(id)) return v;
    const el = id && document.getElementById(id), s = el && el.closest('main > section');
    if (s) for (const [v, l] of Object.entries(VIEWS)) if (l.includes(s.id)) return v;
    return 'ladder';
  };
  let curView = '';
  const route = () => {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) {}
    const v = viewOf(id), changed = v !== curView;
    curView = v;
    secs.forEach(s => { s.hidden = !VIEWS[v].includes(s.id); });
    document.body.dataset.view = v;
    $$('.links a, .flinks a, .nvr .gold').forEach(a => a.toggleAttribute('aria-current', viewOf(a.getAttribute('href').slice(1)) === v));
    const el = id && document.getElementById(id);
    if (el && !VIEWS[id] && !VIEWS[v].includes(id)) el.scrollIntoView();
    else if (changed) scrollTo(0, 0);
    HB.emit('view', v);
    dispatchEvent(new Event('resize'));
  };
  addEventListener('hashchange', route);
  route();
  const go = v => { if (curView !== v) location.hash = v; };
  const setPool = HB.setPool, pairWith = HB.pairWith;
  if (setPool) HB.setPool = id => { go('ladder'); setPool(id); };
  if (pairWith) HB.pairWith = k => { go('launch'); pairWith(k); };
  HB.go = go;

  walletUi();
  heroNums();
});

/* ---------- boot: restore after a live reload, then start every module ---------- */
{
  const start = (d = {}) => {
    HB.restore(d);
    if (typeof THREE === 'undefined') {
      document.body.classList.add('no3d');
    }
    HB.init.forEach(f => {
      try { f(); } catch (err) { console.error(err); }
    });
    if (HB.saved && HB.saved.length) { HB.applyFields(); HB.emit('sync'); }
    if (HB.wallet) HB.emit('wallet');
    document.body.classList.add('ready');
  };
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => HB.snapshot());
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
}
