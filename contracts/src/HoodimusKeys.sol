// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IHoodimusKeys} from "./IHoodimusKeys.sol";
import {Text} from "./lib/Lib.sol";

interface IERC721Owner {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title HoodimusKeys
/// @notice Key markets, member revenue, pledged liquidity and on-chain chat for hoods and traders.
/// It holds two kinds of money only: the ETH backing every key, and fees nobody has pulled yet.
/// No owner, no admin, no upgrade path. The one mutable setting is the protocol fee destination,
/// and only that address can change it.
contract HoodimusKeys is IHoodimusKeys {
    uint256 public constant PROTOCOL_FEE_BPS = 500;
    uint256 public constant SUBJECT_FEE_BPS = 500;
    uint256 public constant MAX_MEMBERS = 64;
    uint256 public constant MAX_TRADE = 1000;
    /// Pledges per subject. Bounds the work a member removal does, so an owner can always remove anyone.
    uint256 public constant MAX_PLEDGES = 256;
    uint256 public constant MAX_POST_BYTES = 280;
    uint256 public constant MAX_NAME_BYTES = 64;
    uint256 private constant BPS = 10_000;
    /// Fixed-point scale of the per-member revenue accumulator.
    uint256 private constant ACC = 1e18;

    address public immutable V3_NPM;
    address public immutable V4_POSM;

    address public feeDestination;
    /// Protocol fees not yet paid out to feeDestination.
    uint256 public protocolBalance;
    uint256 public subjectCount;

    struct Data {
        Kind kind;
        address owner;
        uint64 createdBlock;
        uint256 supply;
        uint256 peak;
        uint256 accrued;
        uint256 claimed;
        uint256 acc; // fee ever earned per member, scaled by ACC
        uint256 rem; // scaled remainder carried into the next trade so no fee is lost to rounding
        string name;
    }

    mapping(uint256 => Data) private _s;
    mapping(address => uint256) public profileOf;
    mapping(uint256 => mapping(address => uint256)) public keysOf;

    mapping(uint256 => address[]) private _members;
    mapping(uint256 => mapping(address => uint256)) private _memberIdx; // 1-based
    mapping(uint256 => mapping(address => uint256)) private _debt; // scaled
    mapping(uint256 => mapping(address => uint256)) public joinedBlock;

    mapping(address => uint256) public withdrawable;
    mapping(address => uint256) public lastPostBlock;

    mapping(uint256 => Pledge[]) private _pledges;
    mapping(uint8 => mapping(uint256 => uint256)) public pledgedTo;
    mapping(uint8 => mapping(uint256 => uint256)) private _pledgeIdx; // 1-based into _pledges[subject]

    bool private transient _locked;

    error UnknownSubject();
    error NotHood();
    error BadName();
    error AlreadyHasProfile();
    error BadAmount();
    error InsufficientPayment();
    error NotEnoughKeys();
    error LastKey();
    error OwnerKeepsOne();
    error Slippage();
    error NotOwner();
    error AlreadyMember();
    error NotMember();
    error HoodFull();
    error CannotRemoveOwner();
    error NewOwnerHoldsNoKey();
    error NothingToPay();
    error TransferFailed();
    error BadPost();
    error CannotPost();
    error OnePostPerBlock();
    error BadVersion();
    error NotPositionOwner();
    error AlreadyPledged();
    error NotPledged();
    error PledgeNotStale();
    error TooManyPledges();
    error ZeroAddress();
    error NotFeeDestination();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address v3Npm, address v4Posm, address feeDestination_) {
        if (v3Npm == address(0) || v4Posm == address(0) || feeDestination_ == address(0)) revert ZeroAddress();
        V3_NPM = v3Npm;
        V4_POSM = v4Posm;
        feeDestination = feeDestination_;
        emit FeeDestinationChanged(address(0), feeDestination_);
    }

    // ------------------------------------------------------------------ subjects

    function foundHood(string calldata name) external returns (uint256 id) {
        id = _create(Kind.Hood, name);
        _addMember(id, _s[id], msg.sender);
    }

    function claimProfile(string calldata name) external returns (uint256 id) {
        if (profileOf[msg.sender] != 0) revert AlreadyHasProfile();
        id = _create(Kind.Trader, name);
        profileOf[msg.sender] = id;
    }

    /// The first key is minted to the creator at price(0, 1) == 0.
    function _create(Kind kind, string calldata name) private returns (uint256 id) {
        if (!Text.valid(name, MAX_NAME_BYTES)) revert BadName();
        id = ++subjectCount;
        Data storage s = _s[id];
        s.kind = kind;
        s.owner = msg.sender;
        s.createdBlock = uint64(block.number);
        s.name = name;
        s.supply = 1;
        s.peak = 1;
        keysOf[id][msg.sender] = 1;
        emit SubjectCreated(id, kind, msg.sender, name);
        emit Trade(id, msg.sender, true, 1, 0, 0, 0, 1);
    }

    function getSubject(uint256 id) public view returns (Subject memory out) {
        Data storage s = _get(id);
        out = Subject({
            id: id,
            kind: s.kind,
            owner: s.owner,
            name: s.name,
            supply: s.supply,
            peakSupply: s.peak,
            memberCount: _members[id].length,
            accrued: s.accrued,
            claimed: s.claimed,
            pledgeCount: _pledges[id].length,
            createdBlock: s.createdBlock
        });
    }

    /// @param start 1-based subject id to begin at. Returns fewer than `count` at the end of the list.
    function subjectsPage(uint256 start, uint256 count) external view returns (Subject[] memory page) {
        uint256 n = subjectCount;
        if (start == 0) start = 1;
        if (start > n || count == 0) return new Subject[](0);
        uint256 end = start + count - 1;
        if (end > n) end = n;
        page = new Subject[](end - start + 1);
        for (uint256 i = start; i <= end; ++i) page[i - start] = getSubject(i);
    }

    // ------------------------------------------------------------------ keys

    /// sum over i = supply .. supply + amount - 1 of i^2 * 1 ether / 16000, multiplied before dividing.
    function getPrice(uint256 supply, uint256 amount) public pure returns (uint256) {
        if (amount == 0) return 0;
        uint256 lo = supply == 0 ? 0 : _squares(supply - 1);
        uint256 hi = _squares(supply + amount - 1);
        return (hi - lo) * 1 ether / 16000;
    }

    /// 0^2 + 1^2 + ... + n^2
    function _squares(uint256 n) private pure returns (uint256) {
        return n * (n + 1) * (2 * n + 1) / 6;
    }

    function _fees(uint256 price) private pure returns (uint256 protocolFee, uint256 subjectFee) {
        protocolFee = price * PROTOCOL_FEE_BPS / BPS;
        subjectFee = price * SUBJECT_FEE_BPS / BPS;
    }

    function getBuyPriceAfterFee(uint256 id, uint256 amount) external view returns (uint256) {
        uint256 price = getPrice(_get(id).supply, amount);
        (uint256 pf, uint256 sf) = _fees(price);
        return price + pf + sf;
    }

    /// Reverts with LastKey when the sale would take the supply to zero.
    function getSellPriceAfterFee(uint256 id, uint256 amount) external view returns (uint256) {
        uint256 supply = _get(id).supply;
        if (amount >= supply) revert LastKey();
        uint256 price = getPrice(supply - amount, amount);
        (uint256 pf, uint256 sf) = _fees(price);
        return price - pf - sf;
    }

    function buyKeys(uint256 id, uint256 amount) external payable nonReentrant {
        Data storage s = _get(id);
        if (amount == 0 || amount > MAX_TRADE) revert BadAmount();
        uint256 price = getPrice(s.supply, amount);
        (uint256 pf, uint256 sf) = _fees(price);
        uint256 cost = price + pf + sf;
        if (msg.value < cost) revert InsufficientPayment();

        uint256 supply = s.supply + amount;
        s.supply = supply;
        if (supply > s.peak) s.peak = supply;
        keysOf[id][msg.sender] += amount;
        protocolBalance += pf;
        _creditSubject(id, s, sf);
        emit Trade(id, msg.sender, true, amount, price, pf, sf, supply);

        if (msg.value > cost) _send(msg.sender, msg.value - cost);
    }

    function sellKeys(uint256 id, uint256 amount, uint256 minPayout) external nonReentrant {
        Data storage s = _get(id);
        if (amount == 0 || amount > MAX_TRADE) revert BadAmount();
        uint256 held = keysOf[id][msg.sender];
        if (amount > held) revert NotEnoughKeys();
        if (amount >= s.supply) revert LastKey();
        if (msg.sender == s.owner && held == amount) revert OwnerKeepsOne();

        uint256 supply = s.supply - amount;
        uint256 price = getPrice(supply, amount);
        (uint256 pf, uint256 sf) = _fees(price);
        uint256 payout = price - pf - sf;
        if (payout < minPayout) revert Slippage();

        s.supply = supply;
        keysOf[id][msg.sender] = held - amount;
        protocolBalance += pf;
        _creditSubject(id, s, sf);
        emit Trade(id, msg.sender, false, amount, price, pf, sf, supply);

        if (payout > 0) _send(msg.sender, payout);
    }

    /// Records a subject fee. Nothing is sent: hood fees go into the accumulator, a trader's fee into
    /// their withdrawable balance.
    function _creditSubject(uint256 id, Data storage s, uint256 fee) private {
        if (fee == 0) return;
        s.accrued += fee;
        if (s.kind == Kind.Trader) {
            withdrawable[s.owner] += fee;
            s.claimed += fee;
        } else {
            uint256 n = _members[id].length; // >= 1: the owner is always a member
            uint256 x = fee * ACC + s.rem;
            s.acc += x / n;
            s.rem = x % n;
        }
    }

    // ------------------------------------------------------------------ members and revenue

    function members(uint256 hood) external view returns (address[] memory) {
        _get(hood);
        return _members[hood];
    }

    function isMember(uint256 hood, address who) public view returns (bool) {
        return _memberIdx[hood][who] != 0;
    }

    function addMember(uint256 hood, address member) external {
        Data storage s = _ownedHood(hood);
        if (member == address(0)) revert ZeroAddress();
        if (isMember(hood, member)) revert AlreadyMember();
        _addMember(hood, s, member);
    }

    function _addMember(uint256 hood, Data storage s, address member) private {
        address[] storage list = _members[hood];
        if (list.length >= MAX_MEMBERS) revert HoodFull();
        list.push(member);
        _memberIdx[hood][member] = list.length;
        _debt[hood][member] = s.acc; // earns from the next trade on, nothing before
        joinedBlock[hood][member] = block.number;
        emit MemberAdded(hood, member);
    }

    /// Settles the member's share into their withdrawable balance, then takes them and their pledges off.
    function removeMember(uint256 hood, address member) external {
        Data storage s = _ownedHood(hood);
        if (member == s.owner) revert CannotRemoveOwner();
        uint256 idx = _memberIdx[hood][member];
        if (idx == 0) revert NotMember();

        uint256 settled = (s.acc - _debt[hood][member]) / ACC;
        if (settled > 0) {
            withdrawable[member] += settled;
            s.claimed += settled;
        }

        address[] storage list = _members[hood];
        uint256 last = list.length;
        if (idx != last) {
            address moved = list[last - 1];
            list[idx - 1] = moved;
            _memberIdx[hood][moved] = idx;
        }
        list.pop();
        delete _memberIdx[hood][member];
        delete _debt[hood][member];
        delete joinedBlock[hood][member];

        Pledge[] storage ps = _pledges[hood];
        for (uint256 i = ps.length; i > 0; --i) {
            Pledge storage p = ps[i - 1];
            if (p.member == member) _dropPledge(hood, p.version, p.tokenId);
        }
        emit MemberRemoved(hood, member, settled);
    }

    /// The new owner must already be a member holding at least one key: the owner always holds one.
    function handOwnership(uint256 hood, address member) external {
        Data storage s = _ownedHood(hood);
        if (member == s.owner || !isMember(hood, member)) revert NotMember();
        if (keysOf[hood][member] == 0) revert NewOwnerHoldsNoKey();
        emit OwnershipHanded(hood, s.owner, member);
        s.owner = member;
    }

    function pendingRevenue(uint256 hood, address member) public view returns (uint256) {
        if (_memberIdx[hood][member] == 0) return 0;
        return (_s[hood].acc - _debt[hood][member]) / ACC;
    }

    function claim(uint256 hood) external nonReentrant {
        Data storage s = _get(hood);
        if (_memberIdx[hood][msg.sender] == 0) revert NotMember();
        uint256 amount = (s.acc - _debt[hood][msg.sender]) / ACC;
        if (amount == 0) revert NothingToPay();
        _debt[hood][msg.sender] += amount * ACC; // keeps the sub-wei remainder owed
        s.claimed += amount;
        emit Claimed(hood, msg.sender, amount);
        _send(msg.sender, amount);
    }

    function withdraw() external nonReentrant {
        uint256 amount = withdrawable[msg.sender];
        if (amount == 0) revert NothingToPay();
        withdrawable[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);
        _send(msg.sender, amount);
    }

    // ------------------------------------------------------------------ pledges

    function pledges(uint256 id) external view returns (Pledge[] memory) {
        _get(id);
        return _pledges[id];
    }

    /// A record, not a transfer: the NFT stays in the pledger's wallet and nothing is approved.
    function pledge(uint256 id, uint8 version, uint256 tokenId) external {
        Data storage s = _get(id);
        if (s.kind == Kind.Hood) {
            if (_memberIdx[id][msg.sender] == 0) revert NotMember();
        } else if (msg.sender != s.owner) {
            revert NotOwner();
        }
        if (_ownerOf(version, tokenId) != msg.sender) revert NotPositionOwner();

        uint256 current = pledgedTo[version][tokenId];
        if (current != 0) {
            // The caller owns the NFT now. If they made the pledge, it stands; otherwise it is stale.
            if (_pledges[current][_pledgeIdx[version][tokenId] - 1].member == msg.sender) revert AlreadyPledged();
            _dropPledge(current, version, tokenId);
        }

        Pledge[] storage ps = _pledges[id];
        if (ps.length >= MAX_PLEDGES) revert TooManyPledges();
        ps.push(Pledge({member: msg.sender, version: version, tokenId: tokenId}));
        _pledgeIdx[version][tokenId] = ps.length;
        pledgedTo[version][tokenId] = id;
        emit Pledged(id, msg.sender, version, tokenId);
    }

    /// The pledger can always unpledge. Anyone can unpledge a position its pledger no longer owns
    /// (sold, transferred or burned), so a subject cannot keep counting liquidity that walked away.
    function unpledge(uint8 version, uint256 tokenId) external {
        uint256 id = pledgedTo[version][tokenId];
        if (id == 0) revert NotPledged();
        address member = _pledges[id][_pledgeIdx[version][tokenId] - 1].member;
        if (msg.sender != member && _ownerOf(version, tokenId) == member) revert PledgeNotStale();
        _dropPledge(id, version, tokenId);
    }

    function _dropPledge(uint256 id, uint8 version, uint256 tokenId) private {
        Pledge[] storage ps = _pledges[id];
        uint256 idx = _pledgeIdx[version][tokenId];
        address member = ps[idx - 1].member;
        uint256 last = ps.length;
        if (idx != last) {
            Pledge memory moved = ps[last - 1];
            ps[idx - 1] = moved;
            _pledgeIdx[moved.version][moved.tokenId] = idx;
        }
        ps.pop();
        delete _pledgeIdx[version][tokenId];
        delete pledgedTo[version][tokenId];
        emit Unpledged(id, member, version, tokenId);
    }

    /// Owner of a Uniswap position NFT, or address(0) when it does not exist (burned or never minted).
    function _ownerOf(uint8 version, uint256 tokenId) private view returns (address) {
        address nft;
        if (version == 3) nft = V3_NPM;
        else if (version == 4) nft = V4_POSM;
        else revert BadVersion();
        try IERC721Owner(nft).ownerOf(tokenId) returns (address o) {
            return o;
        } catch {
            return address(0);
        }
    }

    // ------------------------------------------------------------------ chat

    /// Posting needs a key of the subject, or a seat in the hood. One post per block per author.
    /// The contract stores no text: the post is the event.
    function post(uint256 id, string calldata text) external {
        _get(id);
        uint256 len = bytes(text).length;
        if (len == 0 || len > MAX_POST_BYTES) revert BadPost();
        if (keysOf[id][msg.sender] == 0 && _memberIdx[id][msg.sender] == 0) revert CannotPost();
        if (lastPostBlock[msg.sender] >= block.number) revert OnePostPerBlock();
        lastPostBlock[msg.sender] = block.number;
        emit Post(id, msg.sender, text);
    }

    // ------------------------------------------------------------------ protocol fee

    function setFeeDestination(address to) external {
        if (msg.sender != feeDestination) revert NotFeeDestination();
        if (to == address(0)) revert ZeroAddress();
        emit FeeDestinationChanged(msg.sender, to);
        feeDestination = to;
    }

    function payProtocol() external nonReentrant {
        uint256 amount = protocolBalance;
        if (amount == 0) revert NothingToPay();
        protocolBalance = 0;
        address to = feeDestination;
        emit Withdrawn(to, amount);
        _send(to, amount);
    }

    // ------------------------------------------------------------------ internals

    function _get(uint256 id) private view returns (Data storage s) {
        if (id == 0 || id > subjectCount) revert UnknownSubject();
        s = _s[id];
    }

    function _ownedHood(uint256 hood) private view returns (Data storage s) {
        s = _get(hood);
        if (s.kind != Kind.Hood) revert NotHood();
        if (msg.sender != s.owner) revert NotOwner();
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
