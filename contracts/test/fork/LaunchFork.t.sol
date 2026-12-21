// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "../Base.sol";
import {HoodimusLaunch} from "../../src/HoodimusLaunch.sol";
import {HoodimusRouter} from "../../src/HoodimusRouter.sol";
import {IERC20Min} from "../../src/lib/Lib.sol";

interface INpmView {
    function ownerOf(uint256 id) external view returns (address);
    function positions(uint256 id)
        external
        view
        returns (uint96, address, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256, uint256, uint128, uint128);
}

interface IFactoryView {
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

interface IPoolView {
    function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool);
}

/// Runs against Robinhood Chain (4663) forked at a pinned block. Set HB_SKIP_FORK=true to skip offline.
contract LaunchForkTest is Base {
    string constant RPC = "https://robinhood.drpc.org";
    uint256 constant BLOCK = 143347000;

    address constant FACTORY = 0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;
    address constant NPM = 0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant WETH_USDG = 0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca; // v3, fee 0.01%
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;

    HoodimusLaunch launcher;
    HoodimusRouter router;
    bool skip;

    function setUp() public {
        skip = vm.envOr("HB_SKIP_FORK", false);
        if (skip) return;
        vm.createSelectFork(RPC, BLOCK);
        launcher = new HoodimusLaunch(FACTORY, NPM, WETH);
        router = new HoodimusRouter(FACTORY, WETH);
        vm.deal(address(this), 100 ether);
    }

    function params(address pair, uint256 pairAmount, uint256 supply, uint256 intoPool, uint24 fee, bool burn)
        internal
        pure
        returns (HoodimusLaunch.LaunchParams memory p)
    {
        p.name = "Hood Goblin";
        p.symbol = "GOBLN";
        p.image = "ipfs://none";
        p.note = "fork test";
        p.supply = supply;
        p.coinIntoPool = intoPool;
        p.pair = pair;
        p.pairAmount = pairAmount;
        p.fee = fee;
        p.burnLp = burn;
    }

    function usdg(uint256 amount) internal {
        vm.prank(WETH_USDG); // the deepest USDG holder on chain
        IERC20Min(USDG).transfer(address(this), amount);
    }

    function test_launchAgainstEth() public {
        if (skip) return;
        uint256 ethBefore = address(this).balance;
        (uint256 id, address coin, address pool, uint256 tokenId) =
            launcher.launch{value: 1 ether}(params(address(0), 1 ether, 1_000_000_000, 800_000_000e18, 3000, false));

        eq(id, 0, "first launch");
        eq(launcher.launchesCount(), 1, "count");
        eq(launcher.launchOf(coin), 1, "index");
        eq(pool, IFactoryView(FACTORY).getPool(coin, WETH, 3000), "pool from the factory");
        eq(INpmView(NPM).ownerOf(tokenId), address(this), "LP NFT to the launcher");

        HoodimusLaunch.Launch memory l = launcher.getLaunch(0);
        (uint160 sp,,,,,,) = IPoolView(pool).slot0();
        eq(sp, l.sqrtPriceX96, "pool opened at the seeded price");
        eq(l.pair, address(0), "native ETH recorded");
        ok(l.coinIntoPool * 2 >= l.supply, "at least half the supply in the pool");
        le(800_000_000e18 - l.coinIntoPool, 1e9, "the seed went in");
        (,,,,, int24 lo, int24 hi, uint128 liq,,,,) = INpmView(NPM).positions(tokenId);
        ok(liq > 0, "liquidity");
        ok(lo == -887220 && hi == 887220, "full range on a 60-tick grid");

        eq(IERC20Min(coin).balanceOf(address(this)), l.supply - l.coinIntoPool, "the rest of the supply to the launcher");
        eq(ethBefore - address(this).balance, l.pairIntoPool, "only what entered was spent");
        eq(IERC20Min(coin).balanceOf(address(launcher)), 0, "launchpad keeps no coin");
        eq(IERC20Min(WETH).balanceOf(address(launcher)), 0, "launchpad keeps no WETH");
        eq(address(launcher).balance, 0, "launchpad keeps no ETH");
    }

    function test_launchAgainstUsdgAndBurnTheLp() public {
        if (skip) return;
        usdg(10_000e6);
        IERC20Min(USDG).approve(address(launcher), 5_000e6);
        (, address coin, address pool, uint256 tokenId) =
            launcher.launch(params(USDG, 5_000e6, 1_000_000_000, 600_000_000e18, 10000, true));
        eq(INpmView(NPM).ownerOf(tokenId), DEAD, "LP burned");
        HoodimusLaunch.Launch memory l = launcher.getLaunch(0);
        ok(l.burned, "recorded as burned");
        eq(l.pair, USDG, "pair");
        eq(IERC20Min(USDG).balanceOf(address(this)), 10_000e6 - l.pairIntoPool, "USDG leftover returned");
        eq(IERC20Min(USDG).balanceOf(address(launcher)), 0, "launchpad keeps no USDG");
        eq(IERC20Min(coin).balanceOf(address(launcher)), 0, "launchpad keeps no coin");
        (uint160 sp,,,,,,) = IPoolView(pool).slot0();
        eq(sp, l.sqrtPriceX96, "seeded price");
        // a 6-decimal pair: 5000 USDG for 6e26 coin wei is 8.33e-21 USDG units per coin wei
        ok(sp > 0, "priced");
    }

    function test_launchRules() public {
        if (skip) return;
        vm.expectRevert(HoodimusLaunch.BelowMinPool.selector);
        launcher.launch{value: 1 ether}(params(address(0), 1 ether, 1_000_000_000, 499_999_999e18, 3000, false));
        vm.expectRevert(HoodimusLaunch.BadPairAmount.selector);
        launcher.launch{value: 0.5 ether}(params(address(0), 1 ether, 1_000_000_000, 600_000_000e18, 3000, false));
        vm.expectRevert(HoodimusLaunch.BadPair.selector);
        launcher.launch(params(address(0xBEEF), 1 ether, 1_000_000_000, 600_000_000e18, 3000, false));
        vm.expectRevert(HoodimusLaunch.BadFee.selector);
        launcher.launch{value: 1 ether}(params(address(0), 1 ether, 1_000_000_000, 600_000_000e18, 2500, false));
        vm.expectRevert(HoodimusLaunch.BadSupply.selector);
        launcher.launch{value: 1 ether}(params(address(0), 1 ether, 1e15 + 1, 1e33, 3000, false));
        HoodimusLaunch.LaunchParams memory p = params(address(0), 1 ether, 1_000, 1_000e18, 3000, false);
        p.symbol = "SEVENTEEN_BYTES__";
        vm.expectRevert(HoodimusLaunch.BadSymbol.selector);
        launcher.launch{value: 1 ether}(p);
        // the whole supply in the pool is allowed
        launcher.launch{value: 1 ether}(params(address(0), 1 ether, 1_000, 1_000e18, 3000, false));
    }

    function test_routerAroundALaunch() public {
        if (skip) return;
        (, address coin,,) =
            launcher.launch{value: 2 ether}(params(address(0), 2 ether, 1_000_000_000, 900_000_000e18, 3000, false));

        // ETH -> coin
        (uint256 quoted,) = router.quoteExactInputSingle(address(0), coin, 3000, 0.01 ether, 0);
        ok(quoted > 0, "quote");
        uint256 coinBefore = IERC20Min(coin).balanceOf(address(this));
        uint256 out = router.exactInputSingle{value: 0.01 ether}(
            HoodimusRouter.ExactInputSingleParams(address(0), coin, 3000, address(this), block.timestamp, 0.01 ether, quoted, 0)
        );
        eq(out, quoted, "swap matches the quote");
        eq(IERC20Min(coin).balanceOf(address(this)) - coinBefore, out, "coin received");

        // coin -> ETH
        uint256 back = out / 2;
        IERC20Min(coin).approve(address(router), back);
        (uint256 q2,) = router.quoteExactInputSingle(coin, address(0), 3000, back, 0);
        uint256 ethBefore = address(this).balance;
        vm.expectRevert(HoodimusRouter.TooLittleReceived.selector);
        router.exactInputSingle(HoodimusRouter.ExactInputSingleParams(coin, address(0), 3000, address(this), block.timestamp, back, q2 + 1, 0));
        uint256 out2 = router.exactInputSingle(
            HoodimusRouter.ExactInputSingleParams(coin, address(0), 3000, address(this), block.timestamp, back, q2, 0)
        );
        eq(out2, q2, "sell matches the quote");
        eq(address(this).balance - ethBefore, out2, "ETH received");
        ok(out2 < 0.01 ether, "a round trip costs the fee");

        vm.expectRevert(HoodimusRouter.Expired.selector);
        router.exactInputSingle{value: 1}(
            HoodimusRouter.ExactInputSingleParams(address(0), coin, 3000, address(this), block.timestamp - 1, 1, 0, 0)
        );
        vm.expectRevert(HoodimusRouter.NoPool.selector);
        router.exactInputSingle{value: 1}(
            HoodimusRouter.ExactInputSingleParams(address(0), coin, 500, address(this), block.timestamp, 1, 0, 0)
        );

        eq(address(router).balance, 0, "router holds no ETH");
        eq(IERC20Min(WETH).balanceOf(address(router)), 0, "router holds no WETH");
        eq(IERC20Min(coin).balanceOf(address(router)), 0, "router holds no coin");
    }

    function test_routerOnTheRealWethUsdgPool() public {
        if (skip) return;
        (uint256 q,) = router.quoteExactInputSingle(address(0), USDG, 100, 0.1 ether, 0);
        ok(q > 100e6 && q < 200e6, "0.1 ETH is between 100 and 200 USDG");
        uint256 out = router.exactInputSingle{value: 0.1 ether}(
            HoodimusRouter.ExactInputSingleParams(address(0), USDG, 100, address(this), block.timestamp, 0.1 ether, q, 0)
        );
        eq(IERC20Min(USDG).balanceOf(address(this)), out, "USDG received");

        IERC20Min(USDG).approve(address(router), out);
        uint256 ethBefore = address(this).balance;
        uint256 back = router.exactInputSingle(
            HoodimusRouter.ExactInputSingleParams(USDG, address(0), 100, address(this), block.timestamp, out, 0, 0)
        );
        eq(address(this).balance - ethBefore, back, "ETH received");
        ok(back > 0.0995 ether && back < 0.1 ether, "round trip on a 0.01% pool");
    }

    receive() external payable {}
}
