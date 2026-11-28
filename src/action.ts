import {
	type AgentRead,
	type AuthDirs,
	type ConfigDir,
	type CustodyDirs,
	DEFAULT_PROFILE,
	type HttpClient,
	type ResolvedAuth,
	Tier,
	formatError,
	inBackground,
	resolveApiUrl,
	resolveAuth,
	resolveConfigDir,
	startupEscrowSweep,
} from "@rine-network/core";
import type { Command } from "commander";
import type { ClientOptions, CreatedClient } from "./client-types.js";
import { actorLadder } from "./acting-agent.js";
import { commandOf, namedActor } from "./actor.js";
import { authDirsOf, custodyOf } from "./dirs.js";
import { printError } from "./output.js";
import { buildTierClient } from "./tier-client.js";
import type { GlobalOpts } from "./types.js";

export type ActionContext = {
	client: HttpClient;
	gOpts: GlobalOpts;
	profileName: string;
	/** The resolved config dir: its files are read through `dirs.configDir`, it is shown through `dir.shown`. */
	dir: ConfigDir;
	/** What the command signs from: the runtime dir alone under `RINE_AGENT_ONLY`, else with the owner dir. */
	dirs: AuthDirs;
	/** The dirs of an org-level command: the owner dir holds `root.key`. Throws under `RINE_AGENT_ONLY`. */
	custody: () => CustodyDirs;
	/** Undefined before onboarding. */
	auth: ResolvedAuth | undefined;
	apiUrl: string;
	/**
	 * The client's own default headers, held by reference — writing one here
	 * puts it on every later request of this command. Deliberate.
	 */
	extraHeaders: Record<string, string>;
	/**
	 * The org's agents, fetched once and remembered.
	 *
	 * A command that has to name an agent — its handle in a table, its words in
	 * a comparison — asks here rather than fetching a second list that the
	 * ladder has already paid for.
	 */
	agents: () => Promise<AgentRead[]>;
	/**
	 * Which agent this command is acting as, resolved once and remembered.
	 *
	 * The ladder, in the one place the CLI climbs it: a flag, then
	 * `RINE_AGENT`, then the org's only agent, then a refusal naming them all.
	 * Resolving pins `X-Rine-Agent` for the rest of the command, so a command
	 * that needs the id and a command that only needs the header agree.
	 */
	actingAgent: () => Promise<string>;
};

/**
 * A check that can refuse a command before it costs anything.
 *
 * Returns the refusal, or `null` to proceed. It runs before the config dir is
 * read and before a client exists, so a caller who typed nothing usable is told
 * so instead of being asked which agent they are.
 */
// biome-ignore lint/suspicious/noExplicitAny: commander passes heterogeneous positional args
export type Precheck = (...args: any[]) => string | null;

// biome-ignore lint/suspicious/noExplicitAny: commander passes heterogeneous positional args
type ActionFn = (ctx: ActionContext, ...args: any[]) => Promise<void>;
// biome-ignore lint/suspicious/noExplicitAny: commander passes heterogeneous positional args
type WrappedFn = (...args: any[]) => Promise<void>;

// The MCP twin is `createServerContext` in `rine-mcp/src/context.ts`. The two
// differ on purpose: a CLI invocation resolves its identity once and is gone,
// while the MCP server is long-lived and re-resolves it after onboarding.
async function createClient(opts: ClientOptions): Promise<CreatedClient> {
	const dir = opts.dir ?? resolveConfigDir();
	const dirs = authDirsOf(dir);
	const { client, tier, identity } = buildTierClient({
		dirs,
		apiUrl: opts.apiUrl,
		profile: opts.profile,
		defaultHeaders: opts.defaultHeaders,
		refreshMargin: opts.refreshMargin,
	});
	const tokenFor: CreatedClient["tokenFor"] =
		(actor) =>
		({ force = false } = {}) =>
			tier.tokenFn(force, { tier: Tier.Agent, actor });
	inBackground(() =>
		startupEscrowSweep(client, dirs.configDir, identity?.agentId),
	);
	return { client, profileName: opts.profile ?? DEFAULT_PROFILE, dir, dirs, tokenFor };
}

export type { ClientOptions, CreatedClient };
export { createClient };

export function withClient(
	program: Command,
	fn: ActionFn,
	precheck?: Precheck,
): WrappedFn {
	return async (...args) => {
		try {
			if (precheck) {
				const refusal = precheck(...args);
				if (refusal !== null) {
					printError(refusal);
					process.exitCode = 2;
					return;
				}
			}
			const gOpts = program.opts<GlobalOpts>();
			// Conflicting spellings first: two that disagree refuse before
			// either can reach a header, and before the call costs a round trip.
			const flagged = namedActor(commandOf(args), gOpts);
			const apiUrl = resolveApiUrl();
			const defaultHeaders: Record<string, string> = {};
			const { client, profileName, dir, dirs } = await createClient({
				apiUrl,
				profile: gOpts.profile,
				defaultHeaders,
			});

			const { named, agents, actingAgent } = actorLadder(
				flagged,
				client,
				defaultHeaders,
			);
			// A named actor is pinned up front, as `--as` always has been: the
			// caller said who is acting, so every request of this command says
			// it too, whether or not the command asks for the id. An unnamed one
			// stays lazy — resolving it eagerly would refuse in a multi-agent org
			// for commands that never needed an actor.
			//
			// 🔴 `named` is the *ladder's*, not the flag: exporting `RINE_AGENT`
			// names the acting agent just as plainly as typing `--agent`, and a
			// command that never asks for the id (`group join`, `group invites`)
			// would otherwise POST with the header still unset and be refused by
			// the server. One opinion, held in one place (`acting-agent.ts`).
			if (named !== undefined) await actingAgent();
			let admin: ResolvedAuth | undefined;

			await fn(
				{
					client,
					gOpts,
					profileName,
					dir,
					dirs,
					custody: () => custodyOf(dirs),
					// The admin principal, resolved on first read: a command that
					// never reads it never loads the org root.
					get auth(): ResolvedAuth | undefined {
						admin ??= resolveAuth(dirs, gOpts.profile);
						return admin;
					},
					apiUrl,
					extraHeaders: defaultHeaders,
					agents,
					actingAgent,
				},
				...args,
			);
		} catch (err) {
			printError(formatError(err));
			process.exitCode = 1;
		}
	};
}

export function withErrorHandler(
	program: Command,
	// biome-ignore lint/suspicious/noExplicitAny: commander passes heterogeneous positional args
	fn: (gOpts: GlobalOpts, ...args: any[]) => Promise<void> | void,
): WrappedFn {
	return async (...args) => {
		try {
			const gOpts = program.opts<GlobalOpts>();
			await fn(gOpts, ...args);
		} catch (err) {
			printError(formatError(err));
			process.exitCode = 1;
		}
	};
}
