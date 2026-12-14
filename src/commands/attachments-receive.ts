/**
 * The message a command works on as the acting agent's own keys open it: the row, the files its
 * signed payload lists and the signed envelope. Shared by `rine attachments` and `rine report`.
 */

import {
	type MessageRead,
	type ReceivedManifest,
	type buildReport,
	agentKeysExist,
	attachmentsFromPlaintext,
	isDecryptableVersion,
	withPeekHeader,
} from "@rine-network/core";
import { InvalidArgumentError } from "commander";
import type { ActionContext } from "../action.js";
import { printError } from "../output.js";
import { openMessage } from "./messages-read-decrypt.js";

export interface Received {
	data: MessageRead;
	manifest: ReceivedManifest;
	/** The signed envelope exactly as it opened; absent only for a decrypt that carries none. */
	envelope: Parameters<typeof buildReport>[1] | undefined;
	agentId: string;
}

/** The message opened with the acting agent's own keys, or the sentence saying why it was not. */
export async function receive(ctx: ActionContext, messageId: string): Promise<Received | string> {
	const agentId = await ctx.actingAgent();
	const data = (await ctx.client.get(`/messages/${messageId}`, undefined, withPeekHeader(undefined, true))) as MessageRead;
	const { configDir } = ctx.dirs;
	if (
		data.from_agent_id === undefined ||
		!isDecryptableVersion(data.encryption_version) ||
		!agentKeysExist(configDir, agentId)
	) {
		return "This message cannot be opened with this agent's keys, so its files cannot be listed.";
	}
	const opened = await openMessage({ client: ctx.client, configDir, agentId, data, fromAgentId: data.from_agent_id });
	const plaintext = opened.result?.plaintext;
	if (plaintext === undefined) return opened.refusal?.message ?? "This message could not be opened.";
	const manifest = attachmentsFromPlaintext(plaintext, data.blobs);
	if (manifest.malformed !== null) return `The message's attachment list is invalid (${manifest.malformed.reason}).`;
	if (manifest.attachments.length === 0) return "This message has no attachments.";
	return { data, manifest, envelope: opened.result?.envelope, agentId };
}

/** A commander argument parser for a file index. */
export function nonNegativeInteger(raw: string): number {
	if (!/^\d+$/.test(raw)) throw new InvalidArgumentError("expected a whole number from 0");
	return Number(raw);
}

/** Prints `message` as an error and sets the exit code. */
export function fail(message: string): void {
	printError(message);
	process.exitCode = 1;
}
