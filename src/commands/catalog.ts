import { listOperations } from "@rine-network/core";
import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { printJson, printTable } from "../output.js";

/**
 * The operation catalog as a plugin or script reads it: which tier each command signs as and
 * what it risks. Hidden, and offline: it needs no identity and makes no request.
 */
export function registerCatalog(program: Command): void {
	program
		.command("catalog", { hidden: true })
		.description("List every operation with its tier and risk")
		.action(
			withErrorHandler(program, (gOpts) => {
				const operations = listOperations().map((op) => ({
					id: op.id,
					tier: op.tier,
					risk: op.risk,
					cli: op.cli ?? null,
					cli_aliases: op.cliAliases ?? [],
					mcp: op.mcp ?? null,
				}));
				if (gOpts.json) {
					printJson({ operations });
					return;
				}
				printTable(
					operations.map((op) => ({
						Id: op.id,
						Tier: op.tier,
						Risk: op.risk,
						Command: op.cli ?? "-",
						Tool: op.mcp ?? "-",
					})),
				);
			}),
		);
}
