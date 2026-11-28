import * as fs from "node:fs";
import { join } from "node:path";
import { ProjectDirRefusalCode, refusalText } from "@rine-network/core";
import { seedAgentRuntime } from "@rine-network/core/testing";
import { describe, expect, it, vi } from "vitest";
import { registerIdentity } from "../src/commands/identity.js";
import {
	makeProgram,
	printedJson,
	sandbox,
	seedProjectAgent,
	useSandbox,
} from "./identity-sandbox.js";

const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

useSandbox();

const show = (globalOpts: Record<string, unknown> = {}) =>
	makeProgram(registerIdentity, globalOpts).parseAsync([
		"node",
		"rine",
		"identity",
		"show",
	]);

describe("rine identity show with a project .rine the walk skipped", () => {
	it("reports the skipped folder and the reason, and the global dir as the source", async () => {
		const planted = join(sandbox.project, ".rine");
		seedAgentRuntime(planted, AGENT_ID);
		vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const log = vi.spyOn(console, "log");

		await show({ json: true });

		expect(printedJson(log)).toMatchObject({
			source: "global",
			refused_project_dirs: [
				{
					dir: planted,
					code: ProjectDirRefusalCode.NoIdentity,
					reason: refusalText(ProjectDirRefusalCode.NoIdentity),
				},
			],
		});
	});

	it("names where the identity a copied link points at is also bound, and claims no copy", async () => {
		const original = seedProjectAgent(AGENT_ID);
		const copy = join(sandbox.root, "copy");
		fs.mkdirSync(copy);
		fs.symlinkSync(fs.realpathSync(original), join(copy, ".rine"), "dir");
		vi.spyOn(process, "cwd").mockReturnValue(copy);
		vi.stubEnv("CLAUDE_PROJECT_DIR", copy);
		vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const log = vi.spyOn(console, "log");

		await show({ json: true });
		await show();

		expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
			refused_project_dirs: [
				{
					dir: join(copy, ".rine"),
					code: ProjectDirRefusalCode.NotBound,
					reason: refusalText(ProjectDirRefusalCode.NotBound),
					also_bound_at: original,
				},
			],
		});
		const text = log.mock.calls.slice(1).flat().join("\n");
		expect(text).toContain(`also bound at ${original}`);
		expect(text).not.toContain("copied from");
	});
});
