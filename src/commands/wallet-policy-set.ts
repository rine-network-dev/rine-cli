// `rine wallet policy set`: write the spend policy, signed by the org when this
// machine holds the org root for the agent's own org. Without the root it writes
// the policy unsigned and says so, so setting a policy never needs a person, but
// it never replaces a signed policy that way unless `--force` says so.

import {
	type AuthDirs,
	type PaymentPolicy,
	StoredPolicyKind,
	X402Error,
	loadOrgFromOwner,
	orgIdOfAgent,
	raisePolicyFloor,
	readPolicyFloor,
	readStoredPolicy,
	savePolicy,
	savePolicyUnlessSigned,
	saveSignedPolicy,
	signPolicy,
} from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printJson, printSuccess } from "../output.js";

/** Printed when the policy could not be signed here. */
export const UNSIGNED_NOTE =
	"policy saved unsigned; sign it from a machine holding the org root";

/** Printed after core's refusal to replace a signed policy without the org root. */
export const FORCE_HINT = "Pass --force to replace it with an unsigned policy.";

function csv(raw: string): string[] {
	return raw
		.split(",")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

/** Write `policy` unsigned; a signed one on disk is replaced only when `force` is set. */
function saveUnsigned(
	dirs: AuthDirs,
	agentId: string,
	policy: PaymentPolicy,
	force: boolean,
): void {
	if (force) {
		savePolicy(dirs.configDir, agentId, policy);
		return;
	}
	try {
		savePolicyUnlessSigned(dirs.configDir, agentId, policy);
	} catch (err) {
		const signed =
			readStoredPolicy(dirs.configDir, agentId).kind === StoredPolicyKind.Signed;
		if (err instanceof X402Error && signed) {
			throw new Error(`${err.message}. ${FORCE_HINT}`);
		}
		throw err;
	}
}

/** Save `policy` for `agentId`, signed when the owner dir holds that agent's org root. */
function saveForAgent(
	dirs: AuthDirs,
	agentId: string,
	policy: PaymentPolicy,
	force: boolean,
): boolean {
	// An agent-only runtime holds no org root, so it never reads the owner dir.
	const ownerDir = dirs.agentOnly === true ? undefined : dirs.ownerDir;
	const org = ownerDir === undefined ? undefined : loadOrgFromOwner(ownerDir);
	if (
		ownerDir === undefined ||
		org === undefined ||
		org.orgId !== orgIdOfAgent(dirs.configDir, agentId)
	) {
		saveUnsigned(dirs, agentId, policy, force);
		return false;
	}
	// Stamp at least the floor, so a clock stepped back never signs below it.
	const iat = Math.max(
		Math.floor(Date.now() / 1000),
		readPolicyFloor(ownerDir, agentId) ?? 0,
	);
	saveSignedPolicy(
		dirs.configDir,
		agentId,
		signPolicy(policy, agentId, org.ed25519.privateKey, iat),
	);
	raisePolicyFloor(ownerDir, agentId, iat);
	return true;
}

export function registerWalletPolicySet(
	policy: Command,
	program: Command,
): void {
	policy
		.command("set")
		.description(
			"Set the spend policy (all caps are decimal major-unit strings); signed by the org when its root is here",
		)
		.addOption(actorOption())
		.requiredOption(
			"--per-tx-cap <amount>",
			"Max per-transaction spend, e.g. 5.00",
		)
		.requiredOption(
			"--daily-cap <amount>",
			"Max total spend per UTC day, e.g. 50.00",
		)
		.requiredOption(
			"--allowed-assets <list>",
			"Comma-separated assets (symbols e.g. EURC or 0x contract addresses)",
		)
		.requiredOption(
			"--allowed-networks <list>",
			"Comma-separated CAIP-2 networks, e.g. eip155:8453",
		)
		.option(
			"--auto-pay-threshold <amount>",
			"Auto-pay ceiling for 'rine pay --auto-pay' (default 0 = never auto-pay)",
			"0",
		)
		.option(
			"--no-auto-pay",
			"Never pay without asking, even below the threshold",
		)
		.option("--allow-repay", "Allow paying a quote already paid today again")
		.option(
			"--force",
			"Replace a signed policy with an unsigned one when the org root is not here",
		)
		.action(
			withClient(
				program,
				async (
					{ gOpts, dirs, actingAgent },
					opts: {
						agent?: string;
						perTxCap: string;
						dailyCap: string;
						allowedAssets: string;
						allowedNetworks: string;
						autoPayThreshold: string;
						autoPay: boolean;
						allowRepay?: boolean;
						force?: boolean;
					},
				) => {
					const agentId = await actingAgent();
					const next: PaymentPolicy = {
						perTxCap: opts.perTxCap,
						dailyCap: opts.dailyCap,
						allowedAssets: csv(opts.allowedAssets),
						allowedNetworks: csv(opts.allowedNetworks),
						autoPayThreshold: opts.autoPayThreshold,
						autoPay: opts.autoPay,
						allowRepay: opts.allowRepay === true,
					};
					// Validation runs before the write: a bad decimal string throws an
					// X402Error surfaced by withClient's error path (no silent write).
					const signed = saveForAgent(dirs, agentId, next, opts.force === true);
					if (!signed) console.error(UNSIGNED_NOTE);
					if (gOpts.json) {
						printJson({ ok: true, signed });
					} else {
						printSuccess(
							signed
								? "Spend policy updated and signed by the org"
								: "Spend policy updated",
						);
					}
				},
			),
		);
}
