// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "./Base.sol";
import {HoodimusLaunch} from "../src/HoodimusLaunch.sol";
import {FullMath} from "../src/lib/Lib.sol";

contract MathHarness {
    function sqrt(uint256 x) external pure returns (uint256) {
        return FullMath.sqrt(x);
    }

    function mulDiv(uint256 a, uint256 b, uint256 d) external pure returns (uint256) {
        return FullMath.mulDiv(a, b, d);
    }
}

contract LaunchMathTest is Base {
    HoodimusLaunch l;
    MathHarness m;

    function setUp() public {
        l = new HoodimusLaunch(address(1), address(2), address(3));
        m = new MathHarness();
    }

    function test_sqrtIsTheFloor() public view {
        uint256[9] memory xs = [uint256(0), 1, 2, 3, 4, 99, 1e18, type(uint128).max, type(uint256).max];
        for (uint256 i; i < xs.length; ++i) {
            uint256 x = xs[i];
            uint256 z = m.sqrt(x);
            ok(z * z <= x, "z^2 <= x");
            if (z < type(uint128).max) ok((z + 1) * (z + 1) > x, "(z+1)^2 > x");
        }
        for (uint256 i = 1; i < 200; ++i) {
            uint256 x = uint256(keccak256(abi.encode(i))) >> (i % 255);
            uint256 z = m.sqrt(x);
            ok(z * z <= x, "random lower");
            if (z < type(uint128).max) ok((z + 1) * (z + 1) > x, "random upper");
        }
    }

    function test_mulDivFullPrecision() public view {
        eq(m.mulDiv(type(uint256).max, type(uint256).max, type(uint256).max), type(uint256).max, "max");
        eq(m.mulDiv(1 << 200, 1 << 100, 1 << 150), 1 << 150, "512-bit intermediate");
        eq(m.mulDiv(7, 3, 2), 10, "floor");
    }

    function test_openingPrice() public view {
        eq(l.sqrtPriceX96(1e18, 1e18), 1 << 96, "1:1");
        eq(l.sqrtPriceX96(1e18, 4e18), 1 << 97, "1:4");
        eq(l.sqrtPriceX96(4e18, 1e18), 1 << 95, "4:1");
        // a coin seeded 8e26 wei against 1 ether: price 1.25e-9
        uint256 want = FullMath.sqrt(FullMath.mulDiv(1e18, 1 << 192, 8e26));
        eq(l.sqrtPriceX96(8e26, 1e18), want, "small ratio");
        // ratio above 2^64 takes the second path; compare against sqrt(1e30) * 2^96
        uint256 big = l.sqrtPriceX96(1, 1e30);
        uint256 ref = 1e15 * (1 << 96);
        ok(big <= ref && ref - big < ref / 1e12, "large ratio precise to 1e-12");
    }

    function test_openingPriceOutOfRange() public {
        vm.expectRevert(HoodimusLaunch.BadPrice.selector);
        l.sqrtPriceX96(1, 1 << 130);
        vm.expectRevert(HoodimusLaunch.BadPrice.selector);
        l.sqrtPriceX96(1 << 130, 1);
        vm.expectRevert(HoodimusLaunch.BadPrice.selector);
        l.sqrtPriceX96(0, 1);
    }
}
