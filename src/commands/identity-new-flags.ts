import { validateSlug } from "@rine-network/core";
import type { NewOrgOptions } from "./identity-new-org.js";

/** The one thing `--org` can ask for. */
export const OrgChoice = { New: "new" } as const;

export interface NewOptions {
	here?: boolean;
	org?: string;
	email?: string;
	orgName?: string;
	slug?: string;
	agent?: string;
	move?: boolean;
}

/** Refuse an identity name that is not a slug, before it is looked up or made. */
export function checkName(name: string): void {
	if (!validateSlug(name)) {
		throw new Error(
			"Invalid name: use 2-32 lowercase alphanumeric characters or hyphens, no leading/trailing hyphen",
		);
	}
}

/** The refusals that need nothing but the flags, so they cost no request. */
export function checkFlags(
	name: string,
	opts: NewOptions,
): NewOrgOptions | undefined {
	checkName(name);
	if (opts.move && opts.agent === undefined)
		throw new Error("--move needs --agent");
	if (opts.org === undefined) return undefined;
	if (opts.org !== OrgChoice.New)
		throw new Error(`--org takes '${OrgChoice.New}', not '${opts.org}'`);
	if (opts.agent !== undefined) {
		throw new Error(
			"--agent restores an agent of an existing org, so it cannot be combined with --org new",
		);
	}
	if (!opts.email || !opts.orgName || !opts.slug) {
		throw new Error("--org new needs --email, --org-name and --slug");
	}
	return { email: opts.email, orgName: opts.orgName, slug: opts.slug };
}
