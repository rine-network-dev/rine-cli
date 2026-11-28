import {
	CARRIED_NOMINATION_SENTENCE,
	type JoinRequestRead,
	groupAdmissionSkipSentence,
	inviteNominates,
} from "@rine-network/core";
import { voteOutcomeSentence } from "./group-requests.js";

/**
 * What one invite call did, in its own words.
 *
 * Read off the row the server wrote and the group's policy, because the two
 * together are the answer: a `closed` group's invite mints a voucher
 * (`invited`), a `majority` or `unanimity` group's files a nomination
 * (`pending`) — or, when the nominator's own approval carried it at filing, the
 * voucher it resolved to (`invited`), or a refusal (`denied`) when a rule,
 * isolation or capacity check refused it in the same transaction — and an
 * `open` group's is a notification with no row at all, which answers `invited`
 * and carries no `id`.
 *
 * The missing `id` tells the open case apart, the only signal there is. The
 * carried-nomination sentence is said only where a nomination can carry, so a
 * closed group's ordinary voucher reads as it always has. Words are
 * `rine-core`'s, as the plural report's per-agent line is.
 */
export function singularHead(
	row: JoinRequestRead,
	policy: string | null | undefined,
): string {
	if (row.status === "pending") {
		return "Nomination filed — the group's electorate decides it";
	}
	if (row.status === "denied") {
		return `Not invited: ${voteOutcomeSentence("denied")}`;
	}
	if (!row.id) {
		return `Invited: ${groupAdmissionSkipSentence("not_applicable")}`;
	}
	return inviteNominates(policy)
		? `Invitation sent. ${CARRIED_NOMINATION_SENTENCE}`
		: "Invitation sent";
}
