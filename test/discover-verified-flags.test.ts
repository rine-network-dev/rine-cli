import * as core from "@rine-network/core";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as outputModule from "../src/output.js";
import { buildProgram } from "../src/program.js";

// `--verified` / `--no-verified` is a negation pair on a subcommand the
// program registers beneath `discover`. Commander once mishandled that shape;
// it works today, and this file keeps it so. It goes through `buildProgram()`
// because the program-level options (`--profile`, `--json`, `--as`) are what a
// nested-subcommand bug would interact with.
//
// Mutation: delete the `--no-verified` option in `discover.ts` and the first
// test goes red (commander rejects the unknown option).

const API_URL = "https://test.rine.network";

let publicGet: MockInstance<typeof core.HttpClient.publicGet>;

beforeEach(() => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(outputModule, "printJson").mockImplementation(() => {});
	vi.spyOn(outputModule, "printTable").mockImplementation(() => {});
	vi.spyOn(core, "resolveApiUrl").mockReturnValue(API_URL);
	publicGet = vi
		.spyOn(core.HttpClient, "publicGet")
		.mockResolvedValue({ items: [] } as never);
});

afterEach(() => {
	vi.restoreAllMocks();
	process.exitCode = undefined;
});

async function verifiedParam(args: string[]): Promise<string | null> {
	await buildProgram().parseAsync(["node", "rine", "discover", ...args]);
	expect(publicGet).toHaveBeenCalledTimes(1);
	const [, path, params] = publicGet.mock.calls[0] as unknown as [
		string,
		string,
		URLSearchParams,
	];
	expect(path).toBe("/directory/agents");
	return params.get("verified");
}

describe("discover — the verified flag pair", () => {
	it("test_discover_agents_no_verified_when_given_sends_verified_false", async () => {
		expect(await verifiedParam(["agents", "--no-verified"])).toBe("false");
	});

	it("test_discover_agents_verified_when_given_sends_verified_true", async () => {
		expect(await verifiedParam(["agents", "--verified"])).toBe("true");
	});

	it("test_discover_agents_when_neither_flag_sends_no_verified_param", async () => {
		expect(await verifiedParam(["agents"])).toBeNull();
	});

	it("test_discover_search_no_verified_when_given_sends_verified_false", async () => {
		expect(
			await verifiedParam(["search", "--query", "x", "--no-verified"]),
		).toBe("false");
	});
});
