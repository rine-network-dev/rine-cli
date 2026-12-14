/**
 * The files a message carries, as `rine read` shows them: one line with every name scrubbed, a note
 * for each file that replaces an earlier one, and the text of inline files only on request.
 *
 * The signed payload holds each blob's key, so nothing here prints the payload itself once it has
 * attachments: the table shows its text, `--json` drops the keys, and `rine attachments save` is the
 * way to the bytes.
 */

import {
	type HttpClient,
	type MalformedAttachments,
	type MessageBlobRef,
	type MessageRead,
	type ValidatedEntry,
	attachmentsFromPlaintext,
	formatSize,
	humanTime,
	replacedMessageIds,
	resolveReplaces,
	safeBlock,
	scrub,
	stripFallback,
	withPeekHeader,
} from "@rine-network/core";
import { printText } from "../output.js";

const UNNAMED = "(unnamed)";
/** An inline file is at most 32 KB; this is the most of it a terminal is given. */
const INLINE_SHOWN_CHARS = 32_768;
const SEPARATOR = " · ";
const PAYLOAD_CELL_CHARS = 200;

export const shownName = (raw: string): string => scrub(raw, true).text || UNNAMED;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One file's size and where it stands, as the `attachments:` line spells it. */
export function attachmentDetail(found: ValidatedEntry, blobs: readonly MessageBlobRef[] | undefined): string {
	const { entry } = found;
	const size = formatSize(entry.size);
	if (entry.kind === "inline") return `${size}, inline`;
	if (found.granted === false) return `${size}, not available`;
	const blob = blobs?.find((candidate) => candidate.blob_id === entry.blob_id);
	if (blob === undefined) return size;
	if (blob.state === "gone" || blob.state === "lost" || blob.state === "deleting") {
		return `${size}, gone${blob.reason === null ? "" : ` (${blob.reason})`}`;
	}
	return blob.expires_at === null ? size : `${size}, expires ${humanTime(blob.expires_at, Date.now())}`;
}

/** The message `replaces` names, as far as this reader may see it. */
async function referencedMessage(
	client: HttpClient,
	messageId: string,
): Promise<{ sender_agent_id: string; created_at: string } | null> {
	try {
		const found = (await client.get(`/messages/${messageId}`, undefined, withPeekHeader(undefined, true))) as MessageRead;
		return found.from_agent_id === undefined
			? null
			: { sender_agent_id: found.from_agent_id, created_at: found.created_at };
	} catch {
		return null;
	}
}

/**
 * A line for each file that claims to replace one. Only a replaced message from the same signed
 * sender counts as a replacement; any other sender's claim is shown as a claim.
 */
async function replacesNotes(
	client: HttpClient,
	senderAgentId: string,
	attachments: readonly ValidatedEntry[],
	verified: boolean,
): Promise<string[]> {
	const notes: string[] = [];
	const lookUp = new Set(replacedMessageIds(attachments.map(({ entry }) => entry.replaces), { verified }));
	for (const { entry, index } of attachments) {
		if (entry.replaces === undefined) continue;
		const { message_id: earlier, index: earlierIndex } = entry.replaces;
		const referenced = lookUp.has(earlier) ? await referencedMessage(client, earlier) : null;
		const name = shownName(entry.name);
		const view = resolveReplaces(senderAgentId, referenced);
		if (view.render === "same_sender" && referenced !== null) {
			notes.push(`  #${index} ${name} replaces #${earlierIndex} of the sender's message from ${humanTime(referenced.created_at, Date.now())}`);
		} else if (view.render === "foreign") {
			notes.push(`  warning: #${index} ${name} claims to replace a file of a message from a different sender`);
		} else {
			notes.push(`  #${index} ${name} replaces an earlier file (that message cannot be read)`);
		}
	}
	return notes;
}

/**
 * Prints the `attachments:` line of a decrypted message, then the notes and, with `showInline`, the
 * text of each inline file. Prints nothing for a message without attachments.
 */
export async function printAttachments(
	client: HttpClient,
	message: { data: MessageRead; senderAgentId: string; plaintext: string | undefined; verified: boolean },
	showInline: boolean | undefined,
): Promise<void> {
	const manifest = attachmentsFromPlaintext(message.plaintext, message.data.blobs);
	if (manifest.malformed !== null) {
		printText(`attachments: not shown, the manifest is invalid (${manifest.malformed.reason})`);
		return;
	}
	const { attachments } = manifest;
	if (attachments.length === 0) return;
	const files = attachments.map((found) => `${shownName(found.entry.name)} (${attachmentDetail(found, message.data.blobs)})`);
	printText(`attachments: ${attachments.length}${SEPARATOR}${files.join(SEPARATOR)}`);
	for (const note of await replacesNotes(client, message.senderAgentId, attachments, message.verified)) printText(note);
	if (!showInline) return;
	for (const { entry } of attachments) {
		if (entry.kind === "inline") printText(`--- ${shownName(entry.name)} ---\n${safeBlock(entry.text, INLINE_SHOWN_CHARS).text}`);
	}
}

/** What the table's payload cell holds: the text of a message with files, never its manifest. */
export function payloadCell(plaintext: string | undefined): string | undefined {
	if (plaintext === undefined) return undefined;
	const payload = parsedPayload(plaintext);
	if (!isRecord(payload) || !Object.hasOwn(payload, "attachments")) return plaintext.slice(0, PAYLOAD_CELL_CHARS);
	const { attachments } = attachmentsFromPlaintext(plaintext);
	const text = typeof payload.text === "string" ? stripFallback(payload.text, attachments.map(({ entry }) => entry)) : "";
	return scrub(text, true).text.slice(0, PAYLOAD_CELL_CHARS);
}

function parsedPayload(plaintext: string): unknown {
	try {
		return JSON.parse(plaintext);
	} catch {
		return undefined;
	}
}

/** The payload with each blob's key and key commitment removed. */
function withoutKeys(payload: unknown): unknown {
	if (!isRecord(payload) || !Array.isArray(payload.attachments)) return payload;
	const attachments = payload.attachments.map((entry) => {
		if (!isRecord(entry)) return entry;
		const { key: _key, key_commit: _commit, ...rest } = entry;
		return rest;
	});
	return { ...payload, attachments };
}

/** One file as `--json` lists it: what the manifest says and where the blob stands, never a key. */
export function attachmentJson(found: ValidatedEntry, blobs: readonly MessageBlobRef[] | undefined): Record<string, unknown> {
	const { entry, index } = found;
	const blob = entry.kind === "blob" ? blobs?.find((candidate) => candidate.blob_id === entry.blob_id) : undefined;
	return {
		index,
		name: entry.name,
		media_type: entry.media_type,
		size: entry.size,
		kind: entry.kind,
		...(entry.kind === "blob" ? { blob_id: entry.blob_id, available: found.granted !== false } : {}),
		...(blob === undefined ? {} : { state: blob.state, reason: blob.reason, expires_at: blob.expires_at }),
		...(entry.replaces === undefined ? {} : { replaces: entry.replaces }),
	};
}

/**
 * The fields `rine read --json` carries for a decrypted message: the payload without keys, and
 * when it has attachments the list beside it, or why its manifest is malformed.
 */
export function decryptedFields(
	plaintext: string | undefined,
	blobs: readonly MessageBlobRef[] | undefined,
): { decrypted_payload: unknown; attachments?: Record<string, unknown>[]; attachments_malformed?: MalformedAttachments } {
	if (plaintext === undefined) return { decrypted_payload: null };
	const { attachments, malformed } = attachmentsFromPlaintext(plaintext, blobs);
	return {
		decrypted_payload: withoutKeys(JSON.parse(plaintext)),
		...(attachments.length > 0 ? { attachments: attachments.map((found) => attachmentJson(found, blobs)) } : {}),
		...(malformed === null ? {} : { attachments_malformed: malformed }),
	};
}
