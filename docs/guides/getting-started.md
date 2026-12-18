# Your first project

Give Saivage an empty directory and a small Node 24 assignment. Look for two
files: `greet.mjs`, which greets the world or a named person, and
`greet.test.mjs`, which checks both cases. You'll verify the assignment **before**
authorizing work, then judge the files and test evidence yourself.

For an existing installation use the [runbook](../runbook/index.md), not init.
For background see [how the team works](../overview.md).

## Before you begin

Use an externally isolated guest, normally LXC. Saivage neither creates nor
verifies isolation. Agents are trusted: they can edit files, run commands
even as root and use Git or network access available to them. A disposable
target protects neither the host nor other reachable resources. Exclude
untrusted users and browser origins; loopback alone is insufficient. This
trial deliberately disables operator authentication **only inside that boundary**.
For a managed installation see the [separate setup task](https://github.com/salva/saivage-v3/blob/master/README-IF-YOU-ARE-AN-AI.md).

Confirm permission separately for installation, target writes, server and
browser access, provider calls, autonomous work, independent checks and shutdown.
Init writes durable state; interruption or corruption can lose data. Use no
sensitive project material. Have a qualified Responses endpoint and private
API key. Monitor charges and set provider-side limits where possible:
token budgets aren't spending caps. An outage can mean indefinite retries,
repeated charges and growing evidence on disk. Even before Run or after
project Stop, Analyst submissions can invoke models and tools.

::: warning Publication uncertainty overrides every step below
If a Saivage-owned publication may have taken effect but its outcome is unknown,
stop immediately. No follow-up read, retry, cleanup, rollback or further effects,
including ordinary troubleshooting or shutdown. See [publication uncertainty](../runbook/diagnosis.md#publication-uncertainty).
:::

Use Bash in **guest A** for setup and the foreground server, **guest B** for
health, optional checks and Stop. Use the **host** for the optional forward and
browser, or browse inside the guest. Replace each absolute path in each block
with the same verified guest path. Run whole blocks, checking success before
moving on. For ordinary unfinished work you can [end the trial](#end-the-trial).

## 1. Build the application

**Guest A.** Use Node `>=24 <25`, npm `>=10 <12` and the Saivage source
checkout, separate from the target.

```bash
cd "/absolute/path/to/saivage-v3" &&
  npm ci &&
  npm --prefix web ci &&
  npm run build
```

Expect a successful server, UI and documentation build including smoke checks.
If any step fails, resolve the checkout, engine or dependency problem before init.

## 2. Initialize the disposable target

**Guest A.** Choose the [profile](configuration.md#choose-a-fresh-profile)
now. This trial uses the fresh default `classic-typed`, native Git off.
Choose a **new** directory outside the checkout under an existing approved
parent. Init acts on its exact working directory, not Start's root or YAML
selectors. Don't bypass a failed directory creation or change.

```bash
SAIVAGE_BIN="/absolute/path/to/saivage-v3/bin/saivage.js"
TARGET_PROJECT="/absolute/path/to/disposable-target"
mkdir -- "$TARGET_PROJECT" &&
  cd -- "$TARGET_PROJECT" &&
  node "$SAIVAGE_BIN" init
```

Require exit 0 and **both** `Project layout initialized at` with the expected
canonical target path and `Configuration materialized from template classic-typed`.
This creates `.saivage/saivage.yaml`, prompts under `.saivage/config/prompts/`,
project identity, the root card and configured sessions. It starts no Run.
If anything fails, looks pre-existing or names another path, stop. Init may
have written files. [Diagnose](../runbook/diagnosis.md#startup-does-not-reach-readiness);
don't continue, clean up or blindly retry.

## 3. Bind models and credentials

**Guest A.** In the new target follow [Wire provider, routes and summary](configuration.md#wire-provider-routes-and-summary),
including the [text-only edit](configuration.md#text-only-trial) if needed.
Return here after checking all five routes and the fixed summary candidate.
Supply `TRIAL_PROVIDER_API_KEY` privately to the actual process, never in the
command, output or source control. A missing variable substitutes empty text;
a successful load can warn but cannot confirm access. If capabilities, limits
or credentials are uncertain, resolve them before starting.

<a id="start-and-check-readiness"></a>

## 4. Start, then check readiness

**Guest A.** Confirm confinement and [browser access](../runbook/deployment.md#browser-access-across-namespaces)
first. Use no external Analyst settings. The command pins both selectors
against inherited defaults, selects the internal Analyst and **unsets**, rather
than blanks, the operator token. For other deployments follow
[authentication requirements](../runbook/deployment.md#authentication-and-public-docs).

```bash
SAIVAGE_BIN="/absolute/path/to/saivage-v3/bin/saivage.js"
TARGET_PROJECT="/absolute/path/to/disposable-target"
env -u SAIVAGE_API_TOKEN -u SAIVAGE_ANALYST_MCP_TOKEN \
  node "$SAIVAGE_BIN" start \
  --project-root "$TARGET_PROJECT" --config "$TARGET_PROJECT/.saivage/saivage.yaml" \
  --host 127.0.0.1 --port 8080 --analyst-mode internal
```

Wait for `Saivage server listening on http://127.0.0.1:8080` and leave A
open. If the address differs or binding fails, stop here; check A's diagnostics
and selected inputs, not another listener.

**Guest B.** With curl available, check both public endpoints:

```bash
curl -fsS http://127.0.0.1:8080/health &&
  curl -fsS http://127.0.0.1:8080/health/ready
```

Require success, readiness `status: ready` and no failed components in
`serverAvailability.components`. HTTP 200 alone isn't enough. On failure use
[startup diagnosis](../runbook/diagnosis.md#startup-does-not-reach-readiness).

## 5. Inspect before starting work

**Guest browser:** open `http://127.0.0.1:8080/` directly. **Host browser:**
host loopback is different. Only with separately authorized, already available
guest SSH, substitute the verified guest and account in a **host terminal**:

```bash
timeout -k 5s 3600s ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:18080:127.0.0.1:8080 user@verified-guest
```

Keep the forward open and browse `http://127.0.0.1:18080/` on the host.
It expires after an hour without stopping Saivage. If unavailable, use the
confined guest browser or stop; don't widen the bind or open firewall access.

Use a clean trusted browser origin without stale credentials. Check the
displayed project identity against your target and init report, select
`project` in Cockpit and verify the generic objective and **stopped** runtime
with no active work. A public `/docs/` page proves none of this. If identity
or state differs, submit nothing; verify target and connection. For unexpected
[authorization errors](../runbook/diagnosis.md#unauthorized-ui-or-api), don't
relax controls. The browser has no sign-in screen; [bearer setup](../runbook/deployment.md#browser-credential-setup)
is separate. Never put a token in a URL.

## 6. Supply an objective, then explicitly Run

**First Analyst submission — change the brief only.** Init already accepted a
generic objective. The default Analyst can replace it with a permitted `write`
or `edit` at `record:///brief.md?card=project`. This interaction can incur
charges and change the record; it isn't a preview.

```text
Change only the root brief. Read record:///brief.md?card=project
If it isn't the generic initial brief or execution isn't stopped,
stop and explain. Otherwise use write or edit at that URL to replace
the generic assignment with these requirements:

In this empty target, deliver only greet.mjs and greet.test.mjs
for Node 24. Use no dependencies. Do not publish or deploy.
Each command must exit 0 and print exactly one line:
- node greet.mjs → Hello, world!
- node greet.mjs Ada → Hello, Ada!
Test both exit codes and exact outputs in greet.test.mjs.
Run node --test greet.test.mjs and provide evidence that it passed.

Report the brief update result. Do not implement, run tests or
start project execution in this exchange.
```

**Stop and read the accepted assignment.** On `project`, refresh **Records &
History** and check `brief.md`. In **Evidence → Accepted record versions**,
choose **Load accepted versions** for that record and open the latest accepted
version. Compare its contents, not a draft, stale preview, revision counter
or chat promise, with these criteria:

- Node 24, no dependencies, only `greet.mjs` and `greet.test.mjs` as deliverables.
  No publishing or deployment.
- `node greet.mjs` exits 0 with exactly one line `Hello, world!`;
  `node greet.mjs Ada` exits 0 with exactly one line `Hello, Ada!`.
- Tests cover both cases and `node --test greet.test.mjs` passes.

If anything differs or work already started, withhold Run. Resolve the
discrepancy and recheck the accepted text and runtime.

**Second Analyst submission — Run.** Send separately only after the owner
agrees to that accepted brief and authorizes autonomous execution.

```text
I approve the accepted Node 24 greeting brief on project and
authorize autonomous execution now. Verify that the current
accepted brief still matches the assignment above and execution
is stopped. If either check fails, stop and explain.
Otherwise call start_project({}) once. Report the launch result,
including any refusal or uncertainty. Do not retry.
```

Check the `start_project` tool result for `started: true` and compare the
actual runtime and current work. Admission isn't completion. A missing result
isn't permission to repeat the call. For a [refusal](../runbook/runtime-control.md#when-analyst-start-is-refused)
read the reason before deciding what to do next.

<a id="understand-one-result"></a>

## 7. Follow autonomous work and understand one result

1. In **Cockpit → Overview**, start at `project`. Follow any relevant child.
   Planner may delegate, seek review or arrange corrections; no fixed tree,
   additional review or finish time is promised.
2. Compare the accepted `status.md` in **Records & History** with the brief.
   Use **Evidence → Load accepted versions** for exact versions, including any
   `review.md`. Which findings remain open?
3. In **Files**, inspect both target files. Does the program produce each
   exact line? Do the tests check both exits and outputs? In **Conversations**
   find the relevant agent tool results, including the settled test result,
   not just the command or a launch acknowledgment. **Executions** covers
   workflow actions, not ordinary agent tool calls.
4. Return to the root. A DONE child establishes only local acceptance. Root
   DONE is the workflow's whole-project decision, not proof the files work.
   Compare it with both outputs, passing tests and resolution of findings.

**Optional independent check, guest B.** Only after inspecting and trusting
the code, with separate permission and no concurrent changes, run in Bash
with Node 24 in the verified guest target:

```bash
TARGET_PROJECT="/absolute/path/to/disposable-target"
cd -- "$TARGET_PROJECT" &&
  plain=$(node greet.mjs && printf '.') &&
  [[ "$plain" == $'Hello, world!\n.' ]] &&
  named=$(node greet.mjs Ada && printf '.') &&
  [[ "$named" == $'Hello, Ada!\n.' ]] &&
  node --test greet.test.mjs
```

The dot preserves trailing newlines for comparison. Expect both silent checks
to succeed, the tests to run and pass, and exit 0. A failed comparison stops
the chain before tests. Missing evidence stays unknown; don't infer success.

Ongoing work may continue within authority or you can end it now. For BLOCKED,
read the missing input or decision and [steer through the Analyst](operating.md#supply-context-and-steer-while-running)
if appropriate. For FAILED, retain the failure and unresolved scope; don't
replay an uncertain operation. See the [evidence runbook](../runbook/evidence.md).

<a id="end-the-trial"></a>

## 8. End the trial

For an ordinary finish **or unfinished trial**, use a fresh **guest B** shell.
Verify both paths. Stop has no root flag: it searches up from the current
directory, so require the exact target YAML first to avoid selecting an ancestor.

```bash
SAIVAGE_BIN="/absolute/path/to/saivage-v3/bin/saivage.js"
TARGET_PROJECT="/absolute/path/to/disposable-target"
cd -- "$TARGET_PROJECT" &&
  test -f .saivage/saivage.yaml &&
  node "$SAIVAGE_BIN" stop
```

Only a verified live lock delegates through its published endpoint and auth.
Look for stopped with `contained: true` for completed containment. Already
stopped with `contained: false` is not new containment. A failed guard,
unavailable control or failed request proves no halt. Follow the
[ownership outcomes](../runbook/runtime-control.md#five-ownership-outcomes);
never bypass or take over a lock.

Stop contains project work, not necessarily every process. Durable cards can
still say `running`. The server, Analyst and listeners remain available.
Separately request application shutdown with Ctrl+C in **guest A**, verify
actual termination and check for surviving processes. Close any **host**
forward with Ctrl+C and verify it ended. For failures or a managed service
follow [project Stop and application close](../runbook/runtime-control.md#project-stop-and-application-close).
If retaining the trial, use a sensitive [complete stopped backup](../runbook/deployment.md#offline-exclusion-and-complete-backups).
Don't delete generated files to force startup.

## If a step fails

For ordinary failures only, use the [configuration lookup](../reference/configuration.md)
for YAML, tool or model binding errors. For failed calls or long waits check
System errors and [provider availability](../runbook/diagnosis.md#provider-unavailable-or-overloaded)
before submitting more work. For lock or readiness problems use
[startup diagnosis](../runbook/diagnosis.md#startup-does-not-reach-readiness),
not restart loops. For incompatible or damaged data use the
[adoption decision](../runbook/state-adoption.md#choose-the-operation), not another init.

Next: [follow work and outcomes](operating.md), [configure capabilities](configuration.md)
or [develop Saivage](development.md).
