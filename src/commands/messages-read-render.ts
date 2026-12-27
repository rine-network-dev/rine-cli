/** What `rine read` prints: one JSON document under `--json`, else a table and the lines below it. */

import {
	A2A_CLEARTEXT_NOTICE,
	type HttpClient,
	type MessageDecryptResult,
	type MessageRead,
	THREAD_UNAVAILABLE,
	a2aCleartextPlaintext,
	catchUpFields,
	isA2aCleartext,
} from "@rine-network/core";
import { printJson, printTable, printText } from "../output.js";
import { decryptedFields, printAttachments } from "./messages-read-attachments.js";
import type { OpenedMessage } from "./messages-read-decrypt.js";
import { keyNotice, shownPayload } from "./messages-read-payload.js";
import { jsonRow, openedRow, readRow, verifiedMark } from "./messages-rows.js";

/** A message this read opened, and what opening it did. */
export interface OpenedRead {
	readonly data: MessageRead;
	readonly senderAgentId: string;
	readonly result: MessageDecryptResult;
	readonly catchUp: OpenedMessage["catchUp"];
	/** Whether the message carried a sender key and this read stored it. */
	readonly senderKeyIngested: boolean;
}

export function printOpenedJson({ data, result, catchUp, senderKeyIngested }: OpenedRead): void {
	const withheld = keyNotice(data.type);
	printJson({
		...data,
		// Withheld, not empty: an authenticity failure yields the
		// verdict and no content, so there is nothing to parse.
		...(withheld === undefined
			? decryptedFields(result.plaintext, data.blobs)
			: { decrypted_payload: null, notice: withheld }),
		signature_verified: result.verified,
		verification_status: result.verificationStatus,
		sender_kid: result.senderKid,
		...(senderKeyIngested ? { sender_key_ingested: true } : {}),
		// `catch_up` (the commits applied and where they left this
		// agent; present whenever a sync ran, `processed: 0` included)
		// and the sentence, the pair `rine thread --json` carries.
		...catchUpFields(catchUp),
	});
}

export async function printOpenedTable(
	client: HttpClient,
	{ data, senderAgentId, result }: OpenedRead,
	showInline: boolean | undefined,
): Promise<void> {
	const { plaintext, verified, verificationStatus } = result;
	const payload = plaintext === undefined ? undefined : shownPayload(data.type, plaintext);
	// A row that opened and withheld its content is an authenticity refusal,
	// which has no remedy to name and keeps the sentinel every surface renders
	// for it. A missing sender key never reaches this cell: it leaves no result
	// at all and is printed by `printUnopened`.
	printTable([openedRow(data, verifiedMark(verificationStatus), payload?.cell ?? THREAD_UNAVAILABLE)]);
	for (const line of payload?.below ?? []) printText(line);
	await printAttachments(client, { data, senderAgentId, plaintext, verified }, showInline);
}

/** A message that stayed sealed; `opened` is null when no decrypt was attempted. */
export function printUnopened(data: MessageRead, opened: OpenedMessage | null, json: boolean | undefined): void {
	const refusal = opened?.refusal ?? null;
	if (json) {
		// Why it stayed closed is a fact about this read. `decrypt_error_code` is
		// the same field, under the same name, that both SDKs carry. The envelope
		// carries `encrypted_payload` in full, so a program loses nothing the
		// human rendering below leaves out.
		printJson({
			...jsonRow(data),
			...catchUpFields(opened?.catchUp),
			...(refusal === null ? {} : { decrypt_error: refusal.message, decrypt_error_code: refusal.code }),
		});
		return;
	}
	if (refusal !== null) {
		// A read that was attempted and refused, in `thread`'s vocabulary: the
		// sentinel every surface prints for content it could not show, and `?` for
		// a signature nothing ever got as far as checking. The reason went to stderr.
		printTable([openedRow(data, verifiedMark("unverifiable"), THREAD_UNAVAILABLE)]);
		return;
	}
	// No decrypt was attempted at all: no keys, no authenticated sender, or an
	// encryption this build does not open. Nothing is withheld, so the row is
	// what arrived.
	const cleartext = isA2aCleartext(data) ? shownPayload(data.type, a2aCleartextPlaintext(data)) : undefined;
	printTable([
		{
			...readRow(data),
			Encryption: data.encryption_version,
			...(cleartext === undefined ? {} : { Notice: A2A_CLEARTEXT_NOTICE, Payload: cleartext.cell }),
			"Encrypted Payload": `${data.encrypted_payload.slice(0, 40)}...`,
			Created: data.created_at,
		},
	]);
	for (const line of cleartext?.below ?? []) printText(line);
}
