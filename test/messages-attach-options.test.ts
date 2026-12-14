import { Command } from "commander";
import { describe, expect, it } from "vitest";
import {
	AttachKind,
	type AttachOpts,
	addAttachOptions,
	attachSpecs,
} from "../src/commands/messages-attach-options.js";

const EARLIER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function parse(...argv: string[]): AttachOpts {
	const command = addAttachOptions(new Command().exitOverride());
	command.parse(["node", "rine", ...argv]);
	return command.opts<AttachOpts>();
}

describe("attach options", () => {
	it("keeps the files in the order they were typed across the three flags", () => {
		const specs = attachSpecs(parse("--attach-blob", "b.bin", "--attach", "a.txt", "--attach-inline", "c.md"));
		expect(specs).toEqual({
			specs: [
				{ path: "b.bin", kind: AttachKind.Blob },
				{ path: "a.txt", kind: AttachKind.Auto },
				{ path: "c.md", kind: AttachKind.Inline },
			],
		});
	});

	it("applies --replaces to the next file only", () => {
		const specs = attachSpecs(parse("--attach", "a.txt", "--replaces", `${EARLIER}:2`, "--attach", "b.txt", "--attach", "c.txt"));
		expect(specs).toEqual({
			specs: [
				{ path: "a.txt", kind: AttachKind.Auto },
				{ path: "b.txt", kind: AttachKind.Auto, replaces: { message_id: EARLIER, index: 2 } },
				{ path: "c.txt", kind: AttachKind.Auto },
			],
		});
	});

	it("refuses a --replaces that has no file after it", () => {
		expect(attachSpecs(parse("--attach", "a.txt", "--replaces", `${EARLIER}:0`))).toEqual({
			error: "--replaces must come before the --attach it applies to",
		});
	});

	it("refuses two --replaces in a row", () => {
		const result = attachSpecs(parse("--replaces", `${EARLIER}:0`, "--replaces", `${EARLIER}:1`, "--attach", "a.txt"));
		expect(result).toHaveProperty("error");
	});

	it("refuses --dry-run with nothing to attach", () => {
		expect(attachSpecs(parse("--dry-run"))).toHaveProperty("error");
	});

	it("has no files without attach flags", () => {
		expect(attachSpecs(parse())).toEqual({ specs: [] });
	});

	it("rejects a --replaces value that is not message_id:index", () => {
		const command = addAttachOptions(new Command().exitOverride().configureOutput({ writeErr: () => {} }));
		expect(() => command.parse(["node", "rine", "--replaces", "7"])).toThrow(/message_id/);
	});
});
