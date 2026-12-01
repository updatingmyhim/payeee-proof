// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract MilestonePaymentAccount is EIP712, ReentrancyGuard {
    enum State {
        Missing,
        Approved,
        Paid,
        Canceled
    }

    struct Milestone {
        address supplierSigner;
        address payoutWallet;
        uint256 amount;
        uint64 payableAt;
        State state;
    }

    struct Grant {
        uint256 perPaymentCap;
        uint256 remainingBudget;
        uint64 expiresAt;
        uint64 id;
        bool active;
    }

    struct Invoice {
        address buyer;
        bytes32 milestoneId;
        bytes32 invoiceId;
        address payoutWallet;
        uint256 amount;
        uint64 expiry;
        bytes32 textDigest;
    }

    bytes32 public constant INVOICE_TYPEHASH = keccak256(
        "Invoice(address buyer,bytes32 milestoneId,bytes32 invoiceId,address payoutWallet,uint256 amount,uint64 expiry,bytes32 textDigest)"
    );
    address public immutable owner;
    uint64 private lastGrantId;
    mapping(bytes32 => Milestone) public milestones;
    mapping(address => Grant) public grants;

    event Deposited(address indexed depositor, uint256 amount);
    event MilestoneApproved(
        bytes32 indexed id,
        address indexed supplierSigner,
        address indexed payoutWallet,
        uint256 amount,
        uint64 payableAt
    );
    event MilestoneCanceled(bytes32 indexed id);
    event AgentGranted(
        address indexed agent, uint64 indexed grantId, uint256 perPaymentCap, uint256 totalBudget, uint64 expiresAt
    );
    event AgentRevoked(address indexed agent, uint64 indexed grantId);
    event MilestoneSettled(
        bytes32 indexed milestoneId,
        bytes32 indexed invoiceId,
        address indexed agent,
        address payee,
        uint256 amount,
        uint64 grantId,
        uint256 remainingBudget,
        bytes32 invoiceDigest
    );
    error OwnerRequired();
    error InvalidTerms();
    error MilestoneUnavailable();
    error GrantInactive();
    error InvoiceMismatch();
    error InvalidSigner();
    error InvoiceExpired();
    error NotDue();
    error BudgetExceeded();
    error InsufficientBalance();
    error TransferFailed();

    constructor(address buyer) EIP712("PayeeProof", "1") {
        if (buyer == address(0)) revert InvalidTerms();
        owner = buyer;
    }
    modifier onlyOwner() {
        if (msg.sender != owner) revert OwnerRequired();
        _;
    }

    function deposit() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    function approveMilestone(bytes32 id, address signer, address payee, uint256 amount, uint64 payableAt)
        external
        onlyOwner
    {
        if (id == 0 || signer == address(0) || payee == address(0) || amount == 0) revert InvalidTerms();
        if (milestones[id].state != State.Missing) revert MilestoneUnavailable();
        milestones[id] = Milestone(signer, payee, amount, payableAt, State.Approved);
        emit MilestoneApproved(id, signer, payee, amount, payableAt);
    }

    function cancelMilestone(bytes32 id) external onlyOwner {
        Milestone storage milestone = milestones[id];
        if (milestone.state != State.Approved) revert MilestoneUnavailable();
        milestone.state = State.Canceled;
        emit MilestoneCanceled(id);
    }

    function grantAgent(address agent, uint256 cap, uint256 budget, uint64 expiresAt) external onlyOwner {
        if (agent == address(0) || cap == 0 || budget == 0 || expiresAt <= block.timestamp) revert InvalidTerms();
        uint64 id = ++lastGrantId;
        grants[agent] = Grant(cap, budget, expiresAt, id, true);
        emit AgentGranted(agent, id, cap, budget, expiresAt);
    }

    function revokeAgent(address agent) external onlyOwner {
        Grant storage grant = grants[agent];
        if (!grant.active) revert GrantInactive();
        grant.active = false;
        emit AgentRevoked(agent, grant.id);
    }

    function invoiceDigest(Invoice calldata invoice) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(INVOICE_TYPEHASH, invoice)));
    }

    function settle(Invoice calldata invoice, bytes calldata signature) external nonReentrant {
        Grant storage grant = grants[msg.sender];
        if (!grant.active || block.timestamp >= grant.expiresAt) revert GrantInactive();
        Milestone storage m = milestones[invoice.milestoneId];
        if (m.state != State.Approved) revert MilestoneUnavailable();
        if (
            invoice.buyer != owner || invoice.payoutWallet != m.payoutWallet || invoice.amount != m.amount
                || invoice.invoiceId == 0 || invoice.textDigest == 0
        ) revert InvoiceMismatch();
        if (block.timestamp >= invoice.expiry) revert InvoiceExpired();
        if (block.timestamp < m.payableAt) revert NotDue();
        bytes32 digest = invoiceDigest(invoice);
        if (ECDSA.recover(digest, signature) != m.supplierSigner) revert InvalidSigner();
        if (m.amount > grant.perPaymentCap || m.amount > grant.remainingBudget) revert BudgetExceeded();
        if (address(this).balance < m.amount) revert InsufficientBalance();
        m.state = State.Paid;
        grant.remainingBudget -= m.amount;
        emit MilestoneSettled(
            invoice.milestoneId,
            invoice.invoiceId,
            msg.sender,
            m.payoutWallet,
            m.amount,
            grant.id,
            grant.remainingBudget,
            digest
        );
        (bool sent,) = payable(m.payoutWallet).call{value: m.amount}("");
        if (!sent) revert TransferFailed();
    }
}
