import { listOperations, operationByCli } from "@rine-network/core";
import type { Command } from "commander";
import { describe, expect, it, vi } from "vitest";
import { buildProgram } from "../src/program.js";
import { useSandbox } from "./identity-sandbox.js";

/** commander keeps whether a command has an action in a private field; there is no public query. */
const hasAction = (command: Command): boolean =>
	(command as unknown as { _actionHandler: unknown })._actionHandler != null;

/** Every command path that runs something: a command without subcommands, or one with its own action. */
function runnablePaths(
	parent: Command,
	prefix: readonly string[] = [],
): string[] {
	return parent.commands
		.filter((command) => command.name() !== "help")
		.flatMap((command) => {
			const path = [...prefix, command.name()];
			const subcommands = command.commands.filter(
				(sub) => sub.name() !== "help",
			);
			const below = subcommands.length > 0 ? runnablePaths(command, path) : [];
			return subcommands.length === 0 || hasAction(command)
				? [path.join(" "), ...below]
				: below;
		});
}

describe("CLI commands against the operation catalog", () => {
	const program = buildProgram();

	it("maps every runnable command to exactly one operation", () => {
		const unknown = runnablePaths(program).filter(
			(path) => operationByCli(path) === undefined,
		);
		expect(unknown).toEqual([]);
	});

	it("gives every operation's command path a command in the program", () => {
		const paths = new Set(runnablePaths(program));
		const missing = listOperations().flatMap((op) =>
			[
				...(op.cli === undefined ? [] : [op.cli]),
				...(op.cliAliases ?? []),
			].filter((path) => !paths.has(path)),
		);
		expect(missing).toEqual([]);
	});
});

describe("rine --json catalog", () => {
	useSandbox();

	async function catalog() {
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const log = vi.spyOn(console, "log");
		await buildProgram().parseAsync(["node", "rine", "--json", "catalog"]);
		expect(fetchSpy).not.toHaveBeenCalled();
		return JSON.parse(String(log.mock.calls[0]?.[0])) as {
			operations: {
				id: string;
				tier: string;
				risk: string;
				cli: string | null;
				mcp: string | null;
			}[];
		};
	}

	it("is hidden from help", () => {
		const command = buildProgram().commands.find((c) => c.name() === "catalog");
		expect(command).toBeDefined();
		expect(buildProgram().helpInformation()).not.toContain("catalog");
	});

	it("prints every operation offline, with no identity", async () => {
		const { operations } = await catalog();
		expect(operations).toHaveLength(listOperations().length);
		const send = operations.find((op) => op.id === "MessageSend");
		expect(send).toMatchObject({
			tier: "agent",
			risk: "self-write",
			cli: "send",
			mcp: "rine_send",
		});
	});

	it("lists itself as an Agent, Read operation", async () => {
		const { operations } = await catalog();
		expect(operations.find((op) => op.cli === "catalog")).toMatchObject({
			id: "CatalogList",
			tier: "agent",
			risk: "read",
		});
	});
});
