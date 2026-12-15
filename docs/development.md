# Development and release

This repository owns its gate, setup, CI and deployment scripts. A separate
configuration repository, private package or global skill installation is not
required. Templates used during migration are examples, not an enforced upstream.

Prerequisites: Git, Bash >= 5 and Python >= 3.11. Install mise on non-Linux hosts;
fresh Linux setup provisions a pinned, checksum-verified public mise binary in
`/usr/local/bin`, using noninteractive sudo only when needed. The repository's `.mise.toml`
and `mise.lock` own its tool pins. `.nvmrc` pins Railway's Node, and the gate requires it to
equal `mise.lock`'s node. On a fresh checkout run:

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
install -m 0755 <home>/.cache/georoids-setup/verified-mise /usr/local/bin/mise
```

`<home>` is the absolute home directory of the user who runs setup. Setup moves its verified mise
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
cannot run them. Setup then points Git at the hooks and stops with one error before any
APT, download, tool or dependency step. It names the missing packages and mise,
each command line, and, under each line sudo refused, sudo's own message, or, when
`sudo -n -l` refuses a user who has other rules without one, that no sudoers rule
permits it. Install the packages as root:

```bash
apt-get update && apt-get install -y --no-install-recommends libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev libpixman-1-dev build-essential pkg-config python3
```

Supported paths: run setup as root, give this user sudoers rules for exactly the
command lines above, or preprovision the image or the cloud environment's setup
script with those packages and with mise on PATH; then rerun setup. Git still runs
the hooks, so a commit from a checkout whose setup stopped still runs the gate and
fails closed.

Setup points `core.hooksPath` at the working tree's `.git-hooks` ([Git hooks](#git-hooks)), provisions the pinned
tools and lockfile dependencies, and leaves browser binaries to explicitly requested manual tools.
Setup runs `mise trust` and `mise install --locked`. `locked` makes a pin missing from
`mise.lock` fail instead of asking the GitHub API, which Claude Code cloud sessions cannot
reach. Tools then come the normal way, at the `mise.lock` versions: mise's shims, an activated
shell (`mise activate`) or `mise exec`. The hooks and the gate run `gate_use_mise_tools`, which
stops with setup's fix when `mise ls --current --missing` lists a pinned tool that is not
installed, then puts the locked tools first on PATH with `mise env`. Without mise on PATH (as in
CI, where `jdx/mise-action` installs the locked tools) it only checks that each tool resolves.
Semgrep and Checkov run through uv's `uvx`, at the gate library's `GATE_SEMGREP_VERSION` and
`GATE_CHECKOV_VERSION`. Setup's last line
is one `export PATH="…/mise/shims:$PATH"` line; run it in each new shell, or activate mise. In a
cloud session the setup hook appends a guarded form of that line to `CLAUDE_ENV_FILE` once, so
every later command of the session runs the locked tools.
Earlier setups kept a toolchain in `~/.local/share/georoids-toolchain` (or under
`XDG_DATA_HOME`) and added its `env.sh` to the session file, and a later setup wrote a
pinned-tools record under the Git directory. Nothing reads either now; delete
`<git common dir>/pinned-tools` and the toolchain directory once no shell sources its `env.sh`.
Setup deletes neither.
Claude Code's `startup|resume` hook passes `--session-hook`. A fresh checkout
without `node_modules` runs setup; an existing tree is checked without installing
tools or dependencies. Setup records the manifest, lockfile, repository tool and
npm settings, resolved Node/npm runtime, installed lock and package manifests after
a successful install and complete `npm ls --all` check. Warm hooks check the locked tools as
the gate does, then require that receipt to match without starting npm or the tree check,
because a new cloud session's first disk reads are slow. A missing tool fails the hook like a
changed receipt.

Changed inputs, missing packages, failed installs and older trees without a receipt
fail the hook instead of replacing dependencies underneath a running service.
Stop this checkout's services with `npm run dev:kill`, then run
`bash scripts/setup-agent-environment.sh` explicitly to repair and record the tree.
Manual setup deliberately reinstalls dependencies; stop services before using it.
The receipt detects install drift, not arbitrary changes to every package file;
warm hooks also miss packages outside the installed lock or an invalid dependency
graph until the next explicit setup.

Static checks never launch or download browsers; only the `e2e` scenario suite and the WebGL2
shader check (`npm run check:shaders`, run by the gate and CI's `scenario-tests` lane) do, after
`npm run browser:install`. Before a push, run the static checks from a shell that ran the `export PATH` line setup printed; CI runs the complete battery,
which `npm run gate` reproduces locally:

```bash
npm run check:changed
```

Never run it through `mise exec`: that call would write mise's state and could try to install
tools through the GitHub API. The gate refuses a stale record and names the fix, rerunning setup.

Use the repository's README and AGENTS.md for its build, test and deployment
commands. A missing prerequisite is a failed setup; report it rather than claiming
that the gate ran. No setup command deploys the application or infrastructure.

The complete gate and static CI lane run `check:python` as an explicit step,
using pinned mypy 2.4.1 in strict mode
with implicit `Any` expressions rejected. It checks the complete Wiki GIF
encoder with Pillow 12.3.0's inline types and targets Python 3.11. The typed
argument namespace describes the same parser conversions and defaults. This
is not complete repository Python coverage. Production builds and `check:wiki` do not require
uv or mypy. No Wiki behavior or media baseline changes.

## Offline asset tools

Headless Blender for model builds, the Python sound-analysis stack, and ffmpeg plus ImageMagick
are opt-in: `bash scripts/setup-asset-tools.sh` (or `--blender`, `--sound`, `--media`) installs
them, pinned and hash-checked, under `${XDG_CACHE_HOME:-$HOME/.cache}/georoids-asset-tools/`.
Repository setup, the hooks, the gate and CI never run it. Versions, licences, the Blender model
rules and the rejected tools are in [asset pipeline](asset-pipeline.md).

## Git hooks

Local agents are trusted. Setup runs `git config --local core.hooksPath .git-hooks`,
so Git runs `.git-hooks/pre-commit` and `.git-hooks/pre-push` straight from the
working tree, with no snapshot, digest or approval. The path is relative, so each
linked worktree runs its own hooks; setup gives a worktree-scoped `core.hooksPath`
the same value, and fails loudly if a dependency install changed it. Claude desktop
writes the primary's value, made absolute, into each linked worktree
(anthropics/claude-code#88747); `gate_enter_committing_tree` then hands over to the
committing tree's own hook of the same name, so a commit always gates the tree it
commits. A change to a hook, `gate/gate-lib.sh` or setup takes effect on the next
commit, with nothing to approve or reinstall. The warm session hook sets the same
path.

Pre-commit runs only fast checks, in about 15 seconds. Before a push, run
`npm run check:changed`: types, Astro/Svelte diagnostics, the Wiki review against `origin/main`
and unused-code checks; it runs no tests. CI is required to merge and is the backstop
for everything the hooks check. `npm run gate` (`gate/run.sh`) runs the complete battery locally.

Secrets and known-bad code stop at four points. Every scan fails closed: a missing tool, a
missing `refs/remotes/origin/main`, an unreachable rule or advisory service, or any finding
exits non-zero.

| Where | Scans |
| --- | --- |
| `pre-commit` | offline gitleaks on the staged index, from `gate_begin_commit` (`gitleaks git --pre-commit --staged`); offline zizmor; staged Markdown; the Bash floor; Biome lint |
| `pre-push` | gitleaks over each outgoing ref range. No Semgrep, OSV-Scanner or Checkov |
| Full local gate | gitleaks over `refs/remotes/origin/main..HEAD` (`gate_secrets_scan_unpushed`), Semgrep `p/default`, OSV-Scanner over `package-lock.json`, Checkov on `config/aws/static-assets/template.json`, then the rest of the battery |
| Pull-request CI | one gitleaks range scan in the `ci` job, then Semgrep, OSV-Scanner and zizmor online, through `scripts/security-scan.sh` |

Semgrep needs semgrep.dev and OSV-Scanner needs api.osv.dev. Both fail closed when those hosts
cannot be reached, so the commit hook and `.git-hooks/pre-push` stay offline. `npm run gate` and
CI run both scans and never skip them. Checkov runs in the full local gate because this
repository has a CloudFormation template and no Terraform. It does not run in CI. Trivy stays
excluded (CVE-2026-33634). The full gate's gitleaks range uses the same log options as pre-push,
including `--root`, over the range CI selects for a pull request.

Never check out or execute third-party/fork PR code in a trusted clone; review its
diff through GitHub. Use a separate disposable environment when execution of
untrusted code has been explicitly authorized.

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
requests also run both scenario suites in CI's `scenario-tests` lane, which `ci` requires
on them ([CI and local review](ci-and-local-review.md#required-pr-checks)).
Repository auto-merge stays enabled. Rulesets are unchanged.

Preserve existing code-only Deploy, production-main-only Vercel and opt-in Preview
rules. Never trigger a preview merely to validate this migration. Verify the
intended deployment and exact-release sanity check when the repository requires them.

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
