/* hoodimus.finance: HB.keys, one facade over HoodimusKeys.
   live    HB_CONFIG.hoodimus.keys is set and holds code: every read is an eth_call, every write goes to the wallet
   Every method returns a Promise. Amounts in ETH are Numbers for display; anything sent on chain is a BigInt in wei. */
(() => {
  const C = window.HB_CONFIG || { hoodimus: {} };
  const WEI = 10n ** 18n, FEE_BPS = 500n, MAX_MEMBERS = 64, MAX_TRADE = 1000, EARLY_SEATS = 8, EARLY_SUPPLY = 25;
  const SUBJ = 'tuple(uint256 id, uint8 kind, address owner, string name, uint256 supply, uint256 peakSupply, uint256 memberCount, uint256 accrued, uint256 claimed, uint256 pledgeCount, uint64 createdBlock)';
  // Mirrors contracts/IHoodimusKeys.sol; used only until js/abi.js carries the compiled ABI.
  const FRAG = [
    'function PROTOCOL_FEE_BPS() view returns (uint256)', 'function SUBJECT_FEE_BPS() view returns (uint256)',
    'function MAX_MEMBERS() view returns (uint256)', 'function MAX_TRADE() view returns (uint256)',
    'function V3_NPM() view returns (address)', 'function V4_POSM() view returns (address)',
    'function foundHood(string name) returns (uint256)', 'function claimProfile(string name) returns (uint256)',
    'function profileOf(address trader) view returns (uint256)', 'function subjectCount() view returns (uint256)',
    `function getSubject(uint256 id) view returns (${SUBJ})`,
    `function subjectsPage(uint256 start, uint256 count) view returns (${SUBJ}[])`,
    'function getPrice(uint256 supply, uint256 amount) pure returns (uint256)',
    'function getBuyPriceAfterFee(uint256 id, uint256 amount) view returns (uint256)',
    'function getSellPriceAfterFee(uint256 id, uint256 amount) view returns (uint256)',
    'function keysOf(uint256 id, address holder) view returns (uint256)',
    'function buyKeys(uint256 id, uint256 amount) payable', 'function sellKeys(uint256 id, uint256 amount, uint256 minPayout)',
    'function members(uint256 hood) view returns (address[])', 'function isMember(uint256 hood, address who) view returns (bool)',
    'function joinedBlock(uint256 hood, address who) view returns (uint256)',
    'function addMember(uint256 hood, address member)', 'function removeMember(uint256 hood, address member)',
    'function handOwnership(uint256 hood, address member)',
    'function pendingRevenue(uint256 hood, address member) view returns (uint256)', 'function claim(uint256 hood)',
    'function withdrawable(address account) view returns (uint256)', 'function withdraw()',
    'function pledges(uint256 id) view returns (tuple(address member, uint8 version, uint256 tokenId)[])',
    'function pledgedTo(uint8 version, uint256 tokenId) view returns (uint256)',
    'function pledge(uint256 id, uint8 version, uint256 tokenId)', 'function unpledge(uint8 version, uint256 tokenId)',
    'function post(uint256 id, string text)', 'function lastPostBlock(address author) view returns (uint256)',
    'function feeDestination() view returns (address)', 'function setFeeDestination(address to)', 'function payProtocol()',
    'event SubjectCreated(uint256 indexed id, uint8 kind, address indexed owner, string name)',
    'event Trade(uint256 indexed subject, address indexed trader, bool isBuy, uint256 amount, uint256 ethAmount, uint256 protocolFee, uint256 subjectFee, uint256 supply)',
    'event Post(uint256 indexed subject, address indexed author, string text)',
    'event MemberAdded(uint256 indexed hood, address indexed member)',
    'event MemberRemoved(uint256 indexed hood, address indexed member, uint256 settled)',
    'event OwnershipHanded(uint256 indexed hood, address indexed from, address indexed to)',
    'event Claimed(uint256 indexed hood, address indexed member, uint256 amount)',
    'event Withdrawn(address indexed account, uint256 amount)',
    'event Pledged(uint256 indexed subject, address indexed member, uint8 version, uint256 tokenId)',
    'event Unpledged(uint256 indexed subject, address indexed member, uint8 version, uint256 tokenId)',
    'event FeeDestinationChanged(address indexed from, address indexed to)',
  ];

  const bytes = s => new TextEncoder().encode(s).length;
  const eth = w => Number(w) / 1e18;
  const lc = a => String(a || '').toLowerCase();
  const fail = msg => { const e = new Error(msg); e.rule = true; throw e; };
  // Validation shared by both backends, worded as the contract's rules.
  const checkName = name => {
    const n = String(name || '').trim().replace(/\s+/g, ' ');
    const b = bytes(n);
    if (b < 1 || b > 64) fail('A name is 1 to 64 bytes.');
    if (/[\u0000-\u001f\u007f]/.test(n)) fail('A name cannot hold control characters.');
    return n;
  };
  const checkPost = text => {
    const t = String(text || '').trim(), b = bytes(t);
    if (b < 1) fail('Write something first.');
    if (b > 280) fail(`Posts are 1 to 280 bytes. This one is ${b}.`);
    return t;
  };
  const checkN = n => {
    n = Math.floor(+n);
    if (!(n >= 1 && n <= MAX_TRADE)) fail('Trade 1 to 1,000 keys at a time.');
    return n;
  };
  const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(String(a || '').trim());
  // price + 5% protocol + 5% subject, exactly as the contract: fees on the gross curve price
  const quoteOf = (side, supply, n) => {
    const s = BigInt(supply), k = BigInt(n);
    if (side === 'buy') {
      const p = HB.kp(s, k), f = p * FEE_BPS / 10000n;
      return { side, n, ok: true, wei: p + 2n * f, p, pf: f, sf: f };
    }
    if (k >= s) return { side, n, ok: false, reason: 'Supply never reaches zero: the last key cannot be sold.', wei: 0n, p: 0n, pf: 0n, sf: 0n };
    const p = HB.kp(s - k, k), f = p * FEE_BPS / 10000n;
    return { side, n, ok: true, wei: p - 2n * f, p, pf: f, sf: f };
  };
  const shapeQuote = q => ({ ...q, price: eth(q.p), protoFee: eth(q.pf), subjFee: eth(q.sf), total: eth(q.wei), min: q.side === 'sell' ? eth(q.wei * 99n / 100n) : 0, minWei: q.wei * 99n / 100n });
  const early = s => s.kind === 'hood' && s.members < EARLY_SEATS && s.peak < EARLY_SUPPLY;

  /* ================= live backend ================= */
  const LIVE = (() => {
    let ifc = null;
    const I = () => {
      if (ifc) return ifc;
      const A = window.HB_ABI && (HB_ABI.keys && (HB_ABI.keys.abi || HB_ABI.keys));
      ifc = new ethers.Interface(Array.isArray(A) && A.length ? A : FRAG);
      return ifc;
    };
    const addr = () => C.hoodimus.keys;
    const head = () => (HB.chain && HB.chain.head) || 0;
    const call = async (fn, args = []) => {
      const data = await HB.chain.call(addr(), I().encodeFunctionData(fn, args), HB.chain.account || undefined);
      const r = I().decodeFunctionResult(fn, data);
      return r.length === 1 ? r[0] : r;
    };
    const send = (fn, args, label, value) => HB.chain.send({ to: addr(), data: I().encodeFunctionData(fn, args), value: value ? '0x' + value.toString(16) : undefined, label });
    const sid = id => BigInt(id);
    const kinds = ['hood', 'trader'];
    const norm = s => {
      const o = {
        id: String(s.id), kind: kinds[Number(s.kind)] || 'hood', name: s.name, owner: s.owner, supply: Number(s.supply), peak: Number(s.peakSupply),
        members: Number(s.memberCount), accrued: eth(s.accrued), claimed: eth(s.claimed), pledgeCount: Number(s.pledgeCount),
        created: Number(s.createdBlock), pledgedUsd: null, src: 'live',
      };
      o.early = early(o);
      return o;
    };
    const subs = {};
    const need = async () => {
      if (!HB.chain || !HB.chain.account) { if (HB.chain && HB.chain.connect) await HB.chain.connect(); else HB.need(); }
      if (!HB.chain || !HB.chain.account) fail('Connect a wallet first.');
      return HB.chain.account;
    };
    // logs: the free RPC answers 100 blocks per call, so feeds read a recent window and grow it on request
    const WINDOW = 6000;
    const feed = { from: 0, to: 0, items: [] };
    const parse = l => {
      try {
        const e = I().parseLog(l); if (!e) return null;
        const a = e.args, b = typeof l.blockNumber === 'string' ? parseInt(l.blockNumber, 16) : Number(l.blockNumber);
        const o = { k: e.name, block: b, tx: l.transactionHash, src: 'live', t: Date.now() - (head() - b) * ((C.blockTime) || 0.11) * 1000 };
        const S = x => String(x);
        switch (e.name) {
          case 'Trade': Object.assign(o, { subject: S(a.subject), who: a.trader, isBuy: a.isBuy, n: Number(a.amount), eth: eth(a.ethAmount), fee: eth(a.subjectFee), supply: Number(a.supply) }); break;
          case 'Post': Object.assign(o, { subject: S(a.subject), who: a.author, text: a.text }); break;
          case 'SubjectCreated': Object.assign(o, { subject: S(a.id), who: a.owner, name: a.name, kind: kinds[Number(a.kind)] }); break;
          case 'MemberAdded': Object.assign(o, { subject: S(a.hood), who: a.member }); break;
          case 'MemberRemoved': Object.assign(o, { subject: S(a.hood), who: a.member, eth: eth(a.settled) }); break;
          case 'OwnershipHanded': Object.assign(o, { subject: S(a.hood), who: a.from, to: a.to }); break;
          case 'Claimed': Object.assign(o, { subject: S(a.hood), who: a.member, eth: eth(a.amount) }); break;
          case 'Withdrawn': Object.assign(o, { who: a.account, eth: eth(a.amount) }); break;
          case 'Pledged': case 'Unpledged': Object.assign(o, { subject: S(a.subject), who: a.member, v: Number(a.version), tokenId: S(a.tokenId) }); break;
          default: return null;
        }
        return o;
      } catch (e) { return null; }
    };
    const readLogs = async (from, to) => {
      if (to < from) return [];
      const ls = await HB.chain.logs({ address: addr(), fromBlock: from, toBlock: to });
      return ls.map(parse).filter(Boolean);
    };
    const floor = () => Math.max(Number(C.hoodimus.keysBlock) || 0, 0);
    // one read at a time: every page that asks while a read is open waits for that read
    let busy = null;
    function sync(back) {
      const run = () => sync1(back);
      busy = (busy || Promise.resolve()).then(run, run).finally(() => {});
      return busy;
    }
    async function sync1(back) {
      const h = head(); if (!h) return feed;
      if (!feed.to) { feed.from = Math.max(floor(), h - WINDOW); feed.to = feed.from - 1; }
      if (back && feed.from > floor()) {
        const nf = Math.max(floor(), feed.from - WINDOW);
        feed.items.push(...await readLogs(nf, feed.from - 1)); feed.from = nf;
      }
      if (h > feed.to) { feed.items.push(...await readLogs(feed.to + 1, h)); feed.to = h; }
      feed.items.sort((a, b) => b.block - a.block || 0);
      return feed;
    };
    return {
      mode: 'live',
      head,
      sync,
      async list() {
        const n = Number(await call('subjectCount'));
        const out = [];
        for (let s = 1; s <= n; s += 100) out.push(...(await call('subjectsPage', [BigInt(s), BigInt(Math.min(100, n - s + 1))])).map(norm));
        return out;
      },
      async get(id) { return norm(await call('getSubject', [sid(id)])); },
      async quoteBuy(id, n) {
        n = checkN(n); const s = await this.get(id), q = quoteOf('buy', s.supply, n);
        try { q.wei = await call('getBuyPriceAfterFee', [sid(id), BigInt(n)]); q.chain = true; } catch (e) { q.chain = false; }
        return shapeQuote(q);
      },
      async quoteSell(id, n) {
        n = checkN(n); const s = await this.get(id), q = quoteOf('sell', s.supply, n);
        if (q.ok) try { q.wei = await call('getSellPriceAfterFee', [sid(id), BigInt(n)]); q.chain = true; } catch (e) { q.chain = false; }
        return shapeQuote(q);
      },
      async keysOf(id, a) { return a ? Number(await call('keysOf', [sid(id), a])) : 0; },
      async buy(id, n) { await need(); const q = await this.quoteBuy(id, n); return send('buyKeys', [sid(id), BigInt(q.n)], `Buy ${q.n} ${q.n === 1 ? 'key' : 'keys'}`, q.wei); },
      async sell(id, n) {
        const a = await need(), q = await this.quoteSell(id, n), s = await this.get(id), mine = await this.keysOf(id, a);
        if (!q.ok) fail(q.reason);
        if (mine < q.n) fail(`You hold ${mine} ${mine === 1 ? 'key' : 'keys'} of ${s.name}.`);
        if (lc(s.owner) === lc(a) && mine - q.n < 1) fail('The owner must always hold at least one key.');
        return send('sellKeys', [sid(id), BigInt(q.n), q.minWei], `Sell ${q.n} ${q.n === 1 ? 'key' : 'keys'}`);
      },
      async found(name) { await need(); return send('foundHood', [checkName(name)], 'Found a hood'); },
      async claimProfile(name) { await need(); return send('claimProfile', [checkName(name)], 'Claim a profile'); },
      async profileOf(a) { const id = a ? await call('profileOf', [a]) : 0n; return id ? String(id) : null; },
      async members(id) {
        const s = await this.get(id), list = await call('members', [sid(id)]);
        const rows = await Promise.all(list.map(async a => ({ addr: a, joined: Number(await call('joinedBlock', [sid(id), a]).catch(() => 0)), owner: lc(a) === lc(s.owner), pending: eth(await call('pendingRevenue', [sid(id), a]).catch(() => 0n)) })));
        return rows;
      },
      async isMember(id, a) { return a ? !!(await call('isMember', [sid(id), a])) : false; },
      async addMember(id, a) {
        const me = await need(), s = await this.get(id); a = String(a || '').trim();
        if (lc(s.owner) !== lc(me)) fail('Only the owner adds members.');
        if (!isAddr(a)) fail('That is not an address.');
        if (s.members >= MAX_MEMBERS) fail('All 64 seats are taken.');
        return send('addMember', [sid(id), a], 'Add a member');
      },
      async removeMember(id, a) {
        const me = await need(), s = await this.get(id);
        if (lc(s.owner) !== lc(me)) fail('Only the owner removes members.');
        if (lc(a) === lc(s.owner)) fail('The owner is always a member and cannot be removed.');
        return send('removeMember', [sid(id), a], 'Remove a member');
      },
      async handOwnership(id, a) {
        const me = await need(), s = await this.get(id);
        if (lc(s.owner) !== lc(me)) fail('Only the owner can hand the hood on.');
        if (!(await this.isMember(id, a))) fail('Ownership can only go to an existing member.');
        return send('handOwnership', [sid(id), a], 'Hand ownership');
      },
      async pendingRevenue(id, a) { return a ? eth(await call('pendingRevenue', [sid(id), a])) : 0; },
      async claim(id) { await need(); return send('claim', [sid(id)], 'Claim your share'); },
      async withdrawable(a) { return a ? eth(await call('withdrawable', [a])) : 0; },
      async withdraw() { await need(); return send('withdraw', [], 'Withdraw'); },
      async posts(id, back) {
        await sync(back);
        return { posts: feed.items.filter(e => e.k === 'Post' && e.subject === String(id)).map(e => ({ author: e.who, text: e.text, t: e.t, tx: e.tx, block: e.block })), from: feed.from, all: feed.from <= floor() };
      },
      async canPost(id, a) {
        if (!a) return { ok: false, why: 'Connect a wallet to post.' };
        const [k, s] = await Promise.all([this.keysOf(id, a), this.get(id)]);
        if (k > 0) return { ok: true };
        if (s.kind === 'hood' && await this.isMember(id, a)) return { ok: true };
        return { ok: false, why: `Hold one ${s.name} key${s.kind === 'hood' ? ' or be a member' : ''} to post.` };
      },
      async post(id, text) {
        const a = await need(); text = checkPost(text);
        const c = await this.canPost(id, a); if (!c.ok) fail(c.why);
        const lb = Number(await call('lastPostBlock', [a]).catch(() => 0n));
        if (lb && lb >= head()) fail('One post per block per author. Try again in a moment.');
        return send('post', [sid(id), text], 'Post');
      },
      async pledge(id, v, tokenId) { await need(); return send('pledge', [sid(id), v, BigInt(tokenId)], 'Pledge a position'); },
      async unpledge(v, tokenId) { await need(); return send('unpledge', [v, BigInt(tokenId)], 'Unpledge a position'); },
      async pledges(id) {
        const ps = (await call('pledges', [sid(id)])).map(p => ({ member: p.member, version: Number(p.version), tokenId: String(p.tokenId), usd: null, priced: false }));
        if (HB.chain && HB.chain.valuePositions && ps.length) {
          try { const v = await HB.chain.valuePositions(ps.map(p => ({ v: p.version, tokenId: p.tokenId }))); ps.forEach((p, i) => Object.assign(p, v[i] || {})); } catch (e) {}
        }
        return ps;
      },
      async pledgedTo(v, tokenId) { const s = await call('pledgedTo', [v, BigInt(tokenId)]); return s ? String(s) : null; },
      async activity(back) { await sync(back); return { items: feed.items.slice(0, 200), from: feed.from, all: feed.from <= floor() }; },
    };
  })();

  /* ================= facade ================= */
  const K = {
    mode: C.hoodimus.keys ? 'live' : 'off', reason: C.hoodimus.keys ? '' : 'No HoodimusKeys address is configured', address: C.hoodimus.keys || '',
    rules: { MAX_MEMBERS, MAX_TRADE, EARLY_SEATS, EARLY_SUPPLY, FEE_BPS: Number(FEE_BPS) },
    quoteLocal: (side, supply, n) => shapeQuote(quoteOf(side, supply, n)),
    bytes, checkName, checkPost, isAddr, early,
  };
  const be = () => { if (K.mode !== 'live') fail(K.reason || 'HoodimusKeys is not reachable'); return LIVE; };
  ['list', 'get', 'quoteBuy', 'quoteSell', 'keysOf', 'buy', 'sell', 'found', 'claimProfile', 'profileOf', 'members', 'isMember',
    'addMember', 'removeMember', 'handOwnership', 'pendingRevenue', 'claim', 'withdrawable', 'withdraw', 'posts', 'canPost', 'post',
    'pledge', 'unpledge', 'pledges', 'pledgedTo', 'activity'].forEach(m => { K[m] = (...a) => be()[m](...a); });
  K.head = () => be().head();
  K.account = () => (HB.chain && HB.chain.account) || null;
  K.name = () => null;
  // Everything reads HoodimusKeys on Robinhood Chain; there is no offline stand-in.
  K.ready = (async () => {
    if (C.hoodimus.keys) {
      for (let i = 0; i < 40 && !(HB.chain && HB.chain.code); i++) await new Promise(r => setTimeout(r, 150));
      try { if (!(await HB.chain.code(C.hoodimus.keys))) K.reason = 'No contract answers at the configured HoodimusKeys address'; } catch (e) { K.reason = 'Robinhood Chain did not answer yet'; }
    }
    HB.emit('keys-mode', K.mode);
    return K.mode;
  })();
  HB.keys = K;
})();
