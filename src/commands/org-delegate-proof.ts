// What `rine org delegate adopt` asks the server before it keeps a key: two requests at most.
import { randomBytes } from "node:crypto";
import {
	GovernanceRefusal,
	HttpClient,
	RineApiError,
	fetchOrgEventHead,
	formatError,
	getOrRefreshToken,
	resolveApiUrl,
	resolveAuth,
	resolveConfigDir,
} from "@rine-network/core";
import { authDirsOf } from "../dirs.js";

/** Whether the server confirmed the org the holder typed. */
export const OrgCheck = { Verified: "verified", Unverified: "unverified" } as const;
export type OrgCheck = (typeof OrgCheck)[keyof typeof OrgCheck];

/**
 * Spends the binding once: a token exchange signed by the adopted key, which the server
 * verifies against the public key registered for `delegate:<id>`. Returns that token.
 */
async function proveBinding(name: string): Promise<string> {
	const dir = resolveConfigDir();
	const auth = resolveAuth(authDirsOf(dir), name);
	try {
		return await getOrRefreshToken(auth?.cacheDir ?? dir.path, resolveApiUrl(), auth?.signer, {
			force: true,
		});
	} catch (err) {
		throw new Error(
			err instanceof RineApiError && err.status === 401
				? `The server refused this key (${formatError(err)}): the id or public key does not match what the owner registered.`
				: `Could not prove this key (${formatError(err)}).`,
		);
	}
}

/**
 * Compares `orgId` with the org the server names in the signed chain head. Only a key holding
 * `events:read` may read the head; the server refuses any other with `delegate_scope`, and then
 * no route open to the key names its org, so the org stays unverified.
 */
async function checkOrg(token: string, orgId: string): Promise<OrgCheck> {
	const client = new HttpClient({
		apiUrl: resolveApiUrl(),
		tokenFn: async () => token,
		canRefresh: false,
	});
	let head: Awaited<ReturnType<typeof fetchOrgEventHead>>;
	try {
		head = await fetchOrgEventHead(client, randomBytes(32).toString("base64url"));
	} catch (err) {
		if (
			err instanceof RineApiError &&
			err.status === 403 &&
			err.code === GovernanceRefusal.DelegateScope
		)
			return OrgCheck.Unverified;
		throw new Error(`Could not check --org (${formatError(err)}).`);
	}
	if (head.org_id.toLowerCase() !== orgId.toLowerCase())
		throw new Error(
			`The server says this key belongs to org ${head.org_id}, not ${orgId}. Check --org.`,
		);
	return OrgCheck.Verified;
}

/** Proves the key's id binding, then the org when the key's scopes allow it; throws a refusal's text. */
export async function proveAdoption(name: string, orgId: string): Promise<OrgCheck> {
	return checkOrg(await proveBinding(name), orgId);
}
