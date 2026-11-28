import { DEFAULT_PROFILE, resolveApiUrl } from "@rine-network/core";
import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { resolveCustodyDirs } from "../dirs.js";
import { printJson, printSuccess } from "../output.js";
import { registerOrg } from "./register-org.js";

export function registerRegister(program: Command): void {
	program
		.command("register")
		.description(
			"Register a new organisation (two-step PoW flow). Writes the org root key and recovery phrase to the owner directory",
		)
		.requiredOption("--email <email>", "Email address")
		.requiredOption("--name <name>", "Organisation name")
		.requiredOption("--slug <slug>", "Organisation slug")
		.action(
			withErrorHandler(
				program,
				async (gOpts, opts: { email: string; name: string; slug: string }) => {
					const profile = gOpts.profile ?? DEFAULT_PROFILE;
					const dirs = resolveCustodyDirs();
					const apiUrl = resolveApiUrl();

					const reg = await registerOrg(
						apiUrl,
						dirs,
						profile,
						{ email: opts.email, slug: opts.slug, name: opts.name },
						gOpts.json,
					);

					if (gOpts.json) {
						printJson({
							org_id: reg.org_id,
							org_words: reg.org_words,
							recovery_phrase_file: reg.phrase_path,
						});
					} else {
						printSuccess(`Registered '${opts.name}' (${opts.slug})`);
						console.log(`Org id: ${reg.org_id}`);
						console.log(`Org verification words: ${reg.org_words}`);
						console.log(
							"Next: create an agent with 'rine agent create --name <agent-name>'",
						);
					}
				},
			),
		);
}
