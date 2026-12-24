// `rine wallet policy set` signs the policy when this machine holds the root of
// the agent's own org, and otherwise writes it unsigned and says so. Real temp
// dirs and the real rine-core signing; only the auth boundary is mocked. The
// agent and its published key chain come from rine-core's spend-policy vectors,
// so a signed result is checked the way a payer checks it.

import * as fs from "node:fs";
import * as core from "@rine-network/core";
import {
	type CustodyFixture,
	makeCustodyFixture,
	seedAgentRuntime,
} from "@rine-network/core/testing";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { orgKeyWarning, warnBeforeOrgKey } from "../src/commands/runtime-warning.js";
import { FORCE_HINT, UNSIGNED_NOTE } from "../src/commands/wallet-policy-set.js";
import { registerWallet } from "../src/commands/wallet.js";

const VECTORS = JSON.parse(
	fs.readFileSync(
		new URL(
			"../../rine-core/test/fixtures/spend-policy-vectors.json",
			import.meta.url,
		),
		"utf-8",
	),
) as { agent_id: string; published_keys: unknown };
const AGENT_ID = VECTORS.agent_id;
const OTHER_ORG = "00000000-0000-4000-8000-000000000000";

let fx: CustodyFixture;
let stderr: string[];
let stdout: string[];

beforeEach(() => {
	fx = makeCustodyFixture();
	stderr = [];
	stdout = [];
	vi.spyOn(console, "log").mockImplementation((l) => stdout.push(String(l)));
	vi.spyOn(console, "error").mockImplementation((l) => stderr.push(String(l)));
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt(fx.dirs.configDir));
	vi.spyOn(core, "resolveOwnerDir").mockReturnValue(fx.dirs.ownerDir);
	vi.stubEnv(core.OWNER_DIR_ENV, fx.dirs.ownerDir);
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	vi.spyOn(core, "resolveAuth").mockReturnValue(undefined);
	vi.spyOn(core, "getOrRefreshToken").mockResolvedValue("test-token");
	vi.spyOn(core, "resolveAgent").mockResolvedValue({ agentId: AGENT_ID });
	vi.spyOn(core, "actingRoster").mockResolvedValue([
		{ id: AGENT_ID, name: "bot" },
	] as never);
	seedAgentRuntime(fx.dirs.configDir, AGENT_ID, { cacheToken: false });
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	process.exitCode = undefined;
	fx.cleanup();
});

async function setPolicy(...extra: string[]): Promise<void> {
	const program = new Command();
	program.option("--json", "Output JSON");
	program.option("--profile <profile>", "Profile name");
	program.option("--as <handle>", "Act as agent");
	vi.spyOn(program, "opts").mockReturnValue({ json: true });
	warnBeforeOrgKey(program);
	registerWallet(program);
	await program.parseAsync([
		"node",
		"rine",
		"wallet",
		"policy",
		"set",
		"--agent",
		AGENT_ID,
		"--per-tx-cap",
		"5.00",
		"--daily-cap",
		"50.00",
		"--allowed-assets",
		"EURC",
		"--allowed-networks",
		"eip155:8453",
		...extra,
	]);
}

function stored(): core.PaymentPolicy | null {
	return core.loadPolicy(fx.dirs.configDir, AGENT_ID);
}

describe("rine wallet policy set", () => {
	it("test_wallet_policy_set_when_in_a_runtime_then_warns_and_still_runs", async () => {
		vi.stubEnv("CLAUDECODE", "1");
		await setPolicy();
		expect(stderr[0]).toBe(orgKeyWarning("Claude Code", "wallet policy set"));
		expect(stored()).toMatchObject({ perTxCap: "5.00" });
	});

	it("test_org_key_warning_when_json_then_stdout_is_pure_json", async () => {
		vi.stubEnv("CLAUDECODE", "1");
		await setPolicy();
		expect(stderr).toContain(orgKeyWarning("Claude Code", "wallet policy set"));
		expect(JSON.parse(stdout.join("\n"))).toEqual({ ok: true, signed: true });
	});

	it("signs the policy when the org root of the agent's org is here", async () => {
		await setPolicy("--no-auto-pay", "--allow-repay");
		expect(JSON.parse(stdout.join("\n"))).toEqual({ ok: true, signed: true });
		expect(stderr).not.toContain(UNSIGNED_NOTE);
		const read = await core.loadPolicyWithTrust(
			fx.dirs.configDir,
			AGENT_ID,
			{ get: async () => structuredClone(VECTORS.published_keys) },
			core.SpendPolicyMode.SignedOnly,
		);
		expect(read.trust).toBe(core.PolicyTrust.Signed);
		expect(read.policy).toMatchObject({ autoPay: false, allowRepay: true });
	});

	it("test_wallet_policy_set_when_signed_raises_floor_to_iat", async () => {
		const before = Math.floor(Date.now() / 1000);
		await setPolicy();
		const floor = core.readPolicyFloor(fx.dirs.ownerDir, AGENT_ID);
		expect(floor).toBeGreaterThanOrEqual(before);
		const stored = core.readStoredPolicy(fx.dirs.configDir, AGENT_ID);
		expect(stored.kind === core.StoredPolicyKind.Signed && stored.iat).toBe(floor);
	});

	it("test_wallet_policy_set_when_floor_ahead_of_clock_signs_at_floor", async () => {
		const ahead = Math.floor(Date.now() / 1000) + 100_000;
		core.raisePolicyFloor(fx.dirs.ownerDir, AGENT_ID, ahead);
		await setPolicy();
		expect(core.readPolicyFloor(fx.dirs.ownerDir, AGENT_ID)).toBe(ahead);
		const read = await core.loadPolicyWithTrust(
			fx.dirs.configDir,
			AGENT_ID,
			{ get: async () => structuredClone(VECTORS.published_keys) },
			core.SpendPolicyMode.SignedOnly,
		);
		expect(read.trust).toBe(core.PolicyTrust.Signed);
	});

	it("saves unsigned with a note when no org root is here", async () => {
		fs.rmSync(fx.dirs.ownerDir, { recursive: true, force: true });
		await setPolicy();
		expect(JSON.parse(stdout.join("\n"))).toEqual({ ok: true, signed: false });
		expect(stderr).toContain(UNSIGNED_NOTE);
		expect(stored()).toMatchObject({ perTxCap: "5.00", autoPay: true });
	});

	it("saves unsigned when the root here belongs to another org", async () => {
		core.saveProfiles(fx.dirs.configDir, {
			default: {
				org_id: OTHER_ORG,
				principal: `agent:${AGENT_ID}`,
				agent_id: AGENT_ID,
			},
		});
		await setPolicy();
		expect(JSON.parse(stdout.join("\n"))).toEqual({ ok: true, signed: false });
		expect(stderr).toContain(UNSIGNED_NOTE);
	});

	describe("over a signed policy", () => {
		const kindOnDisk = () => core.readStoredPolicy(fx.dirs.configDir, AGENT_ID).kind;

		beforeEach(async () => {
			await setPolicy();
			stdout.length = 0;
			stderr.length = 0;
			expect(kindOnDisk()).toBe(core.StoredPolicyKind.Signed);
		});

		it("re-signs it when the org root is here", async () => {
			await setPolicy("--daily-cap", "60.00");
			expect(process.exitCode).toBeUndefined();
			expect(JSON.parse(stdout.join("\n"))).toEqual({ ok: true, signed: true });
			expect(kindOnDisk()).toBe(core.StoredPolicyKind.Signed);
		});

		it("refuses to replace it unsigned without the org root, naming --force", async () => {
			fs.rmSync(fx.dirs.ownerDir, { recursive: true, force: true });
			await setPolicy("--per-tx-cap", "9.00");
			expect(process.exitCode).toBe(1);
			expect(stderr.join("\n")).toContain("The spend policy is signed by the org");
			expect(stderr.join("\n")).toContain(FORCE_HINT);
			expect(stdout).toEqual([]);
			expect(kindOnDisk()).toBe(core.StoredPolicyKind.Signed);
		});

		it("replaces it unsigned with --force, saying so", async () => {
			fs.rmSync(fx.dirs.ownerDir, { recursive: true, force: true });
			await setPolicy("--per-tx-cap", "9.00", "--force");
			expect(process.exitCode).toBeUndefined();
			expect(JSON.parse(stdout.join("\n"))).toEqual({ ok: true, signed: false });
			expect(stderr).toContain(UNSIGNED_NOTE);
			expect(kindOnDisk()).toBe(core.StoredPolicyKind.Unsigned);
			expect(stored()).toMatchObject({ perTxCap: "9.00" });
		});
	});

	it("does not offer --force for a policy that fails validation", async () => {
		fs.rmSync(fx.dirs.ownerDir, { recursive: true, force: true });
		await setPolicy("--per-tx-cap", "five");
		expect(process.exitCode).toBe(1);
		expect(stderr.join("\n")).not.toContain(FORCE_HINT);
	});
});
