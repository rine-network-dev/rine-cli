import { realpathSync } from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { seedOrgIdentity } from "@rine-network/core/testing";
import { CommanderError } from "commander";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { withClient } from "../src/action.js";
import { dirFacts } from "../src/commands/whoami-fields.js";
import { authDirsOf, resolveDirs } from "../src/dirs.js";
import { buildProgram } from "../src/program.js";
import {
	makeProgram,
	sandbox,
	seedProjectAgent,
	useSandbox,
} from "./identity-sandbox.js";

const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

useSandbox();

let requests: string[];
let errors: () => string;

beforeEach(() => {
	vi.stubEnv("RINE_TOKEN", undefined);
	vi.stubEnv("RINE_AGENT_ONLY", undefined);
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	requests = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			requests.push(url);
			return new Response("{}", {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}),
	);
	const written = vi.spyOn(console, "error");
	errors = () => written.mock.calls.map((call) => String(call[0])).join("\n");
});

/** A fresh program whose exit becomes a throw, so a refusal can be read instead of ending the test. */
async function run(...argv: string[]): Promise<CommanderError | undefined> {
	const program = buildProgram().exitOverride();
	const stderr: string[] = [];
	program.configureOutput({ writeErr: (text) => stderr.push(text) });
	try {
		await program.parseAsync(["node", "rine", ...argv]);
	} catch (err) {
		if (err instanceof CommanderError) {
			console.error(...stderr);
			return err;
		}
		throw err;
	}
	return undefined;
}

function seedAgentAndOwner(): void {
	seedProjectAgent(AGENT_ID);
	const ownerDir = join(sandbox.root, "owner");
	seedOrgIdentity(ownerDir);
	vi.stubEnv("RINE_OWNER_DIR", ownerDir);
}

describe("RINE_AGENT_ONLY=1 in the CLI", () => {
	it("test_resolveDirs_when_agent_only_then_the_owner_dir_is_absent", () => {
		seedAgentAndOwner();
		vi.stubEnv("RINE_AGENT_ONLY", "1");

		const dirs = resolveDirs();

		expect(dirs.agentOnly).toBe(true);
		expect(dirs.ownerDir).toBeUndefined();
	});

	it("test_resolveDirs_when_unset_then_the_owner_dir_is_resolved", () => {
		seedAgentAndOwner();

		const dirs = resolveDirs();

		expect(dirs.agentOnly).not.toBe(true);
		expect(dirs.ownerDir).toBe(join(sandbox.root, "owner"));
	});

	it("test_dirFacts_when_agent_only_then_no_admin_principal_is_reported_though_the_root_exists", () => {
		seedAgentAndOwner();
		const dir = core.resolveConfigDir();
		const dirs = authDirsOf(dir);
		vi.stubEnv("RINE_AGENT_ONLY", "1");

		expect(dirFacts(dirs, dir, undefined).tiers.admin).not.toBeNull();
		const agentOnly = authDirsOf(dir);
		expect(dirFacts(agentOnly, dir, undefined).tiers.admin).toBeNull();
		expect(dirFacts(agentOnly, dir, undefined).tiers.agent).not.toBeNull();
	});

	it("test_command_when_admin_tier_then_refused_before_it_runs", async () => {
		seedAgentAndOwner();
		vi.stubEnv("RINE_AGENT_ONLY", "1");

		const refusal = await run(
			"org",
			"branch",
			"create",
			"ops",
			"--to",
			"not-a-key",
		);

		expect(refusal?.exitCode).toBe(1);
		expect(errors()).toContain("RINE_AGENT_ONLY");
		expect(errors()).toContain("rine org branch create");
		expect(requests).toEqual([]);
	});

	it("test_org_key_warning_when_agent_only_refuses_then_no_warning", async () => {
		seedAgentAndOwner();
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		vi.stubEnv("CLAUDECODE", "1");

		const refusal = await run("org", "rules", "set", "funnel", "enforce");

		expect(refusal?.exitCode).toBe(1);
		expect(errors()).toContain("RINE_AGENT_ONLY");
		expect(errors()).not.toContain("signs with your org key");
	});

	it("test_command_when_agent_tier_then_it_runs", async () => {
		seedAgentAndOwner();
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const log = vi.spyOn(console, "log");

		const refusal = await run("--json", "catalog");

		expect(refusal).toBeUndefined();
		expect(
			JSON.parse(String(log.mock.calls[0]?.[0])).operations.length,
		).toBeGreaterThan(0);
	});

	it("test_keys_rotate_when_agent_only_then_it_runs_and_rotates_from_the_config_dir_alone", async () => {
		seedAgentAndOwner();
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const rotate = vi
			.spyOn(core, "rotateAgentWithSeats")
			.mockRejectedValue(new Error("rotation reached"));

		const refusal = await run("keys", "rotate", "--agent", AGENT_ID);

		expect(refusal).toBeUndefined();
		expect(errors()).not.toContain("needs the org");
		expect(rotate).toHaveBeenCalledWith(
			expect.any(core.HttpClient),
			// The accepted link's store entry: files are read there, never through the link again.
			{ configDir: realpathSync(join(sandbox.project, ".rine")), agentOnly: true },
			AGENT_ID,
		);
	});

	it("test_command_when_unset_then_an_admin_command_is_not_refused", async () => {
		seedAgentAndOwner();

		await run("org", "branch", "create", "ops", "--to", "not-a-key");

		expect(errors()).not.toContain("RINE_AGENT_ONLY");
	});

	it("test_command_when_value_is_unknown_then_refused_naming_the_accepted_values", async () => {
		vi.stubEnv("RINE_AGENT_ONLY", "maybe");

		const refusal = await run("--json", "catalog");

		expect(refusal?.exitCode).toBe(1);
		expect(errors()).toContain('RINE_AGENT_ONLY="maybe"');
	});

	it("test_agent_command_when_it_reaches_an_admin_route_then_it_fails_without_minting_an_org_token", async () => {
		seedAgentAndOwner();
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const program = makeProgram(() => {});

		await withClient(program, async ({ client }) => {
			await client.get("/org");
		})();

		expect(errors()).toContain("RINE_AGENT_ONLY");
		expect(process.exitCode).toBe(1);
		expect(requests.some((url) => url.endsWith("/oauth/token"))).toBe(false);
		expect(requests.some((url) => url.endsWith("/org"))).toBe(false);
	});

	it("test_agent_command_when_agent_only_then_it_signs_as_the_agent", async () => {
		seedAgentAndOwner();
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const program = makeProgram(() => {});

		await withClient(program, async ({ client }) => {
			await client.get("/whoami");
		})();

		expect(requests).toEqual(["https://test.rine.network/whoami"]);
	});
});
