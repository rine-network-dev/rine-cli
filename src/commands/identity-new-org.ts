import {
	type CustodyDirs,
	DEFAULT_PROFILE,
	type HttpClient,
	assertOwnerDirAllowed,
	configDirAt,
	ownerStoreDir,
	resolveApiUrl,
	validateSlug,
} from "@rine-network/core";
import { buildTierClient } from "../tier-client.js";
import { registerOrg } from "./register-org.js";

export interface NewOrgOptions {
	email: string;
	orgName: string;
	slug: string;
}

/**
 * Register a new org for an identity dir. Its root goes to its own owner dir
 * under the owner store, which is refused inside a git tree, so a repository
 * never holds it. Returns the org's dirs and an admin client signing as it.
 */
export async function registerNewOrg(
	target: string,
	opts: NewOrgOptions,
	json: boolean | undefined,
): Promise<{ dirs: CustodyDirs; client: HttpClient; orgId: string }> {
	if (!validateSlug(opts.slug)) {
		throw new Error(
			"Invalid slug: must be 2-32 lowercase alphanumeric characters or hyphens, no leading/trailing hyphen",
		);
	}
	const dirs = { configDir: target, ownerDir: ownerStoreDir(opts.slug) };
	assertOwnerDirAllowed(dirs.ownerDir, configDirAt(target));
	const apiUrl = resolveApiUrl();
	const reg = await registerOrg(
		apiUrl,
		dirs,
		DEFAULT_PROFILE,
		{ email: opts.email, slug: opts.slug, name: opts.orgName },
		json,
	);
	const { client } = buildTierClient({ dirs, apiUrl });
	return { dirs, client: client.asAdmin(), orgId: reg.org_id };
}
