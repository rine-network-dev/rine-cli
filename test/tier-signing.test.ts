import { join } from "node:path";
import * as core from "@rine-network/core";
import { seedOrgIdentity } from "@rine-network/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { withClient } from "../src/action.js";
import {
	makeProgram,
	sandbox,
	seedProjectAgent,
	useSandbox,
} from "./identity-sandbox.js";

const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

useSandbox();

let requests: { url: string; authorization: string | null }[];

beforeEach(() => {
	vi.stubEnv("RINE_TOKEN", undefined);
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	requests = [];
	// The agent's token is cached by the seed and the org's is not, so a request
	// that signed as the org would have to mint one through /oauth/token.
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const headers = new Headers(init?.headers);
			requests.push({ url, authorization: headers.get("authorization") });
			return new Response("{}", {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}),
	);
});

describe("withClient signs per tier", () => {
	it("signs an agent-tier command as the agent while the org root is present", async () => {
		seedProjectAgent(AGENT_ID);
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		vi.stubEnv("RINE_OWNER_DIR", ownerDir);
		const program = makeProgram(() => {});

		await withClient(program, async ({ client }) => {
			await client.get("/whoami");
		})();

		const whoami = requests.filter((r) => r.url.endsWith("/whoami"));
		expect(whoami).toEqual([
			{
				url: "https://test.rine.network/whoami",
				authorization: "Bearer test-token",
			},
		]);
		expect(requests.some((r) => r.url.endsWith("/oauth/token"))).toBe(false);
	});

	it("mints the org's token for an admin-tier command", async () => {
		seedProjectAgent(AGENT_ID);
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		vi.stubEnv("RINE_OWNER_DIR", ownerDir);
		const program = makeProgram(() => {});

		await withClient(program, async ({ client }) => {
			await client.get("/org");
		})();

		expect(requests.some((r) => r.url.endsWith("/oauth/token"))).toBe(true);
	});
});
