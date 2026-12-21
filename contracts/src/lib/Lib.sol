// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// Small shared pieces: 512-bit mulDiv, integer sqrt, token transfers that tolerate non-standard
/// return values, and the text rules every name and note on hoodimus follows.

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IWETH9 is IERC20Min {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
}

library FullMath {
    /// floor(a * b / d) with a full 512-bit intermediate. Reverts when the result does not fit or d == 0.
    /// Port of Uniswap's FullMath (MIT), written for 0.8 with unchecked arithmetic.
    function mulDiv(uint256 a, uint256 b, uint256 d) internal pure returns (uint256 result) {
        unchecked {
            uint256 prod0;
            uint256 prod1;
            assembly {
                let mm := mulmod(a, b, not(0))
                prod0 := mul(a, b)
                prod1 := sub(sub(mm, prod0), lt(mm, prod0))
            }
            if (prod1 == 0) {
                require(d > 0);
                assembly { result := div(prod0, d) }
                return result;
            }
            require(d > prod1);
            uint256 remainder;
            assembly { remainder := mulmod(a, b, d) }
            assembly {
                prod1 := sub(prod1, gt(remainder, prod0))
                prod0 := sub(prod0, remainder)
            }
            uint256 twos = d & (~d + 1);
            assembly { d := div(d, twos) }
            assembly { prod0 := div(prod0, twos) }
            assembly { twos := add(div(sub(0, twos), twos), 1) }
            prod0 |= prod1 * twos;
            uint256 inv = (3 * d) ^ 2;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            result = prod0 * inv;
        }
    }

    /// floor(sqrt(x))
    function sqrt(uint256 x) internal pure returns (uint256 z) {
        if (x == 0) return 0;
        unchecked {
            z = 1;
            uint256 y = x;
            if (y >= 1 << 128) { y >>= 128; z <<= 64; }
            if (y >= 1 << 64) { y >>= 64; z <<= 32; }
            if (y >= 1 << 32) { y >>= 32; z <<= 16; }
            if (y >= 1 << 16) { y >>= 16; z <<= 8; }
            if (y >= 1 << 8) { y >>= 8; z <<= 4; }
            if (y >= 1 << 4) { y >>= 4; z <<= 2; }
            if (y >= 1 << 2) { z <<= 1; }
            z = (z + x / z) >> 1;
            z = (z + x / z) >> 1;
            z = (z + x / z) >> 1;
            z = (z + x / z) >> 1;
            z = (z + x / z) >> 1;
            z = (z + x / z) >> 1;
            z = (z + x / z) >> 1;
            uint256 zz = x / z;
            if (zz < z) z = zz;
        }
    }
}

library SafeToken {
    error TokenCallFailed();

    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool))) || token.code.length == 0) revert TokenCallFailed();
    }

    function safeTransfer(address token, address to, uint256 amount) internal {
        _call(token, abi.encodeCall(IERC20Min.transfer, (to, amount)));
    }

    function safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        _call(token, abi.encodeCall(IERC20Min.transferFrom, (from, to, amount)));
    }

    /// Approve that also works for tokens that refuse to change a non-zero allowance.
    function forceApprove(address token, address spender, uint256 amount) internal {
        (bool ok, bytes memory ret) = token.call(abi.encodeCall(IERC20Min.approve, (spender, amount)));
        if (ok && (ret.length == 0 || abi.decode(ret, (bool))) && token.code.length != 0) return;
        _call(token, abi.encodeCall(IERC20Min.approve, (spender, 0)));
        _call(token, abi.encodeCall(IERC20Min.approve, (spender, amount)));
    }
}

library Text {
    /// 1..max bytes, no ASCII control characters (0x00-0x1f, 0x7f). Bytes, not characters: UTF-8 is allowed.
    function valid(string memory s, uint256 max) internal pure returns (bool) {
        bytes memory b = bytes(s);
        if (b.length == 0 || b.length > max) return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            if (c < 0x20 || c == 0x7f) return false;
        }
        return true;
    }
}
