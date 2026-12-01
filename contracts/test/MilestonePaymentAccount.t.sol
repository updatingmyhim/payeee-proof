// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MilestonePaymentAccount as Account} from "../src/MilestonePaymentAccount.sol";

interface Vm {
    function addr(uint256 key) external returns (address);
    function sign(uint256 key, bytes32 digest) external returns (uint8, bytes32, bytes32);
    function deal(address who, uint256 amount) external;
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function expectRevert(bytes4 selector) external;
    function chainId(uint256 chainId) external;
}

contract RefusesPayment {
    receive() external payable {
        revert();
    }
}

contract PaymentTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Account account;
    uint256 constant signerKey = 107;
    address signer;
    address constant agent = address(0xCAFE);
    address payable constant payee = payable(address(0xD00D));
    bytes32 constant id = keccak256("M07");
    uint256 constant cap = 0.5 ether;

    function setUp() public {
        vm.warp(1000);
        signer = vm.addr(signerKey);
        account = new Account(address(this));
        vm.deal(address(this), 5 ether);
        account.deposit{value: 4 ether}();
        account.grantAgent(agent, cap, 1 ether, 3000);
        account.approveMilestone(id, signer, payee, cap, 1000);
    }

    function invoice(bytes32 milestone, uint256 amount) internal view returns (Account.Invoice memory) {
        return Account.Invoice(
            address(this), milestone, keccak256("INV-007"), payee, amount, 2500, keccak256("synthetic original invoice")
        );
    }

    function sign(Account.Invoice memory inv, uint256 key) internal returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, account.invoiceDigest(inv));
        return abi.encodePacked(r, s, v);
    }

    function pay(Account.Invoice memory inv) internal {
        bytes memory sig = sign(inv, signerKey);
        vm.prank(agent);
        account.settle(inv, sig);
    }

    function reject(Account.Invoice memory inv, bytes4 reason) internal {
        bytes memory sig = sign(inv, signerKey);
        vm.prank(agent);
        vm.expectRevert(reason);
        account.settle(inv, sig);
    }

    function testExactCapPaidOnce() public {
        Account.Invoice memory inv = invoice(id, cap);
        pay(inv);
        require(payee.balance == cap && address(account).balance == 4 ether - cap);
        (, uint256 budget,,,) = account.grants(agent);
        require(budget == 1 ether - cap);
        reject(inv, Account.MilestoneUnavailable.selector);
        inv.invoiceId = keccak256("replacement invoice");
        reject(inv, Account.MilestoneUnavailable.selector);
        vm.expectRevert(Account.MilestoneUnavailable.selector);
        account.approveMilestone(id, signer, payee, cap, 1000);
    }

    function testWrongSignerAndDomain() public {
        Account.Invoice memory inv = invoice(id, cap);
        bytes memory badSig = sign(inv, 999);
        vm.prank(agent);
        vm.expectRevert(Account.InvalidSigner.selector);
        account.settle(inv, badSig);
        bytes memory sig = sign(inv, signerKey);
        vm.chainId(block.chainid + 1);
        vm.prank(agent);
        vm.expectRevert(Account.InvalidSigner.selector);
        account.settle(inv, sig);
    }

    function testChangedPayeeAndAmount() public {
        Account.Invoice memory inv = invoice(id, cap);
        inv.payoutWallet = address(42);
        reject(inv, Account.InvoiceMismatch.selector);
        inv.payoutWallet = payee;
        inv.amount++;
        reject(inv, Account.InvoiceMismatch.selector);
    }

    function testTemporalBoundaries() public {
        Account.Invoice memory inv = invoice(id, cap);
        vm.warp(999);
        reject(inv, Account.NotDue.selector);
        vm.warp(2500);
        reject(inv, Account.InvoiceExpired.selector);
        vm.warp(3000);
        reject(inv, Account.GrantInactive.selector);
    }

    function testUnauthorizedRevokedAndCanceled() public {
        Account.Invoice memory inv = invoice(id, cap);
        bytes memory sig = sign(inv, signerKey);
        vm.expectRevert(Account.GrantInactive.selector);
        account.settle(inv, sig);
        vm.prank(agent);
        vm.expectRevert(Account.OwnerRequired.selector);
        account.cancelMilestone(id);
        account.cancelMilestone(id);
        reject(inv, Account.MilestoneUnavailable.selector);
        vm.expectRevert(Account.MilestoneUnavailable.selector);
        account.approveMilestone(id, signer, payee, cap, 0);
        account.revokeAgent(agent);
        reject(inv, Account.GrantInactive.selector);
    }

    function testCapAndCumulativeBudget() public {
        account.approveMilestone(bytes32(uint256(2)), signer, payee, cap + 1, 1000);
        reject(invoice(bytes32(uint256(2)), cap + 1), Account.BudgetExceeded.selector);
        pay(invoice(id, cap));
        for (uint256 i = 3; i <= 4; i++) {
            account.approveMilestone(bytes32(i), signer, payee, cap, 1000);
            if (i == 3) pay(invoice(bytes32(i), cap));
            else reject(invoice(bytes32(i), cap), Account.BudgetExceeded.selector);
        }
    }

    function testRecipientRevertRollsBack() public {
        address rejector = address(new RefusesPayment());
        bytes32 next = bytes32(uint256(9));
        account.approveMilestone(next, signer, rejector, cap, 1000);
        Account.Invoice memory inv = invoice(next, cap);
        inv.payoutWallet = rejector;
        reject(inv, Account.TransferFailed.selector);
        (,,,, Account.State state) = account.milestones(next);
        (, uint256 remaining,,,) = account.grants(agent);
        require(state == Account.State.Approved && remaining == 1 ether);
    }
}

// Only the handler is targeted. It can choose arbitrary order and repeat any milestone.
contract PaymentHandler {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Account public immutable account;
    uint256 constant signerKey = 108;
    address payable public constant payee = payable(address(0xFEE));
    uint256 public constant unit = 0.1 ether;
    uint256 public constant initialBudget = 0.5 ether;
    uint256[8] public payments;

    constructor() payable {
        account = new Account(address(this));
        account.deposit{value: msg.value}();
        account.grantAgent(address(this), unit, initialBudget, type(uint64).max);
        address signer = vm.addr(signerKey);
        for (uint256 i = 0; i < 8; i++) {
            account.approveMilestone(bytes32(i + 1), signer, payee, unit, 0);
        }
    }

    function attempt(uint8 slot, bytes32 invoiceId) external {
        uint256 i = uint256(slot) % 8;
        Account.Invoice memory inv =
            Account.Invoice(
            address(this), bytes32(i + 1), invoiceId, payee, unit, type(uint64).max, keccak256("invariant")
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, account.invoiceDigest(inv));
        try account.settle(inv, abi.encodePacked(r, s, v)) {
            payments[i]++;
        }
            catch {}
    }
}

contract PaymentInvariant {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    PaymentHandler handler;

    function setUp() public {
        vm.deal(address(this), 1 ether);
        handler = new PaymentHandler{value: 1 ether}();
    }

    function targetContracts() external view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(handler);
    }

    function invariant_payOnceAndBoundedSpend() public view {
        uint256 transfers;
        for (uint256 i = 0; i < 8; i++) {
            uint256 count = handler.payments(i);
            require(count <= 1);
            transfers += count;
        }
        (, uint256 remaining,,,) = handler.account().grants(address(handler));
        uint256 spent = transfers * handler.unit();
        require(spent <= handler.initialBudget() && spent + remaining == handler.initialBudget());
        require(handler.payee().balance == spent);
    }
}
