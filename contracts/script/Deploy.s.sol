// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {HoodimusKeys} from "../src/HoodimusKeys.sol";
import {HoodimusLaunch} from "../src/HoodimusLaunch.sol";
import {HoodimusRouter} from "../src/HoodimusRouter.sol";

/// The Foundry cheatcodes this script uses, declared here so the project needs no downloads.
interface VmScript {
    function startBroadcast() external;
    function stopBroadcast() external;
    function envOr(string calldata name, address fallbackValue) external view returns (address);
    function toString(address v) external pure returns (string memory);
    function toString(uint256 v) external pure returns (string memory);
}

/// Deploys HoodimusKeys, HoodimusLaunch and HoodimusRouter on Robinhood Chain (chain id 4663), in that order,
/// against the Uniswap v3 and v4 contracts already live there. Nothing here holds a key: run it with a keystore,
///
///   cast wallet import deployer --interactive
///   forge script script/Deploy.s.sol --rpc-url robinhood --account deployer --broadcast
///
/// FEE_DEST picks where the keys protocol fee goes; it defaults to the deploying wallet.
contract Deploy {
    VmScript internal constant vm = VmScript(address(uint160(uint256(keccak256("hevm cheat code")))));

    // Robinhood Chain, each address checked to hold code before this script was written
    address constant V3_FACTORY = 0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;
    address constant V3_NPM = 0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3;
    address constant V4_POSM = 0x58daec3116aae6D93017bAAea7749052E8a04fA7;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;

    error WrongChain(uint256 id);
    error MissingCode(address what);

    function run() external returns (HoodimusKeys keys, HoodimusLaunch launch, HoodimusRouter router) {
        if (block.chainid != 4663) revert WrongChain(block.chainid);
        address[4] memory need = [V3_FACTORY, V3_NPM, V4_POSM, WETH];
        for (uint256 i; i < need.length; i++) if (need[i].code.length == 0) revert MissingCode(need[i]);

        vm.startBroadcast();
        address feeDest = vm.envOr("FEE_DEST", msg.sender);
        keys = new HoodimusKeys(V3_NPM, V4_POSM, feeDest);
        launch = new HoodimusLaunch(V3_FACTORY, V3_NPM, WETH);
        router = new HoodimusRouter(V3_FACTORY, WETH);
        vm.stopBroadcast();

        // paste this line into js/config.js (hoodimus) or into localStorage 'hb.deploy'
        console_log(string.concat(
            '{"keys":"', vm.toString(address(keys)),
            '","keysBlock":', vm.toString(block.number),
            ',"launch":"', vm.toString(address(launch)),
            '","router":"', vm.toString(address(router)), '"}'
        ));
    }

    function console_log(string memory s) internal view {
        // forge prints calls to the console address as log lines
        (bool ok,) = address(0x000000000000000000636F6e736F6c652e6c6f67).staticcall(abi.encodeWithSignature("log(string)", s));
        ok;
    }
}
