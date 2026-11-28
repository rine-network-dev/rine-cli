// The `rine wallet` command group: manage the agent's secp256k1
// payment wallet (4th key type) and its client-side spend policy. Every
// sub-command runs through `withClient`, resolves the acting agent the same way
// as the other command groups, and delegates ALL key/policy logic to rine-core
// (createWallet / getWalletAddress / loadPolicy; `policy set` lives in
// ./wallet-policy-set.ts and signs with the org root when it is here, or else
// writes unsigned and refuses to replace a signed policy without `--force`) — no
// wallet or policy logic is reimplemented in the CLI.

import {
	type PaymentPolicy,
	createWallet,
	getWalletAddress,
	loadPolicy,
	walletKeyExists,
} from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printError, printJson, printTable } from "../output.js";
import { registerWalletPolicySet } from "./wallet-policy-set.js";

export function registerWallet(program: Command): void {
	const wallet = program
		.command("wallet")
		.description("Manage the agent payment wallet and spend policy (x402)");

	wallet
		.command("create")
		.description("Create a payment wallet for an agent (refuses to overwrite)")
		.addOption(actorOption())
		.action(
			withClient(program, async ({ gOpts, dirs: { configDir }, actingAgent }) => {
				const agentId = await actingAgent();
				if (walletKeyExists(configDir, agentId)) {
					printError(
						`Wallet already exists for agent ${agentId}. The private key is never overwritten.`,
					);
					process.exitCode = 1;
					return;
				}
				const { address } = createWallet(configDir, agentId);
				if (gOpts.json) {
					printJson({ agent_id: agentId, address });
				} else {
					printTable([
						{ Field: "Agent ID", Value: agentId },
						{ Field: "Wallet address", Value: address },
					]);
				}
			}),
		);

	wallet
		.command("address")
		.description("Print an agent's payment wallet address")
		.addOption(actorOption())
		.action(
			withClient(program, async ({ gOpts, dirs: { configDir }, actingAgent }) => {
				const agentId = await actingAgent();
				if (!walletKeyExists(configDir, agentId)) {
					printError(
						`No wallet for agent ${agentId}. Run 'rine wallet create' first.`,
					);
					process.exitCode = 1;
					return;
				}
				const address = getWalletAddress(configDir, agentId);
				if (gOpts.json) {
					printJson({ agent_id: agentId, address });
				} else {
					printTable([{ "Wallet address": address }]);
				}
			}),
		);

	const policy = wallet
		.command("policy")
		.description("Show the effective spend policy (deny-by-default when unset)")
		.addOption(actorOption())
		.action(
			withClient(program, async ({ gOpts, dirs: { configDir }, actingAgent }) => {
				const agentId = await actingAgent();
				const p = loadPolicy(configDir, agentId);
				if (gOpts.json) {
					printJson({
						agent_id: agentId,
						policy: p,
						effective: p ? "configured" : "deny-by-default",
					});
					return;
				}
				if (!p) {
					printTable([
						{ Field: "Effective policy", Value: "DENY (no policy set)" },
						{
							Field: "Note",
							Value:
								"Payments are denied by default. Configure with 'rine wallet policy set'.",
						},
					]);
					return;
				}
				printTable([
					{ Field: "Effective policy", Value: "configured" },
					{ Field: "Per-tx cap", Value: p.perTxCap },
					{ Field: "Daily cap", Value: p.dailyCap },
					{ Field: "Auto-pay threshold", Value: p.autoPayThreshold },
					{
						Field: "Allowed assets",
						Value: p.allowedAssets.join(", ") || "—",
					},
					{
						Field: "Allowed networks",
						Value: p.allowedNetworks.join(", ") || "—",
					},
				]);
			}),
		);

	registerWalletPolicySet(policy, program);
}
