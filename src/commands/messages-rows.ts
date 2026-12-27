/**
 * How a message becomes a table row.
 *
 * Shared by every `rine message` subcommand rather than owned by one of them:
 * `read`, `inbox`, `send`, `reply` and `thread` all render the same identity
 * and verdict columns, and an operator comparing two of them must not be shown
 * two different renderings of the same fact.
 */

import type {
	MessageRead,
	ThreadRowEntry,
	VerificationStatus,
} from "@rine-network/core";
import {
	A2A_CLEARTEXT_NOTICE,
	a2aCleartextPayload,
	isA2aCleartext,
	idempotentReplaySentence,
	isAuthenticityFailure,
	markA2aCleartext,
	unreadableByOrgsSentence,
} from "@rine-network/core";
import { printJson, printTable } from "../output.js";

export function msgFrom(m: MessageRead): string {
	return m.sender_handle ?? m.from_agent_id ?? "";
}

export function msgTo(m: MessageRead): string {
	return m.recipient_handle ?? m.to_agent_id ?? "";
}

export function msgGroup(m: MessageRead): string {
	return m.group_handle ?? "";
}

export function sendRow(m: MessageRead): Record<string, unknown> {
	return {
		ID: m.id,
		"Conversation ID": m.conversation_id,
		From: msgFrom(m),
		To: msgTo(m),
		Group: msgGroup(m),
		Type: m.type,
		Created: m.created_at,
	};
}

/** The posted message, as `send` and `reply` both print it. */
export function printSent(data: MessageRead, json: boolean | undefined): void {
	if (json) {
		printJson(data);
	} else {
		printTable([sendRow(data)]);
		const unreadable = unreadableByOrgsSentence(data.unreadable_by_orgs);
		if (unreadable) console.log(unreadable);
		const replayed = idempotentReplaySentence(data.idempotent_replay);
		if (replayed) console.log(replayed);
	}
}

/**
 * The columns for a table: every key any row carries, in first-seen order. An
 * inbox row has the cleartext notice only when it is A2A cleartext, and a table
 * keyed on the first row alone would drop the notice for every later one.
 */
export function tableColumns(rows: readonly Record<string, unknown>[]): string[] {
	return [...new Set(rows.flatMap((row) => Object.keys(row)))];
}

export function inboxRow(m: MessageRead): Record<string, unknown> {
	return {
		ID: m.id,
		From: msgFrom(m),
		Group: msgGroup(m),
		Type: m.type,
		Status: (m.status ?? "new").toUpperCase(),
		Created: m.created_at,
		...(isA2aCleartext(m) ? { Notice: A2A_CLEARTEXT_NOTICE } : {}),
	};
}

/**
 * One message as `--json` carries it: the row itself, marked when it is A2A
 * cleartext, with the posted parts decoded beside it. Any other row comes back
 * equal to the row.
 */
export function jsonRow<T extends MessageRead>(m: T) {
	return {
		...markA2aCleartext(m),
		...(isA2aCleartext(m) ? { decrypted_payload: a2aCleartextPayload(m) } : {}),
	};
}

/**
 * Render the sender-signature outcome for a table column. Both authenticity
 * failures are marked, and told apart: tampered bytes and content attributed to
 * an agent that did not sign it are different problems for an operator.
 */
export function verifiedMark(status: VerificationStatus): string {
	if (status === "verified") return "\u2713";
	if (!isAuthenticityFailure(status)) return "?";
	return status === "sender-mismatch"
		? "\u2717 SENDER MISMATCH"
		: "\u2717 INVALID";
}

/** One thread turn rendered as a role-tagged row (`[sent]` you / `[received]`). */
export function threadRow(e: ThreadRowEntry): Record<string, unknown> {
	const who = e.direction === "sent" ? "you" : (e.sender_handle ?? "unknown");
	return {
		Direction: `[${e.direction}]`,
		From: who,
		Type: e.type,
		Verified: verifiedMark(e.verification_status),
		Text: e.text,
		Created: e.created_at,
	};
}

/** The columns every rendering of one read shares, in one order. */
export function readRow(data: MessageRead): Record<string, unknown> {
	return {
		ID: data.id,
		"Conversation ID": data.conversation_id,
		From: msgFrom(data),
		To: msgTo(data),
		Group: msgGroup(data),
		Type: data.type,
	};
}

/**
 * One row for a message this read tried to open — whether it opened, withheld
 * its content or would not open at all. One shape for all three, so a refused
 * read and a successful one are read off the same columns.
 */
export function openedRow(
	data: MessageRead,
	verified: string,
	payload: string,
): Record<string, unknown> {
	return {
		...readRow(data),
		Verified: verified,
		Payload: payload,
		Created: data.created_at,
	};
}
