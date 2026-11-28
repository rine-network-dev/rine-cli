// The registration every command that creates an org runs: the terms notice, the
// proof-of-work progress line, the registration itself, and the one place the
// recovery words reach a screen.

import {
	type CustodyDirs,
	type RegistrationResult,
	performRegistration,
} from "@rine-network/core";
import { announcePhrase } from "../phrase-display.js";

const TERMS_NOTICE =
	"By registering, you accept the rine terms of service and privacy policy:\n" +
	"  https://rine.network/terms.html\n" +
	"  https://rine.network/privacy.html\n";

/** Register a new org under `dirs`; the notice goes to stderr, progress to stderr under `--json`. */
export async function registerOrg(
	apiUrl: string,
	dirs: CustodyDirs,
	profile: string,
	params: { email: string; slug: string; name: string },
	json: boolean | undefined,
): Promise<RegistrationResult> {
	process.stderr.write(TERMS_NOTICE);
	const progress = json ? process.stderr : process.stdout;
	const reg = await performRegistration(apiUrl, dirs, profile, params, (pct) =>
		progress.write(`\rSolving PoW challenge: ${pct}%`),
	);
	progress.write("\rSolving PoW challenge: 100%\n");
	announcePhrase({
		ownerDir: dirs.ownerDir,
		phrasePath: reg.phrase_path,
		json,
	});
	return reg;
}
