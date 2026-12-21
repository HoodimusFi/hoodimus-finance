// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base, MockNft} from "./Base.sol";
import {HoodimusKeys} from "../src/HoodimusKeys.sol";
import {IHoodimusKeys} from "../src/IHoodimusKeys.sol";

contract RejectsEth {
    receive() external payable {
        revert("no");
    }
}

/// Buys with change, then tries to re-enter from the refund.
contract Reenterer {
    HoodimusKeys k;
    uint256 id;

    constructor(HoodimusKeys k_) {
        k = k_;
    }

    function go(uint256 id_) external payable {
        id = id_;
        k.buyKeys{value: msg.value}(id_, 2);
    }

    receive() external payable {
        k.sellKeys(id, 1, 0);
    }
}

contract HoodimusKeysTest is Base {
    HoodimusKeys k;
    MockNft v3;
    MockNft v4;
    address fees;
    address alice;
    address bob;
    address carol;
    address dave;
    address erin;
    address tess;

    function setUp() public {
        v3 = new MockNft();
        v4 = new MockNft();
        fees = makeAddr("fees");
        alice = makeAddr("alice");
        bob = makeAddr("bob");
        carol = makeAddr("carol");
        dave = makeAddr("dave");
        erin = makeAddr("erin");
        tess = makeAddr("tess");
        k = new HoodimusKeys(address(v3), address(v4), fees);
        vm.roll(1000);
    }

    // ------------------------------------------------------------ helpers

    function hood(address owner, string memory name) internal returns (uint256 id) {
        vm.prank(owner);
        id = k.foundHood(name);
    }

    function buy(address who, uint256 id, uint256 n) internal returns (uint256 cost) {
        cost = k.getBuyPriceAfterFee(id, n);
        vm.deal(who, who.balance + cost);
        vm.prank(who);
        k.buyKeys{value: cost}(id, n);
    }

    function sell(address who, uint256 id, uint256 n) internal returns (uint256 got) {
        uint256 before = who.balance;
        vm.prank(who);
        k.sellKeys(id, n, 0);
        got = who.balance - before;
    }

    function add(uint256 id, address owner, address m) internal {
        vm.prank(owner);
        k.addMember(id, m);
    }

    // ------------------------------------------------------------ curve

    function test_curveMatchesTheTable() public {
        eq(k.getPrice(0, 1), 0, "first key is free");
        eq(k.getPrice(1, 1), 0.0000625 ether, "supply 1");
        eq(k.getPrice(5, 1), 0.0015625 ether, "supply 5");
        eq(k.getPrice(10, 1), 0.00625 ether, "supply 10");
        eq(k.getPrice(50, 1), 0.15625 ether, "supply 50");
        eq(k.getPrice(100, 1), 0.625 ether, "supply 100");
        // key number k is bought at supply k - 1
        eq(k.getPrice(1, 1), 0.0000625 ether, "#2");
        eq(k.getPrice(10, 1), 0.00625 ether, "#11");
        eq(k.getPrice(24, 1), 0.036 ether, "#25");
        eq(k.getPrice(99, 1), 0.6125625 ether, "#100");
        eq(k.getPrice(1, 3), k.getPrice(1, 1) + k.getPrice(2, 1) + k.getPrice(3, 1), "a batch is the sum of its keys");
        eq(k.getPrice(0, 1000), k.getPrice(0, 400) + k.getPrice(400, 600), "batches compose");

        uint256 id = hood(alice, "Sqrt Street");
        eq(k.getBuyPriceAfterFee(id, 1), 0.00006875 ether, "buyer pays at supply 1");
        vm.expectRevert(HoodimusKeys.LastKey.selector);
        k.getSellPriceAfterFee(id, 1);

        buy(bob, id, 4); // supply 5
        eq(k.getBuyPriceAfterFee(id, 1), 0.00171875 ether, "buyer pays at supply 5");
        eq(k.getSellPriceAfterFee(id, 1), 0.0009 ether, "seller receives at supply 5");
        buy(bob, id, 5); // 10
        eq(k.getBuyPriceAfterFee(id, 1), 0.006875 ether, "buyer pays at supply 10");
        eq(k.getSellPriceAfterFee(id, 1), 0.00455625 ether, "seller receives at supply 10");
        buy(bob, id, 40); // 50
        eq(k.getBuyPriceAfterFee(id, 1), 0.171875 ether, "buyer pays at supply 50");
        eq(k.getSellPriceAfterFee(id, 1), 0.13505625 ether, "seller receives at supply 50");
        buy(bob, id, 50); // 100
        eq(k.getBuyPriceAfterFee(id, 1), 0.6875 ether, "buyer pays at supply 100");
        eq(k.getSellPriceAfterFee(id, 1), 0.55130625 ether, "seller receives at supply 100");
        eq(k.getSubject(id).peakSupply, 100, "peak");
    }

    // ------------------------------------------------------------ subjects and trades

    function test_foundingMintsTheFreeFirstKey() public {
        uint256 id = hood(alice, "Gamma Row");
        IHoodimusKeys.Subject memory s = k.getSubject(id);
        eq(s.id, 1, "id");
        ok(s.kind == IHoodimusKeys.Kind.Hood, "kind");
        eq(s.owner, alice, "owner");
        eq(s.supply, 1, "supply");
        eq(s.peakSupply, 1, "peak");
        eq(s.memberCount, 1, "owner is a member");
        eq(s.createdBlock, 1000, "created");
        eq(k.keysOf(id, alice), 1, "creator key");
        ok(k.isMember(id, alice), "member");
        eq(k.joinedBlock(id, alice), 1000, "joined");
        eq(address(k).balance, 0, "free");
        eq(k.subjectCount(), 1, "count");

        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.LastKey.selector);
        k.sellKeys(id, 1, 0);
        vm.expectRevert(HoodimusKeys.UnknownSubject.selector);
        k.getSubject(2);
        vm.expectRevert(HoodimusKeys.UnknownSubject.selector);
        k.getSubject(0);
    }

    function test_buyChargesBothFeesAndRefundsChange() public {
        uint256 id = hood(alice, "Tick Yard");
        uint256 price = k.getPrice(1, 3);
        uint256 cost = k.getBuyPriceAfterFee(id, 3);
        eq(cost, price * 110 / 100, "10% on top");
        vm.deal(bob, cost + 1 ether);
        vm.prank(bob);
        k.buyKeys{value: cost + 1 ether}(id, 3);
        eq(bob.balance, 1 ether, "change refunded");
        eq(address(k).balance, cost, "contract keeps the cost");
        eq(k.protocolBalance(), price / 20, "protocol 5%");
        eq(k.pendingRevenue(id, alice), price / 20, "subject 5% to the only member");
        eq(k.keysOf(id, bob), 3, "keys");
        eq(k.getSubject(id).supply, 4, "supply");
        eq(k.getSubject(id).accrued, price / 20, "accrued");
    }

    function test_tradeBounds() public {
        uint256 id = hood(alice, "Bid Wall");
        vm.deal(bob, 100000 ether);
        vm.startPrank(bob);
        vm.expectRevert(HoodimusKeys.BadAmount.selector);
        k.buyKeys{value: 1 ether}(id, 0);
        vm.expectRevert(HoodimusKeys.BadAmount.selector);
        k.buyKeys{value: 100000 ether}(id, 1001);
        uint256 cost = k.getBuyPriceAfterFee(id, 2);
        vm.expectRevert(HoodimusKeys.InsufficientPayment.selector);
        k.buyKeys{value: cost - 1}(id, 2);
        vm.expectRevert(HoodimusKeys.UnknownSubject.selector);
        k.buyKeys{value: 1 ether}(7, 1);
        k.buyKeys{value: k.getBuyPriceAfterFee(id, 1000)}(id, 1000);
        vm.expectRevert(HoodimusKeys.BadAmount.selector);
        k.sellKeys(id, 1001, 0);
        k.sellKeys(id, 1000, 0); // the most a trade may carry, either way
        vm.stopPrank();
        eq(k.getSubject(id).supply, 1, "back to the creator key");
        vm.prank(carol);
        vm.expectRevert(HoodimusKeys.NotEnoughKeys.selector);
        k.sellKeys(id, 1, 0);
    }

    function test_ownerAlwaysKeepsOneKey() public {
        uint256 id = hood(alice, "Northbank");
        buy(alice, id, 2); // alice holds 3
        buy(bob, id, 2);
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.OwnerKeepsOne.selector);
        k.sellKeys(id, 3, 0);
        sell(alice, id, 2);
        eq(k.keysOf(id, alice), 1, "owner keeps one");
        sell(bob, id, 2);
        eq(k.getSubject(id).supply, 1, "back to one");
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.NotEnoughKeys.selector);
        k.sellKeys(id, 1, 0);
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.LastKey.selector);
        k.sellKeys(id, 1, 0);
    }

    function test_sellPaysTheQuoteAndHonoursMinPayout() public {
        uint256 id = hood(alice, "Curve Avenue");
        buy(bob, id, 5);
        uint256 quote = k.getSellPriceAfterFee(id, 2);
        eq(quote, k.getPrice(4, 2) * 90 / 100, "price minus 10%");
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.Slippage.selector);
        k.sellKeys(id, 2, quote + 1);
        uint256 before = bob.balance;
        vm.prank(bob);
        k.sellKeys(id, 2, quote);
        eq(bob.balance - before, quote, "payout");
    }

    function test_buyAndSellBackLosesExactlyTheFees() public {
        uint256 id = hood(alice, "Basis Gardens");
        uint256 cost = buy(bob, id, 7);
        uint256 got = sell(bob, id, 7);
        uint256 price = k.getPrice(1, 7);
        eq(cost - got, price / 5, "round trip costs 2 x 10% of the price");
    }

    // ------------------------------------------------------------ revenue

    function test_revenueSplitsEvenlyAsMembersComeAndGo() public {
        uint256 id = hood(alice, "Fee Tier Club");
        add(id, alice, bob);
        add(id, alice, carol);

        buy(dave, id, 10);
        uint256 sf1 = k.getPrice(1, 10) / 20;
        eq(k.pendingRevenue(id, alice), sf1 / 3, "alice third");
        eq(k.pendingRevenue(id, bob), sf1 / 3, "bob third");
        eq(k.pendingRevenue(id, carol), sf1 / 3, "carol third");

        add(id, alice, erin);
        eq(k.pendingRevenue(id, erin), 0, "joins at zero");
        eq(k.joinedBlock(id, erin), block.number, "join block");

        buy(dave, id, 5);
        uint256 sf2 = k.getPrice(11, 5) / 20;
        le(_diff(k.pendingRevenue(id, erin), sf2 / 4), 1, "erin quarter of the second trade only");
        le(_diff(k.pendingRevenue(id, bob), sf1 / 3 + sf2 / 4), 1, "bob both");

        uint256 carolOwed = k.pendingRevenue(id, carol);
        uint256 claimedBefore = k.getSubject(id).claimed;
        vm.prank(alice);
        k.removeMember(id, carol);
        eq(k.withdrawable(carol), carolOwed, "settled on removal");
        eq(k.getSubject(id).claimed - claimedBefore, carolOwed, "settlement counts as claimed");
        eq(k.pendingRevenue(id, carol), 0, "no longer a member");
        eq(k.getSubject(id).memberCount, 3, "three left");
        ok(!k.isMember(id, carol), "removed");

        uint256 bobBefore = k.pendingRevenue(id, bob);
        sell(dave, id, 3);
        uint256 sf3 = k.getPrice(13, 3) / 20;
        le(_diff(k.pendingRevenue(id, bob) - bobBefore, sf3 / 3), 1, "split among the three left");
        eq(k.withdrawable(carol), carolOwed, "carol earns nothing after leaving");

        // claims and withdrawals, then the books close to the wei
        address[3] memory ms = [alice, bob, erin];
        for (uint256 i; i < 3; ++i) {
            uint256 owed = k.pendingRevenue(id, ms[i]);
            uint256 b = ms[i].balance;
            vm.prank(ms[i]);
            k.claim(id);
            eq(ms[i].balance - b, owed, "claim pays the share");
            vm.prank(ms[i]);
            vm.expectRevert(HoodimusKeys.NothingToPay.selector);
            k.claim(id);
        }
        uint256 cb = carol.balance;
        vm.prank(carol);
        k.withdraw();
        eq(carol.balance - cb, carolOwed, "withdraw pays the settlement");
        vm.prank(carol);
        vm.expectRevert(HoodimusKeys.NotMember.selector);
        k.claim(id);

        IHoodimusKeys.Subject memory s = k.getSubject(id);
        eq(s.accrued, sf1 + sf2 + sf3, "accrued is every subject fee");
        le(s.accrued - s.claimed, 3, "only rounding dust stays unclaimed");
    }

    function test_feesAreNeverPushedSoARejectingMemberCannotBlockTrades() public {
        uint256 id = hood(alice, "Range Keepers");
        RejectsEth r = new RejectsEth();
        add(id, alice, address(r));
        buy(bob, id, 3);
        sell(bob, id, 1);
        ok(k.pendingRevenue(id, address(r)) > 0, "accrues anyway");
    }

    function test_traderProfileFeesGoStraightToTheTrader() public {
        vm.prank(tess);
        uint256 id = k.claimProfile("tess");
        eq(k.profileOf(tess), id, "profile");
        IHoodimusKeys.Subject memory s = k.getSubject(id);
        ok(s.kind == IHoodimusKeys.Kind.Trader, "kind");
        eq(s.memberCount, 0, "no members");
        vm.prank(tess);
        vm.expectRevert(HoodimusKeys.AlreadyHasProfile.selector);
        k.claimProfile("tess again");

        buy(bob, id, 4);
        uint256 sf = k.getPrice(1, 4) / 20;
        eq(k.withdrawable(tess), sf, "fee credited");
        s = k.getSubject(id);
        eq(s.accrued, sf, "accrued");
        eq(s.claimed, sf, "nothing waits in a pool");
        eq(k.pendingRevenue(id, tess), 0, "no member share");
        uint256 b = tess.balance;
        vm.prank(tess);
        k.withdraw();
        eq(tess.balance - b, sf, "withdrawn");
        vm.prank(tess);
        vm.expectRevert(HoodimusKeys.NothingToPay.selector);
        k.withdraw();

        vm.prank(tess);
        vm.expectRevert(HoodimusKeys.NotHood.selector);
        k.addMember(id, bob);
        vm.prank(tess);
        vm.expectRevert(HoodimusKeys.OwnerKeepsOne.selector);
        k.sellKeys(id, 1, 0);
    }

    // ------------------------------------------------------------ members

    function test_memberRules() public {
        uint256 id = hood(alice, "Oracle Heights");
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.NotOwner.selector);
        k.addMember(id, bob);
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.ZeroAddress.selector);
        k.addMember(id, address(0));
        add(id, alice, bob);
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.AlreadyMember.selector);
        k.addMember(id, bob);
        for (uint256 i = 2; i < 64; ++i) add(id, alice, address(uint160(0x1000 + i)));
        eq(k.getSubject(id).memberCount, 64, "full");
        eq(k.members(id).length, 64, "list");
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.HoodFull.selector);
        k.addMember(id, carol);

        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.CannotRemoveOwner.selector);
        k.removeMember(id, alice);
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.NotMember.selector);
        k.removeMember(id, carol);
        vm.prank(alice);
        k.removeMember(id, address(uint160(0x1000 + 30)));
        eq(k.getSubject(id).memberCount, 63, "one left");
        add(id, alice, carol);

        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.NotMember.selector);
        k.handOwnership(id, dave);
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.NewOwnerHoldsNoKey.selector);
        k.handOwnership(id, bob);
        buy(bob, id, 1);
        vm.prank(alice);
        k.handOwnership(id, bob);
        eq(k.getSubject(id).owner, bob, "new owner");
        vm.prank(alice);
        vm.expectRevert(HoodimusKeys.NotOwner.selector);
        k.addMember(id, dave);
        vm.prank(bob);
        k.removeMember(id, alice);
        ok(!k.isMember(id, alice), "old owner removable");
        // alice now holds a key as a plain holder and may sell it
        sell(alice, id, 1);
    }

    // ------------------------------------------------------------ chat

    function test_postRules() public {
        uint256 id = hood(alice, "Delta Docks");
        vm.prank(carol);
        vm.expectRevert(HoodimusKeys.CannotPost.selector);
        k.post(id, "hi");
        buy(carol, id, 1);
        vm.prank(carol);
        k.post(id, "gm from the docks");
        eq(k.lastPostBlock(carol), 1000, "rate limit stamp");
        vm.prank(carol);
        vm.expectRevert(HoodimusKeys.OnePostPerBlock.selector);
        k.post(id, "again");
        vm.roll(1001); // literal block numbers: via-ir may fold repeated block.number reads
        vm.prank(carol);
        k.post(id, "next block");

        vm.roll(1002);
        vm.startPrank(carol);
        vm.expectRevert(HoodimusKeys.BadPost.selector);
        k.post(id, "");
        vm.expectRevert(HoodimusKeys.BadPost.selector);
        k.post(id, string(new bytes(281)));
        k.post(id, string(_filled(280)));
        vm.stopPrank();

        add(id, alice, erin); // a member without keys may post
        vm.prank(erin);
        k.post(id, "seat, no key");

        vm.prank(tess);
        uint256 pid = k.claimProfile("tess");
        vm.prank(dave);
        vm.expectRevert(HoodimusKeys.CannotPost.selector);
        k.post(pid, "hi tess");
        buy(dave, pid, 1);
        vm.prank(dave);
        k.post(pid, "hi tess");
        vm.expectRevert(HoodimusKeys.UnknownSubject.selector);
        k.post(9, "x");
    }

    // ------------------------------------------------------------ pledges

    function test_pledgeRules() public {
        uint256 id = hood(alice, "Low Tick Society");
        add(id, alice, bob);
        v4.set(7, bob);
        v4.set(8, carol);

        vm.prank(bob);
        k.pledge(id, 4, 7);
        eq(k.pledgedTo(4, 7), id, "pledged");
        eq(k.pledges(id).length, 1, "one");
        eq(k.getSubject(id).pledgeCount, 1, "count");

        vm.prank(carol);
        vm.expectRevert(HoodimusKeys.NotMember.selector);
        k.pledge(id, 4, 8);
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.NotPositionOwner.selector);
        k.pledge(id, 4, 8);
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.NotPositionOwner.selector);
        k.pledge(id, 4, 99); // never minted: ownerOf reverts
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.AlreadyPledged.selector);
        k.pledge(id, 4, 7);
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.BadVersion.selector);
        k.pledge(id, 5, 7);

        // one subject at a time
        uint256 other = hood(dave, "Other");
        add(other, dave, bob);
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.AlreadyPledged.selector);
        k.pledge(other, 4, 7);

        // a pledge stands while the pledger owns the position
        vm.prank(dave);
        vm.expectRevert(HoodimusKeys.PledgeNotStale.selector);
        k.unpledge(4, 7);

        // sold: anyone can clear it
        v4.set(7, carol);
        vm.prank(dave);
        k.unpledge(4, 7);
        eq(k.pledgedTo(4, 7), 0, "stale cleared");

        // a new owner pledging a stale position replaces the old pledge
        v4.set(7, bob);
        vm.prank(bob);
        k.pledge(id, 4, 7);
        v4.set(7, alice);
        vm.prank(alice);
        k.pledge(id, 4, 7);
        eq(k.pledges(id)[0].member, alice, "replaced");
        eq(k.pledges(id).length, 1, "still one");

        // burned: ownerOf reverts, the pledge is stale
        v4.set(7, address(0));
        vm.prank(erin);
        k.unpledge(4, 7);
        vm.expectRevert(HoodimusKeys.NotPledged.selector);
        k.unpledge(4, 7);

        // the pledger can always unpledge
        v3.set(1, bob);
        vm.prank(bob);
        k.pledge(id, 3, 1);
        vm.prank(bob);
        k.unpledge(3, 1);

        // profiles take pledges from their trader only
        vm.prank(tess);
        uint256 pid = k.claimProfile("tess");
        v3.set(2, tess);
        vm.prank(tess);
        k.pledge(pid, 3, 2);
        v3.set(3, bob);
        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.NotOwner.selector);
        k.pledge(pid, 3, 3);
    }

    function test_removingAMemberTakesTheirPledges() public {
        uint256 id = hood(alice, "Sqrt Street");
        add(id, alice, bob);
        v3.set(2, bob);
        v3.set(3, bob);
        v4.set(10, bob);
        v4.set(7, alice);
        vm.startPrank(bob);
        k.pledge(id, 3, 2);
        k.pledge(id, 4, 10);
        vm.stopPrank();
        vm.prank(alice);
        k.pledge(id, 4, 7);
        vm.prank(bob);
        k.pledge(id, 3, 3);
        eq(k.pledges(id).length, 4, "four");

        vm.prank(alice);
        k.removeMember(id, bob);
        eq(k.pledges(id).length, 1, "bob's three left with him");
        eq(k.pledges(id)[0].member, alice, "alice's stays");
        eq(k.pledgedTo(3, 2), 0, "cleared 2");
        eq(k.pledgedTo(3, 3), 0, "cleared 3");
        eq(k.pledgedTo(4, 10), 0, "cleared 10");
        eq(k.pledgedTo(4, 7), id, "kept 7");
    }

    function test_pledgeCap() public {
        uint256 id = hood(alice, "Cap");
        vm.startPrank(alice);
        for (uint256 i = 1; i <= 256; ++i) {
            v4.set(i, alice);
            k.pledge(id, 4, i);
        }
        v4.set(257, alice);
        vm.expectRevert(HoodimusKeys.TooManyPledges.selector);
        k.pledge(id, 4, 257);
        vm.stopPrank();
        add(id, alice, bob);
        uint256 g = gasleft();
        vm.prank(alice);
        k.removeMember(id, bob); // walks all 256 pledges
        ok(g - gasleft() < 3_000_000, "removal stays cheap at the cap");
    }

    // ------------------------------------------------------------ names, protocol fee, safety

    function test_names() public {
        vm.startPrank(alice);
        vm.expectRevert(HoodimusKeys.BadName.selector);
        k.foundHood("");
        vm.expectRevert(HoodimusKeys.BadName.selector);
        k.foundHood(string(_filled(65)));
        vm.expectRevert(HoodimusKeys.BadName.selector);
        k.foundHood("line\nbreak");
        vm.expectRevert(HoodimusKeys.BadName.selector);
        k.foundHood(string(abi.encodePacked("del", bytes1(0x7f))));
        k.foundHood(string(_filled(64)));
        k.foundHood(unicode"Ünïcode 街");
        vm.stopPrank();
        eq(k.subjectCount(), 2, "two valid");
    }

    function test_protocolFee() public {
        uint256 id = hood(alice, "Fees");
        buy(bob, id, 10);
        uint256 owed = k.protocolBalance();
        eq(owed, k.getPrice(1, 10) / 20, "5%");
        vm.prank(dave); // anyone can trigger it
        k.payProtocol();
        eq(fees.balance, owed, "paid to the destination");
        vm.expectRevert(HoodimusKeys.NothingToPay.selector);
        k.payProtocol();

        vm.prank(bob);
        vm.expectRevert(HoodimusKeys.NotFeeDestination.selector);
        k.setFeeDestination(bob);
        vm.prank(fees);
        vm.expectRevert(HoodimusKeys.ZeroAddress.selector);
        k.setFeeDestination(address(0));
        vm.prank(fees);
        k.setFeeDestination(erin);
        eq(k.feeDestination(), erin, "rotated");
    }

    function test_reentryFromTheRefundFails() public {
        uint256 id = hood(alice, "Guard");
        Reenterer r = new Reenterer(k);
        vm.deal(address(this), 10 ether);
        vm.expectRevert(HoodimusKeys.TransferFailed.selector);
        r.go{value: 1 ether}(id);
    }

    /// Everyone trades, members come and go, then every balance is paid out: only rounding dust remains.
    function test_booksCloseToTheWei() public {
        uint256 id = hood(alice, "Solvent");
        add(id, alice, bob);
        add(id, alice, carol);
        buy(dave, id, 37);
        buy(erin, id, 11);
        sell(dave, id, 20);
        add(id, alice, dave);
        buy(bob, id, 5);
        vm.prank(alice);
        k.removeMember(id, carol);
        buy(carol, id, 3);
        sell(erin, id, 11);
        vm.prank(tess);
        uint256 pid = k.claimProfile("tess");
        buy(bob, pid, 9);
        sell(bob, pid, 4);

        // the contract holds exactly: key backing + protocol + withdrawable + pending + dust
        uint256 backing = k.getPrice(0, k.getSubject(id).supply) + k.getPrice(0, k.getSubject(pid).supply);
        uint256 owed = backing + k.protocolBalance() + k.withdrawable(carol) + k.withdrawable(tess)
            + k.pendingRevenue(id, alice) + k.pendingRevenue(id, bob) + k.pendingRevenue(id, dave);
        ok(address(k).balance >= owed, "solvent");
        le(address(k).balance - owed, 4, "dust");

        // unwind everything
        sell(dave, id, k.keysOf(id, dave));
        sell(bob, id, k.keysOf(id, bob));
        sell(carol, id, k.keysOf(id, carol));
        sell(bob, pid, k.keysOf(pid, bob));
        address[3] memory ms = [alice, bob, dave];
        for (uint256 i; i < 3; ++i) {
            if (k.pendingRevenue(id, ms[i]) > 0) {
                vm.prank(ms[i]);
                k.claim(id);
            }
        }
        vm.prank(carol);
        k.withdraw();
        vm.prank(tess);
        k.withdraw();
        k.payProtocol();
        eq(k.getSubject(id).supply, 1, "creator key left");
        le(address(k).balance, 4, "only dust remains");
    }

    // ------------------------------------------------------------ utils

    function _diff(uint256 a, uint256 b) internal pure returns (uint256) {
        return a > b ? a - b : b - a;
    }

    function _filled(uint256 n) internal pure returns (bytes memory b) {
        b = new bytes(n);
        for (uint256 i; i < n; ++i) b[i] = "a";
    }

    receive() external payable {}
}
