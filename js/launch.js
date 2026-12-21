/* Launch: a token and its Uniswap v3 pool in one transaction, with the opening price computed exactly */
HB.init.push(() => {
  const { $, $$, esc } = HB;
  const pairs = {
    ETH: { d: 18, usd: () => HB.pools[0].price, note: 'wrapped to WETH inside the call' },
    USDG: { d: 6, usd: () => 1 },
  };
  const SP = {};
  (window.HB_STOCKS || []).forEach(t => { if (HB.EQ.includes(t.s)) { pairs[t.s] = { d: t.d, a: t.a, usd: () => SP[t.s] || NaN }; } });
  pairs.USDG.a = HB_CONFIG.USDG;
  HB.on('stocks', px => { Object.assign(SP, px); calc(); });
  pairs.custom = { d: 18, usd: null };
  $('#lpair').innerHTML = Object.keys(pairs).map(k => `<option value="${k}">${k === 'custom' ? 'Another address' : k}</option>`).join('');
  const SPACING = { 1: 1, 5: 10, 30: 60, 100: 200 };
  const isqrt = n => {
    if (n < 2n) return n;
    let x = BigInt(Math.floor(Math.sqrt(Number(n)) * 1.000001)) + 1n;
    for (;;) { const y = (x + n / x) >> 1n; if (y >= x) break; x = y; }
    while (x * x > n) x--;
    return x;
  };
  const toRaw = (s, d) => {
    s = String(s).trim();
    if (/e/i.test(s)) s = Number(s).toFixed(d);
    const [i, f = ''] = s.split('.');
    return BigInt(i || '0') * 10n ** BigInt(d) + BigInt((f + '0'.repeat(d)).slice(0, d) || '0');
  };
  const bytes = s => new TextEncoder().encode(s).length;
  const group = s => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let last = null;

  function calc() {
    const name = $('#lname').value.trim(), sym = $('#lsym').value.trim();
    const supply = Math.floor(+$('#lsup').value || 0), pct = +$('#lpct').value;
    const pk = $('#lpair').value, pr = pairs[pk];
    const addr = $('#laddr').value.trim(), amt = $('#lpamt').value;
    const feeK = ($('input[name=lfee]:checked') || {}).value || '30', sp = SPACING[feeK];
    const burn = $('#llp-burn').checked;
    const note = $('#lnote').value;
    $('#lpctv').textContent = pct + '%';
    $('#laddrw').hidden = pk !== 'custom';
    $('#lpaml').textContent = pk === 'custom' ? 'Pair amount' : `${pk} to seed`;
    const err = [];
    if (bytes(name) < 1 || bytes(name) > 64) err.push('Name takes 1 to 64 bytes.');
    if (/[\u0000-\u001f\u007f]/.test(name)) err.push('Name cannot hold control characters.');
    if (bytes(sym) < 1 || bytes(sym) > 16) err.push('Symbol takes 1 to 16 bytes.');
    if (!(supply >= 1 && supply <= 1e15)) err.push('Supply runs from 1 to 1,000,000,000,000,000 whole tokens.');
    if (pk === 'custom' && !/^0x[0-9a-fA-F]{40}$/.test(addr)) err.push('The pair must be a contract address: 0x and 40 hex characters.');
    if (!(+amt > 0)) err.push('Seed the pool with more than zero of the pair.');
    if (bytes(note) > 200) err.push('The note is stored on chain and capped at 200 bytes.');
    const pairName = pk === 'custom' ? (addr ? HB.short(addr) : 'pair') : pk;
    const symS = sym || 'COIN';
    $('#lgo').textContent = `Launch ${symS}`;
    $('#lerr').textContent = err[0] || '';
    $('#lgo').disabled = err.length > 0;
    if (err.length) { last = null; $('#lpv').classList.add('dim'); return; }
    $('#lpv').classList.remove('dim');
    const coinRaw = BigInt(supply) * 10n ** 18n * BigInt(pct) / 100n;
    const pairRaw = toRaw(amt, pr.d);
    const sqrtX96 = isqrt(pairRaw * (1n << 192n) / coinRaw);
    const coinPool = supply * pct / 100;
    const price = +amt / coinPool;
    const usd = pr.usd ? price * pr.usd() : null;
    const tick = Math.floor(Math.log(Number(pairRaw) / Number(coinRaw)) / Math.log(1.0001));
    const full = Math.floor(887272 / sp) * sp;
    last = { name, sym, supply, pct, pair: pairName, pk, amt: +amt, amtS: String(amt).trim(), burn, price, usd, sp, feeK, addr, note };
    $('#lp-price').innerHTML = `1 ${esc(symS)} = ${HB.px(price)} ${esc(pairName)}`;
    $('#lp-usd').textContent = usd != null ? `about ${usd < 0.01 ? '$' + HB.px(usd) : HB.usd(usd)} each · fully diluted ${HB.usd(usd * supply)}` : 'No dollar reference for a custom pair';
    $('#lp-rows').innerHTML = [
      ['Deploy the coin', `${esc(name)} (${esc(symS)}), ${group(String(supply))} supply, 18 decimals, no owner`],
      ['Take the pair', pk === 'ETH' ? `${HB.amt(+amt)} ETH sent as value, ${pairs.ETH.note}` : `${HB.amt(+amt)} ${esc(pairName)} pulled from your wallet`],
      ['Create the pool', `${esc(symS)} / ${pk === 'ETH' ? 'WETH' : esc(pairName)} at ${(+feeK / 100).toFixed(2)}%, tick spacing ${sp}`],
      ['Initialise the price', `sqrtPriceX96 <code>${sqrtX96.toString()}</code>, tick ${HB.int(tick)}`],
      ['Mint full range', `ticks ${HB.int(-full)} → ${HB.int(full)}: ${group(String(Math.floor(coinPool)))} ${esc(symS)} + ${HB.amt(+amt)} ${esc(pairName)}`],
      ['Send the LP position', burn ? 'to the burn address. Permanent, and its trading fees become unclaimable' : 'to you. You can withdraw it later; the board shows its live owner'],
      ['Return leftovers', `${group(String(supply - Math.floor(coinPool)))} ${esc(symS)} kept by you (${100 - pct}%). Launch fee: none beyond gas`],
    ].map(([a, b], i) => `<li><span class="n">${i + 1}</span><div><b>${a}</b><p>${b}</p></div></li>`).join('');
  }
  $$('#lform input, #lform select, #lform textarea').forEach(e => e.addEventListener('input', calc));
  $$('#lform input[type=radio]').forEach(e => e.addEventListener('change', calc));
  $('#lform').addEventListener('submit', e => {
    e.preventDefault();
    if (!last || !HB.need()) return;
    const w = HB.wallet, tok = last.pk === 'custom' ? null : last.pk;
    {
      if (!HB_CONFIG.hoodimus.launch) { HB.toast('HoodimusLaunch is not configured on this page.'); return; }
      const pair = last.pk === 'ETH' ? 'ETH' : last.pk === 'custom' ? last.addr : pairs[last.pk].a;
      const btn = $('#lgo');
      btn.disabled = true;
      HB.chain.launchCoin({ name: last.name, symbol: last.sym, note: last.note, supply: last.supply, coinIntoPool: Math.floor(last.supply * last.pct / 100), pair, pairAmount: last.amtS, fee: +last.feeK * 100, burnLp: last.burn })
        .then(r => {
          if (!r) return;
          HB.launches.unshift({ ...last, tx: r.tx, coin: r.coin, pool: r.pool, live: true, at: Date.now() });
          HB.toast(`${last.sym} is live in its own Uniswap v3 pool.`);
          list();
        })
        .catch(x => HB.chain.fail('Launch', x))
        .finally(() => { btn.disabled = false; });
    }
  });
  function list() {
    const L = HB.launches;
    $('#launched').hidden = !L.length;
    $('#launched-list').innerHTML = L.map(l => `<article class="card lc">${HB.avatar ? HB.avatar(l.sym, { kind: 'coin', size: 44 }) : ''}<b class="serif">${esc(l.sym)}</b><span>${esc(l.name)}</span>
      <p>${HB.px(l.price)} ${esc(l.pair)} · ${l.pct}% in pool · ${(+l.feeK / 100).toFixed(2)}%</p>
      <p class="mute">${l.burn ? 'LP burned' : 'LP held by you'} · <span class="mono">tx ${HB.short(l.tx)}</span></p></article>`).join('');
  }
  HB.pairWith = k => {
    $('#lpair').value = k;
    $('#lpamt').value = 1;
    calc();
    $('#launch').scrollIntoView({ behavior: HB.reduced ? 'auto' : 'smooth' });
  };
  HB.on('sync', () => { calc(); list(); });
  calc();
  list();
});
