/* hoodimus.finance: chain constants. Every Uniswap address here was checked for bytecode on chain 4663. */
(() => {
  const C = {
    chainId: 4663,
    chainHex: '0x1237',
    name: 'Robinhood Chain',
    // drpc answers browsers (CORS) from every network we have tried. Some ISPs send robinhood.com hosts to a block
    // page by DNS (Indonesia's Internet Positif does it to rpc.mainnet.chain.robinhood.com), so the official host is
    // the fallback for reads and the second RPC a wallet gets, never the first.
    rpc: ['https://robinhood.drpc.org', 'https://rpc.mainnet.chain.robinhood.com'],
    walletRpc: 'https://robinhood.drpc.org',
    explorer: 'https://robinhoodchain.blockscout.com',
    logSpan: 100, // drpc free plan: eth_getLogs ranges up to 100 blocks
    blockTime: 0.11,
    gecko: 'https://api.geckoterminal.com/api/v2/networks/robinhood',
    ETH: '0x0000000000000000000000000000000000000000',
    USDG: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    WETH: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
    permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
    multicall3: '0xcA11bde05977b3631167028862bE2a173976CA11',
    v3: {
      factory: '0x1f7d7550B1b028f7571E69A784071F0205FD2EfA',
      npm: '0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3',
      spacing: { 100: 1, 500: 10, 3000: 60, 10000: 200 },
    },
    v4: {
      poolManager: '0x8366a39CC670B4001A1121B8F6A443A643e40951',
      posm: '0x58daec3116aae6D93017bAAea7749052E8a04fA7',
      stateView: '0xF3334192D15450CdD385c8B70e03f9A6bD9E673b',
      quoter: '0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94',
    },
    // The one ETH/USD reference: WETH/USDG v3, fee 0.01%. WETH is token0 (18), USDG token1 (6).
    ethUsdPool: '0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca',
    // Built-in markets. id = keccak256(abi.encode(poolKey)) for v4, pool address for v3.
    markets: [
      { key: 'eth-usdg', v: 4, c0: '0x0000000000000000000000000000000000000000', c1: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', fee: 100, spacing: 1, hooks: '0x0000000000000000000000000000000000000000', s0: 'ETH', s1: 'USDG', d0: 18, d1: 6, id: '0x24107d152f14a76d292123265ae3f3c71f863fc2f4ef7ba49d64e78d28ea379e' },
      { key: 'weth-usdg', v: 4, c0: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', c1: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', fee: 3000, spacing: 60, hooks: '0x0000000000000000000000000000000000000000', s0: 'WETH', s1: 'USDG', d0: 18, d1: 6, id: '0x77c25b9386d47de62e0155c393696e9f43f7e6d036c6ca52f66735ccbb8808a7' },
      { key: 'weth-usdg-v3', v: 3, address: '0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca', c0: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', c1: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', fee: 100, spacing: 1, s0: 'WETH', s1: 'USDG', d0: 18, d1: 6, id: '0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca' },
    ],
    // hoodimus's own contracts, deployed on Robinhood Chain mainnet.
    hoodimus: { keys: '0xE5dA78E63F5b1b4E6B1a54A83ac7D3A45354289b', keysBlock: 143364832, launch: '0x4E08cDDA2B71cd1771bC382799B0A0AA06F51E85', router: '0x55a44C8906F683e5af4ce8e64062BEc590DB4D00' },
    // source verified on Blockscout and Sourcify (partial match: the build embeds no metadata hash)
    verified: ['0xE5dA78E63F5b1b4E6B1a54A83ac7D3A45354289b', '0x4E08cDDA2B71cd1771bC382799B0A0AA06F51E85', '0x55a44C8906F683e5af4ce8e64062BEc590DB4D00'],
  };
  try { const o = JSON.parse(localStorage.getItem('hb.deploy') || 'null'); if (o && /^0x[0-9a-fA-F]{40}$/.test(o.keys || '')) Object.assign(C.hoodimus, o); } catch (e) {}
  // Your own node, if you run one: localStorage.setItem('hb.rpc', 'https://…') puts it first.
  try { const r = localStorage.getItem('hb.rpc'); if (/^https?:\/\/[^\s"']+$/.test(r || '')) C.rpc.unshift(r); } catch (e) {}
  window.HB_CONFIG = C;
})();
