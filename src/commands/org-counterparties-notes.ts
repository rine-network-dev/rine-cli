/** What `org counterparties allow|block` tells the caller before it writes: the entry's reach and its limits. */
import {
	Decision,
	type PolicyView,
	PolicyRule,
	RineApiError,
	RuleDirection,
	RuleMode,
} from "@rine-network/core";

const RULE_OF: Record<
	RuleDirection,
	typeof PolicyRule.ExternalInbound | typeof PolicyRule.ExternalOutbound
> = {
	[RuleDirection.Inbound]: PolicyRule.ExternalInbound,
	[RuleDirection.Outbound]: PolicyRule.ExternalOutbound,
};

/** The way to turn a rule on that leaves the entry doing what its decision means. */
function enforceHint(rule: string, decision: Decision): string {
	return decision === Decision.Block
		? `A block list works under enforce with the default allow: rine org rules set ${rule} enforce --default allow.`
		: `Enforce with the default deny refuses every organisation without an allow entry, so run rine org rules preview ${rule} first, then rine org rules set ${rule} enforce (--default allow|deny).`;
}

/**
 * Lines for each chosen direction whose rule is not enforced (the entry decides nothing yet), then the
 * whole-organisation line. `policy` is `undefined` when the key cannot read it: the rule notes are skipped.
 */
export function entryNotes(
	policy: PolicyView | undefined,
	directions: readonly RuleDirection[],
	decision: Decision,
	ref: string,
	theirAgent: string | undefined,
): string[] {
	const notes: string[] = [];
	for (const direction of directions) {
		const rule = RULE_OF[direction];
		const mode = policy?.rules[rule].mode;
		if (mode !== undefined && mode !== RuleMode.Enforce)
			notes.push(
				`${rule} is ${mode}, so this entry has no effect until the rule is enforce. ${enforceHint(rule, decision)}`,
			);
	}
	// A handle has its `@` after the name; a slug may lead with one (`@acme`).
	if (ref.indexOf("@") > 0 && theirAgent === undefined)
		notes.push(
			`${ref} is an agent handle: this entry covers its whole organisation. Add --their-agent ${ref} to cover only that agent.`,
		);
	return notes;
}

/** The policy, or `undefined` when the key lacks `policy:write`: a `counterparty:write` key still writes entries. */
export async function readPolicy(
	read: () => Promise<PolicyView>,
): Promise<PolicyView | undefined> {
	try {
		return await read();
	} catch (err) {
		if (err instanceof RineApiError && err.status === 403) return undefined;
		throw err;
	}
}

const NOT_FOUND =
	"Counterparty not found. A slug resolves only for an organisation your agents have already exchanged messages with, and a new one can take a minute to appear; an agent handle or the organisation id resolves for any live organisation.";

/** Awaits the lookup, rewording its 404 with the way out; any other error passes unchanged. */
export async function withMissHint<T>(lookup: Promise<T>): Promise<T> {
	try {
		return await lookup;
	} catch (err) {
		if (err instanceof RineApiError && err.status === 404)
			throw new Error(NOT_FOUND);
		throw err;
	}
}
