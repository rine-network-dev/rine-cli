import * as fs from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
import {
	FIXTURE_ORG_ID,
	seedAgentRuntime,
	seedOrgIdentity,
} from "@rine-network/core/testing";
import { describe, expect, it, vi } from "vitest";
import { registerIdentity } from "../src/commands/identity.js";
import {
	makeProgram,
	printedJson,
	sandbox,
	seedProjectAgent,
	useSandbox,
} from "./identity-sandbox.js";

const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HANDLE = "bot@acme.rine.network";

useSandbox();

async function show(globalOpts: Record<string, unknown> = { json: true }) {
	const log = vi.spyOn(console, "log");
	await makeProgram(registerIdentity, globalOpts).parseAsync([
		"node",
		"rine",
		"identity",
		"show",
	]);
	return log;
}

function writeHome(dir: string, extra: Partial<core.IdentityFile> = {}): void {
	core.writeIdentityFile(dir, {
		home: fs.realpathSync(dir),
		handle: HANDLE,
		created_at: "2026-01-01T00:00:00Z",
		...extra,
	});
}

/** The project's `.rine` as `identity new --here` makes it, its identity naming {@link HANDLE}. */
function boundProject(): string {
	const link = seedProjectAgent(AGENT_ID, "alpha");
	writeHome(fs.realpathSync(link));
	return link;
}

describe("rine identity show", () => {
	it("reports the dir, its source, the agent, the handle and the org without a request", async () => {
		const dir = join(sandbox.root, "named");
		seedAgentRuntime(dir, AGENT_ID);
		writeHome(dir);
		vi.stubEnv("RINE_CONFIG_DIR", dir);
		const fetchSpy = vi.spyOn(globalThis, "fetch");

		const out = printedJson(await show());

		expect(out).toEqual({
			config_dir: dir,
			config_dir_shown: dir,
			source: "env",
			tiers: { agent: `agent:${AGENT_ID}`, admin: null },
			handle: HANDLE,
			org_id: FIXTURE_ORG_ID,
			bound_to: null,
		});
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("names the store entry a bound .rine links to", async () => {
		const link = boundProject();

		const out = printedJson(await show());

		expect(out).toMatchObject({
			config_dir: fs.realpathSync(link),
			config_dir_shown: link,
			source: "project",
			bound_to: fs.realpathSync(link),
		});
		expect(out).not.toHaveProperty("copied_from");
	});

	it("offers the admin tier from the owner dir's profile and never opens root.key", async () => {
		seedAgentRuntime(join(sandbox.project, ".rine"), AGENT_ID);
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		vi.stubEnv("RINE_OWNER_DIR", ownerDir);
		const rootKey = join(ownerDir, "root.key");
		fs.chmodSync(rootKey, 0o000);

		try {
			const out = printedJson(await show());
			expect(out).toMatchObject({ tiers: { admin: `org:${FIXTURE_ORG_ID}` } });
		} finally {
			fs.chmodSync(rootKey, 0o600);
		}
	});

	it("says where a copy came from when the dir was named explicitly", async () => {
		const dir = join(sandbox.root, "named");
		seedAgentRuntime(dir, AGENT_ID);
		const origin = join(sandbox.root, "origin");
		writeHome(dir, { home: origin });
		vi.stubEnv("RINE_CONFIG_DIR", dir);

		expect(printedJson(await show())).toMatchObject({ copied_from: origin });
	});

	it("prints a table of the same facts for a person", async () => {
		const dir = boundProject();

		const log = await show({});

		const printed = log.mock.calls.map((call) => String(call[0])).join("\n");
		expect(printed).toContain(dir);
		expect(printed).toContain(`Stored at`);
		expect(printed).toContain(fs.realpathSync(dir));
		expect(printed).toContain(HANDLE);
		expect(printed).toContain(`agent:${AGENT_ID}`);
	});
});

describe("rine identity show: the process", () => {
	it("resolves the config dir once, so a refused project dir is noticed once", async () => {
		const refused = join(sandbox.project, ".rine");
		seedAgentRuntime(refused, AGENT_ID);
		writeHome(refused);
		const resolved = vi.spyOn(core, "resolveConfigDir");
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await show();

		expect(resolved).toHaveBeenCalledTimes(1);
		const notices = stderr.mock.calls.filter((call) => String(call[0]).includes("ignoring the project config dir"));
		expect(notices).toHaveLength(1);
	});

	it("under RINE_AGENT_ONLY names no admin and says why", async () => {
		const dir = join(sandbox.root, "named");
		seedAgentRuntime(dir, AGENT_ID);
		writeHome(dir);
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		vi.stubEnv("RINE_CONFIG_DIR", dir);
		vi.stubEnv("RINE_OWNER_DIR", ownerDir);
		vi.stubEnv("RINE_AGENT_ONLY", "1");

		expect(printedJson(await show())).toMatchObject({
			agent_only: true,
			tiers: { agent: `agent:${AGENT_ID}`, admin: null },
		});
		const log = await show({});
		const printed = log.mock.calls.map((call) => String(call[0])).join("\n");
		expect(printed).toContain("agent-only (RINE_AGENT_ONLY): this process signs as its own agent and never as the org");
	});

	it("without RINE_AGENT_ONLY carries no agent_only fact", async () => {
		const dir = join(sandbox.root, "named");
		seedAgentRuntime(dir, AGENT_ID);
		writeHome(dir);
		vi.stubEnv("RINE_CONFIG_DIR", dir);

		expect(printedJson(await show())).not.toHaveProperty("agent_only");
	});
});
