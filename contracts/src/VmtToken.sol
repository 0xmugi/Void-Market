// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/**
 * @title VmtToken
 * @notice Void Market Token — the native ERC-20 used for staking signals,
 *         buying alpha, and claiming refunds inside the VOID MARKET platform.
 *
 *         The token is intentionally a plain ERC-20 (not a Confidential Token)
 *         because iExec Nox confidentiality is applied at the *accounting*
 *         layer (see ConfidentialSignalEscrow.sol) via `externalEuint256`
 *         encrypted handles. To hide ERC-20 transfers themselves too, wrap
 *         this token with https://cdefi-wizard.iex.ec/ into an ERC-7984
 *         Confidential Token and point the escrow at that wrapper instead.
 *
 * @dev  Includes a permissionless faucet (1000 VMT per wallet per 24h) so
 *       hackathon judges and new users can bootstrap without begging for
 *       tokens in Discord. Rate-limited per address via `lastFaucetAt`.
 */

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract VmtToken is ERC20 {
    // ------------------------------------------------------------------
    //  Faucet constants
    // ------------------------------------------------------------------

    /// @notice Amount minted to the caller on each successful `claimFaucet`.
    uint256 public constant FAUCET_AMOUNT = 1_000 * 1e18;

    /// @notice Minimum time between faucet claims from the same wallet.
    uint256 public constant FAUCET_COOLDOWN = 24 hours;

    /// @notice Initial supply minted to the deployer (protocol treasury).
    uint256 public constant INITIAL_SUPPLY = 100_000_000 * 1e18;

    // ------------------------------------------------------------------
    //  Faucet state
    // ------------------------------------------------------------------

    /// @notice Timestamp of the last faucet claim per wallet.
    mapping(address => uint256) public lastFaucetAt;

    /// @notice Running total of VMT minted via the faucet (for telemetry UIs).
    uint256 public faucetMinted;

    // ------------------------------------------------------------------
    //  Events / errors
    // ------------------------------------------------------------------

    event FaucetClaimed(
        address indexed user,
        uint256 amount,
        uint256 nextAvailableAt
    );

    error CooldownActive(uint256 nextAvailableAt);

    // ------------------------------------------------------------------
    //  Constructor
    // ------------------------------------------------------------------

    constructor() ERC20("Void Market Token", "VMT") {
        _mint(msg.sender, INITIAL_SUPPLY);
    }

    // ------------------------------------------------------------------
    //  Faucet
    // ------------------------------------------------------------------

    /**
     * @notice Mint FAUCET_AMOUNT VMT to the caller. Each wallet can claim
     *         once per FAUCET_COOLDOWN period. Reverts with CooldownActive
     *         if the caller is still on cooldown.
     */
    function claimFaucet() external {
        uint256 next = lastFaucetAt[msg.sender] + FAUCET_COOLDOWN;
        if (block.timestamp < next) revert CooldownActive(next);

        lastFaucetAt[msg.sender] = block.timestamp;
        faucetMinted += FAUCET_AMOUNT;

        _mint(msg.sender, FAUCET_AMOUNT);

        emit FaucetClaimed(
            msg.sender,
            FAUCET_AMOUNT,
            block.timestamp + FAUCET_COOLDOWN
        );
    }

    /**
     * @notice Timestamp when `user` will be able to claim again.
     *         Returns 0 for wallets that have never claimed (can claim now).
     */
    function nextClaimAt(address user) external view returns (uint256) {
        uint256 last = lastFaucetAt[user];
        if (last == 0) return 0;
        return last + FAUCET_COOLDOWN;
    }

    /// @notice Convenience: is the wallet currently eligible to claim?
    function canClaim(address user) external view returns (bool) {
        return block.timestamp >= lastFaucetAt[user] + FAUCET_COOLDOWN;
    }
}
