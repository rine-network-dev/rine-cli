// Payloads that carry attachments, built the way a sender builds them, for the read-side suites.
import {
	type AttachmentEntry,
	type HttpClient,
	attachToPayload,
	buildAttachments,
	cipherSizeFor,
	toBase64Url,
} from "@rine-network/core";

export const BLOB_ID = "33333333-3333-4333-8333-333333333333";
export const KEY = toBase64Url(new Uint8Array(32).fill(7));
export const KEY_COMMIT = toBase64Url(new Uint8Array(32).fill(8));
const DIGEST = toBase64Url(new Uint8Array(32).fill(9));

/** A blob entry with every field the manifest rules check. */
export function blobEntry(over: Partial<Extract<AttachmentEntry, { kind: "blob" }>> = {}): AttachmentEntry {
	const size = over.size ?? 1_200_000;
	return {
		kind: "blob",
		name: "plan.pdf",
		media_type: "application/pdf",
		size,
		sha256_plain: DIGEST,
		alg: "rine.v1.blob",
		blob_id: BLOB_ID,
		cipher_size: cipherSizeFor(size),
		sha256_cipher: DIGEST,
		key: KEY,
		key_commit: KEY_COMMIT,
		...over,
	};
}

/** The plaintext of a message whose files are the given inline texts, then the given blob entries. */
export async function plaintextWith(
	files: { name: string; text: string; replaces?: { message_id: string; index: number } }[],
	options: { text?: string; blobs?: AttachmentEntry[]; extra?: Record<string, unknown> } = {},
): Promise<string> {
	const encoder = new TextEncoder();
	const sources = files.map((file) => ({
		name: file.name,
		bytes: encoder.encode(file.text),
		inline: true,
		...(file.replaces === undefined ? {} : { replaces: file.replaces }),
	}));
	const inline = sources.length === 0 ? [] : (await buildAttachments({} as HttpClient, sources)).entries;
	const payload = { ...(options.text === undefined ? {} : { text: options.text }), ...options.extra };
	return JSON.stringify(attachToPayload(payload, [...inline, ...(options.blobs ?? [])]));
}
