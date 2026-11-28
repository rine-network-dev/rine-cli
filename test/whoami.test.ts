import * as fs from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
import {
	FIXTURE_ORG_ID,
	seedAgentRuntime,
	seedOrgIdentity,
} from "@rine-network/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerWhoami } from "../src/commands/whoami.js";
import * as outputModule from "../src/output.js";
import {
	makeProgram,
	printedJson,
	sandbox,
	seedProjectAgent,
	useSandbox,
} from "./identity-sandbox.js";

const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORG = { id: FIXTURE_ORG_ID, name: "Acme", slug: "acme", trust_tier: 1 };
const AGENT = {
	id: AGENT_ID,
	name: "bot",
	handle: "bot@acme.rine.network",
	human_oversight: true,
};

let keysRead: () => Promise<unknown>;
let agentsRead: () => Promise<unknown>;

useSandbox();

beforeEach(() => {
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	keysRead = async () => ({});
	agentsRead = async () => ({ items: [AGENT], total: 1 });
	vi.spyOn(core.HttpClient.prototype, "get").mockImplementation(
		async (path: string) => {
			if (path === "/whoami")
				return { org: ORG, principal: {}, agents: [AGENT] };
			if (path === "/agents") return agentsRead();
			return keysRead();
		},
	);
});

afterEach(() => {
	vi.unstubAllEnvs();
});

async function whoami(): Promise<Record<string, unknown>> {
	const log = vi.spyOn(console, "log");
	await makeProgram(registerWhoami, { json: true }).parseAsync([
		"node",
		"rine",
		"whoami",
	]);
	return printedJson(log);
}

describe("rine whoami: where the identity came from", () => {
	it("names the project dir, where its files are, and its source", async () => {
		const dir = seedProjectAgent(AGENT_ID);

		const out = await whoami();

		expect(out).toMatchObject({
			config_dir: fs.realpathSync(dir),
			config_dir_shown: dir,
			source: "project",
			principal: `agent:${AGENT_ID}`,
			tiers: { agent: `agent:${AGENT_ID}`, admin: null },
			human_oversight: true,
			agent_id: AGENT_ID,
		});
		expect(out).not.toHaveProperty("copied_from");
	});

	it("names the global dir", async () => {
		const dir = join(sandbox.home, ".config", "rine");
		seedAgentRuntime(dir, AGENT_ID);

		expect(await whoami()).toMatchObject({
			config_dir: dir,
			config_dir_shown: dir,
			source: "global",
		});
	});

	it("names the dir RINE_CONFIG_DIR points at", async () => {
		const dir = join(sandbox.root, "elsewhere");
		seedAgentRuntime(dir, AGENT_ID);
		vi.stubEnv("RINE_CONFIG_DIR", dir);

		expect(await whoami()).toMatchObject({ config_dir: dir, source: "env" });
	});

	it("says where it looked when there is no identity", async () => {
		expect(await whoami()).toEqual({
			logged_in: false,
			config_dir: join(sandbox.home, ".config", "rine"),
			config_dir_shown: join(sandbox.home, ".config", "rine"),
			source: "global",
		});
	});

	it("shows the project link and, below it, where the files are stored", async () => {
		const link = seedProjectAgent(AGENT_ID);
		const log = vi.spyOn(console, "log");

		await makeProgram(registerWhoami).parseAsync(["node", "rine", "whoami"]);

		const rows = (log.mock.calls[0]?.[0] as unknown as string) ?? "";
		expect(rows).toContain(link);
		expect(rows).toContain(fs.realpathSync(link));
	});

	it("names the dir a copy was made from when the dir was named explicitly", async () => {
		const dir = join(sandbox.root, "named");
		seedAgentRuntime(dir, AGENT_ID);
		vi.stubEnv("RINE_CONFIG_DIR", dir);
		const origin = join(sandbox.root, "origin");
		core.writeIdentityFile(dir, {
			home: origin,
			created_at: "2026-01-01T00:00:00Z",
		});

		expect(await whoami()).toMatchObject({ copied_from: origin });
	});

	it("skips a copied project dir and names where it was copied from", async () => {
		const dir = join(sandbox.project, ".rine");
		seedAgentRuntime(dir, AGENT_ID);
		const origin = join(sandbox.root, "origin", ".rine");
		core.writeIdentityFile(dir, {
			home: origin,
			created_at: "2026-01-01T00:00:00Z",
		});
		vi.spyOn(process.stderr, "write").mockReturnValue(true);

		expect(await whoami()).toMatchObject({
			source: "global",
			refused_project_dirs: [
				{
					dir,
					code: core.ProjectDirRefusalCode.NotLinked,
					reason: core.refusalText(core.ProjectDirRefusalCode.NotLinked),
					copied_from: origin,
				},
			],
		});
		const log = vi.spyOn(console, "log");
		await makeProgram(registerWhoami).parseAsync(["node", "rine", "whoami"]);
		expect(log.mock.calls.flat().join("\n")).toContain(`copied from ${origin}`);
	});
});

describe("rine whoami: tiers", () => {
	it("offers the admin tier when the owner dir holds the org's profile", async () => {
		seedProjectAgent(AGENT_ID);
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		vi.stubEnv("RINE_OWNER_DIR", ownerDir);

		expect(await whoami()).toMatchObject({
			principal: `agent:${AGENT_ID}`,
			tiers: { agent: `agent:${AGENT_ID}`, admin: `org:${FIXTURE_ORG_ID}` },
		});
	});

	it("never opens root.key when the agent tier is enough", async () => {
		seedProjectAgent(AGENT_ID);
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		vi.stubEnv("RINE_OWNER_DIR", ownerDir);
		const rootKey = join(ownerDir, "root.key");
		fs.chmodSync(rootKey, 0o000);

		try {
			expect(await whoami()).toMatchObject({ principal: `agent:${AGENT_ID}` });
			expect(process.exitCode).toBeUndefined();
		} finally {
			fs.chmodSync(rootKey, 0o600);
		}
	});
});

describe("rine whoami: the keys label", () => {
	// The server answers the keys read with 404 only when it does not know the
	// agent; any other failure leaves the question open, and the label says so.
	it.each([
		[
			new core.RineApiError(404, "Agent not found"),
			"local; server: agent not found",
		],
		[
			new core.RineApiError(503, "unavailable"),
			"local; server could not check",
		],
		[new TypeError("fetch failed"), "local; server could not check"],
	])("labels a keys read failing with %s", async (failure, label) => {
		seedProjectAgent(AGENT_ID);
		keysRead = () => Promise.reject(failure);

		expect(await whoami()).toMatchObject({ agent_id: AGENT_ID, keys: label });
	});

	it("labels keys held both here and on the server", async () => {
		seedProjectAgent(AGENT_ID);

		expect(await whoami()).toMatchObject({ keys: "local + server" });
	});
});

describe("rine whoami: real failures", () => {
	it.each([
		["a server error", new core.RineApiError(503, "unavailable")],
		["a network failure", new TypeError("fetch failed")],
	])("exits 1 with the error when reading the agents fails with %s", async (_label, failure) => {
		seedProjectAgent(AGENT_ID);
		agentsRead = () => Promise.reject(failure);
		const printError = vi.spyOn(outputModule, "printError");

		await makeProgram(registerWhoami, { json: true }).parseAsync(["node", "rine", "whoami"]);

		expect(process.exitCode).toBe(1);
		expect(printError).toHaveBeenCalledWith(expect.stringContaining(core.formatError(failure)));
	});

	it("still reports the identity, without an agent, when the org's agents leave the ladder nobody to name", async () => {
		seedProjectAgent(AGENT_ID);
		agentsRead = async () => ({ items: [], total: 0 });
		vi.stubEnv("RINE_AGENT", "ghost");
		const log = vi.spyOn(console, "log");

		const out = await makeProgram(registerWhoami, { json: true })
			.parseAsync(["node", "rine", "whoami"])
			.then(() => printedJson(log));

		expect(process.exitCode).toBeUndefined();
		expect(out).toMatchObject({ principal: `agent:${AGENT_ID}`, org: { slug: "acme" } });
	});
});

describe("rine whoami: agent-only", () => {
	it("says the process signs as its own agent and never as the org", async () => {
		seedProjectAgent(AGENT_ID);
		vi.stubEnv("RINE_AGENT_ONLY", "1");

		expect(await whoami()).toMatchObject({ agent_only: true, tiers: { admin: null } });
	});
});

describe("rine whoami: the process", () => {
	it("resolves the config dir once", async () => {
		seedProjectAgent(AGENT_ID);
		const resolved = vi.spyOn(core, "resolveConfigDir");

		await whoami();

		expect(resolved).toHaveBeenCalledTimes(1);
	});
});
