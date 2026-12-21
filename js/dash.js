/* hoodimus.finance: the dashboard. One page that sums up what the chain says right now: the chain itself,
   Uniswap liquidity, hoods and keys, the latest HoodimusKeys events and, with a wallet, what that wallet holds.
   Every figure is read live. One that could not be read shows a dash with the reason, never a stand-in. */
HB.init.push(() => {
  const { $, esc } = HB;
  const C = window.HB_CONFIG || {}, X = C.explorer || 'https://robinhoodchain.blockscout.com';
  const lc = a => String(a || '').toLowerCase();
  const na = why => `<span class="pg-na" title="${esc(why)}">—<i>${esc(why)}</i></span>`;
  const tile = (k, v, s = '') => `<div><dt>${k}</dt><dd>${v}</dd>${s ? `<small>${s}</small>` : ''}</div>`;
  const ethv = x => `${HB.amt(x)} ETH`;
  const usdOf = x => (HB.chain && HB.chain.ethUsd ? HB.usd(x * HB.chain.ethUsd) : '');
  const on = () => document.body.dataset.view === 'dashboard';
  const box = $('#dashboard');
  if (!box) return;

  /* ---------- the chain: head, L1, ETH price, gas ---------- */
  let gas = null, gasAt = 0;
  async function chain() {
    const K = HB.chain;
    if (K && K.rpc && Date.now() - gasAt > 15000) {
      gasAt = Date.now();
      K.rpc('eth_gasPrice', []).then(g => { gas = Number(BigInt(g)) / 1e9; paintChain(); }).catch(() => {});
    }
    paintChain();
  }
  function paintChain() {
    const K = HB.chain || {};
    const head = K.head ? `<span class="mono">#${HB.int(K.head)}</span>` : na('The chain has not answered yet');
    const l1 = K.l1Now && K.l1Now() ? `<span class="mono">#${HB.int(K.l1Now())}</span>` : na('Read with the next block');
    const px = K.ethUsd ? HB.usd(K.ethUsd) : na('WETH/USDG pool not read yet');
    const g = gas != null ? `<span class="mono">${HB.n(gas, gas < 0.1 ? 4 : 3)}</span> gwei` : na('Reading');
    $('#db-chain').innerHTML = tile('Robinhood Chain block', head, 'Arbitrum Orbit, chain 4663')
      + tile('Ethereum L1 block', l1, 'what contracts see as block.number')
      + tile('ETH price', px, 'WETH/USDG Uniswap v3, 0.01%')
      + tile('Gas price', g, 'eth_gasPrice from the RPC');
    $('#db-live').textContent = K.status === 'live' ? 'Live' : K.status === 'offline' ? 'Offline' : 'Connecting';
    $('#db-live').dataset.s = K.status || '';
  }

  /* ---------- liquidity: every pool the market list holds ---------- */
  function liquidity() {
    const L = HB.liq, rows = (HB.mkRows || []).slice();
    $('#db-liq').innerHTML = L
      ? tile('Pools priced', `<span class="mono">${HB.int(L.n)}</span>`, L.gecko ? 'GeckoTerminal list, checked on chain' : 'built-in markets only')
        + tile('Liquidity', HB.usd(L.tvl), 'sum of pool TVL') + tile('24h volume', HB.usd(L.vol), 'all listed pools')
      : tile('Pools priced', na('Reading the pool list')) + tile('Liquidity', na('Reading')) + tile('24h volume', na('Reading'));
    const top = rows.filter(r => r.vol24 > 0 || r.tvl > 0).sort((a, b) => (b.vol24 || 0) - (a.vol24 || 0)).slice(0, 6);
    $('#db-pools').innerHTML = top.map(r => `<tr>
        <td><a href="${esc(X)}/address/${esc(r.address)}" target="_blank" rel="noopener">${esc(r.pair || '')}</a> <span class="mute">${esc(r.fee || '')}</span></td>
        <td class="mono">${r.vol24 != null ? HB.usd(r.vol24) : '—'}</td>
        <td class="mono">${r.tvl != null ? HB.usd(r.tvl) : '—'}</td>
        <td>${r.ch24 != null ? `<span class="${r.ch24 >= 0 ? 'up' : 'dn'}">${r.ch24 >= 0 ? '+' : '−'}${HB.n(Math.abs(r.ch24), 2)}%</span>` : '—'}</td></tr>`).join('')
      || `<tr><td colspan="4" class="mute">${L ? 'No pool reports volume or liquidity yet.' : 'Reading the pool list…'}</td></tr>`;
  }

  /* ---------- hoods and keys: HoodimusKeys, read whole ---------- */
  let subs = [], protocolBal = null, keysErr = '';
  const iK = () => (window.ethers ? new ethers.Interface(['function protocolBalance() view returns (uint256)']) : null);
  async function hoods() {
    const K = HB.keys;
    if (!K || K.mode !== 'live' || !C.hoodimus || !C.hoodimus.keys) { keysErr = 'HoodimusKeys has not answered yet'; paintHoods(); return; }
    try {
      subs = await K.list();
      const i = iK();
      if (i) protocolBal = Number(i.decodeFunctionResult('protocolBalance', await HB.chain.call(C.hoodimus.keys, i.encodeFunctionData('protocolBalance', [])))[0]) / 1e18;
      keysErr = '';
    } catch (e) { keysErr = 'HoodimusKeys did not answer, trying again with the next block'; }
    paintHoods();
  }
  function paintHoods() {
    const hs = subs.filter(s => s.kind === 'hood'), ts = subs.filter(s => s.kind === 'trader');
    const keys = subs.reduce((a, s) => a + s.supply, 0), acc = subs.reduce((a, s) => a + s.accrued, 0), pl = subs.reduce((a, s) => a + (s.pledgeCount || 0), 0);
    const seats = hs.reduce((a, s) => a + s.members, 0);
    $('#db-keys').innerHTML = keysErr && !subs.length
      ? tile('Hoods', na(keysErr)) + tile('Keys outstanding', na(keysErr)) + tile('Hood revenue', na(keysErr))
      : tile('Hoods', `<span class="mono">${HB.int(hs.length)}</span>`, `${HB.int(seats)} ${seats === 1 ? 'seat' : 'seats'} filled`)
        + tile('Trader profiles', `<span class="mono">${HB.int(ts.length)}</span>`)
        + tile('Keys outstanding', `<span class="mono">${HB.int(keys)}</span>`, 'every hood and profile')
        + tile('Hood revenue', ethv(acc), usdOf(acc) ? `${usdOf(acc)}, 5% of every trade` : '5% of every trade')
        + tile('Protocol fees held', protocolBal != null ? ethv(protocolBal) : na('Reading'), 'protocolBalance')
        + tile('Pledged positions', `<span class="mono">${HB.int(pl)}</span>`, 'Uniswap NFTs, never moved');
    $('#db-hoods').innerHTML = hs.slice(0, 8).map(s => {
      const next = HB.eth(HB.kp(s.supply, 1)) * 1.1;
      return `<tr><td><a href="#hoods" data-hood="${esc(s.id)}">${esc(s.name)}</a> <span class="mute">#${esc(s.id)}</span></td>
        <td class="mono">${HB.int(s.supply)}</td><td class="mono">${HB.int(s.members)}</td>
        <td class="mono">${HB.amt(next)} ETH</td></tr>`;
    }).join('') || `<tr><td colspan="4" class="mute">${keysErr || 'No hoods yet. Found the first one on the Hoods page.'}</td></tr>`;
  }
  $('#db-hoods').addEventListener('click', e => {
    const a = e.target.closest('[data-hood]');
    if (a) { HB.sel = a.dataset.hood; HB.emit('select', a.dataset.hood); }
  });

  /* ---------- the latest HoodimusKeys events ---------- */
  // The free RPC returns 100 blocks of logs per call, so the feed reads a recent window and steps back on request.
  // While it is empty the dashboard steps back on its own a few times; the Activity page shares what was read.
  let autoBack = 3;
  async function activity(back) {
    const K = HB.keys, el = $('#db-act');
    if (!K || K.mode !== 'live') { el.innerHTML = `<li class="mute">Waiting for HoodimusKeys on Robinhood Chain.</li>`; return; }
    if (!el.children.length) el.innerHTML = `<li class="mute">Reading the HoodimusKeys event log…</li>`;
    let r = await K.activity(back).catch(() => null);
    while (r && !r.items.length && !r.all && autoBack > 0 && on()) { autoBack--; el.innerHTML = `<li class="mute">Nothing in the newest blocks. Reading further back…</li>`; r = await K.activity(true).catch(() => null); }
    const txt = HB.liveTxt || (x => [esc(x.k), '']);
    const items = r ? r.items.slice(0, 8) : [];
    el.innerHTML = items.map(x => {
      const [t, v] = txt(x);
      return `<li><span class="mono">${esc(x.who ? HB.short(x.who) : '')}</span> ${t}${v ? ` <b class="mono">${v}</b>` : ''}
        <span class="mute">${HB.ago((Date.now() - x.t) / 60000)}${x.tx ? ` · <a class="mono" href="${esc(X)}/tx/${esc(x.tx)}" target="_blank" rel="noopener">${esc(x.tx.slice(0, 10))}…</a>` : ''}</span></li>`;
    }).join('') || `<li class="mute">${r ? `No HoodimusKeys events since block #${HB.int(r.from)}.` : 'The event log did not answer, trying again with the next block.'}</li>`;
    $('#db-back').hidden = !r || r.all;
  }
  $('#db-back').addEventListener('click', async e => {
    const b = e.currentTarget; b.disabled = true;
    try { await activity(true); } finally { b.disabled = false; }
  });

  /* ---------- your wallet: balances, keys, shares, positions ---------- */
  let wSeq = 0;
  async function wallet() {
    const w = HB.wallet, acct = HB.chain && HB.chain.account, el = $('#db-wallet');
    $('#db-wconnect').hidden = !!acct;
    if (!acct || !w) { el.innerHTML = `<p class="mute">Connect a wallet to see its ETH and tokens, the keys it holds, the hood shares it can claim and its Uniswap positions on Robinhood Chain. Nothing is signed to read them.</p>`; return; }
    const seq = ++wSeq;
    const bal = Object.entries(w.bal || {});
    const head = `<p class="db-addr"><a class="mono" href="${esc(X)}/address/${esc(acct)}" target="_blank" rel="noopener">${esc(HB.short(acct))}</a>${HB.chain.walletRpcOk === false ? ' <span class="tag bad">wallet RPC blocked</span>' : ''}</p>`;
    const balHtml = `<dl class="pg-met db-met">${bal.length ? bal.map(([k, v]) => tile(esc(k), `<span class="mono">${HB.amt(v)}</span>`, k === 'ETH' ? usdOf(v) : '')).join('') : tile('ETH', na('Reading'))}</dl>`;
    el.innerHTML = head + balHtml + `<p class="mute db-wait">Reading keys, shares and positions…</p>`;
    const K = HB.keys, live = K && K.mode === 'live';
    const [held, wd, pos] = await Promise.all([
      live ? Promise.all(subs.slice(0, 40).map(async s => {
        const n = await K.keysOf(s.id, acct).catch(() => 0);
        const member = s.kind === 'hood' ? await K.isMember(s.id, acct).catch(() => false) : false;
        const share = member ? await K.pendingRevenue(s.id, acct).catch(() => 0) : 0;
        return { s, n, member, share };
      })) : [],
      live ? K.withdrawable(acct).catch(() => null) : null,
      HB.chain.positions ? HB.chain.positions(acct).catch(() => null) : null,
    ]);
    if (seq !== wSeq) return;
    const mine = held.filter(h => h.n > 0 || h.member);
    const claim = mine.reduce((a, h) => a + h.share, 0);
    const keyRows = mine.map(h => `<tr><td>${esc(h.s.name)} <span class="mute">${h.s.kind === 'hood' ? 'hood' : 'profile'}</span>${h.member ? ' <span class="tag">seat</span>' : ''}${lc(h.s.owner) === lc(acct) ? ' <span class="tag you">owner</span>' : ''}</td>
        <td class="mono">${HB.int(h.n)}</td><td class="mono">${h.share ? ethv(h.share) : '0'}</td></tr>`).join('');
    const posRows = (pos || []).slice(0, 8).map(p => `<tr><td>${esc(p.s0 || '?')} / ${esc(p.s1 || '?')} <span class="mute">v${p.v} #${esc(String(p.tokenId))}</span></td>
        <td>${p.inRange == null ? '—' : p.inRange ? '<span class="up">in range</span>' : '<span class="dn">out of range</span>'}</td>
        <td class="mono">${p.usd != null && isFinite(p.usd) ? HB.usd(p.usd) : '—'}</td></tr>`).join('');
    el.innerHTML = head + balHtml
      + `<dl class="pg-met db-met">${tile('Keys held', `<span class="mono">${HB.int(mine.reduce((a, h) => a + h.n, 0))}</span>`, `in ${mine.length} ${mine.length === 1 ? 'hood or profile' : 'hoods and profiles'}`)
        + tile('Claimable hood share', ethv(claim), claim ? 'claim it on the Hood desk' : '')
        + tile('Withdrawable', wd != null ? ethv(wd) : na('Not read'), 'profile fees and settled shares')
        + tile('Uniswap positions', pos ? `<span class="mono">${HB.int(pos.length)}</span>` : na('Not read'), pos && pos.length ? `${pos.filter(p => p.inRange).length} in range` : 'v3 listed, v4 ids minted here')}</dl>`
      + (keyRows ? `<table class="stack db-t"><thead><tr><th>Keys</th><th>Held</th><th>Your share</th></tr></thead><tbody>${keyRows}</tbody></table>` : '')
      + (posRows ? `<table class="stack db-t"><thead><tr><th>Position</th><th>Range</th><th>Value</th></tr></thead><tbody>${posRows}</tbody></table>` : '')
      + `<div class="dact"><a class="btn sm" href="#stakes">Stakes</a><a class="btn sm" href="#desk">Hood desk</a><a class="btn sm gold" href="#ladder">Open the Terminal</a></div>`;
  }
  $('#db-wconnect').addEventListener('click', () => HB.need && HB.need());

  /* ---------- when to read ---------- */
  let busy = false, last = 0;
  async function all() {
    if (!on() || busy) return;
    busy = true; last = Date.now();
    try { chain(); liquidity(); await hoods(); await Promise.all([activity(), wallet()]); }
    finally { busy = false; $('#db-at').textContent = `Read at ${new Date().toLocaleTimeString()}`; }
  }
  HB.on('view', v => { if (v === 'dashboard') all(); });
  HB.on('chain', () => { if (!on()) return; paintChain(); chain(); if (Date.now() - last > 20000) all(); });
  HB.on('liq', () => on() && liquidity());
  HB.on('markets', () => on() && liquidity());
  HB.on('wallet', () => on() && wallet());
  HB.on('walletRpc', () => on() && wallet());
  HB.on('hoods', () => on() && hoods());
  HB.on('prices', () => on() && paintChain());
  $('#db-refresh').addEventListener('click', () => { last = 0; all(); });
  if (on()) all();
});
