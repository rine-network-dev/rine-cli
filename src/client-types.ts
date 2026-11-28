import type { AuthDirs, ConfigDir, HttpClient } from "@rine-network/core";

/** A client plus the identity it acts as and a way to mint its bearer token. */
export type CreatedClient = {
	client: HttpClient;
	profileName: string;
	dir: ConfigDir;
	dirs: AuthDirs;
	/** The agent-tier bearer token for `actor` (`RINE_TOKEN` wins), refreshed on demand: the stream and the relay present it as is. */
	tokenFor: (actor: string) => (opts?: { force?: boolean }) => Promise<string>;
};

export type ClientOptions = {
	apiUrl: string;
	/** The dir the command already resolved; resolved here when absent. */
	dir?: ConfigDir;
	profile?: string;
	defaultHeaders?: Record<string, string>;
	refreshMargin?: number;
};
