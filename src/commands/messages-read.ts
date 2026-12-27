/**
 * `rine message read` — fetch one message and open it. `messages-read-render.ts`
 * prints it. Registered by `messages.ts` alongside its siblings.
 */

import {
	type MessageRead,
	agentKeysExist,
	catchUpNote,
	ingestSenderKeyDistribution,
	isDecryptableVersion,
	withPeekHeader,
} from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printError } from "../output.js";
import { markIfSettled, openMessage } from "./messages-read-decrypt.js";
import {
	type OpenedRead,
	printOpenedJson,
	printOpenedTable,
	printUnopened,
} from "./messages-read-render.js";

/**
 * What `read` itself takes, beside the actor flag every verb here declares.
 *
 * A single plain boolean with no `--no-peek` counterpart, deliberately: the
 * default IS today's behaviour, so the negation would only spell out an absence,
 * and a negation pair on a subcommand registered both top-level and nested is
 * a shape this CLI has been bitten by before (`discover agents --no-verified`
 * works today and has a regression test, but the pair is not free).
 */
interface ReadOpts {
	/**
	 * Read the message WITHOUT consuming it.
	 *
	 * Every read fetches with `X-Rine-Peek` and marks the message delivered
	 * itself, only once it has opened (or carries no ciphertext, or its author
	 * was refused). One this agent's keys cannot open yet stays `new` without
	 * any flag, so a key fix or resync can still recover it. `--peek` declines
	 * the mark even for a message that opens: it stays `new` and a later poll is
	 * still offered it.
	 */
	peek?: boolean;
	/** Print the text of inline attachments under the table. */
	showInline?: boolean;
}

/** Register `read` on the `message` command group. */
export function addReadCommand(parent: Command, program: Command): void {
	parent
		.command("read")
		.description("Read and decrypt a message by ID")
		.argument("<message-id>", "Message ID")
		.addOption(actorOption(
			"which agent is acting, and whose key decrypts (name, handle, or agent ID)",
		))
		.option(
			"--peek",
			"Read without marking the message delivered (it stays new)",
		)
		.option("--show-inline", "Print the text of inline attachments")
		.action(
			withClient(
				program,
				async (
					{ client, gOpts, dirs: { configDir }, actingAgent },
					messageId: string,
					opts: ReadOpts,
				) => {
					// Resolved BEFORE the fetch (see `ActorLadder.actingAgent`) —
					// this command's whole job is the read, so a bare GET here
					// would show the message and mark nothing.
					//
					// 🔴 Resolved on a peek too. Peek changes what the read DOES,
					// never who it is AS: the header still has to name the agent
					// whose key decrypts, and dropping it to avoid the mark would
					// buy that by changing which delivery row is resolved and
					// which authorization path runs.
					const agentId = await actingAgent();

					// 🔴 Always a peek, in a FRESH object, never `ctx.extraHeaders`: that
					// one is the client's default headers, spread into every later
					// request of this invocation. The server would mark the row at
					// fetch, before the keys have touched it; `markIfSettled` marks
					// it once it has settled (`--peek` suppresses that too).
					const data = (await client.get(
						`/messages/${messageId}`,
						undefined,
						withPeekHeader(undefined, true),
					)) as MessageRead;

					// The envelope's claim of authorship is checked against the sender the
					// server authenticated. Without one the message is shown as it
					// arrived — encrypted — rather than opened on trust.
					const fromAgentId = data.from_agent_id;
					const canDecrypt =
						fromAgentId !== undefined &&
						isDecryptableVersion(data.encryption_version) &&
						agentKeysExist(configDir, agentId);

					const opened = canDecrypt
						? await openMessage({
								client,
								configDir,
								agentId,
								data,
								// Narrowed by `canDecrypt` above.
								fromAgentId: fromAgentId as string,
							})
						: null;
					await markIfSettled(client, agentId, data, opened, opts.peek);
					// Prose goes to stderr for a human, ahead of whatever renders below. A
					// `--json` caller is told the same facts as fields of the one document
					// on stdout, never both, and never neither.
					const tell = (sentence: string | null | undefined) => {
						if (sentence && !gOpts.json) printError(sentence);
					};
					tell(opened?.refusal?.message);
					// What this read did to a closed group's local MLS state, said once
					// whatever the read came to: an eviction is what a reader cannot
					// afford to learn later, and a recovered read that still failed
					// applied commits too. Same sentences as `rine thread`, from core.
					tell(catchUpNote(opened?.catchUp));

					if (!opened?.result) {
						printUnopened(data, opened, gOpts.json);
						return;
					}
					const senderKeyIngested = ingestSenderKeyDistribution(
						configDir,
						agentId,
						data.type,
						opened.result,
					);
					if (senderKeyIngested) tell("Sender key ingested");
					const read: OpenedRead = {
						data,
						senderAgentId: fromAgentId as string,
						result: opened.result,
						catchUp: opened.catchUp,
						senderKeyIngested,
					};
					if (gOpts.json) printOpenedJson(read);
					else await printOpenedTable(client, read, opts.showInline);
				},
			),
		);
}
