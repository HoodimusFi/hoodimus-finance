// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SafeToken, IERC20Min, IWETH9} from "./lib/Lib.sol";

interface IUniswapV3FactoryPools {
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

interface IUniswapV3PoolSwap {
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
    function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool);
}

/// @title HoodimusRouter
/// @notice A single-hop Uniswap v3 exact-input swap router. Native ETH goes in and comes out through WETH.
/// No owner, no fee, and nothing is held between calls: the input is pulled from the caller (or wrapped
/// from msg.value) and paid to the pool inside one transaction, and any unspent ETH is refunded.
contract HoodimusRouter {
    using SafeToken for address;

    uint160 private constant MIN_SQRT_RATIO = 4295128739;
    uint160 private constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    IUniswapV3FactoryPools public immutable factory;
    IWETH9 public immutable weth;

    struct ExactInputSingleParams {
        address tokenIn; // address(0) for native ETH
        address tokenOut; // address(0) for native ETH
        uint24 fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96; // 0 for no limit
    }

    /// The pool a swap is in flight with; the callback only pays that pool.
    address private transient _pool;
    address private transient _payer;
    bool private transient _quoting;

    error Expired();
    error BadTokens();
    error NoPool();
    error BadValue();
    error TooLittleReceived();
    error UnexpectedCallback();
    error TransferFailed();
    error Reentrancy();

    constructor(address factory_, address weth_) {
        factory = IUniswapV3FactoryPools(factory_);
        weth = IWETH9(weth_);
    }

    receive() external payable {
        if (msg.sender != address(weth)) revert BadValue();
    }

    function exactInputSingle(ExactInputSingleParams calldata p) external payable returns (uint256 amountOut) {
        if (_pool != address(0)) revert Reentrancy();
        if (block.timestamp > p.deadline) revert Expired();
        if (p.amountIn == 0 || p.amountIn > uint256(type(int256).max)) revert BadValue();
        address tIn = p.tokenIn == address(0) ? address(weth) : p.tokenIn;
        address tOut = p.tokenOut == address(0) ? address(weth) : p.tokenOut;
        if (tIn == tOut) revert BadTokens();
        address pool = factory.getPool(tIn, tOut, p.fee);
        if (pool == address(0)) revert NoPool();

        if (p.tokenIn == address(0)) {
            if (msg.value != p.amountIn) revert BadValue();
            weth.deposit{value: msg.value}();
            _payer = address(this);
        } else {
            if (msg.value != 0) revert BadValue();
            _payer = msg.sender;
        }

        bool zeroForOne = tIn < tOut;
        _pool = pool;
        (int256 a0, int256 a1) = IUniswapV3PoolSwap(pool).swap(
            p.tokenOut == address(0) ? address(this) : p.recipient,
            zeroForOne,
            int256(p.amountIn),
            _limit(zeroForOne, p.sqrtPriceLimitX96),
            abi.encode(tIn, tOut, p.fee)
        );
        _pool = address(0);
        _payer = address(0);

        (int256 spent, int256 got) = zeroForOne ? (a0, a1) : (a1, a0);
        amountOut = uint256(-got);
        if (amountOut < p.amountOutMinimum) revert TooLittleReceived();

        if (p.tokenOut == address(0)) {
            weth.withdraw(amountOut);
            _sendEth(p.recipient, amountOut);
        }
        // A price limit can stop the swap before the whole input is used: refund what was wrapped and not spent.
        if (p.tokenIn == address(0) && uint256(spent) < p.amountIn) {
            uint256 back = p.amountIn - uint256(spent);
            weth.withdraw(back);
            _sendEth(msg.sender, back);
        }
    }

    /// The output of an exact-input swap, by running the swap and reverting it inside the callback.
    /// Not a view: call it with eth_call. Returns the pool's price after the swap too.
    function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96)
        external
        returns (uint256 amountOut, uint160 sqrtPriceX96After)
    {
        if (_pool != address(0)) revert Reentrancy();
        address tIn = tokenIn == address(0) ? address(weth) : tokenIn;
        address tOut = tokenOut == address(0) ? address(weth) : tokenOut;
        if (tIn == tOut) revert BadTokens();
        if (amountIn == 0 || amountIn > uint256(type(int256).max)) revert BadValue();
        address pool = factory.getPool(tIn, tOut, fee);
        if (pool == address(0)) revert NoPool();
        bool zeroForOne = tIn < tOut;
        _pool = pool;
        _quoting = true;
        try IUniswapV3PoolSwap(pool).swap(
            address(this), zeroForOne, int256(amountIn), _limit(zeroForOne, sqrtPriceLimitX96), abi.encode(tIn, tOut, fee)
        ) {
            revert UnexpectedCallback();
        } catch (bytes memory reason) {
            _pool = address(0);
            _quoting = false;
            if (reason.length != 64) {
                assembly { revert(add(reason, 32), mload(reason)) }
            }
            (amountOut, sqrtPriceX96After) = abi.decode(reason, (uint256, uint160));
        }
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        address pool = _pool;
        if (pool == address(0) || msg.sender != pool) revert UnexpectedCallback();
        (address tIn, address tOut, uint24 fee) = abi.decode(data, (address, address, uint24));
        if (factory.getPool(tIn, tOut, fee) != pool) revert UnexpectedCallback();
        (bool inIs0, uint256 owed) =
            amount0Delta > 0 ? (true, uint256(amount0Delta)) : (false, uint256(amount1Delta));
        if (inIs0 != (tIn < tOut)) revert UnexpectedCallback();

        if (_quoting) {
            uint256 out = uint256(-(inIs0 ? amount1Delta : amount0Delta));
            (uint160 after_,,,,,,) = IUniswapV3PoolSwap(pool).slot0();
            assembly {
                let m := mload(0x40)
                mstore(m, out)
                mstore(add(m, 0x20), after_)
                revert(m, 64)
            }
        }

        address payer = _payer;
        if (payer == address(this)) tIn.safeTransfer(pool, owed);
        else tIn.safeTransferFrom(payer, pool, owed);
    }

    function _limit(bool zeroForOne, uint160 given) private pure returns (uint160) {
        if (given != 0) return given;
        return zeroForOne ? MIN_SQRT_RATIO + 1 : MAX_SQRT_RATIO - 1;
    }

    function _sendEth(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
