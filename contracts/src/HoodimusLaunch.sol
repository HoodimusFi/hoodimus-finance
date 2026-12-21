// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {HoodimusCoin} from "./HoodimusCoin.sol";
import {FullMath, SafeToken, Text, IERC20Min, IWETH9} from "./lib/Lib.sol";

interface IUniswapV3FactoryMin {
    function feeAmountTickSpacing(uint24 fee) external view returns (int24);
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

interface IUniswapV3PoolMin {
    function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool);
}

interface INonfungiblePositionManagerMin {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        returns (address pool);

    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
}

/// @title HoodimusLaunch
/// @notice One transaction deploys a fixed-supply HoodimusCoin, creates its Uniswap v3 pool against any
/// token (or ETH), prices it from the two amounts seeded, mints one full-range position with the whole
/// seed, sends the LP NFT to the launcher or burns it, and returns every leftover. No owner, no fee,
/// no custody: the launchpad keeps nothing and has no power over a coin it deployed.
contract HoodimusLaunch {
    using SafeToken for address;

    uint256 public constant MIN_POOL_BPS = 5000;
    uint256 public constant MAX_SUPPLY = 1e15; // whole tokens
    uint256 public constant MAX_NAME_BYTES = 64;
    uint256 public constant MAX_SYMBOL_BYTES = 16;
    uint256 public constant MAX_META_BYTES = 200;
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;

    int24 private constant MIN_TICK = -887272;
    int24 private constant MAX_TICK = 887272;
    uint160 private constant MIN_SQRT_RATIO = 4295128739;
    uint160 private constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;
    uint256 private constant BPS = 10_000;

    IUniswapV3FactoryMin public immutable factory;
    INonfungiblePositionManagerMin public immutable npm;
    IWETH9 public immutable weth;

    struct LaunchParams {
        string name;
        string symbol;
        string image; // up to 200 bytes, stored on the coin
        string note; // up to 200 bytes, stored on the coin
        uint256 supply; // whole tokens, 18 decimals
        uint256 coinIntoPool; // in wei of the coin; at least MIN_POOL_BPS of the supply
        address pair; // address(0) for native ETH (wrapped to WETH)
        uint256 pairAmount; // in the pair token's own units; equals msg.value for ETH
        uint24 fee; // 100, 500, 3000 or 10000
        bool burnLp; // send the LP NFT to the burn address
    }

    struct Launch {
        address coin;
        address pool;
        address pair; // address(0) when the pair is native ETH (the pool holds WETH)
        address launcher;
        uint256 tokenId;
        uint24 fee;
        bool burned;
        uint64 block;
        uint256 supply; // wei of the coin
        uint256 coinIntoPool; // what actually entered, from the mint's return values
        uint256 pairIntoPool; // what actually entered, from the mint's return values
        uint160 sqrtPriceX96; // opening price
    }

    Launch[] private _launches;
    /// coin => index + 1
    mapping(address => uint256) public launchOf;

    bool private transient _locked;

    event Launched(
        uint256 indexed id,
        address indexed coin,
        address indexed launcher,
        address pool,
        address pair,
        uint256 tokenId,
        uint256 coinIntoPool,
        uint256 pairIntoPool,
        bool burned
    );

    error BadName();
    error BadSymbol();
    error BadMeta();
    error BadSupply();
    error BelowMinPool();
    error BadFee();
    error BadPair();
    error BadPairAmount();
    error BadPrice();
    error PoolPreinitialized();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address factory_, address npm_, address weth_) {
        factory = IUniswapV3FactoryMin(factory_);
        npm = INonfungiblePositionManagerMin(npm_);
        weth = IWETH9(weth_);
    }

    receive() external payable {
        if (msg.sender != address(weth)) revert BadPair();
    }

    function launch(LaunchParams calldata p)
        external
        payable
        nonReentrant
        returns (uint256 id, address coin, address pool, uint256 tokenId)
    {
        if (!Text.valid(p.name, MAX_NAME_BYTES)) revert BadName();
        if (!Text.valid(p.symbol, MAX_SYMBOL_BYTES)) revert BadSymbol();
        if (bytes(p.image).length > MAX_META_BYTES || bytes(p.note).length > MAX_META_BYTES) revert BadMeta();
        if (p.supply == 0 || p.supply > MAX_SUPPLY) revert BadSupply();
        uint256 supplyWei = p.supply * 1e18;
        if (p.coinIntoPool > supplyWei || p.coinIntoPool * BPS < supplyWei * MIN_POOL_BPS) revert BelowMinPool();
        if (p.fee != 100 && p.fee != 500 && p.fee != 3000 && p.fee != 10000) revert BadFee();
        int24 spacing = factory.feeAmountTickSpacing(p.fee);
        if (spacing <= 0) revert BadFee();
        if (p.pairAmount == 0) revert BadPairAmount();

        // Take the pair side. Fee-on-transfer tokens are measured by what actually arrived.
        address pairToken;
        uint256 got;
        if (p.pair == address(0)) {
            if (msg.value != p.pairAmount) revert BadPairAmount();
            weth.deposit{value: msg.value}();
            pairToken = address(weth);
            got = msg.value;
        } else {
            if (msg.value != 0 || p.pair.code.length == 0) revert BadPair();
            pairToken = p.pair;
            uint256 before = IERC20Min(pairToken).balanceOf(address(this));
            pairToken.safeTransferFrom(msg.sender, address(this), p.pairAmount);
            got = IERC20Min(pairToken).balanceOf(address(this)) - before;
            if (got == 0) revert BadPairAmount();
        }

        coin = address(new HoodimusCoin(p.name, p.symbol, supplyWei, address(this), p.image, p.note));

        Launch memory l;
        l.coin = coin;
        l.pair = p.pair;
        l.launcher = msg.sender;
        l.fee = p.fee;
        l.burned = p.burnLp;
        l.block = uint64(block.number);
        l.supply = supplyWei;

        bool coinIs0 = coin < pairToken;
        (address t0, address t1) = coinIs0 ? (coin, pairToken) : (pairToken, coin);
        (uint256 a0, uint256 a1) = coinIs0 ? (p.coinIntoPool, got) : (got, p.coinIntoPool);

        // The opening price is the ratio of the two seeds, computed here so the form and the pool cannot disagree.
        l.sqrtPriceX96 = sqrtPriceX96(a0, a1);
        pool = npm.createAndInitializePoolIfNecessary(t0, t1, p.fee, l.sqrtPriceX96);
        (uint160 current,,,,,,) = IUniswapV3PoolMin(pool).slot0();
        // Anyone can create a pool for a predicted coin address. If one was opened first at another price, stop.
        if (current != l.sqrtPriceX96) revert PoolPreinitialized();
        l.pool = pool;

        coin.forceApprove(address(npm), p.coinIntoPool);
        pairToken.forceApprove(address(npm), got);
        uint256 u0;
        uint256 u1;
        (tokenId,, u0, u1) = npm.mint(
            INonfungiblePositionManagerMin.MintParams({
                token0: t0,
                token1: t1,
                fee: p.fee,
                tickLower: (MIN_TICK / spacing) * spacing,
                tickUpper: (MAX_TICK / spacing) * spacing,
                amount0Desired: a0,
                amount1Desired: a1,
                amount0Min: 0,
                amount1Min: 0,
                recipient: p.burnLp ? BURN : msg.sender,
                deadline: block.timestamp
            })
        );
        coin.forceApprove(address(npm), 0);
        pairToken.forceApprove(address(npm), 0);

        l.tokenId = tokenId;
        (l.coinIntoPool, l.pairIntoPool) = coinIs0 ? (u0, u1) : (u1, u0);
        id = _launches.length;
        _launches.push(l);
        launchOf[coin] = id + 1;
        emit Launched(id, coin, msg.sender, pool, p.pair, tokenId, l.coinIntoPool, l.pairIntoPool, p.burnLp);

        // Every leftover goes back. The launchpad keeps nothing.
        uint256 coinLeft = IERC20Min(coin).balanceOf(address(this));
        if (coinLeft > 0) coin.safeTransfer(msg.sender, coinLeft);
        uint256 pairLeft = got - l.pairIntoPool;
        if (pairLeft > 0) {
            if (p.pair == address(0)) {
                weth.withdraw(pairLeft);
                (bool ok,) = msg.sender.call{value: pairLeft}("");
                if (!ok) revert TransferFailed();
            } else {
                pairToken.safeTransfer(msg.sender, pairLeft);
            }
        }
    }

    /// sqrt(amount1 / amount0) in Q64.96, floored. Reverts outside Uniswap's price range.
    function sqrtPriceX96(uint256 amount0, uint256 amount1) public pure returns (uint160) {
        if (amount0 == 0 || amount1 == 0) revert BadPrice();
        uint256 ratio = amount1 / amount0;
        uint256 r;
        if (ratio < 1 << 64) {
            r = FullMath.sqrt(FullMath.mulDiv(amount1, 1 << 192, amount0));
        } else if (ratio < 1 << 128) {
            r = FullMath.sqrt(FullMath.mulDiv(amount1, 1 << 128, amount0)) << 32;
        } else {
            revert BadPrice();
        }
        if (r < MIN_SQRT_RATIO || r >= MAX_SQRT_RATIO) revert BadPrice();
        return uint160(r);
    }

    function launchesCount() external view returns (uint256) {
        return _launches.length;
    }

    function getLaunch(uint256 id) external view returns (Launch memory) {
        return _launches[id];
    }

    /// @param start 0-based launch index. Returns fewer than `count` at the end of the list.
    function launchesPage(uint256 start, uint256 count) external view returns (Launch[] memory page) {
        uint256 n = _launches.length;
        if (start >= n || count == 0) return new Launch[](0);
        uint256 end = start + count;
        if (end > n) end = n;
        page = new Launch[](end - start);
        for (uint256 i = start; i < end; ++i) page[i - start] = _launches[i];
    }
}
