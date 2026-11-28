import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordBoundDir, writeIdentityFile } from "@rine-network/core";
import { seedAgentRuntime } from "@rine-network/core/testing";
import { Command } from "commander";
import { afterEach, beforeEach, vi } from "vitest";

export interface Sandbox {
	root: string;
	/** `$HOME`: holds `.config/rine`, `.config/rine-ids` and `.config/rine-owners`. */
	home: string;
	/** The process's cwd and `CLAUDE_PROJECT_DIR`. */
	project: string;
}

export let sandbox: Sandbox;

/**
 * A temp `$HOME` and project dir, with every variable that picks a config or
 * owner dir unset, so a command resolves its dirs as a user's shell would.
 */
export function useSandbox(): void {
	beforeEach(() => {
		const root = fs.realpathSync(
			fs.mkdtempSync(join(tmpdir(), "rine-identity-")),
		);
		sandbox = {
			root,
			home: join(root, "home"),
			project: join(root, "project"),
		};
		fs.mkdirSync(sandbox.home, { recursive: true });
		fs.mkdirSync(sandbox.project, { recursive: true });
		vi.stubEnv("HOME", sandbox.home);
		vi.stubEnv("CLAUDE_PROJECT_DIR", sandbox.project);
		vi.stubEnv("RINE_CONFIG_DIR", undefined);
		vi.stubEnv("RINE_OWNER_DIR", undefined);
		vi.spyOn(process, "cwd").mockReturnValue(sandbox.project);
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		fs.rmSync(sandbox.root, { recursive: true, force: true });
		process.exitCode = undefined;
	});
}

/** A program with the global options, `register` applied, and `opts()` fixed to `globalOpts`. */
export function makeProgram(
	register: (program: Command) => void,
	globalOpts: Record<string, unknown> = {},
): Command {
	const program = new Command();
	program.option("--json", "Output JSON");
	program.option("--profile <profile>", "Profile name");
	vi.spyOn(program, "opts").mockReturnValue(globalOpts);
	register(program);
	return program;
}

/** What the JSON mode of a command printed, parsed. */
export function printedJson(log: { mock: { calls: unknown[][] } }): Record<
	string,
	unknown
> {
	return JSON.parse(String(log.mock.calls.at(-1)?.[0]));
}

/**
 * The project's own `.rine`, as `rine identity new --here` leaves it: a store
 * entry holding an agent runtime and its `identity.json`, the project's `.rine`
 * link to it, and the registry entry the config-dir walk requires before it
 * adopts one. Returns the link.
 */
export function seedProjectAgent(agentId: string, name = "project"): string {
	const store = join(sandbox.home, ".config", "rine-ids", name);
	seedAgentRuntime(store, agentId);
	writeIdentityFile(store, {
		home: fs.realpathSync(store),
		created_at: "2026-01-01T00:00:00Z",
	});
	const link = join(sandbox.project, ".rine");
	fs.symlinkSync(store, link, "dir");
	recordBoundDir(link);
	return link;
}
