// entrypoint-smoke: bin:@rine-network/cli:rine
//
// The shipped `rine` binary, run as a process the way an operator runs it: `--help`, then the
// default lane of a real command against a local server. It drives bin/rine.js over the built
// dist (ci.sh builds before it runs vitest), so a broken bin shim, an import that only fails
// outside vitest or an unhandled rejection shows as a non-zero exit.
// scripts/check-entrypoint-smoke.py requires this declaration for every bin.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FIXTURE_ORG_ID, seedAgentRuntime } from "@rine-network/core/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const AGENT = {
	id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
	name: "bot",
	handle: "bot@acme.rine.network",
	human_oversight: true,
};
const run = promisify(execFile);
const BIN = fileURLToPath(new URL("../bin/rine.js", import.meta.url));

let server: Server;
let configDir: string;
let apiUrl: string;

beforeAll(async () => {
	configDir = mkdtempSync(join(tmpdir(), "rine-entrypoint-"));
	seedAgentRuntime(configDir, AGENT.id);
	server = createServer((req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.url === "/whoami") {
			res.end(
				JSON.stringify({
					org: {
						id: FIXTURE_ORG_ID,
						name: "Acme",
						slug: "acme",
						trust_tier: 1,
					},
					principal: {},
					agents: [AGENT],
				}),
			);
			return;
		}
		if (req.url?.startsWith("/agents")) {
			res.end(JSON.stringify({ items: [AGENT], total: 1 }));
			return;
		}
		res.statusCode = 404;
		res.end("{}");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
	await new Promise((done) => server.close(done));
	rmSync(configDir, { recursive: true, force: true });
});

function rine(...args: string[]) {
	return run(process.execPath, [BIN, ...args], {
		env: {
			...process.env,
			RINE_API_URL: apiUrl,
			RINE_TOKEN: "test-token",
			RINE_CONFIG_DIR: configDir,
		},
	});
}

describe("rine binary", () => {
	it("--help prints the usage and exits 0", async () => {
		const { stdout, stderr } = await rine("--help");
		expect(stdout).toContain("Usage: rine");
		expect(stderr).not.toMatch(/Error|Traceback/);
	});

	it("whoami with no flags reaches the server and exits 0", async () => {
		const { stdout, stderr } = await rine("whoami");
		expect(stdout).toContain("Acme");
		expect(stderr).not.toMatch(/Error|Traceback/);
	});
});
