/**
 * What `send` and `reply` do with `--attach`: read the named files through the shared path
 * resolver, say what would leave, ask a person once per new recipient, then build the manifest.
 *
 * Nothing here reaches the network until `attachTo`, so `--dry-run` and every refusal about a
 * path, a name or the payload's shape come before the first upload.
 */

import { basename } from "node:path";
import {
	type AttachInput,
	type AttachPostFields,
	type HttpClient,
	type Planned,
	attachPostFields,
	attachRoots,
	buildAttachments,
	formatSize,
	isX402MessageType,
	planAttachments,
	readAttachFile,
	resolveAttachPath,
} from "@rine-network/core";
import { hasSentAttachmentsTo, rememberAttachmentPeer } from "../attach-peers.js";
import { printError, printJson, printTable } from "../output.js";
import { promptConfirm } from "../prompt.js";
import { AttachKind, type AttachOpts, type AttachSpec, attachSpecs } from "./messages-attach-options.js";
import { resolvePayload } from "./messages-payload.js";

/** One file ready to attach: where it really is, and the bytes that will be sealed. */
interface LoadedFile {
	readonly realPath: string;
	readonly input: AttachInput;
}

/** The recipient a send's files go to, as the confirm names it and the memory keys it. */
export interface AttachPeer {
	readonly key: string;
	readonly label: string;
}

const FORCED_INLINE: Record<AttachKind, boolean | undefined> = {
	[AttachKind.Auto]: undefined,
	[AttachKind.Inline]: true,
	[AttachKind.Blob]: false,
};

async function load(spec: AttachSpec): Promise<LoadedFile> {
	const resolved = resolveAttachPath(spec.path, { roots: attachRoots() });
	const bytes = await readAttachFile(resolved);
	const inline = FORCED_INLINE[spec.kind];
	return {
		realPath: resolved.path,
		input: {
			name: basename(spec.path),
			bytes,
			...(inline === undefined ? {} : { inline }),
			...(spec.replaces === undefined ? {} : { replaces: spec.replaces }),
		},
	};
}

/** The files the flags name, read; `files` is empty when the command attaches nothing. */
async function loadAttachments(opts: AttachOpts): Promise<{ files: LoadedFile[] } | { error: string }> {
	const parsed = attachSpecs(opts);
	if ("error" in parsed) return parsed;
	const files: LoadedFile[] = [];
	for (const spec of parsed.specs) files.push(await load(spec));
	return { files };
}

const kindOf = (step: Planned): "inline" | "blob" => ("entry" in step ? "inline" : "blob");

function rowsOf(files: readonly LoadedFile[], plan: readonly Planned[]): Record<string, unknown>[] {
	return files.map((file, index) => ({
		Name: file.input.name,
		Size: formatSize(file.input.bytes.length),
		Kind: kindOf(plan[index] as Planned),
		...(file.input.replaces === undefined
			? {}
			: { Replaces: `${file.input.replaces.message_id.slice(0, 8)}:${file.input.replaces.index}` }),
		Path: file.realPath,
	}));
}

/** `--dry-run`: what would leave, paths resolved, and nothing sent. */
function printDryRun(files: readonly LoadedFile[], payload: unknown, json: boolean | undefined): void {
	const rows = rowsOf(files, planAttachments(files.map((file) => file.input), payload));
	if (json) {
		printJson({ dry_run: true, attachments: rows });
		return;
	}
	console.log(`Dry run: ${files.length === 1 ? "this file" : `these ${files.length} files`} would be attached, nothing is sent.`);
	printTable(rows);
}

/**
 * A person's yes for the first files this agent sends to a recipient. Asked only where one is
 * present (a terminal on both ends): a pipe or a script has nobody to ask and goes on, as every
 * other send does. True when the send may go ahead.
 */
async function confirmNewPeer(
	where: { configDir: string; senderAgentId: string },
	peer: AttachPeer,
	files: readonly LoadedFile[],
	payload: unknown,
): Promise<boolean> {
	if (process.stdin.isTTY !== true || process.stdout.isTTY !== true) return true;
	if (hasSentAttachmentsTo(where.configDir, where.senderAgentId, peer.key)) return true;
	console.error(`You have not sent files to ${peer.label} before. These would leave:`);
	const rows = rowsOf(files, planAttachments(files.map((file) => file.input), payload));
	printTable(rows);
	if (!(await promptConfirm(`Send ${files.length === 1 ? "this file" : "these files"} to ${peer.label}?`))) {
		console.error("Not sent.");
		return false;
	}
	rememberAttachmentPeer(where.configDir, where.senderAgentId, peer.key);
	return true;
}

/**
 * Uploads what must be uploaded and returns the payload to seal with the fields beside it, or
 * null when a person declined. Refuses before any upload when a name, the payload's shape or the
 * inline budget is unusable.
 */
export async function attachTo(
	client: HttpClient,
	where: { configDir: string; senderAgentId: string },
	peer: AttachPeer,
	files: readonly LoadedFile[],
	payload: unknown,
): Promise<{ payload: unknown; fields: AttachPostFields } | null> {
	if (!(await confirmNewPeer(where, peer, files, payload))) return null;
	const built = await buildAttachments(
		client,
		files.map((file) => file.input),
		{ payload },
	);
	return { payload: built.payload, fields: attachPostFields(built) };
}

/** Why a message of `type` cannot carry files: x402 messages already use the envelope's schema marker. */
export function attachRefusalFor(type: string | undefined): string | null {
	return type !== undefined && isX402MessageType(type)
		? "x402 messages cannot carry attachments: send the files in a separate message"
		: null;
}

/** Prints why a command stops before sending, and sets the usage exit code. */
function refuse(message: string): undefined {
	printError(message);
	process.exitCode = 2;
	return undefined;
}

/**
 * The payload a `send` or `reply` seals and the files beside it. Without attachment flags this
 * is `--payload` / `--payload-file` as before; with them the payload is optional. Returns
 * undefined once it has said why the command stops: a refusal (exit code 2) or a dry run.
 */
export async function resolveAttachedPayload(
	opts: AttachOpts & { payload?: string; payloadFile?: string; type?: string },
	json: boolean | undefined,
): Promise<{ payload: unknown; files: LoadedFile[] } | undefined> {
	const loaded = await loadAttachments(opts);
	if ("error" in loaded) return refuse(loaded.error);
	const attaching = loaded.files.length > 0;
	const refusal = attaching ? attachRefusalFor(opts.type) : null;
	if (refusal !== null) return refuse(refusal);
	const payload = resolvePayload(opts.payload, opts.payloadFile, attaching);
	if ("error" in payload) return refuse(payload.error);
	if (attaching && opts.dryRun) {
		printDryRun(loaded.files, payload.parsed, json);
		return undefined;
	}
	return { payload: payload.parsed, files: loaded.files };
}
