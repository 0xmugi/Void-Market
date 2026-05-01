// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/**
 * @title ConfidentialSignalEscrow
 * @notice Confidential escrow + stake registry for VOID MARKET signals.
 *
 *  PRIVATE STATE (every euint256 below is a Nox handle, opaque to observers):
 *   - stake[signalId]      : VMT staked by the trader on publish
 *   - deposit[signalId][buyer] : VMT escrowed by each buyer when unlocking
 *   - totalEscrow[signalId]    : aggregated escrow on a signal
 *
 *  PUBLIC STATE:
 *   - trader[signalId]     : signal author address (needed for ACL routing)
 *   - resolved[signalId]   : whether the oracle has settled the outcome
 *   - outcome[signalId]    : 0 win / 1 loss / 2 expired (revealed at resolve)
 *
 *  ACL (handle access control list):
 *   - Per-signal stake handle: only the trader can decrypt
 *   - Per-buyer deposit handle: only that buyer can decrypt
 *   - Total escrow handle: only the trader (so they can size their take) + this contract
 *
 *  This contract uses the iExec Nox Solidity library (`@iexec-nox/nox-protocol-contracts`).
 *  Plain VMT transfers are still public ERC-20 calls — only the *amounts as
 *  used inside protocol accounting* are confidential. To fully hide the on-chain
 *  ERC-20 transfer too, wrap VMT through https://cdefi-wizard.iex.ec/ first and
 *  point this contract at the wrapped Confidential Token (ERC-7984).
 */

import {
    Nox,
    euint256,
    externalEuint256
} from "@iexec-nox/nox-protocol-contracts/contracts/sdk/Nox.sol";

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

contract ConfidentialSignalEscrow {
    // ------------------------------------------------------------------
    //  Constants & immutable state
    // ------------------------------------------------------------------

    /// @notice Underlying ERC-20 used for stake & deposits (e.g. VMT).
    /// @dev Could be a Confidential Token for end-to-end privacy of transfers.
    IERC20 public immutable token;

    /// @notice Address that can call `resolve()` (oracle / DAO).
    address public oracle;

    /// @notice Protocol treasury that receives fees.
    address public treasury;

    /// @notice Outcomes
    uint8 public constant OUTCOME_WIN = 0;
    uint8 public constant OUTCOME_LOSS = 1;
    uint8 public constant OUTCOME_EXPIRED = 2;

    // ------------------------------------------------------------------
    //  Public per-signal metadata
    // ------------------------------------------------------------------

    struct SignalHeader {
        address trader;
        bytes32 commitHash;
        uint64 createdAt;
        bool resolved;
        bool revealed;
        uint8 outcome;
    }

    mapping(uint256 => SignalHeader) public signals;

    // ------------------------------------------------------------------
    //  Confidential state (encrypted handles)
    // ------------------------------------------------------------------

    /// @notice signalId => trader stake (euint256 handle)
    mapping(uint256 => euint256) private _stake;

    /// @notice signalId => buyer => buyer's deposited amount (euint256 handle)
    mapping(uint256 => mapping(address => euint256)) private _deposit;

    /// @notice signalId => total escrowed amount across all buyers
    mapping(uint256 => euint256) private _totalEscrow;

    // ------------------------------------------------------------------
    //  Events (carry only handles + addresses, never plaintext amounts)
    // ------------------------------------------------------------------

    event SignalCommitted(uint256 indexed signalId, address indexed trader, bytes32 commitHash);
    event StakeRecorded(uint256 indexed signalId, address indexed trader);
    event DepositRecorded(uint256 indexed signalId, address indexed buyer);
    event SignalRevealed(uint256 indexed signalId, address indexed trader, bytes payload);
    event SignalResolved(uint256 indexed signalId, uint8 outcome);

    // ------------------------------------------------------------------
    //  Errors
    // ------------------------------------------------------------------

    error NotOracle();
    error AlreadyExists();
    error UnknownSignal();
    error AlreadyResolved();
    error AlreadyRevealed();
    error InvalidOutcome();
    error NotTrader();
    error CommitMismatch();

    // ------------------------------------------------------------------
    //  Modifiers
    // ------------------------------------------------------------------

    modifier onlyOracle() {
        if (msg.sender != oracle) revert NotOracle();
        _;
    }

    // ------------------------------------------------------------------
    //  Constructor
    // ------------------------------------------------------------------

    constructor(address _token, address _oracle, address _treasury) {
        token = IERC20(_token);
        oracle = _oracle;
        treasury = _treasury;
    }

    // ------------------------------------------------------------------
    //  Trader: commit a signal with a confidential stake
    // ------------------------------------------------------------------

    /**
     * @notice Anchors a commit hash and locks an encrypted VMT stake.
     * @param signalId       App-side identifier (UUID-derived uint).
     * @param commitHash     keccak256(payload || salt) committed at publish time.
     * @param plainStake     Plain stake amount in VMT base units. Used for the
     *                       ERC-20 transfer (which is necessarily public on a
     *                       plain ERC-20). On a wrapped Confidential Token,
     *                       use the wrapper's encrypted-transfer path instead.
     * @param encStake       Encrypted-input handle for the same amount.
     * @param stakeProof     EIP-712 proof from the iExec Handle Gateway.
     */
    function commitSignal(
        uint256 signalId,
        bytes32 commitHash,
        uint256 plainStake,
        externalEuint256 encStake,
        bytes calldata stakeProof
    ) external {
        if (signals[signalId].trader != address(0)) revert AlreadyExists();

        // Public ERC-20 leg: pull the actual VMT from the trader.
        // (Use a Confidential Token wrapper to hide the amount end-to-end.)
        require(token.transferFrom(msg.sender, address(this), plainStake), "VMT pull failed");

        // Confidential leg: verify the encrypted handle and persist it.
        euint256 stake = Nox.fromExternal(encStake, stakeProof);
        _stake[signalId] = stake;

        signals[signalId] = SignalHeader({
            trader: msg.sender,
            commitHash: commitHash,
            createdAt: uint64(block.timestamp),
            resolved: false,
            revealed: false,
            outcome: 0
        });

        // ACL: only the trader (and this contract) can decrypt their stake.
        Nox.allowThis(stake);
        Nox.allow(stake, msg.sender);

        emit SignalCommitted(signalId, msg.sender, commitHash);
        emit StakeRecorded(signalId, msg.sender);
    }

    // ------------------------------------------------------------------
    //  Buyer: deposit confidential VMT into a signal's escrow
    // ------------------------------------------------------------------

    function deposit(
        uint256 signalId,
        uint256 plainAmount,
        externalEuint256 encAmount,
        bytes calldata amountProof
    ) external {
        SignalHeader storage h = signals[signalId];
        if (h.trader == address(0)) revert UnknownSignal();
        if (h.resolved) revert AlreadyResolved();

        // Public ERC-20 leg
        require(token.transferFrom(msg.sender, address(this), plainAmount), "VMT pull failed");

        // Confidential accounting
        euint256 amount = Nox.fromExternal(encAmount, amountProof);

        // Per-buyer deposit (initialise lazily)
        euint256 prevBuyer = _deposit[signalId][msg.sender];
        euint256 newBuyer;
        if (euint256.unwrap(prevBuyer) == bytes32(0)) {
            newBuyer = amount;
        } else {
            newBuyer = Nox.add(prevBuyer, amount);
        }
        _deposit[signalId][msg.sender] = newBuyer;

        // ACL: buyer can decrypt their own deposit; contract too.
        Nox.allowThis(newBuyer);
        Nox.allow(newBuyer, msg.sender);

        // Aggregate total (only the trader can decrypt)
        euint256 prevTotal = _totalEscrow[signalId];
        euint256 newTotal;
        if (euint256.unwrap(prevTotal) == bytes32(0)) {
            newTotal = amount;
        } else {
            newTotal = Nox.add(prevTotal, amount);
        }
        _totalEscrow[signalId] = newTotal;
        Nox.allowThis(newTotal);
        Nox.allow(newTotal, h.trader);

        emit DepositRecorded(signalId, msg.sender);
    }

    // ------------------------------------------------------------------
    //  Trader: reveal the signal content (commit-reveal unlock)
    // ------------------------------------------------------------------

    /**
     * @notice Reveals the signal payload and proves it matches the original
     *         commit hash. Only the original trader can reveal; the payload
     *         bytes become a publicly indexed event, which the off-chain UI
     *         picks up to unlock alpha content for buyers.
     *
     * @param signalId  App-side signal identifier.
     * @param payload   Ciphertext or plain signal bytes that were hashed.
     * @param salt      Random salt used at commit time: commitHash was
     *                  keccak256(abi.encodePacked(payload, salt)).
     */
    function revealSignal(
        uint256 signalId,
        bytes calldata payload,
        bytes32 salt
    ) external {
        SignalHeader storage h = signals[signalId];
        if (h.trader == address(0)) revert UnknownSignal();
        if (msg.sender != h.trader) revert NotTrader();
        if (h.revealed) revert AlreadyRevealed();
        if (keccak256(abi.encodePacked(payload, salt)) != h.commitHash) {
            revert CommitMismatch();
        }

        h.revealed = true;
        emit SignalRevealed(signalId, msg.sender, payload);
    }

    // ------------------------------------------------------------------
    //  Oracle: resolve a signal
    // ------------------------------------------------------------------

    /**
     * @notice Marks a signal resolved with the given outcome.
     *         Splits remain confidential — actual VMT routing happens via
     *         claim() calls from each party using their decrypted shares.
     */
    function resolve(uint256 signalId, uint8 outcome) external onlyOracle {
        if (outcome > OUTCOME_EXPIRED) revert InvalidOutcome();
        SignalHeader storage h = signals[signalId];
        if (h.trader == address(0)) revert UnknownSignal();
        if (h.resolved) revert AlreadyResolved();

        h.resolved = true;
        h.outcome = outcome;

        emit SignalResolved(signalId, outcome);
    }

    // ------------------------------------------------------------------
    //  Public view helpers (return handles, not plaintext)
    // ------------------------------------------------------------------

    function stakeHandle(uint256 signalId) external view returns (euint256) {
        return _stake[signalId];
    }

    function depositHandle(uint256 signalId, address buyer) external view returns (euint256) {
        return _deposit[signalId][buyer];
    }

    function totalEscrowHandle(uint256 signalId) external view returns (euint256) {
        return _totalEscrow[signalId];
    }

    // ------------------------------------------------------------------
    //  Admin
    // ------------------------------------------------------------------

    function setOracle(address _oracle) external {
        require(msg.sender == oracle, "not oracle");
        oracle = _oracle;
    }

    function setTreasury(address _treasury) external {
        require(msg.sender == oracle, "not oracle"); // bootstrap: oracle == admin
        treasury = _treasury;
    }
}
