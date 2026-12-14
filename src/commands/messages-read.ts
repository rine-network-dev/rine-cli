/**
 * `rine message read` — fetch one message and open it: the decrypt-and-render
 * pipeline, which has nothing to do with sending. Registered by `messages.ts`
 * alongside its siblings.
 */

import {
	A2A_CLEARTEXT_NOTICE,
	a2aCleartextPlaintext,
	type MessageRead,
	THREAD_UNAVAILABLE,
	agentKeysExist,
	catchUpFields,
	catchUpNote,
	ingestSenderKeyDistribution,
	isA2aCleartext,
	isDecryptableVersion,
	withPeekHeader,
} from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printError, printJson, printTable, printText } from "../output.js";
import { markIfSettled, openMessage } from "./messages-read-decrypt.js";
import {
	decryptedFields,
	payloadCell,
	printAttachments,
} from "./messages-read-attachments.js";
import {
	jsonRow,
	msgFrom,
	msgGroup,
	msgTo,
	openedRow,
	readRow,
	verifiedMark,
} from "./messages-rows.js";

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
					const refusal = opened?.refusal ?? null;
					if (opened) {
						const decResult = opened.result;
						// Prose to stderr for a human, ahead of whatever renders below. A
						// `--json` caller is told the same thing as a field instead, on the
						// envelope at the end — never both, and never neither.
						if (refusal !== null && !gOpts.json) printError(refusal.message);
						// What this read did to a closed group's local MLS state, said once
						// whatever the read came to: an eviction is what a reader cannot
						// afford to learn later, and a recovered read that still failed
						// applied commits too. Same sentences as `rine thread`, from core.
						const note = gOpts.json ? null : catchUpNote(opened.catchUp);
						if (note) printError(note);

						if (decResult) {
							if (
								ingestSenderKeyDistribution(
									configDir,
									agentId,
									data.type,
									decResult,
								)
							) {
								printText("Sender key ingested");
							}

							if (gOpts.json) {
								printJson({
									...data,
									// Withheld, not empty: an authenticity failure yields the
									// verdict and no content, so there is nothing to parse.
									...decryptedFields(decResult.plaintext, data.blobs),
									signature_verified: decResult.verified,
									verification_status: decResult.verificationStatus,
									sender_kid: decResult.senderKid,
									// `catch_up` (the commits applied and where they left this
									// agent; present whenever a sync ran, `processed: 0` included)
									// and the sentence, the pair `rine thread --json` carries.
									...catchUpFields(opened.catchUp),
								});
							} else {
								printTable([
									openedRow(
										data,
										verifiedMark(decResult.verificationStatus),
										// A row that opened and withheld its content — an
										// authenticity refusal, which has no remedy to name and keeps
										// the sentinel every surface renders for it. A missing sender
										// key never reaches this cell: it leaves no result at all and
										// falls through to the refused table below.
										payloadCell(decResult.plaintext) ?? THREAD_UNAVAILABLE,
									),
								]);
								await printAttachments(
									client,
									{
										data,
										senderAgentId: fromAgentId as string,
										plaintext: decResult.plaintext, verified: decResult.verified,
									},
									opts.showInline,
								);
							}
							return;
						}
					}

					if (gOpts.json) {
						// Why it stayed closed is a fact about this read, and a `--json`
						// caller could not learn it at all before — the reason went to stderr
						// as prose, or nowhere. `decrypt_error_code` is the same field, under
						// the same name, that both SDKs carry. The envelope carries
						// `encrypted_payload` in full, so a program loses nothing the
						// human rendering below stopped printing.
						printJson({
							...jsonRow(data),
							...catchUpFields(opened?.catchUp),
							...(refusal !== null
								? {
										decrypt_error: refusal.message,
										decrypt_error_code: refusal.code,
									}
								: {}),
						});
					} else if (refusal !== null) {
						// A read that was attempted and refused, rendered in `thread`'s
						// vocabulary rather than as a ciphertext dump: the sentinel every
						// surface prints for content it could not show, and `?` for a
						// signature nothing ever got as far as checking. The reason itself
						// went to stderr above, so the row does not repeat it — and 40
						// characters of base64 was never something a reader could act on.
						printTable([
							openedRow(data, verifiedMark("unverifiable"), THREAD_UNAVAILABLE),
						]);
					} else {
						// No decrypt was attempted at all — no keys, no authenticated
						// sender, or an encryption this build does not open. Nothing is
						// withheld, so the row is what arrived.
						printTable([
							{
								...readRow(data),
								Encryption: data.encryption_version,
								...(isA2aCleartext(data)
									? {
											Notice: A2A_CLEARTEXT_NOTICE,
											Payload: a2aCleartextPlaintext(data).slice(0, 200),
										}
									: {}),
								"Encrypted Payload": `${data.encrypted_payload.slice(0, 40)}...`,
								Created: data.created_at,
							},
						]);
					}
				},
			),
		);
}
