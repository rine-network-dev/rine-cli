import * as fs from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { seedAgentRuntime } from "@rine-network/core/testing";
import { describe, expect, it, vi } from "vitest";
import { registerIdentity } from "../src/commands/identity.js";
import {
	makeProgram,
	printedJson,
	sandbox,
	useSandbox,
} from "./identity-sandbox.js";

const ALPHA_AGENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BETA_AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

useSandbox();

function storeEntry(name: string, agentId: string | undefined): string {
	const dir = join(sandbox.home, ".config", "rine-ids", name);
	if (agentId === undefined) {
		fs.mkdirSync(dir, { recursive: true });
	} else {
		seedAgentRuntime(dir, agentId);
		core.writeIdentityFile(dir, {
			home: fs.realpathSync(dir),
			handle: `${name}@acme.rine.network`,
			created_at: "2026-01-01T00:00:00Z",
		});
	}
	return dir;
}

async function list(globalOpts: Record<string, unknown> = { json: true }) {
	const log = vi.spyOn(console, "log");
	await makeProgram(registerIdentity, globalOpts).parseAsync([
		"node",
		"rine",
		"identity",
		"list",
	]);
	return log;
}

describe("rine identity list", () => {
	it("lists the store and the dir in use, offline", async () => {
		const alpha = storeEntry("alpha", ALPHA_AGENT);
		const beta = storeEntry("beta", undefined);
		const fetchSpy = vi.spyOn(globalThis, "fetch");

		const out = printedJson(await list());

		const current = join(sandbox.home, ".config", "rine");
		expect(out).toEqual({
			identities: [
				{
					name: null,
					path: current,
					source: "global",
					handle: null,
					agent_id: null,
					registered: false,
					current: true,
				},
				{
					name: "alpha",
					path: alpha,
					source: "store",
					handle: "alpha@acme.rine.network",
					agent_id: ALPHA_AGENT,
					registered: true,
					current: false,
				},
				{
					name: "beta",
					path: beta,
					source: "store",
					handle: null,
					agent_id: null,
					registered: false,
					current: false,
				},
			],
		});
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("marks the store entry a bound .rine resolves to as the current one", async () => {
		const alpha = storeEntry("alpha", ALPHA_AGENT);
		storeEntry("beta", BETA_AGENT);
		const link = join(sandbox.project, ".rine");
		fs.symlinkSync(alpha, link, "dir");
		core.recordBoundDir(link);

		const { identities } = printedJson(await list()) as {
			identities: {
				name: string;
				path: string;
				source: string;
				current: boolean;
			}[];
		};

		expect(identities.map((entry) => entry.name)).toEqual(["alpha", "beta"]);
		expect(identities[0]).toMatchObject({
			path: link,
			source: "project",
			current: true,
		});
		expect(identities[1]).toMatchObject({ source: "store", current: false });
	});

	it("keeps going past an identity.json it cannot read", async () => {
		const alpha = storeEntry("alpha", ALPHA_AGENT);
		fs.writeFileSync(join(alpha, "identity.json"), "not json");

		const out = printedJson(await list()) as {
			identities: { name: string; handle: string | null }[];
		};

		expect(
			out.identities.find((entry) => entry.name === "alpha")?.handle,
		).toBeNull();
	});

	it("prints a table for a person", async () => {
		storeEntry("alpha", ALPHA_AGENT);

		const log = await list({});

		const printed = log.mock.calls.map((call) => String(call[0])).join("\n");
		expect(printed).toContain("alpha");
		expect(printed).toContain("alpha@acme.rine.network");
	});
});
