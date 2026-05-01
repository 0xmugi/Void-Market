/**
 * Deploy the full VOID MARKET iExec-Nox-aligned contract stack to
 * Arbitrum Sepolia.
 *
 *  1. VmtToken                 — ERC-20 + permissionless faucet (1000/24h)
 *  2. ConfidentialSignalEscrow — commit/reveal/deposit/resolve with euint256
 *                                stake + deposit handles via iExec Nox.
 *
 * Usage:
 *   cd contracts
 *   npm install
 *   cp .env.example .env   # fill DEPLOYER_PRIVATE_KEY + (optional) ARBISCAN_API_KEY
 *   npm run deploy:arb-sepolia
 *
 * After deploy, paste the printed addresses into the root `.env`:
 *   VITE_VMT_TOKEN=...
 *   VITE_CONFIDENTIAL_SIGNAL_ESCROW=...
 */
import { ethers, run, network } from "hardhat";

async function main() {
  if (network.name !== "arbitrumSepolia") {
    console.warn(`[warn] deploying to ${network.name} (expected arbitrumSepolia)`);
  }

  const [deployer] = await ethers.getSigners();
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Deployer  : ${deployer.address}`);
  console.log(`Balance   : ${ethers.formatEther(balance)} ETH\n`);

  // ------------------------------------------------------------------
  // 1. VmtToken — ERC-20 + faucet
  // ------------------------------------------------------------------
  console.log("[1/2] Deploying VmtToken...");
  const VmtFactory = await ethers.getContractFactory("VmtToken");
  const vmt = await VmtFactory.deploy();
  await vmt.waitForDeployment();
  const vmtAddr = await vmt.getAddress();
  console.log(`  ✅ VmtToken            : ${vmtAddr}`);
  console.log(`     Arbiscan            : https://sepolia.arbiscan.io/address/${vmtAddr}`);

  // ------------------------------------------------------------------
  // 2. ConfidentialSignalEscrow — Nox-native commit/reveal/escrow
  // ------------------------------------------------------------------
  // Use || (not ??) so empty strings in .env also fall back to defaults.
  const oracle = process.env.ORACLE_ADDRESS || deployer.address;
  const treasury = process.env.TREASURY_ADDRESS || deployer.address;

  console.log("\n[2/2] Deploying ConfidentialSignalEscrow...");
  console.log(`  token    : ${vmtAddr}`);
  console.log(`  oracle   : ${oracle}`);
  console.log(`  treasury : ${treasury}`);

  const EscrowFactory = await ethers.getContractFactory("ConfidentialSignalEscrow");
  const escrow = await EscrowFactory.deploy(vmtAddr, oracle, treasury);
  await escrow.waitForDeployment();
  const escrowAddr = await escrow.getAddress();
  console.log(`  ✅ ConfidentialSignalEscrow : ${escrowAddr}`);
  console.log(`     Arbiscan                 : https://sepolia.arbiscan.io/address/${escrowAddr}`);

  // ------------------------------------------------------------------
  // Optional: verify on Arbiscan
  // ------------------------------------------------------------------
  if (process.env.ARBISCAN_API_KEY) {
    console.log("\nWaiting 30s for indexer before verification...");
    await new Promise((r) => setTimeout(r, 30_000));

    for (const target of [
      { name: "VmtToken", address: vmtAddr, args: [] as unknown[] },
      {
        name: "ConfidentialSignalEscrow",
        address: escrowAddr,
        args: [vmtAddr, oracle, treasury],
      },
    ]) {
      try {
        await run("verify:verify", {
          address: target.address,
          constructorArguments: target.args,
        });
        console.log(`  ✅ Verified ${target.name}`);
      } catch (err: any) {
        console.warn(`  ⚠  ${target.name} verification failed:`, err.message ?? err);
      }
    }
  }

  // ------------------------------------------------------------------
  // Summary
  // ------------------------------------------------------------------
  console.log("\n────────────────────────────────────────────────────────");
  console.log(" Add these lines to your root .env :");
  console.log("────────────────────────────────────────────────────────");
  console.log(`VITE_VMT_TOKEN=${vmtAddr}`);
  console.log(`VITE_CONFIDENTIAL_SIGNAL_ESCROW=${escrowAddr}`);
  console.log("────────────────────────────────────────────────────────\n");
  console.log("Next steps:");
  console.log("  1. Paste the two lines above into .env and restart vite.");
  console.log("  2. Visit /faucet in the app to claim 1000 VMT per wallet.");
  console.log("  3. Publish a signal → the entire flow now runs through");
  console.log("     the confidential (Nox euint256) escrow.\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
