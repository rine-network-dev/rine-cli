import * as fs from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { describe, expect, it, vi } from "vitest";
import { registerOrgDelegateHolder } from "../src/commands/org-delegate-holder.js";
import { makeProgram, printedJson, useSandbox } from "./identity-sandbox.js";

const ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ORG = "11111111-2222-4333-8444-555555555555";
const OTHER_ORG = "99999999-8888-4777-8666-555555555555";
const SEED_RE = /[A-Za-z0-9_-]{43}/;

useSandbox();

const program = (json = false) =>
	makeProgram((p) => registerOrgDelegateHolder(p.command("delegate"), p), json ? { json: true } : {});
const run = (p: ReturnType<typeof program>, ...argv: string[]) =>
	p.parseAsync(["node", "rine", "delegate", ...argv]);
const configDir = () => core.resolveConfigDir().path;
const pendingFile = (name: string) => join(configDir(), "delegates", "pending", `${name}.json`);
const printed = () =>
	vi.mocked(console.log).mock.calls.map((c) => String(c[0])).join("\n");

/** `head`: the org `GET /org/events/head` names; absent for a key without `events:read`. */
interface Server {
	mint: boolean;
	head?: string;
}

/**
 * The server as a delegate sees it: `/oauth/token` mints when `mint` and answers 401 otherwise;
 * `GET /org/events/head` names an org for a key with `events:read` and answers 403
 * `delegate_scope` for one without; every other route refuses a delegate with 403, as
 * `require_delegate_route` does for a route outside `DELEGATE_ROUTES`.
 * `tests/test_delegate-adopt-proof_group0.py` checks adopt's requests against the real policy.
 */
function serverAnswers({ mint, head }: Server): ReturnType<typeof vi.fn> {
	const respond = (status: number, body: unknown) =>
		new Response(JSON.stringify(body), { status });
	const fetchStub = vi.fn(async (url: string | URL | Request) => {
		const path = new URL(String(url)).pathname;
		if (path === "/oauth/token")
			return mint
				? respond(200, { access_token: "t", expires_in: 900 })
				: respond(401, { error: "invalid_client" });
		if (path === "/org/events/head")
			return head === undefined
				? respond(403, { error: "delegate_scope", detail: "This delegated key does not have the events:read scope." })
				: respond(200, { org_id: head });
		return respond(403, { error: "AuthorizationError", detail: "principal not permitted on this route" });
	});
	vi.stubGlobal("fetch", fetchStub);
	return fetchStub;
}

const pathsOf = (stub: ReturnType<typeof vi.fn>) =>
	stub.mock.calls.map((c) => new URL(String(c[0])).pathname);

describe("rine org delegate keygen", () => {
	it("test_keygen_when_name_free_writes_pending_seed_0600_and_prints_public_key_only", async () => {
		await run(program(true), "keygen", "--name", "fleet");
		const out = printedJson(vi.mocked(console.log));
		expect(out.name).toBe("fleet");
		const stored = JSON.parse(fs.readFileSync(pendingFile("fleet"), "utf-8")) as { signing_key: string };
		expect(fs.statSync(pendingFile("fleet")).mode & 0o777).toBe(0o600);
		expect(out.public_key).toMatch(SEED_RE);
		expect(JSON.stringify(out)).not.toContain(stored.signing_key);

		vi.mocked(console.log).mockClear();
		await run(program(), "keygen", "--name", "other");
		expect(printed()).not.toContain(
			(JSON.parse(fs.readFileSync(pendingFile("other"), "utf-8")) as { signing_key: string }).signing_key,
		);
		expect(printed()).toContain("--public-key");
	});

	it("test_keygen_when_profile_name_taken_refuses_and_writes_nothing", async () => {
		core.addProfileIfAbsent(configDir(), "fleet", { org_id: ORG, principal: `delegate:${ID}` });
		await run(program(), "keygen", "--name", "fleet");
		expect(process.exitCode).toBe(1);
		expect(fs.existsSync(pendingFile("fleet"))).toBe(false);
	});
});

describe("rine org delegate adopt", () => {
	const adopt = (name = "fleet") => run(program(), "adopt", "--name", name, "--id", ID, "--org", ORG);

	it("test_adopt_when_key_holds_events_read_and_org_matches_adopts_and_says_confirmed", async () => {
		await run(program(), "keygen", "--name", "fleet");
		const fetchStub = serverAnswers({ mint: true, head: ORG });
		await adopt();
		expect(process.exitCode).toBeUndefined();
		expect(pathsOf(fetchStub)).toEqual(["/oauth/token", "/org/events/head"]);
		expect(core.loadDelegateSeed(configDir(), ID)).toBeDefined();
		expect(core.getProfile(configDir(), "fleet")).toMatchObject({
			org_id: ORG,
			principal: `delegate:${ID}`,
		});
		expect(fs.existsSync(pendingFile("fleet"))).toBe(false);
		expect(printed()).toContain("confirmed by the server");
	});

	it("test_adopt_when_key_holds_events_read_and_org_differs_rolls_back_to_pending", async () => {
		await run(program(), "keygen", "--name", "fleet");
		serverAnswers({ mint: true, head: OTHER_ORG });
		await adopt();
		expect(process.exitCode).toBe(1);
		expect(core.loadDelegateSeed(configDir(), ID)).toBeUndefined();
		expect(core.getProfile(configDir(), "fleet")).toBeUndefined();
		expect(fs.existsSync(pendingFile("fleet"))).toBe(true);
		const said = vi.mocked(console.error).mock.calls.join("\n");
		expect(said).toContain(`belongs to org ${OTHER_ORG}, not ${ORG}`);
		expect(said).toContain("still pending");
		expect(printed()).not.toContain("adopted");
	});

	it("test_adopt_when_key_lacks_events_read_records_org_and_says_unverified", async () => {
		await run(program(), "keygen", "--name", "fleet");
		const fetchStub = serverAnswers({ mint: true });
		await adopt();
		expect(process.exitCode).toBeUndefined();
		expect(pathsOf(fetchStub)).toEqual(["/oauth/token", "/org/events/head"]);
		expect(core.getProfile(configDir(), "fleet")).toMatchObject({ org_id: ORG });
		expect(fs.existsSync(pendingFile("fleet"))).toBe(false);
		expect(printed()).toContain(`Org ${ORG} not verified`);
		expect(printed()).toContain("events:read");
	});

	it("test_adopt_when_key_lacks_events_read_with_json_reports_org_unverified", async () => {
		await run(program(), "keygen", "--name", "fleet");
		serverAnswers({ mint: true });
		vi.mocked(console.log).mockClear();
		await run(program(true), "adopt", "--name", "fleet", "--id", ID, "--org", ORG);
		expect(printedJson(vi.mocked(console.log))).toMatchObject({ org_id: ORG, org_verified: false });
	});

	it("test_adopt_when_org_check_fails_for_another_reason_rolls_back_to_pending", async () => {
		await run(program(), "keygen", "--name", "fleet");
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string | URL | Request) =>
				String(url).endsWith("/oauth/token")
					? new Response(JSON.stringify({ access_token: "t", expires_in: 900 }), { status: 200 })
					: new Response(JSON.stringify({ detail: "boom" }), { status: 500 }),
			),
		);
		await adopt();
		expect(process.exitCode).toBe(1);
		expect(core.getProfile(configDir(), "fleet")).toBeUndefined();
		expect(core.loadDelegateSeed(configDir(), ID)).toBeUndefined();
		expect(fs.existsSync(pendingFile("fleet"))).toBe(true);
		expect(vi.mocked(console.error).mock.calls.join("\n")).toContain("Could not check --org");
	});

	it("test_adopt_when_server_refuses_signed_request_rolls_back_to_pending", async () => {
		await run(program(), "keygen", "--name", "fleet");
		const fetchStub = serverAnswers({ mint: false });
		await adopt();
		expect(process.exitCode).toBe(1);
		expect(pathsOf(fetchStub)).toEqual(["/oauth/token"]);
		expect(core.loadDelegateSeed(configDir(), ID)).toBeUndefined();
		expect(core.getProfile(configDir(), "fleet")).toBeUndefined();
		expect(fs.existsSync(pendingFile("fleet"))).toBe(true);
		expect(vi.mocked(console.error).mock.calls.join("\n")).toContain("does not match");
	});

	it("test_adopt_when_no_pending_key_refuses_naming_keygen", async () => {
		await adopt();
		expect(process.exitCode).toBe(1);
		expect(vi.mocked(console.error).mock.calls.join("\n")).toContain("org delegate keygen");
		expect(core.getProfile(configDir(), "fleet")).toBeUndefined();
	});

	it("test_adopt_when_id_already_held_refuses_and_keeps_the_existing_seed", async () => {
		await run(program(), "keygen", "--name", "fleet");
		core.saveDelegateSeed(configDir(), ID, new Uint8Array(32).fill(7));
		const before = core.loadDelegateSeed(configDir(), ID);
		serverAnswers({ mint: false });
		await adopt();
		expect(process.exitCode).toBe(1);
		expect(core.loadDelegateSeed(configDir(), ID)).toEqual(before);
		expect(fs.existsSync(pendingFile("fleet"))).toBe(true);
	});

	it("test_adopt_when_server_unreachable_rolls_back_without_claiming_a_refusal", async () => {
		await run(program(), "keygen", "--name", "fleet");
		vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
		await adopt();
		expect(process.exitCode).toBe(1);
		expect(core.loadDelegateSeed(configDir(), ID)).toBeUndefined();
		expect(fs.existsSync(pendingFile("fleet"))).toBe(true);
		const said = vi.mocked(console.error).mock.calls.join("\n");
		expect(said).toContain("Could not prove this key");
		expect(said).not.toContain("refused");
	});
});
