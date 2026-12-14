import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAgentCreate } from "../src/commands/agent-create.js";

let dir: string;
let lines: { stream: "out" | "err"; text: string }[];

const AGENT = (name: string): core.CreatedAgent => ({
	id: "agent-uuid",
	name,
	handle: `${name}@acme.rine.network`,
	incoming_policy: "open",
	outgoing_policy: "open",
	human_oversight: true,
	unlisted: false,
	created_at: "2026-01-01T00:00:00Z",
	revoked_at: null,
	verification_words: "alpha beta gamma",
});

function create(name: string, globalOpts: Record<string, unknown> = {}): Promise<Command> {
	const program = new Command();
	program.option("--json").option("--profile <profile>");
	vi.spyOn(program, "opts").mockReturnValue(globalOpts);
	registerAgentCreate(program.command("agent"), program);
	vi.spyOn(core, "performAgentCreation").mockResolvedValue(AGENT(name));
	return program.parseAsync(["node", "rine", "agent", "create", "--name", name]);
}

const text = (stream: "out" | "err") =>
	lines
		.filter((l) => l.stream === stream)
		.map((l) => l.text)
		.join("\n");

beforeEach(() => {
	dir = fs.mkdtempSync(join(tmpdir(), "rine-cli-create-"));
	lines = [];
	vi.spyOn(console, "log").mockImplementation((m) => void lines.push({ stream: "out", text: String(m) }));
	vi.spyOn(console, "error").mockImplementation((m) => void lines.push({ stream: "err", text: String(m) }));
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt(join(dir, "config")));
	vi.spyOn(core, "resolveOwnerDir").mockReturnValue(join(dir, "owner"));
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	vi.spyOn(core, "resolveAuth").mockReturnValue(undefined);
	vi.spyOn(core, "getOrRefreshToken").mockResolvedValue("test-token");
});

afterEach(() => {
	vi.restoreAllMocks();
	fs.rmSync(dir, { recursive: true, force: true });
	process.exitCode = undefined;
});

describe("rine agent create, the ops name", () => {
	it("creates the agent and notes, without refusing, what ops means to a fleet", async () => {
		await create("ops");

		expect(core.performAgentCreation).toHaveBeenCalledTimes(1);
		expect(text("out")).toContain(core.OPS_NAME_NOTE);
		expect(process.exitCode).toBeUndefined();
	});

	it("keeps stdout one JSON document under --json and puts the note on stderr", async () => {
		await create("ops", { json: true });

		expect(() => JSON.parse(text("out"))).not.toThrow();
		expect(text("err")).toContain(core.OPS_NAME_NOTE);
	});

	it("says nothing for another name", async () => {
		await create("scout");

		expect(text("out") + text("err")).not.toContain(core.OPS_NAME_NOTE);
	});
});
