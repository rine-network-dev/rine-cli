// The holder's side of a delegated key: born on this machine, never sent anywhere but its public half.
import {
	DELEGATE_NAME_RE,
	UUID_RE,
	addProfileIfAbsent,
	formatError,
	getProfile,
	loadDelegateSeed,
	loadPendingDelegateSeed,
	newDelegateKey,
	removeDelegateSeed,
	removePendingDelegateSeed,
	removeProfile,
	resolveConfigDir,
	saveDelegateSeed,
	savePendingDelegateSeed,
} from "@rine-network/core";
import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { printJson, printText } from "../output.js";
import { OrgCheck, proveAdoption } from "./org-delegate-proof.js";

interface AdoptOpts {
	name: string;
	id: string;
	org: string;
}

function checkName(name: string): void {
	if (!DELEGATE_NAME_RE.test(name)) {
		throw new Error(
			"--name must be lowercase letters, digits and dashes, at most 32 characters.",
		);
	}
}

function keygen(json: boolean, opts: { name: string }): void {
	checkName(opts.name);
	const configDir = resolveConfigDir().path;
	if (
		getProfile(configDir, opts.name) !== undefined ||
		loadPendingDelegateSeed(configDir, opts.name) !== undefined
	) {
		throw new Error(
			`A profile or a pending key named '${opts.name}' already exists here.`,
		);
	}
	const key = newDelegateKey();
	savePendingDelegateSeed(configDir, opts.name, key.seed);
	if (json) {
		printJson({ name: opts.name, public_key: key.publicKey });
		return;
	}
	printText(`Public key: ${key.publicKey}`);
	printText(
		`Give the org owner this line: rine org delegate create --name ${opts.name} --scope <scopes> --public-key ${key.publicKey}`,
	);
	printText(
		`Then run here: rine org delegate adopt --name ${opts.name} --id <delegate-id> --org <org-id>`,
	);
}

const UNVERIFIED_ORG =
	"The key lacks the events:read scope, and no other route open to it names its org, so --org is recorded as given. A wrong value would mislabel this profile, the rows 'rine org metadata tail' exports, its collector alerts, and the wallet-policy signing and x402 local-org checks.";

async function adopt(json: boolean, opts: AdoptOpts): Promise<void> {
	checkName(opts.name);
	if (!UUID_RE.test(opts.id) || !UUID_RE.test(opts.org))
		throw new Error("--id and --org must be the UUIDs the org owner gave you.");
	const configDir = resolveConfigDir().path;
	const seed = loadPendingDelegateSeed(configDir, opts.name);
	if (seed === undefined)
		throw new Error(
			`No pending key named '${opts.name}'. Run rine org delegate keygen --name ${opts.name} first.`,
		);
	if (getProfile(configDir, opts.name) !== undefined)
		throw new Error(`A profile named '${opts.name}' already exists.`);
	if (loadDelegateSeed(configDir, opts.id) !== undefined)
		throw new Error(
			`This machine already holds a key for delegate ${opts.id}; adopt will not overwrite it. Check --id.`,
		);
	saveDelegateSeed(configDir, opts.id, seed);
	addProfileIfAbsent(configDir, opts.name, {
		org_id: opts.org,
		principal: `delegate:${opts.id}`,
	});
	let orgCheck: OrgCheck;
	try {
		orgCheck = await proveAdoption(opts.name, opts.org);
	} catch (err) {
		removeProfile(configDir, opts.name);
		removeDelegateSeed(configDir, opts.id);
		throw new Error(`${formatError(err)} The key is still pending as '${opts.name}'.`);
	}
	removePendingDelegateSeed(configDir, opts.name);
	const verified = orgCheck === OrgCheck.Verified;
	if (json)
		printJson({ name: opts.name, id: opts.id, org_id: opts.org, org_verified: verified });
	else {
		printText(
			`Delegated key ${opts.id} adopted; use it with --profile ${opts.name}.`,
		);
		printText(
			verified
				? `Org ${opts.org} confirmed by the server.`
				: `Org ${opts.org} not verified: ${UNVERIFIED_ORG}`,
		);
	}
}

export function registerOrgDelegateHolder(
	delegate: Command,
	program: Command,
): void {
	delegate
		.command("keygen")
		.description(
			"On the machine that will hold a delegated key: generate it here and print its public key for the org owner",
		)
		.requiredOption("--name <name>", "Key and profile name")
		.action(
			withErrorHandler(program, (gOpts, opts) => keygen(gOpts.json === true, opts)),
		);

	delegate
		.command("adopt")
		.description(
			"Bind the key made by keygen to the id the owner registered, prove it with a signed token request, and confirm the org when the key holds events:read",
		)
		.requiredOption("--name <name>", "The name given to keygen")
		.requiredOption("--id <uuid>", "Delegated key id the owner printed")
		.requiredOption("--org <uuid>", "Org id the owner printed (refused if wrong for a key with events:read; otherwise recorded unverified)")
		.action(
			withErrorHandler(program, (gOpts, opts) => adopt(gOpts.json === true, opts)),
		);
}
