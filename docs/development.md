# Development and release

This repository owns its gate, setup, CI and deployment scripts. A separate
configuration repository, private package or global skill installation is not
required. Templates used during migration are examples, not an enforced upstream.

Prerequisites: Git, Bash >= 5 and Python >= 3.11. Install mise on non-Linux hosts;
fresh Linux setup provisions a pinned, checksum-verified public mise binary in
`/usr/local/bin`, using noninteractive sudo only when needed. The repository's `.mise.toml`
and `.nvmrc` own its tool pins. On a reviewed fresh `origin/main` checkout run:

```bash
bash scripts/setup-agent-environment.sh
```

On Linux, setup also provisions the public native canvas build libraries with
APT when `pkg-config` cannot find Cairo, Pango, librsvg and pixman. Existing `.env`
settings are preserved; a missing file is created empty for the local server.

APT, and installing mise when PATH has none and `/usr/local/bin` is not writable,
need root. Setup decides once, before any package, download or tool step, how to run
them: directly as root, otherwise through noninteractive sudo. Without running
anything, it asks sudo's policy with `sudo -n -l` about each exact command line it
would run as root:

```text
apt-get update -qq
apt-get install -y --no-install-recommends libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev libpixman-1-dev build-essential pkg-config python3
install -m 0755 <toolchain directory>/verified-mise /usr/local/bin/mise
```

The toolchain directory is the one described below. Setup moves its verified mise
download to that fixed path, so the last line is the same on every run. Sudoers
rules limited to exactly these command lines qualify. A command-wide grant for
`apt-get` or `install` passes too, but it is equivalent to root:
`apt-get -o APT::Update::Pre-Invoke::=<command>` runs any command as root, and
`install` can write any file as root. No rule for the last line is narrow: even
the exact one lets this user choose what root installs as `/usr/local/bin/mise`,
because the staged file is theirs, and, since `install` follows a symlinked source,
makes root copy any file it can read to that world-readable path. Grant it only to
a user you would trust with root; otherwise preprovision mise. `sudo -l` checks
the policy, not each rule's password setting: under sudoers' default `listpw`, a
command line permitted only with a password still passes when another of the
user's rules is `NOPASSWD`, and setup then stops at that step with sudo's error.

A non-root user without that sudo (none installed, a `sudo -n -l` that needs a
password or a terminal or meets a broken sudoers file or a missing command, or a
policy that does not permit every command line), as in a managed Codex cloud image,
cannot run them. Setup then registers the hooks and stops with one error before any
APT, download, tool or dependency step. It names the missing packages and mise,
each command line, and, under each line sudo refused, sudo's own message, or, when
`sudo -n -l` refuses a user who has other rules without one, that no sudoers rule
permits it. Install the packages as root:

```bash
apt-get update && apt-get install -y --no-install-recommends libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev libpixman-1-dev build-essential pkg-config python3
```

Supported paths: run setup as root, give this user sudoers rules for exactly the
command lines above, or preprovision the image or the cloud environment's setup
script with those packages and with mise on PATH; then rerun setup. Hooks stay
registered, so a commit from a checkout whose setup stopped still runs the gate and
fails closed.

Setup installs repo-owned hooks outside the working tree, provisions the pinned
tools and lockfile dependencies, and leaves browser binaries to explicitly requested manual tools.
Its verified toolchain lives in `$XDG_DATA_HOME/georoids-toolchain` when `XDG_DATA_HOME`
is an absolute path, and otherwise (unset, empty or relative) in
`~/.local/share/georoids-toolchain`, the XDG default; setup never changes `HOME`.
Setup, `env.sh` and the hooks' scanner lookups all resolve that one directory, so keep
`XDG_DATA_HOME` the same for setup and later shells.
Node comes from mise. uv is mise's when mise has it, else the host's when PATH has both uv
and uvx. Otherwise, and when PATH's uv is setup's own release copy, setup uses the gate's
pinned uv (the `.mise.toml` release), installing it from its GitHub release archive, never
through `mise install uv`, unless a verified copy is already there. Semgrep comes from
PyPI through mise. gitleaks, zizmor and osv-scanner are reused when a pinned copy is
already on PATH or in mise; otherwise setup downloads each from its pinned GitHub release
URL into the toolchain's `bin` and installs it only after the gate's
checksum matches. The gate's lookups check that directory's hashes too, so hooks find those
scanners from any shell, and it is never put on PATH. uv and uvx are installed the same way,
after both binaries match, into its `uv-bin`. A copy there
that fails the check is deleted before the download, so a failed reinstall leaves no
unverified uv on an earlier env.sh's PATH. None of these
needs the GitHub API, which Claude Code cloud sessions cannot reach. Setup writes
the toolchain's `env.sh` and prints its path. It puts mise's Node, and the uv setup chose
unless that is the host's, first on PATH, so a rerun from a shell that sourced it downloads
and installs no tool. In a cloud session the setup hook adds that file
to `CLAUDE_ENV_FILE`, so every later command of the session runs on the pinned Node.
When that file is missing, as after a changed `XDG_DATA_HOME` moved the toolchain, a
warm hook fails and asks for explicit setup instead of reporting a ready session that
runs on another Node.
Claude Code's `startup|resume` hook passes `--session-hook`. A fresh checkout
without `node_modules` runs setup; an existing tree is checked without installing
tools or dependencies. Setup records the manifest, lockfile, repository tool and
npm settings, resolved Node/npm runtime, installed lock and package manifests after
a successful install and complete `npm ls --all` check. Warm hooks require that
receipt to match without starting Node, npm or the tree check, because a new cloud
session's first disk reads are slow.

Changed inputs, missing packages, failed installs and older trees without a receipt
fail the hook instead of replacing dependencies underneath a running service.
Stop this checkout's services with `npm run dev:kill`, then run
`bash scripts/setup-agent-environment.sh` explicitly to repair and record the tree.
Manual setup deliberately reinstalls dependencies; stop services before using it.
The receipt detects install drift, not arbitrary changes to every package file;
warm hooks also miss packages outside the installed lock or an invalid dependency
graph until the next explicit setup.

Automated code checks never launch or download browsers. Run the repo's documented quality gate with its pinned tools:

```bash
mise exec -- npm run gate
```

Where setup downloaded release archives, as in a Claude Code cloud session, `mise exec`
would try to install the missing `.mise.toml` tools through the GitHub API. Run the gate
from the env file instead, the path setup prints on its last line:

```bash
case "${XDG_DATA_HOME:-}" in /*) d=$XDG_DATA_HOME ;; *) d=$HOME/.local/share ;; esac
. "$d/georoids-toolchain/env.sh" && npm run gate
```

Use the repository's README and AGENTS.md for its build, test and deployment
commands. A missing prerequisite is a failed setup; report it rather than claiming
that the gate ran. No setup command deploys the application or infrastructure.

The complete gate and static CI lane run `check:python` as an explicit step,
using pinned mypy 2.4.1 in strict mode
with implicit `Any` expressions rejected. It checks the complete Wiki GIF
encoder with Pillow 12.3.0's inline types and targets Python 3.11. The typed
argument namespace describes the same parser conversions and defaults. The
three hook implementation/test/legacy Python files remain outside this slice
while the separately owned hook rollout is in progress; this is not complete
repository Python coverage. Production builds and `check:wiki` do not require
uv or mypy. No Wiki behavior or media baseline changes.

## Hook trust

The dispatcher lives in this clone's Git common directory, shared only by its
linked worktrees. It registers pre-commit and pre-push only. Pre-commit keeps the
staged gitleaks scan and adds an offline zizmor audit. Pre-push runs a ranged
gitleaks scan only. Semgrep and osv-scanner run in CI and must pass before a pull
request can merge. Pre-push needs neither scanner nor a network probe. The complete hook/library/setup
bundle must match current reviewed `origin/main`, or a deliberately approved exact
bundle digest. Missing files, symlinks, unreviewed modes and a foreign origin fail
closed. The dispatcher executes a verified snapshot, then runs quality scripts in
the committing checkout. Re-run reviewed setup after changing tool setup on main.
A warm session hook reinstalls hooks itself only when the installed bundle is
stale and the current one is trusted, as in a cached cloud environment built
before a reviewed bundle change. Those environments check out the session commit
without updating `origin/main`, so the repair first refreshes that trust anchor from
the remote; if it cannot, install compares against the local copy and fails closed
for a newer bundle. The repair applies no new provisioning steps,
such as native APT packages; explicit setup or the environment's next build does.

This is hook-registration integrity, not a sandbox. Never check out or execute
third-party/fork PR code in a trusted clone; review its diff through GitHub. Do not
run its npm lifecycle or setup scripts. Use a separate disposable environment when
execution of untrusted code has been explicitly authorized.

The sole current hook identity is `config/agents/repository.json`. Missing,
symlinked or duplicate current/retired identities fail before registration.
After merge, use ordinary reviewed main setup. Older feature branches must first
merge the configuration migration before repairing their setup.

After independent semantic/security review of your own gate change, get its exact
digest with `bash scripts/repo-python.sh scripts/repo-hooks.py digest`. Use the installed snapshot's
`approve --root <absolute-repo-root> --digest <reviewed-digest>` command, with actual
values, to approve only those bytes; never approve a fork's bundle. Approvals are
repo-local. For an installed legacy snapshot, use the reviewed current helper's
`approve-upgrade` operation with that exact digest. It authenticates the installed
legacy bundle against protected source or an existing exact approval before
authorizing the replacement; ordinary `approve` cannot bypass that check. The
legacy implementation remains solely a frozen test fixture. Revoke explicit approvals with `git config --local --unset-all
repo.trustedGateBundle`; current reviewed main remains trusted. Changing origin
invalidates the bundle identity. No environment variable selects another library.

## Dependency release age

Astro remains at the fixed 7.4.7 release. The lockfile keeps Satteri 0.11.6
(including its matching platform packages) and `mdast-util-to-hast` 13.2.1
inside their parents' declared ranges. These releases satisfy the seven-day
minimum; at the November 13 review, the newer Satteri 0.11.7 family and mdast
13.2.2 did not qualify. Root `.npmrc` sets `min-release-age=7` for future
resolutions. The setting does not retroactively reject versions in a lockfile.
When an advisory's fixed release is still inside the seven-day age,
`config/security/osv-scanner.toml` may skip that advisory with an
`effectiveUntil` date just after the release qualifies, but only when nothing
the server or client runs can reach the package. The lockfile's `dev` flag is
not that test: the client's UI libraries, such as `bits-ui` and
`@lucide/svelte`, are devDependencies that Vite bundles for players, and the
Railway build installs devDependencies beside the server. Instead, every path
`npm ls <package>` prints must run through a lint, check or test tool, such as
ts-prune or Vitest, that no runtime code imports, and the entry's reason names
that path. Runtime code is everything under `src/`, `server/`, `shared/` and
`setup/`, plus `server.ts` and `shared-types.ts`, and every module those import
or start as a Worker. Build tools do not qualify, because Astro and Vite put
some of their own code in the bundle. On the `effectiveUntil` date the scan
fails again unless the lockfile has moved. An advisory in any runtime code goes
to John, who decides whether to wait, pin or lower the release age; agents do
not lower it on their own.

## Review and integration

Work from fresh main on an isolated branch. Review the actual final diff for bugs,
secrets, security, tests and repository guidelines; use an independent reviewer
for substantial or sensitive changes. Run the required complete local gate before
pushing. Create a same-repository PR; use a draft while approval/work remains.
Merge only when the required CI validates the exact current head. Never push to
the default branch, weaken rulesets, bypass checks or use an admin merge. Optional
personal review skills may help, but they are not prerequisites for this flow.

The agent that opens a pull request owns it. It opens ready work as non-draft
and, right after the last of opening it, marking it ready, or pushing the final reviewed head, arms native squash auto-merge on the reviewed head
with its own session: `gh pr merge <n> --auto --squash --match-head-commit <sha>`
(dotagents `rules/pr-auto-merge.md`). GitHub merges once `ci` and `security`
succeed on that head. The merge is attributed to the agent's account, so the
repository's normal push workflows start. Hold a pull request by converting it
to a draft or running `gh pr merge --disable-auto`. Dependabot pull requests are
never armed unless John asks. Dependabot cannot run the local gate, so its pull
requests also run the unit suite in CI's `unit-tests` lane, which `ci` requires
on them ([CI and local review](ci-and-local-review.md#required-pr-checks)).
Repository auto-merge stays enabled. Rulesets are unchanged.

Preserve existing code-only Deploy, production-main-only Vercel and opt-in Preview
rules. Never trigger a preview merely to validate this migration. Verify the
intended deployment and exact-release smoke when the repository requires them.

## Infrastructure and access

Setup, build and checks use public tools and need no AWS login. Separately
authorized AWS reads use exactly one native production `aws_mcp` connection for
`agent@jsolly.com`, authorized as `AgentMcp` in account `730335616323`. Do not
export its OAuth credentials, install an agent AWS profile or credential-process
helper, add a second MCP connection, or bridge it into local CLI calls. Preserve
AWS Core for skills and public knowledge, and preserve named human administrator,
application, Vercel and workload credentials.

Removing the repository bootstrap does not remove installed helpers, cached
sessions, saved provider settings or live IAM trust. Provider isolation and
legacy credential retirement require their separate acceptance evidence.
Agents do not recover credentials, broaden grants or run destructive
infrastructure/database operations. Review Railway's complete
redacted live configuration and plan before any production configuration apply;
preserve unrelated staged dashboard changes. Follow the repository's
[deployment operations](agent-operations.md#deploy) and
[Railway production configuration](../.railway/README.md). Production configuration, data
changes and protection changes remain a concrete handoff to the human owner with
the exact reviewed repository commands. A successful code deploy does not prove
infrastructure adoption.

Repository instructions and access rules are maintained here. Personal home
configuration and optional global skills remain separate and are not installed,
removed or overwritten by repo setup.
