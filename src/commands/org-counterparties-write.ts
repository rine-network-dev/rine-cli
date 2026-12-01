import {
	type AllowWrite,
	Decision,
	type GroupRead,
	type PolicyView,
	RineApiError,
	RuleDirection,
	UUID_RE,
	deleteAllow,
	fetchAllAllow,
	getPolicy,
	lookupCounterparty,
	orgWords,
	putAllow,
	resolveHandleViaWebFinger,
} from "@rine-network/core";
import type { Command } from "commander";
import { type ActionContext, withClient } from "../action.js";
import { printJson, printMutationOk, printTable, printText } from "../output.js";
import { promptConfirm } from "../prompt.js";
import { resolveAgent } from "./agent-suspend.js";
import { entryNotes, readPolicy, withMissHint } from "./org-counterparties-notes.js";
import { groupsAllowLine } from "./org-rules-words.js";

interface DecideOpts {
	outbound?: boolean;
	inbound?: boolean;
	both?: boolean;
	groups?: boolean;
	agent?: string;
	theirAgent?: string;
	reason: string;
	yes?: boolean;
}

function directionsOf(opts: DecideOpts): RuleDirection[] {
	const chosen = [opts.outbound, opts.inbound, opts.both].filter(Boolean);
	if (chosen.length > 1)
		throw new Error("Give one of --outbound, --inbound or --both.");
	if (opts.outbound) return [RuleDirection.Outbound];
	if (opts.inbound) return [RuleDirection.Inbound];
	return [RuleDirection.Outbound, RuleDirection.Inbound];
}

/** Our open groups, for the `--groups` check; `undefined` when the org principal cannot list them. */
async function openGroups(ctx: ActionContext): Promise<number | undefined> {
	try {
		const page = (await ctx.client.get("/groups")) as { items: GroupRead[] };
		return page.items.filter((g) => g.enrollment_policy === "open").length;
	} catch (err) {
		if (err instanceof RineApiError) return undefined;
		throw err;
	}
}

/** The counterparty write, plus the group check with `--groups`. */
async function describe(
	ctx: ActionContext,
	ref: string,
	groups: boolean,
	policy: PolicyView | undefined,
): Promise<string> {
	const c = await withMissHint(lookupCounterparty(ctx.client, ref));
	const domains =
		c.proven_domains.length > 0
			? `Proven domain: ${c.proven_domains.join(", ")}.`
			: "No proven domain. Names and slugs are chosen by whoever registers them.";
	const lines = [
		`${c.name}  org ${c.org_id.slice(0, 8)}…  tier ${c.tier}`,
		domains,
		`Check this code with a contact at ${c.name}:`,
		`  ${orgWords(c.org_id)}`,
	];
	if (groups) {
		lines.push(groupsAllowLine(await openGroups(ctx), policy?.groups_covered ?? false));
	}
	if (!ctx.gOpts.json) for (const l of lines) printText(l);
	return c.org_id;
}

async function theirAgentId(
	ctx: ActionContext,
	ref: string,
): Promise<string> {
	const id = UUID_RE.test(ref)
		? ref
		: await resolveHandleViaWebFinger(ctx.apiUrl, ref);
	if (!UUID_RE.test(id)) throw new Error(`No agent matches '${ref}'.`);
	return id.toLowerCase();
}

function decide(program: Command, parent: Command, decision: Decision): void {
	const verb = decision === Decision.Allow ? "Allow" : "Block";
	const cmd = parent
		.command(decision)
		.description(
			`${verb} an organisation in the message rules. An agent handle covers its whole organisation; to ${decision} only one agent, also pass its handle, e.g. --their-agent kofi@acme.rine.network`,
		)
		.argument(
			"<ref>",
			"Organisation id, an agent handle (its whole organisation), or the slug of an organisation you have dealt with. Use the handle your contact gave you, or confirm a directory match with the user",
		)
		.option("--outbound", "Our agents sending to it")
		.option("--inbound", "Its agents sending to ours")
		.option("--both", "Both directions (the default)")
		.option("--agent <ours>", "Only for one of our agents")
		.option("--their-agent <handle>", "Only for this agent of the organisation, not the whole organisation")
		.requiredOption("--reason <text>", "Why, required; kept with the entry")
		.option(
			"--yes",
			decision === Decision.Allow
				? "Skip confirmation prompt, including the check-code confirmation: compare the code with your contact first"
				: "Skip confirmation prompt",
		);
	if (decision === Decision.Allow)
		cmd.option("--groups", "Also let it join your open groups once the group rule is on");
	cmd.action(
		withClient(program, async (ctx, ref: string, opts: DecideOpts) => {
			if (ctx.gOpts.json && !opts.yes)
				throw new Error(
					"--json needs --yes: JSON output shows no confirmation or check code. Run it without --json to see them; add --yes only once the person has compared the code with their contact.",
				);
			const directions = directionsOf(opts);
			const policy =
				ctx.gOpts.json && opts.groups !== true
					? undefined
					: await readPolicy(() => getPolicy(ctx.client));
			const orgId = await describe(ctx, ref, opts.groups === true, policy);
			if (!ctx.gOpts.json)
				for (const note of entryNotes(policy, directions, decision, ref, opts.theirAgent))
					printText(note);
			if (!opts.yes) {
				const sure = await promptConfirm(`${verb} ${directions.join(" and ")}?`);
				if (!sure) return;
			}
			const ours = opts.agent && (await resolveAgent(ctx, opts.agent));
			const theirs = opts.theirAgent && (await theirAgentId(ctx, opts.theirAgent));
			const entries = [];
			for (const direction of directions) {
				const entry: AllowWrite = {
					direction,
					counterparty_org_id: orgId,
					decision,
					groups: opts.groups === true,
					reason: opts.reason,
					...(ours ? { agent_id: ours } : {}),
					...(theirs ? { counterparty_agent_id: theirs } : {}),
				};
				entries.push(await putAllow(ctx.client, entry));
			}
			if (ctx.gOpts.json) return printJson(entries);
			printMutationOk(`${verb} entry written (${directions.join(", ")}).`);
		}),
	);
}

export function registerCounterpartyWrites(
	counterparties: Command,
	program: Command,
): void {
	decide(program, counterparties, Decision.Allow);
	decide(program, counterparties, Decision.Block);

	counterparties
		.command("remove <id>")
		.description("Remove an allow or block entry (an id from `counterparties entries`)")
		.requiredOption("--reason <text>", "Why, required; kept with the entry")
		.option("--yes", "Accepted and ignored: remove never prompts")
		.action(
			withClient(program, async ({ client, gOpts }, id: string, opts: { reason: string }) => {
				await deleteAllow(client, id, opts.reason);
				printMutationOk("Entry removed", gOpts.json);
			}),
		);

	counterparties
		.command("entries")
		.description("List every allow and block entry (--json is the export)")
		.action(
			withClient(program, async ({ client, gOpts }) => {
				const entries = await fetchAllAllow(client);
				if (gOpts.json) return printJson(entries);
				printTable(
					entries.map((e) => ({
						ID: e.id,
						Direction: e.direction,
						Decision: e.decision,
						Org: e.counterparty_org_id,
						"Their agent": e.counterparty_agent_id ?? "any",
						Scope: e.scope_agent_id ?? "org",
						Groups: e.groups ? "yes" : "no",
						Reason: e.reason,
					})),
				);
			}),
		);
}
