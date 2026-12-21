// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// The single source of truth for HoodimusKeys. The contract implements this, js/abi.js is generated
/// from the compiled contract, and js/keys.js calls exactly these functions and reads these events.
///
/// Economics, all compiled in as constants (no owner, no admin, no upgrade path):
///  - price(supply, amount) = sum_{i=supply}^{supply+amount-1} i^2 * 1 ether / 16000 (multiply before divide)
///  - buy pays price + 5% protocol + 5% subject; sell receives price - both fees; sell side = price(supply-amount, amount)
///  - the first key is minted free to the creator (price(0,1) == 0); supply never reaches 0; the owner always keeps >= 1
///  - at most 1000 keys per trade; MAX_MEMBERS = 64 per hood (owner counts as a member)
///  - hood fee: accumulator accPerMember += subjectFee / memberCount; member debt set at join; pending = acc - debt
///  - trader profile fee: credited straight to the trader's withdrawable balance
///  - fees are never pushed during a trade: the only ETH sent in a trade goes to the caller, last
///  - posts: 1..280 bytes, author holds >= 1 key or is a member (hoods); one post per block per author; text only in the event
///  - pledges: caller must own the Uniswap position NFT (v3 NPM or v4 PositionManager); one subject per position;
///    hoods: only members may pledge; profiles: only the trader. Anyone may unpledge a position its pledger no longer owns.
///    Removing a member drops every pledge they made to that hood in the same transaction.
interface IHoodimusKeys {
    enum Kind { Hood, Trader }

    struct Subject {
        uint256 id;           // 1-based
        Kind kind;
        address owner;
        string name;          // 1..64 bytes, no control characters
        uint256 supply;
        uint256 peakSupply;   // highest supply ever reached
        uint256 memberCount;  // hoods: >= 1 (owner); traders: 0
        uint256 accrued;      // every subject fee ever earned, wei; only goes up
        uint256 claimed;      // everything that has left the revenue pool; only goes up
        uint256 pledgeCount;
        uint64 createdBlock;
    }

    struct Pledge {
        address member;
        uint8 version;        // 3 or 4
        uint256 tokenId;
    }

    event SubjectCreated(uint256 indexed id, Kind kind, address indexed owner, string name);
    event Trade(uint256 indexed subject, address indexed trader, bool isBuy, uint256 amount, uint256 ethAmount, uint256 protocolFee, uint256 subjectFee, uint256 supply);
    event Post(uint256 indexed subject, address indexed author, string text);
    event MemberAdded(uint256 indexed hood, address indexed member);
    event MemberRemoved(uint256 indexed hood, address indexed member, uint256 settled);
    event OwnershipHanded(uint256 indexed hood, address indexed from, address indexed to);
    event Claimed(uint256 indexed hood, address indexed member, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);
    event Pledged(uint256 indexed subject, address indexed member, uint8 version, uint256 tokenId);
    event Unpledged(uint256 indexed subject, address indexed member, uint8 version, uint256 tokenId);
    event FeeDestinationChanged(address indexed from, address indexed to);

    function PROTOCOL_FEE_BPS() external view returns (uint256); // 500
    function SUBJECT_FEE_BPS() external view returns (uint256);  // 500
    function MAX_MEMBERS() external view returns (uint256);      // 64
    function MAX_TRADE() external view returns (uint256);        // 1000
    function V3_NPM() external view returns (address);
    function V4_POSM() external view returns (address);

    function foundHood(string calldata name) external returns (uint256 id);
    function claimProfile(string calldata name) external returns (uint256 id);
    function profileOf(address trader) external view returns (uint256 id); // 0 when none
    function subjectCount() external view returns (uint256);
    function getSubject(uint256 id) external view returns (Subject memory);
    function subjectsPage(uint256 start, uint256 count) external view returns (Subject[] memory); // start is 1-based

    function getPrice(uint256 supply, uint256 amount) external pure returns (uint256);
    function getBuyPriceAfterFee(uint256 id, uint256 amount) external view returns (uint256);
    function getSellPriceAfterFee(uint256 id, uint256 amount) external view returns (uint256);
    function keysOf(uint256 id, address holder) external view returns (uint256);
    function buyKeys(uint256 id, uint256 amount) external payable;         // refunds any excess
    function sellKeys(uint256 id, uint256 amount, uint256 minPayout) external;

    function members(uint256 hood) external view returns (address[] memory);
    function isMember(uint256 hood, address who) external view returns (bool);
    function joinedBlock(uint256 hood, address who) external view returns (uint256);
    function addMember(uint256 hood, address member) external;    // owner only
    function removeMember(uint256 hood, address member) external; // owner only, never the owner
    function handOwnership(uint256 hood, address member) external; // owner only, to an existing member
    function pendingRevenue(uint256 hood, address member) external view returns (uint256);
    function claim(uint256 hood) external;
    function withdrawable(address account) external view returns (uint256);
    function withdraw() external;

    function pledges(uint256 id) external view returns (Pledge[] memory);
    function pledgedTo(uint8 version, uint256 tokenId) external view returns (uint256 subject); // 0 when none
    function pledge(uint256 id, uint8 version, uint256 tokenId) external;
    function unpledge(uint8 version, uint256 tokenId) external;

    function post(uint256 id, string calldata text) external;
    function lastPostBlock(address author) external view returns (uint256);

    function feeDestination() external view returns (address);
    function setFeeDestination(address to) external; // only the current destination
    function payProtocol() external;                  // anyone; pays the protocol balance to feeDestination
}
