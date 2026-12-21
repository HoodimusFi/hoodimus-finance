// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// The few Foundry cheatcodes these tests use, declared here so the project needs no downloads.
interface Vm {
    function deal(address who, uint256 amount) external;
    function prank(address who) external;
    function startPrank(address who) external;
    function stopPrank() external;
    function expectRevert() external;
    function expectRevert(bytes4 selector) external;
    function expectRevert(bytes calldata data) external;
    function roll(uint256 blockNumber) external;
    function warp(uint256 timestamp) external;
    function label(address who, string calldata name) external;
    function toString(uint256 v) external pure returns (string memory);
    function toString(address v) external pure returns (string memory);
    function createSelectFork(string calldata url, uint256 blockNumber) external returns (uint256);
    function envOr(string calldata name, bool fallbackValue) external view returns (bool);
}

abstract contract Base {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function eq(uint256 a, uint256 b, string memory what) internal pure {
        if (a != b) revert(string.concat(what, ": ", vm.toString(a), " != ", vm.toString(b)));
    }

    function eq(address a, address b, string memory what) internal pure {
        if (a != b) revert(string.concat(what, ": ", vm.toString(a), " != ", vm.toString(b)));
    }

    function ok(bool c, string memory what) internal pure {
        if (!c) revert(what);
    }

    function le(uint256 a, uint256 b, string memory what) internal pure {
        if (a > b) revert(string.concat(what, ": ", vm.toString(a), " > ", vm.toString(b)));
    }

    function makeAddr(string memory name) internal returns (address a) {
        a = address(uint160(uint256(keccak256(bytes(name)))));
        vm.label(a, name);
    }
}

/// Stand-in for a Uniswap position manager: ownerOf reverts for tokens that do not exist, like solmate's.
contract MockNft {
    mapping(uint256 => address) public owners;

    function set(uint256 id, address who) external {
        owners[id] = who;
    }

    function ownerOf(uint256 id) external view returns (address o) {
        o = owners[id];
        require(o != address(0), "NOT_MINTED");
    }
}
