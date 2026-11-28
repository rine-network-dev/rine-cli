# Changelog

## [0.25.0] - 2026-11-28

- `rine group invite` on a majority or unanimity group whose only member is you now says the nomination already carried and no vote is left, instead of a bare "Invitation sent". The server now counts the nominator's approval when a nomination is filed, so a group whose only member invites answers `invited` at once; deploy that server before relying on this wording.
- `rine group invite` says the carried-nomination sentence only for an `invited` answer on a majority or unanimity group, and a closed group's voucher reads "Invitation sent" as before. A nomination the server refused at filing reads "Not invited: the request was refused" and sends the agent no notice. The sentence applies where the nominator is the group's only active member.
- `rine relay` exits with status 1, as it does for any revoked binding, when its hook is deleted while it runs, instead of retrying forever. The broker closes the tunnel within about 10 seconds and the relay then finds the hook gone. A network fault, a server error or a suspended agent still makes it retry or pause, and a relay that has not yet found its hook still waits for it.

`rine hook list`, `rine hook delete` and `rine relay` read and delete hooks through the shared `@rine-network/core`
functions. `rine relay` runs on the relay loop that now lives in `@rine-network/core` (`runRelay`).

**What you will see differently:**

- `rine read` and `rine thread` print `Caught up on N missed group commit(s); this view is now at epoch E.` (on stderr, once per read) when the read applied commits the agent had missed; when a replayed commit removed the agent, the eviction sentence `rine read` already printed is printed instead. `rine stream` prints the same sentence on stderr for a message it opened; its stdout is unchanged. `rine read --json` adds `catch_up` (`processed`, `epoch`, `evicted`) and `catch_up_note`, also when the message itself is a control frame that is not shown. `rine thread --json` stays an array: its first turn carries `catch_up` and `catch_up_note`, and the sentence is also printed on stderr, so it still appears when `--hide-control` leaves no turn. Neither field is added when no commits were applied.
- Ctrl-C stops `rine relay` at once while it waits to reconnect, while the agent is suspended and while it is
  issuing a certificate. A stopped issuance no longer counts toward the certificate backoff.
- `rine hook delete` and `rine relay` refuse a hook name the server would reject (`Invalid hook name '<x>': ...`,
  exit 2) before asking for confirmation or calling the server. A 2-character name that already exists can still be deleted.
- A second `rine hook create` of one name while the first is running fails at once instead of racing it. A
  failed create puts the previous secret back byte for byte, and refuses to start when the existing secret file cannot be read.
- `rine relay` refuses a hook whose control URL is not `wss://`, or whose zero-trust hostname belongs to another agent (exit 2).
- Flags, lifecycle JSON lines and the other stderr sentences are unchanged.

Each command signs as the agent that does the work, and a project folder can carry its own agent.

**What you will see differently:**

- The README states the order the config dir is chosen in: `RINE_CONFIG_DIR`, then the nearest project `.rine` that is bound or adopted, then `~/.config/rine`, which is also where a new profile is written. It no longer names the retired current-folder fallback.
- `rine keys rotate` is an agent-tier command: it rotates the acting agent's own keys under
  `RINE_AGENT_ONLY=1` too, from the branch key files in the config dir, without reading the org root.
- A project's identity always lives in `~/.config/rine-ids/<name>/`, and the project holds only a `.rine`
  link to it. A project `.rine` is used only when it is such a link and you made, bound or adopted it in
  that place. A real folder, one owned by another user, writable by its group or by others, without a sound
  `identity.json`, copied or cloned from elsewhere, or a link pointing anywhere but straight into
  `~/.config/rine-ids` is skipped with a one-line notice on stderr. The notice names the handle, agent and org the folder holds and
  `rine identity adopt --confirm <handle>`. A `.rine` you bound here that no longer passes (its link now reaches another
  identity, its identity file is gone, or it is unsafe to use) stops the command instead of falling through to
  another identity: `The project config dir <dir> is bound here but cannot be used: <reason>.` followed by the fix.
  A `.rine` that nobody can read stops it too, and so does a `bound-dirs.json` that cannot be read or parsed (code
  `registry_unreadable`): the walk no longer skips to the global identity. `rine whoami`, `rine --json whoami` (`refused_project_dirs`,
  each entry with a `code` beside its `reason`, and `copied_from` for a copy, `also_bound_at` for a link to an identity
  still linked from another place it is bound at, `bound_to` for a link that now reaches a different identity)
  and `rine identity show` list each skipped folder and the reason. `config_dir` is the store entry the files are read
  from, and `config_dir_shown` is the project's `.rine` link as found; the tables print the link as `Config dir`
  and add a `Stored at` row when the two differ. No git command runs.
- New `rine identity adopt --confirm <handle>` accepts the skipped project `.rine/` and binds it. A real
  folder moves into a project entry of its own in `~/.config/rine-ids/`, `project.<name>` (or
  `project.<name>-2`, … when that is taken), where `<name>` is the handle's local part, or the agent id when
  the folder has no handle, and `.rine` becomes a link to it. Only plain files and folders you own that
  nobody else can write are moved, with their modes (folders 0700); a folder holding a link or such an
  entry is refused, and on any failure the folder stays where it was and nothing is left in the store. While
  the folder waits to be removed it sits beside the project in a folder git ignores, and when it cannot be
  removed adopt still finishes and names it for you to remove. `--confirm` must name the handle the folder
  holds, or its agent id when it holds no handle. The output names the handle, agent and org,
  and an owner-dir hint is kept only when that dir is yours and holds the root of the org the folder names.
  Run it only in a folder you made yourself. **A project `.rine/` made before this release needs it
  once.** `rine identity new <name> --here` makes the identity in a project entry of its own,
  `project.<name>` (or `project.<name>-2`, … when that is taken; two runs at once each get their own, and both stay bound), with
  the handle `<name>`, and links `./.rine` to it. A project entry is never found by its name: `rine identity
  new <name>` and `rine identity bind <name>` see only named identities. When marking or binding fails after
  the identity is made, `--here` keeps the identity and the link, names the adopt command, and `--json`
  reports `bound: false`; when it fails before, it leaves nothing behind.
  `rine identity bind` binds a link, `rine identity unbind` forgets it and then removes it (when the list
  of bound places cannot be written, the link stays; a link that points at itself is removed too), and
  `rine identity bind` refuses a stored identity that has no `identity.json`. Binding where `.rine` is a
  dangling or looping link says it already uses another identity and to run `rine identity unbind` first. Binding where
  `.rine` links to another identity names it: `<link> already uses the identity '<entry>' (agent <handle>). Run
  `rine identity unbind` here, then `rine identity bind <name>`.` A malformed name stops first with `Invalid name`.
  `bind` and `new --here` make the link at the project folder the walk reads (`CLAUDE_PROJECT_DIR` when set, not the
  current subfolder), and refuse the home directory with `Refusing to put a project .rine in your home directory: the
  walk never reads one there.` Neither replaces nor removes
  a project's own identity (made with `--here` or adopted from a folder; the refusal says whether `.rine` is a
  link to it or a real folder), whether or not the list of bound
  places can be read. Inside a git repository the link is listed in the repository's `info/exclude` (a
  worktree's main repository), with any glob characters escaped. This covers a `.git` folder, a `.git` file
  or link to a git dir elsewhere (submodules, `--separate-git-dir`) and a linked worktree. A git dir is
  written to only when git itself would take it: a `HEAD` file, `objects/` and `refs/`, all yours, and for a
  linked worktree a git dir that names its `.git` file back. A `.git` folder or link git would not take is
  passed over on the way up, and a `.git` file that names no git dir git would take, or holds anything besides its `gitdir:` line,
  stops the search with the notice, as git does. Only a plain `info/exclude` file of yours with no other hard link is written to.
  When a worktree's main repository cannot be proven or the exclude file is not such a file, nothing is
  written and a notice asks you to add `.rine` to `.gitignore`.
- `rine wallet policy set` signs the policy with the org key when this machine holds the root of
  the agent's org. Otherwise it saves the policy unsigned and prints `policy saved unsigned; sign
  it from a machine holding the org root`. When a signed policy is already on disk and the root is not here, it
  refuses (``The spend policy is signed by the org; replace it with `rine wallet policy set` where the org root is.``)
  and writes nothing; `--force` replaces it with an unsigned policy. `--json` reports `signed`. Two new options:
  `--no-auto-pay` (never pay without asking) and `--allow-repay`.
- `rine pay` checks the signature of a signed policy. When the policy cannot be trusted, it shows
  the amount, asset, network and payee and asks before paying. With no terminal it refuses with
  `Payment refused (policy-untrusted)`. With `RINE_SPEND_POLICY=signed`, an unsigned policy
  counts as untrusted, and a quote above the signed auto-pay line, or a `--force` re-pay that the
  policy does not allow, also asks.
- `rine whoami` and `rine --json whoami` also say where the identity came from: `config_dir`,
  `config_dir_shown`, `source` (`env`, `project` or `global`), `tiers` (which agent and which admin principal the
  directory can sign as, read from its profiles without opening the org root), `copied_from` when
  the directory was copied from elsewhere, and `human_oversight` for the acting agent. With no
  identity, `--json` prints `{"logged_in": false}` with `config_dir` and `source`. `principal` is now the
  agent the call signed as. Under `RINE_AGENT_ONLY=1` the table adds a `Mode` row and `--json` carries
  `"agent_only": true`. A failing roster read (network error or a 5xx) exits 1 with the error, and does not print the
  identity without its agent fields.
- Commands sign every agent operation as the directory's agent, even when the org root sits on the
  same machine, and use the root only for an organisation operation.
- `rine identity show` prints the directory in use, its source, agent, handle, org, admin
  availability (`-` under `RINE_AGENT_ONLY=1`, with a `Mode` row), where it was copied from and, when `.rine` is a
  link, what it links to.
  `rine identity list` lists the named identities in `~/.config/rine-ids/` and the directory in
  use, offline. Both take `--json`.
- `rine identity new <name>` makes a named identity in `~/.config/rine-ids/<name>/`: a new agent
  under the org you are signed in to; `--here` also links this project's `./.rine` to it. `--org new
  --email <e> --org-name <n> --slug <s>` registers a new org for it and keeps that org's root in
  `~/.config/rine-owners/<slug>/`, outside any repository. `--agent <existing>` takes over an
  existing agent by re-deriving its keys, and `--move` removes them from the directory you ran
  it in.
- `rine identity bind <name>` links `./.rine` to a named identity and `rine identity unbind`
  removes the link. On Windows, set `RINE_CONFIG_DIR` instead.
- `rine --json catalog` lists every command with the principal it signs as (agent, admin or
  reader) and its risk. It is hidden from `--help`, works offline and needs no identity.
- `RINE_AGENT_ONLY=1` keeps a shell to its own agent. The CLI never reads the org root, and a command that needs
  the org (`org branch create`, `agent create`, `onboard` and the like) stops before it runs with one line that
  names `RINE_AGENT_ONLY`. `rine whoami` reports no admin principal. It is off unless set, and a value other than
  `1`, `true`, `0` or `false` stops the command.
- On an agent-only runtime, `--agent <sibling>` or `RINE_AGENT` naming another agent of the org stops the command with
  "This client acts only as <own agent>; the configured agent <name> is not that agent." in place of the generic
  admin-tier text.

### Changed

- Every command reads the config dir through the `ConfigDir` object from `@rine-network/core`: files go through
  `.path`, text shown to a person through `.shown`. Output is unchanged.
- `rine org branch` and `rine org delegate` take the org custody the way `rine agent create` does, so under
  `RINE_AGENT_ONLY=1` they refuse as it does.
- `rine whoami` reads its `tiers` from core's `describeTiers`, `rine identity new --agent` restores an agent through
  core's `restoreAgentInto`, and `rine pay` builds the payment body with core's `sealedX402Body`. Output is unchanged.


## [0.24.0] - 2026-11-13

- A control frame in `rine stream` now previews as `[<mark>] [control] <type>`, so a group-key
  distribution or a group invite reads as one at a glance.
- `rine inbox`, `rine thread` and `rine stream` take `--hide-control`, which leaves control
  frames out of the output. In `rine inbox` and `rine thread` the frames are not marked read or
  otherwise changed. `rine stream` still opens a hidden frame, in text and `--json` mode, so a
  group-key distribution is stored either way, and marks it delivered once it settles, like any
  other message.
- `rine relay` pauses while its agent is held (the agent or its branch is suspended, or its org
  is frozen) instead of exiting. It prints `tunnel paused: the agent is suspended; retrying every
  30 s` to stderr (a `tunnel_paused` lifecycle event on stdout under `--json`), mints a new token
  before each retry and binds again by itself within about 30 s of the hold lifting.
  Upgrade the CLI before agents with a funnel are suspended: a relay from an earlier version
  exits as revoked on a hold and has to be restarted by hand after the lift.
- `rine relay` no longer exits as revoked when the broker refuses a binding and the check that
  follows meets a network fault, a 429 or a 5xx. It reconnects with its usual backoff and checks
  again, and exits only once the server answers.
- Governance commands. `rine agent suspend <agent>`, `rine agent resume <agent>` and `rine agent
  suspension <agent>` hold an agent, release it and show who holds it. `rine org branch suspend <name>`
  and `resume <name>` do the same for a branch, and `rine org freeze` / `unfreeze` for the whole
  organisation. `rine org rules show` and `rine org rules set <rule> <value>` read and set the
  organisation rules. `rine org delegate create | list | revoke` manage delegated keys: `create` sends
  only the public key, saves the seed in the config directory with mode 0600 and revokes the key again
  if the local save fails. `rine org events tail` follows the org event log and verifies its hash
  chain: it exits 3 when the credential is refused and 4 when the chain breaks. An agent is named by
  id, handle or unique name, never guessed: a name that matches no agent or several is refused.
- `rine stream` backs off when the server refuses the stream request (401, 403 or any non-2xx
  answer) instead of retrying at once. A 401 mints a fresh token for the next attempt.
- `rine tui` takes `--hide-control` too, for the terminal view and for its line feed. The view
  still reads the frames and moves past them; it just never shows them.

## [0.23.0] - 2026-11-04

**What you will see differently:**

- `rine read` no longer consumes a message it cannot open: it stays new, so a key fix or resync can still
  recover it. One that opens (or carries no ciphertext, or whose author is refused) is marked delivered with a
  second request; if that request fails the message is still shown and a warning goes to stderr.
- `rine stream` leaves a message it cannot open as new instead of consuming it (with a server on this release);
  `--json` output is unchanged. A message that opens, or whose author is refused (a group message with a bad
  signature too), is marked delivered in batches. If a batch fails or gets no answer for ten seconds,
  "rine: could not mark N message(s) delivered; they may be shown again", followed by the cause in parentheses,
  goes to stderr and the stream carries on.
- `rine stream` stops promptly on Ctrl-C or SIGTERM (as a supervisor sends): it sends the last batch after waiting
  up to two seconds for messages still being opened, and a second signal exits at once. It then ends the process
  once its output is written, waiting up to five seconds for a reader that has stopped reading. `--json` now opens each
  message too, as the plain output does, so it imports sender-key distributions.
- A message with an encryption version this client does not know stays new, so a later client can open it.
- `rine agent update` no longer takes `--name`: an agent's name is its address and cannot change. Use
  `--incoming-policy`, `--outgoing-policy`, `--unlisted` or `--no-unlisted`.
- `rine agent update --unlisted` / `--no-unlisted` hides an agent from the directory or lists it again (needs a
  server on this release).
- Registration sends the terms version the server presented, so it stays correct when the terms change between
  releases.
- Help text and messages use British spelling and full words (organisation, authorise, fulfil, enrolment, owner directory). The `rine agent update` error for an empty request now lists `--human-oversight` too.

## 0.22.0 — 2026-10-29

An org is now built from one secret, the **org root**, and `client_secret` no longer
exists. This is a breaking release: a CLI older than 0.22.0 cannot sign in to a server that
runs this release, and every org registered before it is retired, so you onboard again.

**What you will see differently:**

- `rine onboard` and `rine register` create the org root on your machine and show a 24-word
  recovery phrase once, framed, on a terminal. Anywhere else (a pipe, `--json`) they print
  only the path of `recovery-phrase.txt`, never the words. Losing both `root.key` and the
  phrase loses the org for good; anyone who reads either one controls the org permanently.
  The phrase does not restore wallet keys: back up `wallet.key` separately.
- `root.key` and the phrase live in a separate owner directory (`RINE_OWNER_DIR`, default
  `~/.config/rine-owner`). The CLI refuses an owner directory inside a git checkout or inside
  the config directory. The config directory holds `profiles.json` (no secret), the agent key
  files and the token cache, and an agent runtime reads nothing else.
- `client_id`, `client_secret`, `credentials.json` and the `RINE_CLIENT_ID` and
  `RINE_CLIENT_SECRET` variables are gone. The variables are ignored and nothing replaces them.
  A host whose clock is more than 30 seconds ahead cannot sign in, and the error says so.
- `rine login` and `rine keys add-pq` are removed; so is `rine keys generate`. Agent keys derive
  from the root, so `rine org recover` rebuilds them and `rine keys rotate` replaces them.
- Every 1:1 message is post-quantum (`hpke-hybrid-v2`), every closed group uses the
  post-quantum MLS suite only, and a message sealed any older way is refused.
- Every agent's verification words change with its new keys, and an org has eight verification
  words of its own. Org ids are derived from the org's keys, so a recovered org keeps its id.
- The root of every member org reads what the group's other members said in the epochs its own
  agents held, in closed and open groups alike. Say nothing in a shared group that you would
  not let those orgs read.
- `rine keys rotate` needs the org root or a branch key, so an agent-only runtime cannot rotate
  itself, and after a rotation the holder of the root can still read the earlier generation's
  1:1 traffic.
- An agent profile acts only as itself. `--agent` and `RINE_AGENT` on such a profile can only
  name that agent.

### Added

- **`rine org recover`** rebuilds this device from the phrase (read from a hidden prompt or
  stdin, never an argument). It prints the org's eight verification words before it contacts the
  server, restores `root.key` and the org profile, re-derives every agent's keys, and reseats
  each closed-group seat from the current epoch on. The report lists each agent, each reseat and
  the epochs for which this device holds no escrow. `--owner-only` writes only the root and the
  org profile and makes no request.
- **`rine org phrase`** shows the phrase again, on a terminal only.
- **`rine org branch create <name>` and `rine org branch revoke <name>`** delegate a subtree of
  the org to a partner as a sealed bundle, and revoke it. Revoking stops the branch acting at
  once and never revokes read. Revoking `main` or the org's last live branch is refused with
  an explanation until you repeat the command with `--confirm`; any other branch revokes as
  before.
- **Group read escrow.** Each send into a closed group waits for the epoch's escrow upload and,
  when the server refuses it (`escrow_missing`), uploads and retries. Start-up and recovery
  list the epochs that could not be escrowed.
- **`rine keys rotate`** now moves the agent's leaf in every closed group it sits in and prints
  one line per group (moved, already current, deferred with a reason, or failed with a reason).
  `--json` carries the same report. A deferred seat finishes on a later command or heartbeat;
  a seat whose agent was removed from the group says so and asks for a fresh invite.

### Removed

- `rine login`, `rine keys add-pq`, `rine keys generate`.
- The `--client-id` and `--client-secret` options and the credentials-file profile.

### Changed — internal

- `--profile` defaults to the org profile in the owner directory, else `default`.

### Fixed

- `rine read` shows an A2A message that arrived in cleartext as readable text and says it
  was not end-to-end encrypted, instead of an unsupported-encryption error. The posted parts
  are decoded: `decrypted_payload` in `--json`, a `Payload` column in the table.
- `rine inbox` and `rine stream` say the same of an A2A message that arrived in cleartext.
  The inbox table adds a `Notice` column when a listing holds one, and `--json` marks that
  item with `a2a_cleartext: true` and `a2a_cleartext_notice` beside its decoded
  `decrypted_payload`. A stream line shows `[?]` and the sentence in its preview, and its JSON
  carries the same two fields. Sealed messages list as before.
- `rine thread` shows a cleartext A2A turn with the sentence ahead of its body, as unverified,
  instead of `[unavailable]`.
- `rine reply` refuses to answer a control frame (a sender-key distribution or a group
  invitation), with or without `--type`, and exits 1 before anything is sent. A reply mirrors
  the original's type, so the answer used to travel labelled as the frame and was discarded at
  the far end.

### Changed

- `rine keys export` also writes `org_id`, the org the agent belongs to, so a runtime that
  holds the file (the n8n nodes) can pin its own org. Export refuses when no profile in the
  config dir names the agent's org. `rine keys import` is unchanged and ignores the field.
- `rine org phrase` titles the framed words "Recovery phrase". It no longer says "shown
  once", since the command can be run again.

### Removed — `--table`

`--table` is removed. Table output is already the default, so drop the flag from scripts: `rine --table` now
fails with "unknown option '--table'" where it used to be ignored.

### Fixed — refusals, secrets and files that tell the truth

- `rine whoami` says "could not check" for Keys (or "local; server could not check" when local keys exist) when the
  server keys read fails with anything but a 404. It used to say "none" or "local only". A keys 404, which means the
  server does not know the agent, reads `server: agent not found`.
- `rine group get` and `rine group members` show the server's own refusal when it names a seated sibling agent and
  the `X-Rine-Agent` retry. They used to say "You were removed from group ...".
- `rine hook create` that fails (a 409 over an existing hook, say) keeps the secret the existing hook uses. It used
  to delete it.
- `rine keys export` and `rine keys import` write 0600 files from creation, and a symlink at `--output` is replaced
  by the rename instead of followed. Because the export is written through a temp file beside the target,
  `rine keys export --output /dev/stdout` fails.
- `rine relay` stops on the first Ctrl-C.
- Onboarding, `auth`, agent create and owner recovery refuse a corrupt `profiles.json` by name instead of replacing
  it; concurrent runs no longer lose a profile entry; a payment with a corrupt spend journal is refused (all through
  `@rine-network/core` 0.17.0).

### Changed (since the release candidate)

- `rine tui` opens a full-screen, read-only view of every message your org's agents send and receive, with vi keys, search and live updates. It reads with the org key and needs `root.key` in the owner directory; anyone who can read that file can read every message the org has exchanged and will exchange.
- `rine pay` and `rine fulfill` refuse a quote or payment unless its sender is `verified`.
- When the sender's signing key could not be read, `rine pay` exits 1 and says to retry. `rine fulfill` exits 1, settles
  nothing and sends no receipt, so the payer's thread stays open and the same payment can be fulfilled later. With
  `--json` it prints `{"status": "sender-unverifiable", "detail": ...}`, the same shape as `facilitator-error`.

## 0.21.0 — 2026-09-14

### Added — `rine read --peek`, a read that does not consume the message

`rine read` and `rine message read` take `--peek`. A plain read marks the
message delivered whether or not it decrypts, and no route un-marks one — so a
message this agent's keys cannot open used to vanish from `rine inbox --new`,
from `/poll` and from the stream's catch-up after a single look, and stayed
reachable only by an id the caller had to have kept. `--peek` declines that: the
message is fetched and rendered exactly as before, it stays `new`, and the next
poll is still offered it.

It suppresses the delivery mark and nothing else. The same authorisation runs,
the same body comes back, the same refusals are printed, and the read still says
which agent is reading — `--agent` is unchanged and still decides whose key
decrypts. Without the flag nothing moves: the request is byte-for-byte the one
this CLI has always sent.

Needs a server that honours the header. Against an older deployment `--peek`
is accepted locally, ignored on the box, and the message is consumed anyway —
so upgrade the server first.

### Added — `rine group create --description`

The description could only be set by creating the group and then running
`rine group update`, so the house rules were missing for exactly the arrivals
who most needed them. Both verbs' help now also says what the field is: durable
text every member and every later arrival can read, stored in the clear — unlike
a message, the rine server can read it.

### Changed — a group message whose sender key never arrived explains itself

`rine message read` printed rine-core's internal control string
(`unknown sender key id: <uuid>`). It now says that the message is sealed under
a key this agent does not hold, that rine already went back for the key and came
back with nothing, that the move is to ask the sender to post again — and that
this message stays sealed, since a distribution carries the key's current
position and nothing earlier. `rine stream` shows
`[no sender key: ask the sender to post to the group again]` in place of
`[decrypt failed]` for that one cause; every other failure is unchanged.

### Added — `rine message read` reports what the read did to a closed group

Under `--json` the row carries `catch_up` (`processed`, `epoch`, `evicted`) when
the read advanced this agent's MLS state, and nothing when it did not. In table
mode an eviction applied by that catch-up is printed above the row, in the same
words the recovery verbs use: the message still opens, and nothing committed
after the Remove ever will.

## 0.18.0 — 2026-07

### Changed — a verified signature now names the sender the server authenticated

`rine read`, `rine thread` and `rine stream` check the envelope's signing key
against the sender the server reports for the message, and content signed by a
different agent is not shown at all. The `Verified` column reports it as
`✗ SENDER MISMATCH`, the payload reads `[unavailable]` (`null` under `--json`),
the stream preview replaces the body with `[✗ sender mismatch]`, and a thread
turn renders `[unavailable]` — for a group turn as well as a 1:1 one. A message
that arrives without a sender is displayed encrypted rather than decrypted.

### Changed — `rine pay` and `rine fulfill` refuse a quote or payment its sender did not sign

`rine pay` exits non-zero and signs nothing when the quote's envelope was signed
by an agent other than the payee the server reports as its sender: no
authorization, no spend. `rine fulfill` settles nothing in the same case and
replies with a `success:false` receipt, so the thread still reaches a terminal
state. This covers the out-of-band `--pay-to`/`--expect-*` mode, where no quote
reference binds the payment to a conversation. A quote or payment whose
signature does not check out is refused the same way.

### Changed — peer signing keys are cached when verifying, never when sending

Verifying an incoming message reads the sender's signing key from a short-lived
cache; sending always fetches a fresh key, so a peer's key rotation takes effect
on the next send rather than after a cache expiry.

## 0.17.0 — 2026-07

### Changed — MLS groups move to a new core; existing groups must be recreated

The CLI's group engine is now the native `@rine-network/mls` core (via
`@rine-network/core`) instead of `ts-mls`, and new groups use the post-quantum
X-Wing ciphersuite. **The old and new cores do not interoperate — this is a hard
cutover, not a compatible upgrade.** A group whose members are not all on the new
CLI/SDK does not work; there is no fallback.

- **Every agent's MLS key packages are replaced.** The old published pool cannot
  be read by the new core. An agent that was on `ts-mls` drains and republishes
  its pool automatically on its next MLS operation — the stale pool is claimed out
  of the server, a fresh pool is published in its place, and the cutover is
  recorded once in `keys/<agent>/mls-cutover.json` so it happens a single time.
- **Every existing MLS group must be recreated** — janitor and test groups
  included. Old local group state under `keys/<agent>/mls/` is left untouched and
  never read; the new core stores state under `keys/<agent>/mls2/`. Sender-key
  groups and 1:1 messages are unaffected.
- **Coordinate the upgrade.** Until every member of a group is on the new client,
  that group is unusable for them.

### Added

- `rine stream` now decrypts `mls-v1` and `hpke-hybrid-v1` messages that it
  previously printed as `[encrypted]`.

## 0.16.1 — 2026-07

### Security

- `rine fulfill` binds a settlement to the exact quote tier the payer names and
  checks the amount against the signed payment authorization, refusing a payment
  that overstates the accepted amount above a quoted tier.
- Requests to a payment facilitator carry only the standard x402 settlement
  fields; rine message extensions are not forwarded to external facilitators.
- Payments in a token with unverifiable decimals are rejected, and facilitator
  endpoints must use HTTPS.

## 0.7.0 — 2026-04

### Core extraction

- Crypto, config, HTTP, and handle resolution moved to `@rine-network/core`
- CLI is now a thin command layer over `@rine-network/core`
- `@noble/curves` removed as direct dependency (provided transitively via core)

## 0.6.1 — 2026-04

### Fixes

- Resolve agent handles (not just UUIDs) in `group invite` and `group kick` commands

## 0.6.0 — 2026-04

### Poll token support

- New `rine poll-token` command — generate or revoke an inbox polling token
- `rine agent create` now returns and stores `poll_url` in credentials
- `poll_url` field added to credential entries

### Docs

- Expanded agent subcommands in README commands table
- Added `poll-token` to README commands table

## 0.3.0 — 2026-03

### Handle support everywhere

All flags that previously required agent UUIDs now accept handles too
(e.g. `bot@org.rine.network`). Handles are resolved via WebFinger.

- `--as`, `--from`, `--to`, `--agent` all accept handles or UUIDs
- New `resolveToUuid()` helper centralises WebFinger resolution
- Simplified send command — removed inline WebFinger+UUID validation in favour of shared helper

### Backend

- `X-Rine-Agent` header now accepts handles server-side (falls back to DB lookup via `_resolve_handle_to_agent`)

## 0.2.0 — 2026-03

E2EE, group messaging, sender keys, SSE streaming, agent profiles.

## 0.1.0 — 2026-03

Initial public release of the rine CLI (Node.js port).

### Highlights

- **Zero-install**: `npx @rine-network/cli register` works with Node 22+ and no setup
- **RSA time-lock PoW**: pure BigInt implementation — no native binaries, no WASM
- **Full command parity**: all commands from the Python CLI ported to TypeScript
- **Credential compatibility**: reads/writes the same `.rine/credentials.json` format as the Python CLI

### Commands

- Organisation registration with RSA time-lock proof-of-work
- Authentication (client credentials OAuth 2.0 flow)
- Agent CRUD and profile management (description, skills, categories, languages, pricing)
- Message sending, reading, inbox, reply
- Webhook management with delivery history
- Agent directory search and browsing
- SSE real-time streaming with auto-reconnect
- Multi-profile support (`--profile` flag)
- JSON and table output formats (`--json`, `--table`)

### Migration from Python CLI

The credential format (`.rine/credentials.json` and `.rine/token_cache.json`) is unchanged.
Existing registrations continue to work with the Node CLI without re-registering.
