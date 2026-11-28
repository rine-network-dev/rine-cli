import { join } from "node:path";
import * as core from "@rine-network/core";
import { AGENT_ONLY_LIST_NOTICE } from "@rine-network/core";
import { seedOrgIdentity } from "@rine-network/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildProgram } from "../src/program.js";
import { sandbox, seedProjectAgent, useSandbox } from "./identity-sandbox.js";

const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

useSandbox();

/** How many `GET /agents` were made, and the principals a token was minted for. */
let lists: number;
let mints: string[];

beforeEach(() => {
	vi.stubEnv("RINE_TOKEN", undefined);
	vi.stubEnv("RINE_AGENT_ONLY", undefined);
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	lists = 0;
	mints = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init: RequestInit) => {
			if (url.endsWith("/oauth/token")) {
				const jws = new URLSearchParams(init.body as string).get(
					"client_assertion",
				) as string;
				const sub = JSON.parse(
					Buffer.from(jws.split(".")[1] as string, "base64url").toString(),
				).sub;
				mints.push(sub);
				return Response.json({ access_token: `tok:${sub}`, expires_in: 900 });
			}
			lists += 1;
			return Response.json({ items: [] });
		}),
	);
	seedProjectAgent(AGENT_ID);
	const ownerDir = join(sandbox.root, "owner");
	seedOrgIdentity(ownerDir);
	vi.stubEnv("RINE_OWNER_DIR", ownerDir);
});

describe("rine agent list", () => {
	it("test_agent_list_when_the_org_root_is_held_then_it_lists_as_the_org", async () => {
		await buildProgram().parseAsync(["node", "rine", "agent", "list"]);

		expect(lists).toBe(1);
		expect(mints).toEqual([expect.stringMatching(/^org:/)]);
	});

	it("test_agent_list_when_agent_only_then_it_never_signs_as_the_org_and_says_so", async () => {
		vi.stubEnv("RINE_AGENT_ONLY", "1");
		const written = vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await buildProgram().parseAsync(["node", "rine", "agent", "list"]);

		expect(lists).toBe(1);
		expect(mints.filter((sub) => sub.startsWith("org:"))).toEqual([]);
		expect(written).toHaveBeenCalledWith(`${AGENT_ONLY_LIST_NOTICE}\n`);
	});
});
