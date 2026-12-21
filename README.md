# hoodimus.finance

**Laddered Uniswap liquidity, hoods and coin launches on Robinhood Chain** (chain id 4663).

[Site](https://hoodimus.finance) · [X @HoodimusFi](https://x.com/HoodimusFi) · [GitHub](https://github.com/HoodimusFi) · [$HOODIMUS on Blockscout](https://robinhoodchain.blockscout.com/token/0x31b1ED1236924226a9B6766dB557289625321373)

This repository is the whole project: the static site that runs at hoodimus.finance, the four Solidity contracts behind it, their tests, and the scripts used to deploy and release them. There is no backend and nothing is held off chain. Every number the site shows is read from Robinhood Chain, and every transaction is signed in the user's own wallet.

## Contents

- [What it does](#what-it-does)
- [Status on mainnet](#status-on-mainnet)
- [How the ladder works](#how-the-ladder-works)
- [Hoods and keys](#hoods-and-keys)
- [Launch and Router](#launch-and-router)
- [$HOODIMUS](#hoodimus)
- [Contracts](#contracts)
- [Repository layout](#repository-layout)
- [Build, test and deploy the contracts](#build-test-and-deploy-the-contracts)
- [Run and release the site](#run-and-release-the-site)
- [Security](#security)
- [Disclaimer](#disclaimer)

## What it does

| Page | What you can do there |
| --- | --- |
| **Dashboard** | One page read live from the chain: L2 and L1 blocks, the ETH price, gas, pool liquidity and 24h volume, hoods, keys outstanding and fees, the latest HoodimusKeys events, and for a connected wallet its balances, keys, claimable shares and Uniswap positions. |
| **Terminal** | Split one deposit into up to 60 Uniswap v3 or v4 ranges around the live price, preview them, then mint them all with one signature. |
| **Markets** | Browse every Uniswap pool on the chain that GeckoTerminal lists. Prices for the built-in markets are read from the pool itself, and candles are built from on-chain `Swap` logs. |
| **Hoods** | Found a hood, buy and sell its keys, pledge positions to it, claim your share of its fees and write to its notes. |
| **Borough** | A 3D map of the chain's Uniswap liquidity, where each hood holds ground in proportion to what its members pledge. |
| **Stakes, Traders, Notes, Activity** | Your pledged positions, trader profiles with their own key market, hood notes and the full event feed, all read from `HoodimusKeys` logs. |
| **Launch** | Create a fixed-supply ERC-20 and its own Uniswap v3 pool in one transaction. |
| **Equities** | Robinhood stock tokens on the chain, priced by their Chainlink feeds, and whether a pool exists for each. |
| **Manual** | How everything works, and every contract the site touches, with links to its verified source. |

## Status on mainnet

All three hoodimus contracts are deployed and source-verified (see [Contracts](#contracts)). These actions have run on mainnet:

| What | Transaction |
| --- | --- |
| Hood #1, "Hoodimus Builders Club", founded; key #1 minted to the founder | [`0x74bef8b9…cc65`](https://robinhoodchain.blockscout.com/tx/0x74bef8b98d812719a59cebdbd02fdb25cb03ae66cc47080b2f35f06681c1cc65) |
| First post in hood #1 | [`0x8ec29407…0004`](https://robinhoodchain.blockscout.com/tx/0x8ec29407b8c4c150a9597d7ad0bc53a15616bce6fa7f553b0bd8bd9c76320004) |

Not yet exercised on mainnet: a ladder mint, a pledge, a key trade by a second wallet, and a launch. The ladder's approval steps (USDG to Permit2, Permit2 to the position manager) passed on a mainnet fork. The mint step itself still needs a mainnet run. This list will shrink as each one lands, with its transaction.

## How the ladder works

1. **Read the price.** The site reads the pool's `slot0` (v3) or `StateView.getSlot0` (v4) for the current tick and sqrt price.
2. **Lay out the ranges.** You pick a band, a number of steps (up to 60) and a shape. Steps below the price hold only the quote token, steps above it hold only the base token, and a step across the price holds both. Each edge is snapped to the pool's tick spacing: the low end rounds down and the high end rounds up.
3. **Size each step.** Amounts come from a BigInt port of Uniswap's `TickMath` and `LiquidityAmounts`, so the site computes the same liquidity the position manager will.
4. **Approve exactly.** v4 positions go through Permit2 to the v4 PositionManager. v3 positions are approved to the NonfungiblePositionManager. Every approval is for the exact amount and names its spender.
5. **Mint in one signature.** v4 uses one `modifyLiquidities` call with every `MINT_POSITION` action. v3 uses one `multicall` of `mint` calls. The transaction is simulated with `eth_call` first, and if it would revert, the reason is shown and nothing is sent.

The positions are ordinary Uniswap NFTs in your wallet. hoodimus never holds them.

## Hoods and keys

`HoodimusKeys` has two kinds of subject: **hoods** (groups) and **trader profiles** (one per wallet).

**Keys.** Every subject has a key market on a squared bonding curve. The `n`-th key costs `(n−1)² / 16000` ETH, and `getPrice(supply, amount)` sums that over the keys bought:

| Supply before the buy | Price of the next key |
| --- | --- |
| 1 | 0.0000625 ETH |
| 10 | 0.00625 ETH |
| 25 | 0.0390625 ETH |
| 50 | 0.15625 ETH |
| 100 | 0.625 ETH |

- A buy pays the curve price plus 5% protocol fee plus 5% subject fee. A sell receives the curve price minus the same 10%. Trades are capped at 1000 keys, and a sell takes a `minPayout` against slippage.
- The founder gets key #1 free when the subject is created. The last key can never be sold, and the owner always keeps at least one.

**Hoods.**
- `foundHood(name)` creates a hood. The founder is its owner and its first member.
- Up to 64 members. The owner adds and removes members (`addMember`, `removeMember`) and can hand ownership to a member who holds a key (`handOwnership`).
- The 5% subject fee from every key trade is split evenly across the members at that moment, through an accumulator. A member earns from the trades after they join, never before. Each member claims their own share with `claim(hood)`. Nothing is pushed.
- Removing a member settles their share into their withdrawable balance first.

**Trader profiles.** `claimProfile(name)` creates one per wallet. Its 5% subject fee goes straight to the owner's withdrawable balance (`withdraw()`).

**Pledges.** `pledge(id, version, tokenId)` records that a Uniswap v3 or v4 position counts toward a hood (members only) or a profile (owner only). A pledge is a record, not a transfer: the NFT stays in your wallet and no approval is given. A pledge only counts while the pledger still owns the position. If the position moves, anyone can clear the stale pledge. Up to 256 pledges per subject. The site values pledged positions from the pool's live price, and that value is what ranks hoods and sizes their ground on the Borough.

**Notes.** Key holders and members can post up to 280 bytes, one post per author per block. Posts live in event logs, so they are public and permanent.

**Fees to the protocol.** Protocol fees accrue in the contract and are paid to `feeDestination` with `payProtocol()`. `feeDestination` can only be changed by the current `feeDestination` itself. There is no other privileged role, no pause and no upgrade path.

A note on block numbers: Robinhood Chain is an Arbitrum Orbit chain, so `block.number` inside a contract is the parent chain's block. `createdBlock`, `joinedBlock` and `lastPostBlock` are L1 block numbers, and the site dates them against the `l1BlockNumber` of the latest L2 block.

## Launch and Router

**`HoodimusLaunch`** deploys a `HoodimusCoin`, creates its Uniswap v3 pool, initializes it at the exact sqrt price for the price you set, and mints one full-range position, all in one transaction.
- At least 50% of the supply must go into the pool. Supply is capped at 10^15 whole tokens.
- You can burn the LP NFT in the same transaction, which sends it to `0x…dEaD`.
- There is no bonding curve and nothing to graduate from: the coin trades in a real pool from its first block.

**`HoodimusCoin`** is a fixed-supply ERC-20 with 18 decimals. It has no owner, no mint after deployment, no fee on transfer, no pause and no blacklist.

**`HoodimusRouter`** does exact-input single-hop swaps and quotes on Uniswap v3 pools, wrapping and unwrapping ETH as needed.

## $HOODIMUS

| | |
| --- | --- |
| Contract | [`0x31b1ED1236924226a9B6766dB557289625321373`](https://robinhoodchain.blockscout.com/token/0x31b1ED1236924226a9B6766dB557289625321373) |
| Supply | 1,000,000,000, 18 decimals |
| Where to buy | [ponsfamily.com launchpad](https://ponsfamily.com/launchpad/0x31b1ed1236924226a9b6766db557289625321373) |

$HOODIMUS was launched on the ponsfamily.com launchpad. It is not one of the contracts in this repository. Always check the contract address against the silver plate at hoodimus.finance before you buy.

## Contracts

| Contract | What it does |
| --- | --- |
| `HoodimusKeys` | Hoods, trader profiles, keys on the curve, members, pledges of v3/v4 positions, notes and fee claims. Uses a transient-storage reentrancy lock. |
| `HoodimusLaunch` | Deploys a `HoodimusCoin`, creates and initializes its Uniswap v3 pool, mints full-range liquidity, and can burn the LP NFT. |
| `HoodimusCoin` | Fixed supply ERC-20. No owner, no mint, no fee on transfer, no pause, no blacklist. |
| `HoodimusRouter` | Exact-input single-hop swaps and quotes on Uniswap v3 pools. |

### Deployed on Robinhood Chain mainnet

| Contract | Address | Deploy tx |
| --- | --- | --- |
| `HoodimusKeys` | [`0xE5dA78E63F5b1b4E6B1a54A83ac7D3A45354289b`](https://robinhoodchain.blockscout.com/address/0xE5dA78E63F5b1b4E6B1a54A83ac7D3A45354289b) | [`0xed3568f6…`](https://robinhoodchain.blockscout.com/tx/0xed3568f660ec0c500c8c2bd769354cee68bcae60ab96e06eead0eef63ce4a137) |
| `HoodimusLaunch` | [`0x4E08cDDA2B71cd1771bC382799B0A0AA06F51E85`](https://robinhoodchain.blockscout.com/address/0x4E08cDDA2B71cd1771bC382799B0A0AA06F51E85) | [`0x42a63f67…`](https://robinhoodchain.blockscout.com/tx/0x42a63f670f03d74546bdaf1cc7bf2e6718f72d2d7b30812357da34d94d4db6c5) |
| `HoodimusRouter` | [`0x55a44C8906F683e5af4ce8e64062BEc590DB4D00`](https://robinhoodchain.blockscout.com/address/0x55a44C8906F683e5af4ce8e64062BEc590DB4D00) | [`0x0a5e11df…`](https://robinhoodchain.blockscout.com/tx/0x0a5e11df5d8b84e327a36f89d7987d3b1a2c0086132724c5ec8d943c8a47dffe) |

All three are source-verified on [Blockscout](https://robinhoodchain.blockscout.com/address/0xE5dA78E63F5b1b4E6B1a54A83ac7D3A45354289b?tab=contract) and on [Sourcify](https://repo.sourcify.dev/4663/0xE5dA78E63F5b1b4E6B1a54A83ac7D3A45354289b). They show as a partial match because the build embeds no metadata hash (`bytecode_hash = "none"`): the source, compiler settings and constructor arguments all match.

Deployer and keys fee destination: `0x97832cE7fce6EeF87Fe0efA2c2DcaC638Bb67B90`. The full record is in [`contracts/deployments/4663.json`](contracts/deployments/4663.json).

The Uniswap and token contracts they use on Robinhood Chain all hold code. Each was checked before deployment:

| Contract | Address |
| --- | --- |
| Uniswap v3 Factory | `0x1f7d7550B1b028f7571E69A784071F0205FD2EfA` |
| Uniswap v3 NonfungiblePositionManager | `0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3` |
| Uniswap v4 PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` |
| Uniswap v4 PositionManager | `0x58daec3116aae6D93017bAAea7749052E8a04fA7` |
| Uniswap v4 StateView | `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b` |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| WETH | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` |
| USDG | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |

## Repository layout

```
index.html              every page of the site; the hash router shows one at a time
css/                    site.css (layout), pages.css, chain.css (wallet, hoods, keys), dash.css (Dashboard, gold buttons), gfx.css (3D)
js/config.js            chain id, RPCs, contract addresses, built-in markets
js/chain.js             JSON-RPC with rate limiting, multicall, logs, wallets (EIP-6963), simulate-then-send
js/abi.js               ABIs and creation bytecode of the hoodimus contracts
js/keys.js              HoodimusKeys client: subjects, quotes, trades, members, pledges, posts, event feed
js/ladder.js            the Terminal: range layout, TickMath/LiquidityAmounts in BigInt, v3 and v4 mints
js/hoods.js             hood list, key staircase, hood panel
js/pages.js             Stakes, Traders, Notes, Activity, Manual, Contracts
js/dash.js              the Dashboard
js/launch.js            the Launch page
js/stocks.js            Equities: stock tokens and their Chainlink feeds
js/borough.js, gfx.js, field.js   the 3D Borough, hero and background, in three.js r128
js/app.js, core.js      app shell, router, wallet button, shared helpers
contracts/src/          HoodimusKeys, HoodimusLaunch, HoodimusCoin, HoodimusRouter, shared Lib
contracts/test/         Foundry tests, plus fork tests against Robinhood Chain
contracts/script/       Deploy.s.sol, and abi.mjs which writes js/abi.js from the build
contracts/deployments/  4663.json: deployed addresses, transactions and settings
scripts/release.sh      builds the deployable tree from HEAD and stamps asset URLs with the commit
scripts/first-hood.sh   dry-runs, then founds a hood from a keystore account
vercel.json             security headers and CSP for the hosted site
```

## Build, test and deploy the contracts

```bash
cd contracts
forge build
forge test
```

The tests have no dependencies, because the cheatcodes they need are declared in `test/Base.sol`. The fork tests run against Robinhood Chain at a pinned block. Set `HB_SKIP_FORK=true` to skip them.

Deploy with a keystore. Never pass `--private-key` on the command line, and never commit a key.

```bash
cd contracts
cast wallet import deployer --interactive
forge script script/Deploy.s.sol --rpc-url robinhood --account deployer --broadcast
```

The script refuses to run on any chain but 4663, and it checks that every Uniswap dependency holds code. It deploys Keys, then Launch, then Router, and prints the addresses as one JSON line. Put that line into `hoodimus` in `js/config.js`. `FEE_DEST=0x…` sets where the keys protocol fee goes; it defaults to the deployer.

You can also deploy without any key file: open **Contracts** on the site, connect a wallet, and deploy each contract from its bytecode.

To found a hood from a keystore account, run `sh scripts/first-hood.sh`. It prints the wallet and balance, dry-runs `foundHood`, and asks before it sends.

## Run and release the site

There is no build step. Serve the folder:

```bash
python3 -m http.server 4663
```

Then open `http://127.0.0.1:4663`.
- To point reads at a local fork, set `localStorage['hb.rpc']` to the fork's URL.
- To try undeployed contracts, set `localStorage['hb.deploy']` to their addresses.
- The production CSP only allows the RPCs listed in `vercel.json`.

### If your wallet cannot send on Robinhood Chain

Some networks answer DNS for `rpc.mainnet.chain.robinhood.com` with a block page (in Indonesia, Internet Positif does). A wallet that has that host as its Robinhood Chain RPC then cannot estimate gas or send, while the site, which reads through drpc, looks fine. The site asks the wallet for a block number after you connect. If that fails, the wallet panel shows **Give my wallet a working RPC**, which suggests `https://robinhood.drpc.org` to the wallet. You can also set that RPC yourself in the wallet's network settings. Reads on the site try drpc first and move to the official host when drpc is busy.

To release, `sh scripts/release.sh .release` writes the tree from the last commit with every script and stylesheet URL stamped `?v=<commit>`, so browsers fetch new code on each deploy while the files can be cached for a year. Deploy that folder to any static host. hoodimus.finance runs on Vercel, deployed from that folder with the Vercel CLI. `vercel.json` turns off Vercel's deploy-on-push: a push would publish the unstamped tree, and browsers holding year-cached scripts from an older release would then run old and new code together.

## Security

- Every write is simulated before the wallet is asked to sign it, and the revert reason, including custom errors, is shown in plain words. A failed step ends in a message that says what happened, never in silence.
- Approvals are exact amounts, and each approval names its spender: Permit2, the position manager, HoodimusLaunch or HoodimusRouter.
- The site sends strict security headers: CSP, HSTS, `frame-ancestors 'none'`, `nosniff`, and a Permissions-Policy. Third-party scripts (three.js, ethers) are pinned with SRI.
- No analytics, no cookies, no backend. `localStorage` holds only your last wallet choice, any RPC or contract override you set, and the v4 position ids you added on Stakes.
- Report a vulnerability through [`/.well-known/security.txt`](.well-known/security.txt) or a DM to [@HoodimusFi](https://x.com/HoodimusFi).

## Disclaimer

hoodimus.finance is an independent project. It is not affiliated with, endorsed by or sponsored by Robinhood Markets, Inc., Uniswap Labs, Pontimus or ponsfamily.com. Nothing here is investment advice. Providing liquidity can lose money to price moves, and buying keys or tokens can lose money. The contracts are not audited: read them before you sign.

© 2026 Hoodimus Builders Club. [MIT licensed](LICENSE).
