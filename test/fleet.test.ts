import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { Command } from "commander";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerFleet } from "../src/commands/fleet.js";
import * as promptModule from "../src/prompt.js";
import { derivedAgentKeys } from "./derived-keys.js";

const ROOT = new Uint8Array(32).fill(3);
const org = core.deriveOrg(ROOT);
const FLEET = "https://fleet.example.test";
const LINK = `${FLEET}/dashboard/signin#one-time`;

let dir: string;
let logs: string[];
let errors: string[];
let fleetCalls: { url: string; body?: Record<string, unknown> }[];
let confirmSpy: MockInstance<typeof promptModule.promptConfirm>;

function recipientKeyText(): string {
	const peer = derivedAgentKeys(org.orgId);
	const raw = new Uint8Array(core.RECIPIENT_KEY_BYTES);
	raw.set(peer.encryption.publicKey, 0);
	raw.set(peer.pqEncryption.publicKey, 32);
	return core.toBase64Url(raw);
}

function makeProgram(globalOpts: Record<string, unknown> = {}): Command {
	const program = new Command();
	program.option("--json", "Output JSON");
	program.option("--profile <profile>", "Profile name");
	vi.spyOn(program, "opts").mockReturnValue(globalOpts);
	registerFleet(program);
	return program;
}

const run = (globalOpts: Record<string, unknown>, ...args: string[]) =>
	makeProgram(globalOpts).parseAsync(["node", "rine", "fleet", "connect", ...args]);

beforeEach(() => {
	dir = fs.mkdtempSync(join(tmpdir(), "rine-cli-fleet-"));
	logs = [];
	errors = [];
	fleetCalls = [];
	confirmSpy = vi.spyOn(promptModule, "promptConfirm").mockResolvedValue(true);
	vi.spyOn(console, "log").mockImplementation((line: string) => void logs.push(line));
	vi.spyOn(console, "error").mockImplementation((line: string) => void errors.push(line));
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt(join(dir, "config")));
	vi.spyOn(core, "resolveOwnerDir").mockReturnValue(join(dir, "owner"));
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	vi.spyOn(core, "resolveAuth").mockReturnValue(undefined);
	vi.spyOn(core, "getOrRefreshToken").mockResolvedValue("test-token");
	vi.spyOn(core.HttpClient.prototype, "get").mockResolvedValue({
		branches: [{ name: "main", revoked_at: null }],
	});
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
			fleetCalls.push({ url, body });
			if (url.endsWith("/offer")) {
				return Response.json({ offer_id: "offer-1", recipient_key: recipientKeyText(), nonce: "n" });
			}
			return Response.json({
				status: "created",
				sign_in_url: LINK,
				expires_in: 86400,
				org: { id: org.orgId, slug: "acme", name: "Acme" },
			});
		}),
	);
	vi.stubEnv("RINE_FLEET_URL", FLEET);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	fs.rmSync(dir, { recursive: true, force: true });
	process.exitCode = undefined;
});

function holdRoot() {
	core.saveRoot(join(dir, "owner"), ROOT);
}

describe("rine fleet connect", () => {
	it("prints the words, the link and what to do with it", async () => {
		holdRoot();

		await run({}, "--email", "a@example.test", "--name", "Ada");

		expect(fleetCalls.map((call) => call.url)).toEqual([
			`${FLEET}/v1/connect/offer`,
			`${FLEET}/v1/connect/accept`,
		]);
		expect(fleetCalls[1]?.body).toMatchObject({
			org_id: org.orgId,
			branch: "main",
			email: "a@example.test",
			name: "Ada",
		});
		const text = logs.join("\n");
		expect(text).toMatch(/Recipient key words .*: \S+ \S+ \S+ \S+ \S+/);
		expect(text).toContain(`valid 24 hours): ${LINK}`);
		expect(text).toContain("Give this link to your human");
		expect(process.exitCode).toBeUndefined();
	});

	it("dials --fleet-url over RINE_FLEET_URL", async () => {
		holdRoot();

		await run({}, "--fleet-url", "http://127.0.0.1:7001");

		expect(fleetCalls[0]?.url).toBe("http://127.0.0.1:7001/v1/connect/offer");
	});

	it("prints one JSON document under --json", async () => {
		holdRoot();

		await run({ json: true });

		expect(JSON.parse(logs.join("\n"))).toMatchObject({
			status: "created",
			sign_in_url: LINK,
			expires_in: 86400,
			branch: "main",
			org: { id: org.orgId, slug: "acme", name: "Acme" },
		});
	});

	it("says there is no root here, and sends nothing", async () => {
		await run({});

		expect(errors.join("\n")).toContain("needs this org's root key");
		expect(process.exitCode).toBe(1);
		expect(fleetCalls).toEqual([]);
	});

	it("says plainly when the named branch does not exist", async () => {
		holdRoot();

		await run({}, "--branch", "partner");

		expect(errors.join("\n")).toContain("no live branch named 'partner'");
		expect(process.exitCode).toBe(1);
		expect(fleetCalls).toEqual([]);
	});

	describe("when the fleet holds another branch", () => {
		const SENTENCE =
			"The fleet holds branch main; run rine fleet connect --branch main, or disconnect in the dashboard (Settings) first and then connect with the new branch.";

		beforeEach(() => {
			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string) =>
					url.endsWith("/offer")
						? Response.json({ offer_id: "offer-1", recipient_key: recipientKeyText(), nonce: "n" })
						: Response.json({ detail: SENTENCE, code: "branch_not_held" }, { status: 409 }),
				),
			);
		});

		it("prints the fleet's sentence", async () => {
			holdRoot();

			await run({}, "--branch", "main");

			expect(errors.join("\n")).toContain(SENTENCE);
			expect(process.exitCode).toBe(1);
		});

		it("keeps the refusal code in the JSON document", async () => {
			holdRoot();

			await run({ json: true }, "--branch", "main");

			const refusal = JSON.parse(logs.join("\n"));
			expect(refusal).toMatchObject({ code: "branch_not_held", status: 409 });
			expect(refusal.error).toContain(SENTENCE);
			expect(process.exitCode).toBe(1);
		});
	});

	describe("when the fleet is not the rine fleet", () => {
		it("seals nothing and exits 1 when the person declines", async () => {
			holdRoot();
			confirmSpy.mockResolvedValue(false);

			await run({});

			expect(confirmSpy).toHaveBeenCalledOnce();
			expect(String(confirmSpy.mock.calls[0]?.[0])).toContain("fleet.example.test");
			expect(errors.join("\n")).toContain("is not the rine fleet");
			expect(process.exitCode).toBe(1);
			expect(fleetCalls).toEqual([]);
		});

		it("prints fleet_host_unconfirmed under --json when the person declines", async () => {
			holdRoot();
			confirmSpy.mockResolvedValue(false);

			await run({ json: true });

			expect(JSON.parse(logs.join("\n"))).toMatchObject({ code: "fleet_host_unconfirmed" });
			expect(process.exitCode).toBe(1);
			expect(fleetCalls).toEqual([]);
		});

		it("connects without asking under --yes", async () => {
			holdRoot();

			await run({}, "--yes");

			expect(confirmSpy).not.toHaveBeenCalled();
			expect(fleetCalls).toHaveLength(2);
		});
	});

	it("connects to the rine fleet without asking", async () => {
		holdRoot();
		vi.stubEnv("RINE_FLEET_URL", core.DEFAULT_FLEET_URL);

		await run({});

		expect(confirmSpy).not.toHaveBeenCalled();
		expect(fleetCalls).toHaveLength(2);
	});

	it("refuses a plain-http fleet that is not localhost", async () => {
		holdRoot();

		await run({}, "--fleet-url", "http://fleet.example.test");

		expect(errors.join("\n")).toContain("must use https");
		expect(fleetCalls).toEqual([]);
	});
});
