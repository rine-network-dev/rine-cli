/**
 * The attachment flags of `send` and `reply`, and the order they were typed in.
 *
 * Commander keeps each option's values apart, so `--replaces X:1 --attach a --attach b` would
 * lose which file the claim belongs to. Every value is stamped with one counter as it is parsed,
 * and `attachSpecs` puts them back in command-line order.
 */

import type { ReplacesRef } from "@rine-network/core";
import { type Command, InvalidArgumentError } from "commander";

export const AttachKind = { Auto: "auto", Inline: "inline", Blob: "blob" } as const;
export type AttachKind = (typeof AttachKind)[keyof typeof AttachKind];

/** One file to attach: where it is, how it must travel, and the earlier file it supersedes. */
export interface AttachSpec {
	readonly path: string;
	readonly kind: AttachKind;
	readonly replaces?: ReplacesRef;
}

interface Stamped<T> {
	readonly seq: number;
	readonly value: T;
}

/** What Commander hands the action for these flags. */
export interface AttachOpts {
	attach?: Stamped<string>[];
	attachInline?: Stamped<string>[];
	attachBlob?: Stamped<string>[];
	replaces?: Stamped<ReplacesRef>[];
	dryRun?: boolean;
}

const REPLACES = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(0|[1-9]\d*)$/i;

function parseReplaces(text: string): ReplacesRef {
	const match = REPLACES.exec(text);
	if (match === null) {
		throw new InvalidArgumentError("expected <message_id>:<index>, the zero-based file in that message");
	}
	return { message_id: (match[1] as string).toLowerCase(), index: Number(match[2]) };
}

/** Adds `--attach`, `--attach-inline`, `--attach-blob`, `--replaces` and `--dry-run` to `command`. */
export function addAttachOptions(command: Command): Command {
	let seq = 0;
	const stamp =
		<T>(read: (text: string) => T) =>
		(text: string, previous: Stamped<T>[] | undefined): Stamped<T>[] => [
			...(previous ?? []),
			{ seq: seq++, value: read(text) },
		];
	const plain = (text: string): string => text;
	return command
		.option("--attach <path>", "Attach a file (repeatable); text goes inline while it fits, the rest as an encrypted blob", stamp(plain))
		.option("--attach-inline <path>", "Attach a text file inline, or refuse to send it", stamp(plain))
		.option("--attach-blob <path>", "Attach a file as an encrypted blob even when it is small text", stamp(plain))
		.option(
			"--replaces <message_id:index>",
			"Mark the next attached file as the newer version of a file you sent earlier",
			stamp(parseReplaces),
		)
		.option("--dry-run", "With an attachment: list what would leave and send nothing");
}

type Entry =
	| { readonly seq: number; readonly attach: { path: string; kind: AttachKind } }
	| { readonly seq: number; readonly replaces: ReplacesRef };

function entriesOf(opts: AttachOpts): Entry[] {
	const files = (kind: AttachKind, list: Stamped<string>[] | undefined): Entry[] =>
		(list ?? []).map(({ seq, value }) => ({ seq, attach: { path: value, kind } }));
	return [
		...files(AttachKind.Auto, opts.attach),
		...files(AttachKind.Inline, opts.attachInline),
		...files(AttachKind.Blob, opts.attachBlob),
		...(opts.replaces ?? []).map(({ seq, value }) => ({ seq, replaces: value })),
	].sort((a, b) => a.seq - b.seq);
}

/** The files to attach in the order typed, each with the `--replaces` that came just before it. */
export function attachSpecs(opts: AttachOpts): { specs: AttachSpec[] } | { error: string } {
	const specs: AttachSpec[] = [];
	let pending: ReplacesRef | undefined;
	for (const entry of entriesOf(opts)) {
		if ("replaces" in entry) {
			if (pending !== undefined) return { error: "Two --replaces in a row: each applies to the --attach right after it" };
			pending = entry.replaces;
			continue;
		}
		specs.push({ ...entry.attach, ...(pending === undefined ? {} : { replaces: pending }) });
		pending = undefined;
	}
	if (pending !== undefined) return { error: "--replaces must come before the --attach it applies to" };
	if (specs.length === 0 && opts.dryRun) return { error: "--dry-run lists attachments: give at least one --attach" };
	return { specs };
}
