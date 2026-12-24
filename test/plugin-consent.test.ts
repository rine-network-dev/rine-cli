import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerPlugin } from "../src/commands/plugin.js";

// `rine plugin post-consent` is a signpost: group-post consent is given in the chat, where the
// plugin knows the person typed it. The command writes nothing and names the line to type.

let dir: string;
let stdout: string[];
let stderr: string[];

function run(args: string[]) {
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt(dir));
	const program = new Command();
	program.option("--json", "output as JSON");
	program.exitOverride();
	program.configureOutput({ writeErr: () => {} });
	registerPlugin(program);
	return program.parseAsync(["node", "rine", ...args]);
}

const filesUnder = (root: string): string[] =>
	fs.readdirSync(root, { recursive: true }).map(String);

beforeEach(() => {
	dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rine-consent-")));
	stdout = [];
	stderr = [];
	vi.spyOn(console, "log").mockImplementation((...parts: unknown[]) => {
		stdout.push(parts.map(String).join(" "));
	});
	vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => {
		stderr.push(parts.map(String).join(" "));
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	fs.rmSync(dir, { recursive: true, force: true });
	process.exitCode = undefined;
});

describe("rine plugin post-consent", () => {
	it("test_pluginPostConsent_writesNothing_printsChatLines", async () => {
		await run(["plugin", "post-consent", "#ops@acme.rine.network", "--no-reask"]);

		expect(process.exitCode).toBe(2);
		expect(stderr.join("\n")).toBe(
			"Group-post consent is given in the chat, not here. In Codex type: rine post-consent #ops@acme.rine.network --no-reask. In Claude Code type: /rine post-consent #ops@acme.rine.network --no-reask.",
		);
		expect(filesUnder(dir)).toEqual([]);
	});

	it("test_pluginPostConsent_json_printsTheChatLine", async () => {
		await run(["--json", "plugin", "post-consent", "once", "#ops"]);

		expect(process.exitCode).toBe(2);
		expect(JSON.parse(stdout.join("\n"))).toEqual({
			ok: false,
			chatLine: "rine post-consent once #ops",
		});
		expect(filesUnder(dir)).toEqual([]);
	});
});
