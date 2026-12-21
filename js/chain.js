/* hoodimus.finance: the chain layer. Wallet (EIP-6963 / EIP-1193), JSON-RPC reads, live Uniswap prices,
   the Swap-event candle index and the real ladder mint. Nothing here signs anything: the wallet does.

   API (other modules code against this; every method is safe to call before a wallet is connected):
   HB.chain.C                         HB_CONFIG
   HB.chain.status                    'live' (HoodimusKeys deployed and RPC answering) | 'terminal' (RPC answering, keys not deployed)
                                      | 'offline' (no RPC and no wallet provider answered)
   HB.chain.head                      latest block number (number), HB.chain.ethUsd (number, from the WETH/USDG v3 pool)
   HB.chain.rpc(method, params)       Promise<result>. Direct RPC first; falls back to the wallet provider (inside the
                                      claude.ai artifact frame only the wallet can reach the chain)
   HB.chain.call(to, data, from?, value?)  Promise<hex>
   HB.chain.multicall([{to, data}])   Promise<[{ok, data}]> through Multicall3 aggregate3
   HB.chain.logs({address, topics, fromBlock, toBlock})  Promise<log[]>; split into 100-block windows
   HB.chain.code(address)             Promise<boolean> has bytecode
   HB.chain.account                   '0x…' | null;  HB.chain.walletName
   HB.chain.connect()                 Promise<account|null>; opens the wallet picker, switches/adds chain 4663
   HB.chain.disconnect()
   HB.chain.send({to, data, value, label})  Promise<receipt|null>; checks with eth_call first (shows the revert
                                      reason and stops), then estimates gas, asks the wallet, toasts, waits for the receipt
   HB.chain.token(address)            Promise<{address, symbol, name, decimals}> (cached)
   HB.chain.balanceOf(token, account) Promise<bigint>; token 0x000…0 = native ETH
   HB.chain.markets                   [{key, v, c0, c1, fee, spacing, hooks, s0, s1, d0, d1, id, address?,
                                         price, tick, sqrtPriceX96, liquidity, usd?, vol24?, tvl?, ch24?, src}]
   HB.chain.market(key)               one of those
   HB.chain.geckoPools(page=1)        Promise<[{id, address, name, v, fee, dex, base:{address,symbol}, quote:{address,symbol},
                                         priceUsd, priceQuote, vol24, tvl, ch24, created}]>  (cached 60s; [] when rate limited)
   HB.chain.geckoOhlcv(address, tf='minute', aggregate=1, limit=200)  Promise<[[t,o,h,l,c,v]]> (seconds, quote per base)
   HB.chain.watch(key)                start indexing that market's Swap events (backfills about 10 minutes)
   HB.chain.candles(key, res)         [{t,o,h,l,c,v,n}] built from the local Swap index, res in seconds (5, 30, 60…)
   HB.chain.swaps(key)                [{block, tx, t, price, a0, a1, sender}] newest last
   HB.chain.positions(account)        Promise<[{v, tokenId, key?, c0, c1, s0, s1, fee, spacing, tickLower, tickUpper, liquidity,
                                         amount0, amount1, usd, inRange, priced}]>  v3 via the enumerable NPM, v4 from
                                         positions minted here or added by id (HB.chain.addPosition(4, id))
   HB.chain.mintLadder(plan, st)      Promise<boolean>
   Events (HB.on): 'chain' status/head changed (throttled), 'wallet' account or balances changed, 'pools' HB.pools changed,
                   'prices' live prices changed, 'swap' {key, price, a0, a1, block, tx}
   When a real wallet is connected HB.wallet = {real: true, addr, bal: {ETH, WETH, USDG, …numbers}, keys: {}, pos: []}.
*/
(() => {
  const C = window.HB_CONFIG, E = window.ethers;
  const K = {
    C, status: 'connecting', head: 0, headT: 0, ethUsd: 0, account: null, walletName: '', provider: null,
    wallets: [], markets: C.markets.map(m => ({ ...m, src: 'chain' })), direct: true,
  };
  HB.chain = K;
  if (!E) { K.status = 'offline'; return; }
  const abi = E.AbiCoder.defaultAbiCoder();
  const I = s => new E.Interface(s);
  const iErc = I(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function symbol() view returns (string)', 'function name() view returns (string)', 'function decimals() view returns (uint8)']);
  const iMc = I(['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])', 'function getEthBalance(address) view returns (uint256)']);
  const iSv = I(['function getSlot0(bytes32) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)', 'function getLiquidity(bytes32) view returns (uint128)']);
  const iV3 = I(['function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)', 'function liquidity() view returns (uint128)', 'function token0() view returns (address)', 'function token1() view returns (address)', 'function fee() view returns (uint24)', 'function tickSpacing() view returns (int24)', 'function factory() view returns (address)']);
  const T_INIT = E.id('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)');
  const iNpm = I(['function balanceOf(address) view returns (uint256)', 'function ownerOf(uint256) view returns (address)', 'function tokenOfOwnerByIndex(address,uint256) view returns (uint256)', 'function positions(uint256) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256, uint256, uint128 tokensOwed0, uint128 tokensOwed1)', 'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256,uint128,uint256,uint256)', 'function multicall(bytes[]) payable returns (bytes[])', 'function refundETH() payable']);
  const iV3f = I(['function getPool(address,address,uint24) view returns (address)']);
  const iPosm = I(['function modifyLiquidities(bytes unlockData, uint256 deadline) payable', 'function ownerOf(uint256) view returns (address)', 'function getPoolAndPositionInfo(uint256) view returns ((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey, uint256 info)', 'function getPositionLiquidity(uint256) view returns (uint128)', 'function nextTokenId() view returns (uint256)']);
  const iP2 = I(['function allowance(address,address,address) view returns (uint160 amount, uint48 expiration, uint48 nonce)', 'function approve(address token, address spender, uint160 amount, uint48 expiration)']);
  const iFeed = I(['function latestRoundData() view returns (uint80,int256 answer,uint256,uint256 updatedAt,uint80)', 'function decimals() view returns (uint8)']);
  const T_SWAP4 = E.id('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)');
  const T_SWAP3 = E.id('Swap(address,address,int256,int256,uint160,uint128,int24)');
  const T_XFER = E.id('Transfer(address,address,uint256)');
  const ZERO = C.ETH, lc = a => (a || '').toLowerCase();
  const hx = n => '0x' + BigInt(n).toString(16);
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let emitT = 0;
  const emitChain = () => { const n = Date.now(); if (n - emitT > 700) { emitT = n; HB.emit('chain', K); } };

  /* ---------- JSON-RPC: direct first, wallet provider as the fallback ---------- */
  let rid = 1;
  class RpcError extends Error { constructor(e) { super(e.message || 'RPC error'); this.code = e.code; this.data = e.data; } }
  // The public RPC turns bursts away with 429, so every read takes a slot: at most RPS starts a second and
  // INFLIGHT open at once. A 429 pauses everyone for a moment and the same request goes again.
  const RPS = 6, INFLIGHT = 3;
  let nextAt = 0, coolUntil = 0, open = 0;
  const waiters = [];
  // A wallet waiting on its own transaction should not queue behind background reads.
  const PRI = new Set(['eth_getTransactionReceipt', 'eth_estimateGas']);
  const slot = async pri => {
    while (open >= INFLIGHT + (pri ? 1 : 0)) await new Promise(r => (pri ? waiters.unshift(r) : waiters.push(r)));
    open++;
    const now = Date.now(), at = Math.max(now, pri ? 0 : nextAt, coolUntil);
    nextAt = Math.max(nextAt, at) + 1000 / RPS;
    if (at > now) await sleep(at - now);
  };
  const release = () => { open--; const w = waiters.shift(); if (w) w(); };
  // Each read goes to the endpoint that answered last. A 429 waits and tries again; a refusal, a block page,
  // a timeout or a body that is not JSON moves to the next endpoint. An answer from the chain itself (a revert,
  // a bad argument) is final and is thrown as it came.
  let ep = 0;
  const busy = e => /rate|too many|capacity|exceed|timeout|timed out|unavailable|overload/i.test(e.message || '') && !/revert/i.test(e.message || '');
  async function direct(method, params) {
    let last = null;
    for (let k = 0; k < C.rpc.length; k++) {
      const i = (ep + k) % C.rpc.length;
      for (let t = 0; t < 3; t++) {
        await slot(PRI.has(method));
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 10000);
        try {
          const r = await fetch(C.rpc[i], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: rid++, method, params }), signal: ctl.signal });
          if (r.status === 429 && t < 2) { coolUntil = Date.now() + 1500 * (t + 1); continue; }
          if (!r.ok) { last = new Error(`RPC ${r.status}`); break; }
          const j = await r.json();
          if (j.error && busy(j.error) && t < 2) { coolUntil = Date.now() + 1500 * (t + 1); continue; }
          if (j.error && busy(j.error)) { last = new Error(j.error.message); break; }
          ep = i;
          if (j.error) throw new RpcError(j.error);
          return j.result;
        } catch (e) {
          if (e instanceof RpcError) throw e;
          last = e; break;
        } finally { clearTimeout(to); release(); }
      }
    }
    throw last || new Error('No RPC endpoint answered');
  }
  let walletChain = null;
  K.rpc = async (method, params = []) => {
    if (K.direct) {
      try { return await direct(method, params); }
      catch (e) { if (e instanceof RpcError) throw e; if (!K.provider) throw e; K.direct = false; setTimeout(() => { K.direct = true; }, 60000); }
    }
    if (K.provider && walletChain === C.chainHex) {
      try { return await K.provider.request({ method, params }); }
      catch (e) { throw new RpcError({ message: e.message, code: e.code, data: e.data && (e.data.data || e.data) }); }
    }
    throw new Error('No route to Robinhood Chain');
  };
  K.call = (to, data, from, value) => K.rpc('eth_call', [{ to, data, ...(from ? { from } : {}), ...(value ? { value: hx(value) } : {}) }, 'latest']);
  K.code = async a => { try { return (await K.rpc('eth_getCode', [a, 'latest'])).length > 2; } catch (e) { return false; } };
  K.multicall = async calls => {
    if (!calls.length) return [];
    const out = [];
    for (let i = 0; i < calls.length; i += 150) {
      const part = calls.slice(i, i + 150);
      const data = iMc.encodeFunctionData('aggregate3', [part.map(c => ({ target: c.to, allowFailure: true, callData: c.data }))]);
      const res = iMc.decodeFunctionResult('aggregate3', await K.call(C.multicall3, data))[0];
      // A call to an address with no code "succeeds" with no bytes; that is a miss, not a zero.
      res.forEach(r => out.push({ ok: r.success && r.returnData.length > 2, data: r.returnData }));
    }
    return out;
  };
  K.logs = async ({ address, topics, fromBlock, toBlock }) => {
    const out = [], wins = [];
    for (let b = fromBlock; b <= toBlock; b += C.logSpan) wins.push([b, Math.min(toBlock, b + C.logSpan - 1)]);
    let i = 0;
    const worker = async () => {
      while (i < wins.length) {
        const [a, z] = wins[i++];
        for (let t = 0; t < 3; t++) {
          try { out.push(...await K.rpc('eth_getLogs', [{ address, topics, fromBlock: hx(a), toBlock: hx(z) }])); break; }
          catch (e) { if (t === 2) throw e; await sleep(400 * (t + 1)); }
        }
      }
    };
    await Promise.all([1, 2].map(worker));
    return out.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));
  };
  const reason = e => {
    const d = e && (e.data || (e.info && e.info.error && e.info.error.data));
    if (typeof d === 'string' && d.startsWith('0x08c379a0')) { try { return abi.decode(['string'], '0x' + d.slice(10))[0]; } catch (x) {} }
    if (typeof d === 'string' && d.length >= 10) {
      for (const k of ['keys', 'launch', 'router', 'coin']) {
        try { const er = window.HB_ABI && I(window.HB_ABI[k]).parseError(d); if (er) return er.name + (er.args.length ? `(${er.args.join(', ')})` : ''); } catch (x) {}
      }
      return `custom error ${d.slice(0, 10)}`;
    }
    return (e && (e.shortMessage || e.message) || 'reverted').replace(/^execution reverted:?\s*/i, '') || 'reverted';
  };
  K.reason = reason;
  // Any failure in a wallet action ends in a toast that says what happened, never in silence.
  K.fail = (what, e) => { const m = (e && e.rule && e.message) || reason(e) || (e && (e.shortMessage || e.message)) || String(e); HB.toast(`${what}: ${String(m).replace(/\s+/g, ' ').slice(0, 220)}. Nothing was sent.`); return null; };

  /* ---------- tokens and balances ---------- */
  const tokens = { [lc(ZERO)]: { address: ZERO, symbol: 'ETH', name: 'Ether', decimals: 18 }, [lc(C.USDG)]: { address: C.USDG, symbol: 'USDG', name: 'Global Dollar', decimals: 6 }, [lc(C.WETH)]: { address: C.WETH, symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 } };
  (window.HB_STOCKS || []).forEach(s => { tokens[lc(s.a)] = { address: s.a, symbol: s.s, name: s.n, decimals: s.d, feed: s.feed, stock: true }; });
  K.tokens = tokens;
  K.token = async a => {
    if (tokens[lc(a)]) return tokens[lc(a)];
    const r = await K.multicall(['symbol', 'name', 'decimals'].map(f => ({ to: a, data: iErc.encodeFunctionData(f) })));
    const g = (i, f, d) => { try { return r[i].ok ? iErc.decodeFunctionResult(f, r[i].data)[0] : d; } catch (e) { return d; } };
    return (tokens[lc(a)] = { address: a, symbol: String(g(0, 'symbol', '?')).slice(0, 16), name: String(g(1, 'name', '')).slice(0, 64), decimals: Number(g(2, 'decimals', 18)) });
  };
  K.balanceOf = async (t, acc) => BigInt(lc(t) === lc(ZERO) ? await K.rpc('eth_getBalance', [acc, 'latest']) : await K.call(t, iErc.encodeFunctionData('balanceOf', [acc])));
  // The wallet object exists as soon as an account is connected. A busy RPC leaves a balance unread, never the
  // wallet missing: without this, one 429 on a balance read made the site act as if no wallet were connected.
  function walletFor(acc) {
    if (!HB.wallet || HB.wallet.addr !== acc) HB.wallet = { real: true, addr: acc, bal: {}, raw: {}, keys: {}, pos: [] };
    return HB.wallet;
  }
  let balRetry = null;
  async function refreshBalances() {
    const acc = K.account;
    if (!acc) return;
    const w = walletFor(acc);
    const list = Object.values(tokens).filter(t => t.address !== ZERO);
    const [eth, res] = await Promise.allSettled([K.rpc('eth_getBalance', [acc, 'latest']), list.length ? K.multicall(list.map(t => ({ to: t.address, data: iErc.encodeFunctionData('balanceOf', [acc]) }))) : []]);
    if (K.account !== acc) return;
    if (eth.status === 'fulfilled') { w.raw.ETH = BigInt(eth.value); w.bal.ETH = Number(E.formatEther(w.raw.ETH)); }
    if (res.status === 'fulfilled') list.forEach((t, i) => {
      if (!res.value[i] || !res.value[i].ok) return;
      const v = BigInt(res.value[i].data);
      if (v > 0n || ['USDG', 'WETH'].includes(t.symbol)) { w.bal[t.symbol] = Number(E.formatUnits(v, t.decimals)); w.raw[t.symbol] = v; }
      else { delete w.bal[t.symbol]; delete w.raw[t.symbol]; }
    });
    HB.emit('wallet');
    // one quick retry when a read was turned away; the heartbeat keeps refreshing after that
    if ((eth.status === 'rejected' || res.status === 'rejected') && !balRetry) balRetry = setTimeout(() => { balRetry = null; refreshBalances().catch(() => {}); }, 4000);
  }
  K.refreshBalances = refreshBalances;

  /* ---------- wallets: EIP-6963 discovery, EIP-1193 calls ---------- */
  window.addEventListener('eip6963:announceProvider', e => {
    const d = e.detail;
    if (!d || !d.provider || !d.info) return;
    if (!K.wallets.some(w => w.info.uuid === d.info.uuid)) K.wallets.push(d);
    HB.emit('wallets', K.wallets);
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const legacy = () => window.ethereum ? [{ info: { uuid: 'injected', name: window.ethereum.isMetaMask ? 'Browser wallet' : 'Injected wallet', icon: '', rdns: 'injected' }, provider: window.ethereum }] : [];
  K.walletList = () => K.wallets.length ? K.wallets : legacy();
  function bind(w) {
    const p = w.provider;
    K.provider = p;
    K.walletName = w.info.name;
    if (p.on && !p.__hb) {
      p.__hb = 1;
      p.on('accountsChanged', a => { if (K.provider !== p) return; if (!a || !a.length) K.disconnect(); else { K.account = E.getAddress(a[0]); HB.wallet = null; refreshBalances().catch(() => {}); HB.emit('account'); } });
      p.on('chainChanged', c => { if (K.provider !== p) return; walletChain = String(c).toLowerCase(); HB.emit('wallet'); emitChain(); });
    }
  }
  const chainParams = () => ({ chainId: C.chainHex, chainName: C.name, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [...new Set([C.walletRpc, ...C.rpc])], blockExplorerUrls: [C.explorer] });
  // A wallet signs and sends through its own RPC for the chain. If that host is blocked on the user's network
  // (see C.walletRpc), reads on the site still work but every transaction fails inside the wallet. Ask the wallet
  // itself for a block number to find out, and offer to give it the reachable RPC.
  const RPC_HINT = `Your wallet cannot reach Robinhood Chain through the RPC it has for it. Some networks block rpc.mainnet.chain.robinhood.com. Set the Robinhood Chain RPC in your wallet to ${C.walletRpc}, or press "Give my wallet a working RPC" in the wallet panel.`;
  K.rpcHint = RPC_HINT;
  K.walletRpcOk = null;
  const netFail = e => e && e.code !== 4001 && /fetch|network|json-rpc|internal|timeout|timed out|certificate|ssl|could not|failed to|unreachable|econn|enotfound/i.test(`${e.message || ''} ${e.data && e.data.message || ''}`);
  K.probeWalletRpc = async () => {
    const p = K.provider;
    if (!p || walletChain !== C.chainHex) return null;
    const ok = await Promise.race([p.request({ method: 'eth_blockNumber' }).then(() => true, () => false), sleep(8000).then(() => false)]);
    if (K.provider !== p) return null;
    K.walletRpcOk = ok;
    HB.emit('walletRpc', ok);
    if (!ok) HB.toast(RPC_HINT);
    return ok;
  };
  K.fixWalletRpc = async () => {
    const p = K.provider;
    if (!p) return false;
    try { await p.request({ method: 'wallet_addEthereumChain', params: [chainParams()] }); }
    catch (e) { if (e.code === 4001) { HB.toast('The wallet kept its RPC. Nothing was changed.'); return false; } }
    walletChain = String(await p.request({ method: 'eth_chainId' }).catch(() => walletChain)).toLowerCase();
    const ok = await K.probeWalletRpc();
    if (ok) HB.toast('Your wallet reaches Robinhood Chain now.');
    return ok;
  };
  K.ensureChain = async () => {
    const p = K.provider;
    walletChain = String(await p.request({ method: 'eth_chainId' })).toLowerCase();
    if (walletChain === C.chainHex) return true;
    try { await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: C.chainHex }] }); }
    catch (e) {
      if (e.code === 4001) throw e; // the user said no: do not ask again with a second popup
      // 4902 means the wallet does not know the chain yet. Some wallets wrap it in -32603 or only say so in words.
      const unknown = e.code === 4902 || (e.data && e.data.originalError && e.data.originalError.code === 4902) || /4902|unrecognized|not (been )?added|unknown chain|unsupported chain/i.test(e.message || '');
      if (!unknown) throw e;
      // Wallets use the first RPC they are given, so it must be one every network can reach: see C.walletRpc.
      await p.request({ method: 'wallet_addEthereumChain', params: [chainParams()] });
    }
    walletChain = String(await p.request({ method: 'eth_chainId' })).toLowerCase();
    return walletChain === C.chainHex;
  };
  K.connect = async uuid => {
    const list = K.walletList();
    const w = list.find(x => x.info.uuid === uuid) || list[0];
    if (!w) { HB.toast('No wallet found in this browser. Install one, or open hoodimus in a browser that has one.'); return null; }
    bind(w);
    try {
      const a = await K.provider.request({ method: 'eth_requestAccounts' });
      if (!a || !a.length) return null;
      K.account = E.getAddress(a[0]);
      ls.set('hb.wallet', w.info.rdns || w.info.uuid);
      await K.ensureChain().catch(e => HB.toast(`Switch your wallet to Robinhood Chain (4663) to sign. ${e.message || ''}`));
      HB.wallet = null;
      walletFor(K.account);
      HB.emit('wallet');
      HB.emit('account');
      refreshBalances().catch(() => {});
      K.probeWalletRpc().catch(() => {});
      tick();
      return K.account;
    } catch (e) {
      HB.toast(e.code === 4001 ? 'Connection declined in the wallet.' : e.code === -32002 ? 'Your wallet already has a request open. Open the wallet, finish or close it, then connect again.' : `Wallet: ${e.message || e}`);
      return null;
    }
  };
  K.disconnect = () => {
    K.account = null; ls.set('hb.wallet', null);
    if (HB.wallet && HB.wallet.real) HB.wallet = null;
    HB.emit('wallet'); HB.emit('account');
  };
  async function autoConnect() {
    const want = ls.get('hb.wallet', null);
    if (!want) return;
    await sleep(300);
    const w = K.walletList().find(x => (x.info.rdns || x.info.uuid) === want);
    if (!w) return;
    try {
      const a = await w.provider.request({ method: 'eth_accounts' });
      if (!a || !a.length) return;
      bind(w);
      K.account = E.getAddress(a[0]);
      walletChain = String(await w.provider.request({ method: 'eth_chainId' })).toLowerCase();
      walletFor(K.account);
      HB.emit('wallet');
      HB.emit('account');
      refreshBalances().catch(() => {});
      K.probeWalletRpc().catch(() => {});
    } catch (e) {}
  }

  /* ---------- sending: check, estimate, sign in the wallet, wait ---------- */
  K.wait = async (hash, timeout = 120000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const r = await K.rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
      if (r) return r;
      await sleep(400);
    }
    return null;
  };
  K.txUrl = h => `${C.explorer}/tx/${h}`;
  K.send = async ({ to, data, value = 0n, label = 'Transaction' }) => {
    if (!K.account && !(await K.connect())) return null;
    if (!(await K.ensureChain().catch(() => false))) { HB.toast('Your wallet is not on Robinhood Chain (4663). Nothing was sent.'); return null; }
    const tx = { from: K.account, ...(to ? { to } : {}), data, value: hx(value) };
    try { await K.rpc('eth_call', [tx, 'latest']); }
    catch (e) { HB.toast(`${label}: the chain says this would fail (${reason(e)}). Nothing was sent.`); return null; }
    try { const g = BigInt(await K.rpc('eth_estimateGas', [tx])); tx.gas = hx(g * 13n / 10n + 20000n); } catch (e) {}
    let hash;
    HB.toast(`${label}: confirm in ${K.walletName || 'your wallet'}.`);
    try { hash = await K.provider.request({ method: 'eth_sendTransaction', params: [tx] }); }
    catch (e) {
      if (e.code === 4001) HB.toast(`${label}: rejected in the wallet. Nothing was sent.`);
      else if (netFail(e)) { K.walletRpcOk = false; HB.emit('walletRpc', false); HB.toast(`${label}: nothing was sent. ${RPC_HINT}`); }
      else HB.toast(`${label}: ${e.message || e}`);
      return null;
    }
    HB.toast(`${label}: sent ${HB.short(hash)}, waiting for the block.`);
    const r = await K.wait(hash);
    if (!r) { HB.toast(`${label}: not confirmed yet. Check ${HB.short(hash)} on the explorer.`); return null; }
    if (r.status !== '0x1') { HB.toast(`${label}: reverted in block ${parseInt(r.blockNumber, 16)}.`); return null; }
    HB.toast(`${label}: confirmed in block ${parseInt(r.blockNumber, 16).toLocaleString('en-US')}.`);
    refreshBalances().catch(() => {});
    HB.emit('event', { k: 'tx', who: K.account, txt: label.toLowerCase(), v: HB.short(hash), live: true });
    return r;
  };

  /* ---------- Uniswap maths, exact (BigInt) ---------- */
  const Q96 = 1n << 96n, MAXU256 = (1n << 256n) - 1n;
  const TM = [[0x2n, 0xfff97272373d413259a46990580e213an], [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn], [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n], [0x10n, 0xffcb9843d60f6159c9db58835c926644n], [0x20n, 0xff973b41fa98c081472e6896dfb254c0n], [0x40n, 0xff2ea16466c96a3843ec78b326b52861n], [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n], [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n], [0x200n, 0xf987a7253ac413176f2b074cf7815e54n], [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n], [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n], [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n], [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n], [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n], [0x8000n, 0x31be135f97d08fd981231505542fcfa6n], [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n], [0x20000n, 0x5d6af8dedb81196699c329225ee604n], [0x40000n, 0x2216e584f5fa1ea926041bedfe98n], [0x80000n, 0x48a170391f7dc42444e8fa2n]];
  const sqrtAt = tick => {
    const a = BigInt(Math.abs(tick));
    let r = (a & 1n) ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
    for (const [b, m] of TM) if (a & b) r = (r * m) >> 128n;
    if (tick > 0) r = MAXU256 / r;
    return (r >> 32n) + (r % (1n << 32n) === 0n ? 0n : 1n);
  };
  const L0 = (a, b, amt) => { if (a > b) [a, b] = [b, a]; return b === a ? 0n : amt * (a * b / Q96) / (b - a); };
  const L1 = (a, b, amt) => { if (a > b) [a, b] = [b, a]; return b === a ? 0n : amt * Q96 / (b - a); };
  const liqFor = (p, a, b, x, y) => p <= a ? L0(a, b, x) : p < b ? (() => { const l0 = L0(p, b, x), l1 = L1(a, p, y); return l0 < l1 ? l0 : l1; })() : L1(a, b, y);
  const divUp = (x, y) => (x + y - 1n) / y;
  const amt0 = (a, b, L, up) => { if (a > b) [a, b] = [b, a]; const n = (L << 96n) * (b - a); return up ? divUp(divUp(n, b), a) : n / b / a; };
  const amt1 = (a, b, L, up) => { if (a > b) [a, b] = [b, a]; const n = L * (b - a); return up ? divUp(n, Q96) : n / Q96; };
  const amtsFor = (p, a, b, L, up) => p <= a ? [amt0(a, b, L, up), 0n] : p < b ? [amt0(p, b, L, up), amt1(a, p, L, up)] : [0n, amt1(a, b, L, up)];
  K.math = { sqrtAt, liqFor, amtsFor };
  const priceOfSqrt = (s, d0, d1) => { const x = Number(s) / 2 ** 96; return x * x * 10 ** (d0 - d1); };

  /* ---------- live markets ---------- */
  const poolId = m => E.keccak256(abi.encode(['address', 'address', 'uint24', 'int24', 'address'], [m.c0, m.c1, m.fee, m.spacing, m.hooks || ZERO]));
  K.market = key => K.markets.find(m => m.key === key || lc(m.id) === lc(key));
  const usdOf = (sym, amount) => sym === 'USDG' ? amount : (sym === 'ETH' || sym === 'WETH') ? amount * K.ethUsd : NaN;
  async function readPrices() {
    const ms = K.markets.filter(m => m.v === 4 || m.address);
    const calls = [{ to: C.ethUsdPool, data: iV3.encodeFunctionData('slot0') }];
    ms.forEach(m => {
      if (m.v === 4) calls.push({ to: C.v4.stateView, data: iSv.encodeFunctionData('getSlot0', [m.id]) }, { to: C.v4.stateView, data: iSv.encodeFunctionData('getLiquidity', [m.id]) });
      else calls.push({ to: m.address, data: iV3.encodeFunctionData('slot0') }, { to: m.address, data: iV3.encodeFunctionData('liquidity') });
    });
    const r = await K.multicall(calls);
    if (r[0].ok) K.ethUsd = priceOfSqrt(iV3.decodeFunctionResult('slot0', r[0].data)[0], 18, 6);
    let changed = false;
    ms.forEach((m, i) => {
      const a = r[1 + i * 2], b = r[2 + i * 2];
      if (!a.ok || !b.ok) return;
      let s, L;
      try {
        s = m.v === 4 ? iSv.decodeFunctionResult('getSlot0', a.data) : iV3.decodeFunctionResult('slot0', a.data);
        L = m.v === 4 ? iSv.decodeFunctionResult('getLiquidity', b.data)[0] : iV3.decodeFunctionResult('liquidity', b.data)[0];
      } catch (e) { return; }
      if (s[0] === 0n) return;
      const price = priceOfSqrt(s[0], m.d0, m.d1);
      if (price !== m.price) changed = true;
      Object.assign(m, { sqrtPriceX96: s[0], tick: Number(s[1]), liquidity: L, price, lpFee: m.v === 4 ? Number(s[3]) : m.fee });
    });
    if (changed) syncPools();
  }
  // Mirror live markets into HB.pools, the list the ladder and the other pages use.
  function syncPools() {
    let added = false;
    K.markets.forEach(m => {
      if (!(m.price > 0)) return;
      let p = HB.pools.find(x => x.id === m.key);
      const fee = (m.fee & 0x800000 ? m.lpFee || 0 : m.fee) / 1e4;
      if (!p) {
        p = { id: m.key, t0: m.s0, t1: m.s1, d0: m.d0, d1: m.d1, v: m.v, fee, sp: m.spacing, vol: 0.03 };
        const at = HB.pools.findIndex(x => !x.live);
        HB.pools.splice(at < 0 ? HB.pools.length : at, 0, p);
        added = true;
      }
      Object.assign(p, { live: m, price: m.price, t0: m.s0, t1: m.s1, v: m.v, fee, dyn: !!(m.fee & 0x800000), hooks: m.hooks && lc(m.hooks) !== lc(ZERO) ? m.hooks : '', sp: m.spacing, d0: m.d0, d1: m.d1 });
    });
    if (added) HB.emit('pools');
    HB.emit('prices');
  }

  /* ---------- GeckoTerminal: the pool list and minute-and-longer candles ---------- */
  const gcache = {};
  let gWait = 0;
  async function gecko(path, ttl = 60000) {
    const c = gcache[path];
    if (c && Date.now() - c.t < ttl) return c.v;
    if (Date.now() < gWait) { if (c) return c.v; throw new Error('GeckoTerminal is rate limiting; backing off'); }
    try {
      const r = await fetch(C.gecko + path, { headers: { accept: 'application/json' } });
      if (r.status === 429) gWait = Date.now() + 65000;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const v = await r.json();
      gcache[path] = { t: Date.now(), v };
      return v;
    } catch (e) { if (e instanceof TypeError) gWait = Date.now() + 65000; if (c) return c.v; throw e; }
  }
  K.geckoPools = async (page = 1) => {
    try {
      const j = await gecko(`/pools?page=${page}&include=base_token,quote_token,dex`);
      const inc = {};
      (j.included || []).forEach(x => { inc[x.id] = x; });
      const tok = id => { const t = inc[id]; return t ? { address: t.attributes.address, symbol: String(t.attributes.symbol || '?').slice(0, 16), name: String(t.attributes.name || '').slice(0, 64) } : { address: (id || '').split('_')[1] || '', symbol: '?' }; };
      return (j.data || []).map(p => {
        const a = p.attributes, r = p.relationships || {}, dex = (r.dex && r.dex.data && r.dex.data.id) || '';
        const fee = (String(a.name).match(/([0-9.]+)%/) || [])[1];
        return {
          id: p.id, address: a.address, name: String(a.name || '').slice(0, 80), dex, v: /v4/i.test(dex) || (a.address || '').length === 66 ? 4 : /v3/i.test(dex) ? 3 : 0,
          fee: fee ? +fee : null, base: tok(r.base_token && r.base_token.data.id), quote: tok(r.quote_token && r.quote_token.data.id),
          priceUsd: +a.base_token_price_usd || NaN, priceQuote: +a.base_token_price_quote_token || NaN,
          vol24: +(a.volume_usd || {}).h24 || 0, tvl: +a.reserve_in_usd || 0, ch24: +(a.price_change_percentage || {}).h24 || 0, created: a.pool_created_at,
        };
      });
    } catch (e) { return []; }
  };
  K.geckoOhlcv = async (address, tf = 'minute', aggregate = 1, limit = 200) => {
    const j = await gecko(`/pools/${address}/ohlcv/${tf}?aggregate=${aggregate}&limit=${limit}&currency=token`, 30000);
    return ((j.data && j.data.attributes && j.data.attributes.ohlcv_list) || []).map(r => r.map(Number)).sort((a, b) => a[0] - b[0]);
  };
  // Add Uniswap pools from the GeckoTerminal list as live markets. A v3 pool must come from the Uniswap v3 factory
  // (other v3-style DEXes on this chain are left out: the ladder mints through Uniswap's position managers only).
  // A v4 pool key is not in the list, so it is read from the pool's own Initialize event, found by its creation time.
  async function blockAt(ts) {
    let lo = 1, hi = K.head;
    for (let i = 0; i < 40 && hi - lo > 50; i++) {
      const mid = Math.floor((lo + hi) / 2);
      const t = parseInt((await K.rpc('eth_getBlockByNumber', [hx(mid), false])).timestamp, 16);
      if (t < ts) lo = mid; else hi = mid;
    }
    return lo;
  }
  async function v4Key(p) {
    const ts = Math.floor(Date.parse(p.created) / 1000);
    if (!ts) return null;
    const b = await blockAt(ts);
    const logs = await K.logs({ address: C.v4.poolManager, topics: [T_INIT, p.address], fromBlock: Math.max(1, b - 150), toBlock: b + 450 });
    if (!logs.length) return null;
    const l = logs[0], d = abi.decode(['uint24', 'int24', 'address', 'uint160', 'int24'], l.data);
    return { c0: '0x' + l.topics[2].slice(26), c1: '0x' + l.topics[3].slice(26), fee: Number(d[0]), spacing: Number(d[1]), hooks: d[2] };
  }
  const seen = new Set();
  async function discover() {
    const list = (await K.geckoPools(1)).concat(await K.geckoPools(2));
    const fresh = list.filter(p => p.v && !seen.has(lc(p.address)) && !K.markets.some(m => lc(m.id) === lc(p.address))).slice(0, 30);
    fresh.forEach(p => seen.add(lc(p.address)));
    const v3 = fresh.filter(p => p.v === 3 && /^0x[0-9a-fA-F]{40}$/.test(p.address));
    const calls = [];
    v3.forEach(p => ['token0', 'token1', 'fee', 'tickSpacing', 'factory'].forEach(f => calls.push({ to: p.address, data: iV3.encodeFunctionData(f) })));
    const r = await K.multicall(calls);
    const add = async (p, k) => {
      const [t0, t1] = await Promise.all([K.token(k.c0), K.token(k.c1)]);
      K.markets.push({ key: `v${p.v}-` + lc(p.address).slice(2, 10), v: p.v, ...(p.v === 3 ? { address: p.address } : {}), id: p.address, ...k, s0: t0.symbol, s1: t1.symbol, d0: t0.decimals, d1: t1.decimals, vol24: p.vol24, tvl: p.tvl, ch24: p.ch24, dex: p.dex, src: 'gecko' });
    };
    for (let i = 0; i < v3.length; i++) {
      const g = (k, f) => { try { return r[i * 5 + k].ok ? iV3.decodeFunctionResult(f, r[i * 5 + k].data)[0] : null; } catch (e) { return null; } };
      if (lc(g(4, 'factory')) !== lc(C.v3.factory)) continue;
      const c0 = g(0, 'token0'), c1 = g(1, 'token1');
      if (c0 && c1) await add(v3[i], { c0, c1, fee: Number(g(2, 'fee')), spacing: Number(g(3, 'tickSpacing')) });
    }
    for (const p of fresh.filter(p => p.v === 4 && /^0x[0-9a-fA-F]{64}$/.test(p.address)).slice(0, 3)) {
      try {
        const ck = 'hb.v4key.' + lc(p.address);
        const k = ls.get(ck, null) || await v4Key(p);
        if (k && lc(poolId(k)) === lc(p.address)) { ls.set(ck, k); await add(p, k); }
      } catch (e) {}
    }
    await readPrices();
  }

  /* ---------- the Swap index: 5s and 30s candles built here from on-chain events ---------- */
  const idx = {};
  const blockTime = b => K.headT ? K.headT - (K.head - b) * C.blockTime : Date.now() / 1000;
  function ingest(m, logs) {
    const x = idx[m.key];
    logs.forEach(l => {
      const b = parseInt(l.blockNumber, 16);
      let a0, a1, sq;
      if (m.v === 4) [a0, a1, sq] = abi.decode(['int128', 'int128', 'uint160', 'uint128', 'int24', 'uint24'], l.data);
      else [a0, a1, sq] = abi.decode(['int256', 'int256', 'uint160', 'uint128', 'int24'], l.data);
      const s = { block: b, tx: l.transactionHash, t: blockTime(b), price: priceOfSqrt(sq, m.d0, m.d1), a0: Number(a0) / 10 ** m.d0, a1: Number(a1) / 10 ** m.d1, sender: '0x' + l.topics[2].slice(26) };
      x.swaps.push(s);
      HB.emit('swap', { key: m.key, ...s });
    });
    if (x.swaps.length > 6000) x.swaps.splice(0, x.swaps.length - 6000);
  }
  const filterOf = m => m.v === 4 ? { address: C.v4.poolManager, topics: [T_SWAP4, m.id] } : { address: m.address, topics: [T_SWAP3] };
  K.watch = async (key, back = 5400) => {
    const m = K.market(key);
    if (!m || idx[m.key]) return;
    const x = idx[m.key] = { swaps: [], from: 0, ready: false };
    if (!K.head) await headTick();
    const from = K.head - back;
    x.from = K.head + 1;
    try { ingest(m, await K.logs({ ...filterOf(m), fromBlock: from, toBlock: K.head })); } catch (e) {}
    x.ready = true;
    HB.emit('swap', { key: m.key, backfill: true });
  };
  async function follow() {
    for (const key of Object.keys(idx)) {
      const m = K.market(key), x = idx[key];
      if (!x.ready || x.from > K.head) continue;
      const to = Math.min(K.head, x.from + C.logSpan * 4 - 1);
      try { ingest(m, await K.logs({ ...filterOf(m), fromBlock: x.from, toBlock: to })); x.from = to + 1; } catch (e) {}
    }
  }
  K.swaps = key => { const m = K.market(key); return m && idx[m.key] ? idx[m.key].swaps : []; };
  K.candles = (key, res = 5) => {
    const out = [];
    let c = null;
    K.swaps(key).forEach(s => {
      const t = Math.floor(s.t / res) * res;
      if (!c || c.t !== t) { c = { t, o: c ? c.c : s.price, h: s.price, l: s.price, c: s.price, v: 0, n: 0 }; c.h = Math.max(c.o, s.price); c.l = Math.min(c.o, s.price); out.push(c); }
      c.h = Math.max(c.h, s.price); c.l = Math.min(c.l, s.price); c.c = s.price; c.v += Math.abs(s.a1); c.n++;
    });
    return out;
  };

  /* ---------- stock prices from the Chainlink feeds the stock list names ---------- */
  const spc = {};
  K.stockPrices = async syms => {
    const list = (window.HB_STOCKS || []).filter(s => s.feed && (!syms || syms.includes(s.s)) && !(spc[s.s] && Date.now() - spc[s.s].at < 30000));
    if (list.length) {
      const r = await K.multicall(list.flatMap(s => [{ to: s.feed, data: iFeed.encodeFunctionData('latestRoundData') }, { to: s.feed, data: iFeed.encodeFunctionData('decimals') }]));
      list.forEach((s, i) => {
        if (!r[i * 2].ok || !r[i * 2 + 1].ok) return;
        const d = iFeed.decodeFunctionResult('latestRoundData', r[i * 2].data), dec = Number(iFeed.decodeFunctionResult('decimals', r[i * 2 + 1].data)[0]);
        spc[s.s] = { usd: Number(d[1]) / 10 ** dec, updated: Number(d[3]), at: Date.now() };
      });
    }
    const out = {};
    (window.HB_STOCKS || []).forEach(s => { if (spc[s.s] && (!syms || syms.includes(s.s))) out[s.s] = { usd: spc[s.s].usd, updated: spc[s.s].updated }; });
    return out;
  };

  /* ---------- positions ---------- */
  const v4ids = acc => ls.get('hb.v4.' + lc(acc), []);
  K.addPosition = (v, id) => { if (!K.account || v !== 4) return; const l = v4ids(K.account); if (!l.includes(String(id))) l.push(String(id)); ls.set('hb.v4.' + lc(K.account), l); HB.emit('positions'); };
  const sgn24 = x => x >= 0x800000 ? x - 0x1000000 : x;
  K.positions = async acc => {
    if (!acc) return [];
    const out = [];
    const n = Number(BigInt(await K.call(C.v3.npm, iNpm.encodeFunctionData('balanceOf', [acc]))));
    const ids3 = (await K.multicall(Array.from({ length: Math.min(n, 60) }, (_, i) => ({ to: C.v3.npm, data: iNpm.encodeFunctionData('tokenOfOwnerByIndex', [acc, i]) })))).filter(r => r.ok).map(r => BigInt(r.data));
    const p3 = await K.multicall(ids3.map(id => ({ to: C.v3.npm, data: iNpm.encodeFunctionData('positions', [id]) })));
    const pools = {};
    for (let i = 0; i < ids3.length; i++) {
      if (!p3[i].ok) continue;
      const p = iNpm.decodeFunctionResult('positions', p3[i].data);
      if (p.liquidity === 0n && p.tokensOwed0 === 0n && p.tokensOwed1 === 0n) continue;
      out.push({ v: 3, tokenId: ids3[i].toString(), c0: p.token0, c1: p.token1, fee: Number(p.fee), tickLower: Number(p.tickLower), tickUpper: Number(p.tickUpper), liquidity: p.liquidity });
    }
    const ids4 = v4ids(acc);
    const r4 = await K.multicall(ids4.flatMap(id => [{ to: C.v4.posm, data: iPosm.encodeFunctionData('ownerOf', [id]) }, { to: C.v4.posm, data: iPosm.encodeFunctionData('getPoolAndPositionInfo', [id]) }, { to: C.v4.posm, data: iPosm.encodeFunctionData('getPositionLiquidity', [id]) }]));
    ids4.forEach((id, i) => {
      const [o, info, liq] = [r4[i * 3], r4[i * 3 + 1], r4[i * 3 + 2]];
      if (!o.ok || lc(iPosm.decodeFunctionResult('ownerOf', o.data)[0]) !== lc(acc) || !info.ok) return;
      const [key, inf] = iPosm.decodeFunctionResult('getPoolAndPositionInfo', info.data);
      out.push({ v: 4, tokenId: id, c0: key.currency0, c1: key.currency1, fee: Number(key.fee), spacing: Number(key.tickSpacing), hooks: key.hooks, tickLower: sgn24(Number((inf >> 8n) & 0xffffffn)), tickUpper: sgn24(Number((inf >> 32n) & 0xffffffn)), liquidity: liq.ok ? BigInt(liq.data) : 0n });
    });
    return value(out);
  };

  // Price positions from the chain: amounts from liquidity, range and the pool's price, valued with USDG at par and
  // ETH/WETH at the WETH/USDG v3 reference. A pool's own price never values what it holds.
  async function value(out) {
    const pools = {};
    if (!K.ethUsd) await readPrices().catch(() => {});
    for (const p of out) {
      if (p.tickLower == null) { p.priced = false; continue; }
      const [t0, t1] = await Promise.all([K.token(p.c0), K.token(p.c1)]);
      Object.assign(p, { s0: t0.symbol, s1: t1.symbol, d0: t0.decimals, d1: t1.decimals });
      let sq = 0n;
      if (p.v === 4) {
        const id = poolId({ c0: p.c0, c1: p.c1, fee: p.fee, spacing: p.spacing, hooks: p.hooks });
        p.poolId = id;
        try { sq = iSv.decodeFunctionResult('getSlot0', await K.call(C.v4.stateView, iSv.encodeFunctionData('getSlot0', [id])))[0]; } catch (e) {}
      } else {
        const k = [p.c0, p.c1, p.fee].join();
        if (!pools[k]) pools[k] = iV3f.decodeFunctionResult('getPool', await K.call(C.v3.factory, iV3f.encodeFunctionData('getPool', [p.c0, p.c1, p.fee])))[0];
        p.pool = pools[k];
        try { sq = iV3.decodeFunctionResult('slot0', await K.call(p.pool, iV3.encodeFunctionData('slot0')))[0]; } catch (e) {}
      }
      const m = K.markets.find(x => x.v === p.v && lc(x.c0) === lc(p.c0) && lc(x.c1) === lc(p.c1) && x.fee === p.fee);
      p.key = m && m.key;
      if (!sq) { p.priced = false; continue; }
      const [a0, a1] = amtsFor(sq, sqrtAt(p.tickLower), sqrtAt(p.tickUpper), p.liquidity, false);
      p.amount0 = Number(a0) / 10 ** p.d0; p.amount1 = Number(a1) / 10 ** p.d1;
      p.price = priceOfSqrt(sq, p.d0, p.d1);
      const tc = Math.floor(Math.log(Number(sq) ** 2 / 2 ** 192) / Math.log(1.0001));
      p.inRange = tc >= p.tickLower && tc < p.tickUpper;
      const u0 = usdOf(p.s0, p.amount0), u1 = usdOf(p.s1, p.amount1);
      p.priced = isFinite(u0) || isFinite(u1);
      p.usd = (isFinite(u0) ? u0 : 0) + (isFinite(u1) ? u1 : 0);
      p.partial = p.priced && !(isFinite(u0) && isFinite(u1));
    }
    return out;
  }
  // [{v, tokenId}] → the same objects with owner, amounts and usd filled in (for pledged positions of anyone)
  K.valuePositions = async list => {
    const calls = [];
    list.forEach(x => {
      if (+x.v === 4) calls.push({ to: C.v4.posm, data: iPosm.encodeFunctionData('ownerOf', [x.tokenId]) }, { to: C.v4.posm, data: iPosm.encodeFunctionData('getPoolAndPositionInfo', [x.tokenId]) }, { to: C.v4.posm, data: iPosm.encodeFunctionData('getPositionLiquidity', [x.tokenId]) });
      else calls.push({ to: C.v3.npm, data: iNpm.encodeFunctionData('ownerOf', [x.tokenId]) }, { to: C.v3.npm, data: iNpm.encodeFunctionData('positions', [x.tokenId]) }, { to: C.v3.npm, data: iNpm.encodeFunctionData('ownerOf', [x.tokenId]) });
    });
    const r = await K.multicall(calls);
    const out = list.map((x, i) => {
      const [o, info, liq] = [r[i * 3], r[i * 3 + 1], r[i * 3 + 2]];
      const p = { v: +x.v, tokenId: String(x.tokenId), owner: null };
      try {
        if (o.ok) p.owner = (+x.v === 4 ? iPosm : iNpm).decodeFunctionResult('ownerOf', o.data)[0];
        if (!info.ok) return p;
        if (+x.v === 4) {
          const [key, inf] = iPosm.decodeFunctionResult('getPoolAndPositionInfo', info.data);
          Object.assign(p, { c0: key.currency0, c1: key.currency1, fee: Number(key.fee), spacing: Number(key.tickSpacing), hooks: key.hooks, tickLower: sgn24(Number((inf >> 8n) & 0xffffffn)), tickUpper: sgn24(Number((inf >> 32n) & 0xffffffn)), liquidity: liq.ok ? BigInt(liq.data) : 0n });
        } else {
          const q = iNpm.decodeFunctionResult('positions', info.data);
          Object.assign(p, { c0: q.token0, c1: q.token1, fee: Number(q.fee), tickLower: Number(q.tickLower), tickUpper: Number(q.tickUpper), liquidity: q.liquidity });
        }
      } catch (e) {}
      return p;
    });
    return value(out);
  };

  /* ---------- the ladder mint ---------- */
  const units = (x, d) => E.parseUnits((Math.max(0, +x || 0)).toFixed(d), d);
  async function ensureApproval(token, spender, amount, sym, step) {
    const have = BigInt(await K.call(token, iErc.encodeFunctionData('allowance', [K.account, spender])));
    if (have >= amount) return true;
    return !!(await K.send({ to: token, data: iErc.encodeFunctionData('approve', [spender, amount]), label: `${step}: let ${lc(spender) === lc(C.permit2) ? 'Permit2' : lc(spender) === lc(C.hoodimus.launch) ? 'HoodimusLaunch' : lc(spender) === lc(C.hoodimus.router) ? 'HoodimusRouter' : 'the position manager'} take ${sym}` }));
  }
  async function ensurePermit2(token, amount, sym, step) {
    const r = iP2.decodeFunctionResult('allowance', await K.call(C.permit2, iP2.encodeFunctionData('allowance', [K.account, token, C.v4.posm])));
    if (r[0] >= amount && Number(r[1]) > Date.now() / 1000 + 120) return true;
    return !!(await K.send({ to: C.permit2, data: iP2.encodeFunctionData('approve', [token, C.v4.posm, amount, Math.floor(Date.now() / 1000) + 1800]), label: `${step}: let the v4 position manager pull ${sym} through Permit2` }));
  }
  K.mintLadder = async (plan, st) => {
    const P = plan.P, m = P.live;
    if (!m) { HB.toast('This market has not been read from Robinhood Chain yet. Nothing to mint.'); return false; }
    if (!K.account && !(await K.connect())) return false;
    if (!(await K.ensureChain().catch(() => false))) { HB.toast('Switch your wallet to Robinhood Chain (4663) first.'); return false; }
    HB.toast('Preparing the ladder: reading the pool and your balances…');
    await readPrices().catch(() => {}); // the last read price is fine to build from; the chain re-checks it
    const sq = m.sqrtPriceX96;
    const A0 = units(st.a0, m.d0), A1 = units(st.a1, m.d1);
    const g0 = plan.live.filter(b => b.a0 > 0), g1 = plan.live.filter(b => b.a1 > 0);
    const split = (g, A, k) => {
      const W = g.map(b => BigInt(Math.max(1, Math.round(b.w * 1e6)))), sum = W.reduce((a, b) => a + b, 0n);
      let left = A;
      g.forEach((b, i) => { const v = i === g.length - 1 ? left : A * W[i] / sum; b[k] = v; left -= v; });
    };
    plan.live.forEach(b => { b.x0 = 0n; b.x1 = 0n; });
    split(g0, A0, 'x0'); split(g1, A1, 'x1');
    const bins = [];
    plan.live.forEach(b => {
      const a = sqrtAt(b.tl), z = sqrtAt(b.tu);
      let L = liqFor(sq, a, z, b.x0, b.x1);
      if (m.v === 4) L = L * 9999n / 10000n;
      if (L > 0n) bins.push({ b, L, a, z });
    });
    if (!bins.length) { HB.toast('At the current price these amounts mint nothing. Widen the range or add funds.'); return false; }
    const need0 = bins.reduce((s, x) => s + x.b.x0, 0n), need1 = bins.reduce((s, x) => s + x.b.x1, 0n);
    const [b0, b1] = await Promise.all([K.balanceOf(m.c0, K.account), K.balanceOf(m.c1, K.account)]);
    if (b0 < need0 || b1 < need1) { HB.toast(`Not enough ${b0 < need0 ? m.s0 : m.s1} in ${HB.short(K.account)} for this ladder.`); return false; }
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
    const native0 = lc(m.c0) === lc(ZERO);
    let to, data, value = 0n, step = 1;
    const steps = (native0 ? 0 : need0 > 0n ? (m.v === 4 ? 2 : 1) : 0) + (need1 > 0n ? (m.v === 4 ? 2 : 1) : 0) + 1;
    const label = s => `Step ${step++} of ${steps}`;
    if (m.v === 4) {
      for (const [tkn, amt, sym] of [[m.c0, need0, m.s0], [m.c1, need1, m.s1]]) {
        if (amt === 0n || lc(tkn) === lc(ZERO)) continue;
        if (!(await ensureApproval(tkn, C.permit2, amt, sym, label()))) return false;
        if (!(await ensurePermit2(tkn, amt, sym, label()))) return false;
      }
      const key = [m.c0, m.c1, m.fee, m.spacing, m.hooks || ZERO];
      const acts = [], params = [];
      bins.forEach(x => {
        acts.push(0x02);
        params.push(abi.encode(['(address,address,uint24,int24,address)', 'int24', 'int24', 'uint256', 'uint128', 'uint128', 'address', 'bytes'], [key, x.b.tl, x.b.tu, x.L, x.b.x0, x.b.x1, K.account, '0x']));
      });
      acts.push(0x0d); params.push(abi.encode(['address', 'address'], [m.c0, m.c1]));
      if (native0) { acts.push(0x14); params.push(abi.encode(['address', 'address'], [ZERO, K.account])); value = need0; }
      const unlock = abi.encode(['bytes', 'bytes[]'], [E.hexlify(new Uint8Array(acts)), params]);
      to = C.v4.posm; data = iPosm.encodeFunctionData('modifyLiquidities', [unlock, deadline]);
    } else {
      for (const [tkn, amt, sym] of [[m.c0, need0, m.s0], [m.c1, need1, m.s1]]) if (amt > 0n && !(await ensureApproval(tkn, C.v3.npm, amt, sym, label()))) return false;
      const calls = bins.map(x => iNpm.encodeFunctionData('mint', [{ token0: m.c0, token1: m.c1, fee: m.fee, tickLower: x.b.tl, tickUpper: x.b.tu, amount0Desired: x.b.x0, amount1Desired: x.b.x1, amount0Min: 0n, amount1Min: 0n, recipient: K.account, deadline }]));
      to = C.v3.npm; data = iNpm.encodeFunctionData('multicall', [calls]);
    }
    const r = await K.send({ to, data, value, label: `${label()}: mint ${bins.length} positions in ${m.s0}/${m.s1}` });
    if (!r) return false;
    const ids = r.logs.filter(l => lc(l.address) === lc(to) && l.topics[0] === T_XFER && /^0x0{64}$/.test(l.topics[1])).map(l => BigInt(l.topics[3]).toString());
    if (m.v === 4) ids.forEach(id => K.addPosition(4, id));
    HB.toast(`${ids.length || bins.length} positions minted to ${HB.short(K.account)} in block ${HB.int(parseInt(r.blockNumber, 16))}.`);
    HB.emit('event', { k: 'ladder', who: K.account, txt: `laddered ${bins.length} bins into ${m.s0}/${m.s1}`, v: HB.short(r.transactionHash), live: true });
    HB.emit('positions');
    return true;
  };

  /* ---------- launching a coin through HoodimusLaunch ---------- */
  // o: {name, symbol, image, note, supply (whole tokens), coinIntoPool (whole tokens), pair ('ETH' or an address),
  //     pairAmount (in the pair's units, as typed), fee (100|500|3000|10000), burnLp}
  K.launchCoin = async o => {
    const L = C.hoodimus.launch;
    if (!L || !window.HB_ABI) { HB.toast('HoodimusLaunch is not deployed yet. Deploy it from the manual first.'); return null; }
    if (!K.account && !(await K.connect())) return null;
    const iL = I(window.HB_ABI.launch);
    const eth = o.pair === 'ETH' || lc(o.pair) === lc(ZERO);
    const pair = eth ? ZERO : o.pair;
    const pt = eth ? { decimals: 18, symbol: 'ETH' } : await K.token(pair);
    const pairAmount = E.parseUnits(String(o.pairAmount), pt.decimals);
    const supply = BigInt(o.supply), coinIntoPool = BigInt(o.coinIntoPool) * 10n ** 18n;
    if (!eth && !(await ensureApproval(pair, L, pairAmount, pt.symbol, 'Step 1 of 2'))) return null;
    const data = iL.encodeFunctionData('launch', [{ name: o.name, symbol: o.symbol, image: o.image || '', note: o.note || '', supply, coinIntoPool, pair, pairAmount, fee: o.fee, burnLp: !!o.burnLp }]);
    const r = await K.send({ to: L, data, value: eth ? pairAmount : 0n, label: `${eth ? 'Launch' : 'Step 2 of 2'}: deploy ${o.symbol} and its pool` });
    if (!r) return null;
    const ev = r.logs.map(l => { try { return lc(l.address) === lc(L) ? iL.parseLog(l) : null; } catch (e) { return null; } }).find(x => x && x.name === 'Launched');
    return ev ? { id: ev.args.id, coin: ev.args.coin, pool: ev.args.pool, tokenId: ev.args.tokenId, burned: ev.args.burned, tx: r.transactionHash } : { tx: r.transactionHash };
  };

  // The L1 block a contract would see now: the last one read, plus one per 12 s since then.
  K.l1Now = () => K.l1Head ? K.l1Head + Math.floor((Date.now() - K.l1At) / 12000) : 0;
  // Age in days of a block number recorded by a contract (createdBlock, joinedBlock), which is an L1 block.
  K.l1AgeDays = b => K.l1Head && b ? Math.max(0, (K.l1Now() - b) * 12 / 86400) : 0;

  /* ---------- the heartbeat ---------- */
  async function headTick() {
    const h = parseInt(await K.rpc('eth_blockNumber'), 16);
    if (h !== K.head) {
      if (!K.headT || h - K.head > 200 || Math.random() < 0.05) {
        const b = await K.rpc('eth_getBlockByNumber', [hx(h), false]);
        K.headT = parseInt(b.timestamp, 16);
        // Arbitrum Orbit: block.number inside a contract is the parent chain's block, carried here as l1BlockNumber.
        if (b.l1BlockNumber) { K.l1Head = parseInt(b.l1BlockNumber, 16); K.l1At = Date.now(); }
      } else K.headT += (h - K.head) * C.blockTime;
      K.head = h;
    }
  }
  let keysChecked = false, beat = 0;
  async function tick() {
    if (document.hidden && beat) return;
    try {
      await headTick();
      if (!keysChecked) { keysChecked = true; K.keysLive = !!(C.hoodimus.keys && await K.code(C.hoodimus.keys)); }
      K.status = K.keysLive ? 'live' : 'terminal';
      if (beat % 4 === 0) await readPrices().catch(() => {});
      if (beat % 10 === 0 && K.account) refreshBalances().catch(() => {});
      if (beat % 120 === 15) discover().catch(() => {});
      if (beat % 2 === 0) await follow();
    } catch (e) { K.status = 'offline'; }
    beat++;
    emitChain();
  }
  HB.init.push(() => {
    tick();
    setInterval(tick, 1000);
    autoConnect();
  });
})();
