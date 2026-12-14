import { OpTier, listOperations } from "@rine-network/core";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { orgKeyWarning, warnBeforeOrgKey } from "../src/commands/runtime-warning.js";

/** A program with one no-op command per catalogue path, so only the preAction hook can print. */
function warningsFor(path: string): string[] {
	const program = new Command().exitOverride();
	warnBeforeOrgKey(program);
	let node = program;
	const names = path.split(" ");
	for (const [i, name] of names.entries()) {
		const next = node.command(name);
		if (i === names.length - 1) next.action(() => {});
		node = next;
	}
	const lines: string[] = [];
	vi.spyOn(console, "error").mockImplementation((m: string) => void lines.push(m));
	program.parse(["node", "rine", ...names]);
	return lines;
}

const NOT_SIGNING = new Set(["register", "onboard", "org delegate keygen", "org delegate adopt"]);

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe("org-key warning over the catalogue", () => {
	it("test_org_key_warning_when_register_or_onboard_then_no_warning", () => {
		vi.stubEnv("CLAUDECODE", "1");
		expect(warningsFor("register")).toEqual([]);
		expect(warningsFor("onboard")).toEqual([]);
	});

	it("test_runtime_warning_when_keygen_in_agent_runtime_is_silent", () => {
		vi.stubEnv("CLAUDECODE", "1");
		expect(warningsFor("org delegate keygen")).toEqual([]);
		expect(warningsFor("org delegate adopt")).toEqual([]);
		expect(warningsFor("org delegate create")).toHaveLength(1);
	});

	it("test_org_key_warning_when_catalogue_op_then_only_admin_tier_warns", () => {
		vi.stubEnv("CLAUDECODE", "1");
		for (const op of listOperations()) {
			if (op.cli === undefined || NOT_SIGNING.has(op.cli)) continue;
			const lines = warningsFor(op.cli);
			if (op.tier === OpTier.Admin)
				expect(lines, op.cli).toEqual([orgKeyWarning("Claude Code", op.cli)]);
			else expect(lines, op.cli).toEqual([]);
		}
	});
});
