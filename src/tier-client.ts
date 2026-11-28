import {
	type AuthDirs,
	HttpClient,
	type ResolvedAuth,
	type TierAuth,
	createTierTokenFn,
	ownIdentityFor,
} from "@rine-network/core";

/**
 * A client that signs each request as the least principal that may make it
 * (`createTierTokenFn`), and the tier resolution behind it. `identity` is the
 * principal the dir acts as day to day: its agent, else the admin principal.
 * It reads the org root only when the dir holds no agent profile.
 */
export function buildTierClient(opts: {
	dirs: AuthDirs;
	apiUrl: string;
	profile?: string;
	defaultHeaders?: Record<string, string>;
	refreshMargin?: number;
}): { client: HttpClient; tier: TierAuth; identity: ResolvedAuth | undefined } {
	const { dirs, apiUrl, profile, defaultHeaders, refreshMargin } = opts;
	const tier = createTierTokenFn(dirs, apiUrl, profile, { refreshMargin });
	const identity = tier.agentAuth() ?? tier.adminAuth();
	const client = new HttpClient({
		tokenFn: tier.tokenFn,
		localAgent: tier.localAgent,
		canRefresh: tier.canRefresh,
		apiUrl,
		defaultHeaders,
		ownIdentity: ownIdentityFor(dirs.configDir, identity),
	});
	return { client, tier, identity };
}
