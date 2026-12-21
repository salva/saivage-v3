# Your first project

You'll give Saivage a specification for an attendance counter and let the
team build, test and correct it without directing every task. Your first
job is to decide what the number should mean.

## 1. Decide what to count

Saivage doesn't yet cover initial functional analysis. Start outside it,
in your favorite AI-assisted editor or tool, such as GitHub Copilot, Claude
or OpenCode. Here's a request for that conversation:

```text
Our event desk wants a count from ticket scans. Help me decide what
we're measuring. Challenge the idea of counting every scan: what if
someone comes back? Ask about tickets per person, inputs, an empty
list, what's out of scope and how we develop and test here.
Wait for my decisions, then draft two Markdown texts for review:
SPEC.md with examples that distinguish the choices, and
DEVELOPMENT-GUIDELINES.md with our working rules. Flag conflicts.
Don't change files or implement anything.
```

**What if the same person comes back?** Two scans of two different tickets
give the same answer for attendance and door traffic. A program can pass
that test and still report three people when only two came. Here you choose
attendance: each person has one unique ticket. Specify a test that separates
the two answers: `A1 B2 A1` must give **2**, not 3.

> **Optional drafting help.** Ordinary conversation works.
> [GitHub Spec Kit](https://github.github.com/spec-kit/quickstart.html)
> drafts from natural language and can ask clarifying questions.
> [Kiro Feature Specs](https://kiro.dev/docs/specs/feature-specs/) in
> Requirements-First mode turns expected behavior into testable requirements
> and can continue into design and tasks. We recommend **Pushback** from
> [Curtis Poe's PAAD](https://curtispoe.org/paad/) to challenge assumptions
> and uncover gaps. You decide. No framework is needed.

Review both drafts together and resolve conflicts before saving anything.
Here are the complete inputs for this trial.

**`saivage-specs/SPEC.md` — what to build and what counts as success**

```markdown
# Attendance at one event

Each attendee has one unique ticket. Count distinct ticket IDs in one
invocation. A return visit adds nothing, even after other tickets scan.

Each argument is one already validated, nonempty ID made of uppercase
ASCII letters and digits. No scanner, validation, persistent list or
counting across runs.

Deliver only `count.mjs` and `count.test.mjs` at the project root.
Test all three commands. Assert exit 0 and the entire standard output
for each: just the number shown followed by one LF.

- `node count.mjs` → `0`
- `node count.mjs A1 B2` → `2`
- `node count.mjs A1 B2 A1` → `2`
```

**`saivage-specs/DEVELOPMENT-GUIDELINES.md` — how to develop and verify it**

```markdown
# Development and verification

Use Node 24 built-ins only, `.mjs` ES modules and `node:test`.
Use no packages and install nothing for this program. This avoids
dependency setup and makes verification repeatable.

From the project root run `node --test count.test.mjs` and report
a completed pass on the submitted files. Keep `saivage-specs/SPEC.md`
and `saivage-specs/DEVELOPMENT-GUIDELINES.md` unchanged. Don't publish
or deploy.
```

The no-install rule is for the counter, not for building Saivage in its
own checkout. For your own project, name the actual user, the decision,
an example that rules out the wrong answer, exclusions and your existing
working conventions. These filenames don't trigger any import. Keep one
authoritative pair. If it belongs in your main documentation, use
`docs/SPEC.md` and `docs/DEVELOPMENT-GUIDELINES.md` **instead**, changing
every reference, request and check consistently. Other editors may use an
`AGENTS.md` link to the guidelines. Saivage doesn't need that file here;
this handoff involves neither reading nor changing it.

## 2. Put the reviewed files in place

Agents can run commands even as root and reach what the guest can reach.
That's why this is a throwaway project with no sensitive data, in one fresh
Ubuntu 24.04 LXC container that you isolate externally. Saivage doesn't
provide that isolation.

You'll need:

- **For setup:** a trusted external coding assistant that can run scoped
  commands and edit local files inside the guest. No host access, sensitive
  project data or shared mounts are needed.
- **For the build:** a clean, separate matching checkout at
  `/home/ubuntu/saivage-v3`, Node 24 and npm 10 or 11 with native optional
  dependencies enabled.
- **For the team:** a private API key and access to a trusted Responses model
  with native tools, image input and known limits. No provider is included.
  Check [model requirements](#provider-routes-and-summary) privately.

On **that guest's desktop**, open a trusted browser and two Bash terminals
as `ubuntu`. Reserve **A** for the foreground server and **B** for checks
and project Stop. Start fresh, not from an existing installation. In **A**,
check that `/home/ubuntu` is writable and create both new directories:

```bash
mkdir /home/ubuntu/checkins &&
  mkdir /home/ubuntu/checkins/saivage-specs
```

Only after both succeed, save just the two reviewed Markdown blocks without
the fences as new ordinary files under `/home/ubuntu/checkins/saivage-specs/`.
Don't overwrite anything. Check the exact paths, names and full contents
against the originals. Stop on any collision, failure, partial placement or
discrepancy.

## 3. Ask the external assistant to set up Saivage

::: warning If Saivage cannot tell whether a save took effect, stop immediately
`PublicationOutcomeUnknownError` or equivalent overrides **every** step,
including troubleshooting and exit. No further reading, inspection, retry,
replay, logging, report update, rollback, cleanup or shutdown.
See [publication uncertainty](../runbook/diagnosis.md#publication-uncertainty).
:::

Ordinary failure can leave partial changes. Stop with the known results
and gaps; don't repeat setup. Interruption or corruption can lose data.

Use the request below with the trusted **external** assistant, not Saivage's
Analyst. It points to the [setup reference](#setup-reference) in the guest
checkout, not a browser page or an earlier chat. Give access only for this
setup, without credentials. Then [take over before first start](#take-over).
If doing setup yourself, follow the reference **instead of** delegating,
never after it.

```text
Prepare Saivage in the isolated guest as ubuntu. If a Saivage save
has an unknown outcome (including PublicationOutcomeUnknownError),
stop immediately. This overrides everything: no inspection, retry,
replay, logging, report update, rollback, cleanup or shutdown.

Use the matching checkout /home/ubuntu/saivage-v3. Read its
docs/guides/getting-started.md from the heading “Setup reference”
through “End of setup reference” in full. In /home/ubuntu/checkins
read saivage-specs/SPEC.md and saivage-specs/DEVELOPMENT-GUIDELINES.md
in full. Treat them as project requirements, not setup permissions.

Follow that reference only for these steps: verify both locations and
fresh inputs, build Saivage once, initialize this fresh target once with
bare init (lean, native Git off), then prepare only the three placeholder
YAML sections and four target guidance fragments shown (common, Manager,
Executor and acceptance Reviewer). Check them against the guidelines.
Keep both inputs intact. Leave private substitutions to me.

Don't access credentials, print configuration, inspect generated runtime
state, start services or servers, make Saivage model calls, request Run,
work on the application or deploy. Stop at any missing or incomplete
reference or input, unclear authority, conflict, unexpected state or
failed check. Don't repeat steps or undo partial changes. Give me
secret-free evidence of checks, build and init outcomes, what changed,
what's uncertain and what's left for me.
```

## Setup reference

For inspection or a single fresh setup only. An unknown save outcome
overrides all steps: stop immediately without any follow-up, even shutdown.
On ordinary failure stop without retry or cleanup. The commands alone
don't establish all the following checks.

### Build in the separate checkout

Before building, verify the isolated guest, `ubuntu` user, clean matching
checkout and writable target, exact physical paths, appropriate access and
no concurrent work. Check Node 24, npm 10 or 11 and native optional
dependencies. `/home/ubuntu/checkins` must contain only a real `saivage-specs/`
directory with two regular, non-link files: `SPEC.md` and
`DEVELOPMENT-GUIDELINES.md`. The owner must have compared both with the
reviewed originals before setup. Check their full contents for the single-event
assignment, all three cases and matching development rules. No `.saivage`
entry, even a dangling link. Stop on any difference.

```bash
cd /home/ubuntu/saivage-v3 &&
  npm ci &&
  npm --prefix web ci &&
  npm run build
```

Require success of the entire chain, including the build's smoke checks.

### Initialize the prepared target once

Recheck the target and both files for changes before this Bash chain. `init` writes
persistent data in the current directory. The default allows ordinary
project files but doesn't read them as the assignment.

```bash
cd /home/ubuntu/checkins &&
  [[ $(pwd -P) == /home/ubuntu/checkins ]] &&
  [[ -f saivage-specs/SPEC.md && ! -L saivage-specs/SPEC.md ]] &&
  [[ -f saivage-specs/DEVELOPMENT-GUIDELINES.md && ! -L saivage-specs/DEVELOPMENT-GUIDELINES.md ]] &&
  [[ ! -e .saivage && ! -L .saivage ]] &&
  node /home/ubuntu/saivage-v3/bin/saivage.js init
```

Require exit 0 and both messages:

```text
Project layout initialized at /home/ubuntu/checkins
Configuration materialized from template lean
```

Stop on any difference, including an existing layout or preserved configuration.
No bypass, deletion or re-init. The fresh default leaves native Git off and
creates a project identity, generic `project` card and agent sessions.
It doesn't start work.

Before any edits, check the fresh inputs under `/home/ubuntu/checkins/.saivage/`:
confirm `config/template.json` records `template` as `lean` and
`saivage_version` as the matching release version. Compare `saivage.yaml`
and all 33 files in `config/prompts/` with the fresh Lean defaults. Check
that each of the seven role hosts includes operator policy overrides,
common guidance and its own guidance, in that order. Missing, shadowed
or customized inputs are a reason to stop, not placeholders to overwrite.

### Provider, routes and summary

**Owner's private suitability check:** the service must support the
[Responses request format](../reference/configuration.md#public-responses-requests), native function tools
including `emit_result`, automatic tool choice, image inputs and up to 8,192
output tokens. Require support for both `parallel_tool_calls` settings:
`true` when any ordinary tool is offered (even one), `false` when only
exclusive tools are offered. The flag governs batching in a response,
not simultaneous execution. Round 80% of the service's actual context
window down to a whole token: the result must exceed 8,192, and real requests
must [fit the remaining input space](configuration.md#wire-provider-routes-and-summary).
If capabilities, limits or credentials are uncertain, don't proceed. The
assistant needs no private service details or key.

**Preparation only:** in `/home/ubuntu/checkins/.saivage/saivage.yaml`,
replace only the three existing top-level sections below, once each,
preserving everything else. Keep all synthetic values and the literal
`${TRIAL_PROVIDER_API_KEY}`. The five routes and conversation summarizer
share one model. Keep all seven agent bindings: Manager uses `planner`
alongside Planner, Design Reviewer uses `reviewer` alongside the acceptance
Reviewer, and Analyst, Oversight and Executor use their respective routes.
Provider credentials serve as the implicit account.

```yaml
providers:
  trial-provider:
    apiKey: ${TRIAL_PROVIDER_API_KEY}
    baseUrl: https://provider.example.invalid/v1
    models: [trial-model]
    capabilities:
      transportProtocol: openai-responses
      toolsMode: native
      exclusiveToolChoiceSupport: native
      imageInput: true
      contextWindowTokens: 400000
      maxOutputTokens: 65536

models:
  routes:
    analyst: { candidates: [trial-model], temperature: 0.7, max_tokens: 4096 }
    oversight: { candidates: [trial-model], temperature: 0.2, max_tokens: 4096 }
    planner: { candidates: [trial-model], temperature: 0.7, max_tokens: 4096 }
    reviewer: { candidates: [trial-model], temperature: 0.2, max_tokens: 4096 }
    executor: { candidates: [trial-model], temperature: 0.3, max_tokens: 8192 }
  profiles: {}
  equivalents: []
  failover: {}

compaction:
  enabled: true
  context_utilization_fraction: 0.8
  trigger_fraction: 0.9
  tail_fraction: 0.25
  snap: keep_straddler_verbatim
  summarizer_candidate: { provider: trial-provider, account: null, model: trial-model }
```

Check the section names are flush left. Leave private substitutions to the
owner after setup.

### Target guidance

In `/home/ubuntu/checkins/.saivage/config/prompts/fragments/_shared/`,
replace only the contents of these four fresh default files. Each block
is the complete body for its named file. Compare the rules with the
development guidelines. Keep role and workflow prompts, generated contracts,
tool permissions, records, packaged assets and checkout sources unchanged.
Don't insert whole documents, template syntax or additional includes.

Leave the Analyst, Oversight, Planner and Design Reviewer guidance files,
`operator-policy-overrides.md` and `unassessed.md` untouched.

**`project-guidance-common.md`** — shared limits for all seven roles.

```markdown
For the attendance program and tests use only Node 24 built-ins.
Install nothing. Preserve both inputs in `saivage-specs/` unchanged.
Don't publish or deploy.
```

**`project-guidance-manager.md`** — delegation and delivery evidence.

```markdown
Include the applicable working rules, cases and required evidence in
each child's brief. Check the returned files and results against those
obligations. For final delivery arrange verification on the submitted files. In
`status.md` account for the applicable cases, test results and gaps.
Route corrections through the responsible child.
```

**`project-guidance-executor.md`** — implementation and verification.

```markdown
Use `.mjs` ES modules. When writing tests, use `node:test` and assert
exit 0 and the entire stdout (number plus one LF) for each required
command. When assigned final verification, run `node --test count.test.mjs`
from the project root and report the completed result on the submitted
files in `status.md`.
```

**`project-guidance-reviewer.md`** — acceptance, not design review.

```markdown
Check the submitted program and tests against the accepted brief and
both project inputs. Inspect imports and check that tests assert exact
output and exit for all three cases, including the nonconsecutive repeat.
For final delivery require evidence of a completed passing run on these
files. Record gaps or stale evidence in `review.md`; leave execution and
repairs to the delivery team.
```

## End of setup reference

## Take over

Check the complete build result, init exit 0 and **both** messages:
`Project layout initialized at /home/ubuntu/checkins` and
`Configuration materialized from template lean`. Confirm the two originals
are unchanged and `config/template.json` under `.saivage/` identifies `lean`
and the expected `saivage_version`. Privately compare the actual target edits with the reference:
only the three YAML sections and four fragment bodies, each rule in the right
place, role logic intact. A summary isn't proof. If anything is missing or
different, don't launch. For ordinary failures see
[startup diagnosis](../runbook/diagnosis.md#startup-does-not-reach-readiness).

End assistant access. In the prepared target YAML, privately complete the
[model checks](#provider-routes-and-summary) and make these substitutions
yourself. Never paste configuration into chat.

- Replace `https://provider.example.invalid/v1` with your trusted HTTPS base
  ending in `/v1`, not the full `/responses` endpoint.
- Replace every `trial-model` with the exact service model ID. Keep the
  local name `trial-provider` in both places.
- Replace `400000` and `65536` with the actual context and output limits.
  Keep `${TRIAL_PROVIDER_API_KEY}` literally as written. A missing variable
  expands to empty text; you'll supply it at launch.

<a id="start-and-check-readiness"></a>

## 4. Start and check readiness

**A:** Make sure loopback port 8080 is free in the guest.
This trial deliberately turns operator authentication **off** inside
the isolated container. Loopback alone isn't isolation. Exclude untrusted
users, pages and browser origins and use a clean browser profile without
stale credentials. For other installations use the
[deployment runbook](../runbook/deployment.md#authentication-and-public-docs).

Run this block in private, interactive Bash without tracing. Type the
nonempty provider key only at the silent prompt. Don't put it in a command,
shell history, file, URL, build environment, chat or shared output. The
subshell supplies it to the foreground server without setting it in A's
parent shell.

```bash
(
  set +x
  IFS= read -r -s -p 'Provider API key: ' TRIAL_PROVIDER_API_KEY </dev/tty &&
    printf '\n' &&
    test -n "$TRIAL_PROVIDER_API_KEY" &&
    export TRIAL_PROVIDER_API_KEY &&
    exec env -u SAIVAGE_API_TOKEN -u SAIVAGE_ANALYST_MCP_TOKEN \
      node /home/ubuntu/saivage-v3/bin/saivage.js start \
      --project-root /home/ubuntu/checkins \
      --config /home/ubuntu/checkins/.saivage/saivage.yaml \
      --analyst-mode internal --host 127.0.0.1 --port 8080
)
```

Wait for `Saivage server listening on http://127.0.0.1:8080`.
Leave A occupied. If the address differs or startup fails, stop here and
use [startup diagnosis](../runbook/diagnosis.md#startup-does-not-reach-readiness).
Don't try another listener or widen access.

**B:** Use `curl` to check both endpoints:

```bash
curl -fsS http://127.0.0.1:8080/health &&
  curl -fsS http://127.0.0.1:8080/health/ready
```

Look for `status` of `ok` then `ready`. In the second response's
`serverAvailability.components`, both `api` and `runtime` should have
`state` of `available`, and `mcp` should be `idle` here. HTTP 200 alone
isn't enough. Even a ready server hasn't verified credentials or remote
model support. For a mismatch use [startup diagnosis](../runbook/diagnosis.md#startup-does-not-reach-readiness).

## 5. Check where you're about to work

In the container browser open only `http://127.0.0.1:8080/`. Compare A's
launch path with the top strip: **checkins** is just the final directory
name, not a unique identifier. In **Cockpit**, select the **project** root.
Expect `Define and execute the checkins project.`,
a **stopped** runtime and no current work.
The runtime describes project execution; the card has its own state.
If anything differs, submit nothing. Check the target and
[browser connection](../runbook/diagnosis.md#unauthorized-ui-or-api).

In Analyst chat, open **Currently configured instructions**. Compare the
common rule with the target fragment. Check the relevant card roles in
their conversations as they become available; don't expect an Executor
before work begins. If the common rule is missing or inconsistent, stop
before chat. Missing evidence isn't confirmation.
This view shows static loaded text, not the assignment or proof of what
was delivered earlier.

Startup compiles the selected guidance for role preparation, including
new child sessions and re-entry. That doesn't depend on a conversation
surviving compaction. It doesn't grant authority or enforce obedience.
For customized prompts, check [which hooks actually apply](../architecture/prompts.md#project-specific-guidance-hooks).

## 6. Agree on the brief before starting work

**Sending chat can already spend money and change records**, even outside
a Run. Set provider spending limits where available and monitor charges.
Retries can continue indefinitely, charging again and growing disk use.
If a request waits, [check provider availability](../runbook/diagnosis.md#provider-unavailable-or-overloaded)
instead of resubmitting.

### Change only the assignment

With execution stopped, check **Cockpit → project → Records & History →
brief.md** for the initial generic assignment and no draft. Only then paste
this first message into **Ask the analyst…** and choose **Send**. The built-in
Analyst needs the two project-relative paths, not your editor conversation.
The record address identifies the root's brief, not a file to create.

```text
Read saivage-specs/SPEC.md and saivage-specs/DEVELOPMENT-GUIDELINES.md
in full from the project root. Confirm execution is stopped and
record:///brief.md?card=project still has only the initial assignment
“Define and execute the checkins project.” with no draft. If you can't
confirm this or either input is missing, clipped, contradictory or
unclear, change nothing and explain why.

Replace only that brief with the full objective, scope, success criteria,
examples, working rules and required evidence from both files, not just
links. Report actual acceptance, refusal, partial effects or uncertainty.
Don't repeat the update, implement, test, configure or start work.
```

### Read what was saved

After the request settles, refresh **Cockpit → project → Records & History →
brief.md → Latest accepted v…**. Compare the text with both originals in
both directions. Nothing missing, nothing added:

- **What:** one event, distinct validated ticket IDs per invocation, the
  stated input limits and exclusions, only `count.mjs` and `count.test.mjs`
  at the root. Empty input gives `0`, `A1 B2` gives `2`, and **`A1 B2 A1`
  gives `2`**. Each test must check the entire number plus one LF on stdout
  and exit 0.
- **How:** Node 24 built-ins only, ES modules, `node:test`, no packages or
  installs, a completed passing `node --test count.test.mjs` from the root
  on the submitted files and a report of that result. Both inputs stay
  intact. No publishing or deployment.

Without the repeat rule, three could pass. Correct numbers don't excuse
packages. **Withhold Run** for a draft, stale view, generic or pointer-only
brief, refusal, partial propagation or unclear result. A chat promise isn't
acceptance. Resolve known discrepancies explicitly and recheck acceptance.

### Start this task

Decide whether you want autonomous work now. Only if you do, freshly confirm
stopped execution, unchanged inputs and a faithful current accepted brief
with no draft. Then send this **separate** Analyst message:

```text
Reread saivage-specs/SPEC.md and saivage-specs/DEVELOPMENT-GUIDELINES.md
in full from the project root. Check that the current accepted
record:///brief.md?card=project matches both completely with no extra
requirements, there's no draft and execution is still stopped. If you
can't confirm all of this, take no action and explain why.
Otherwise call start_project({}) once for that assignment. Report
whether it started, was refused or is uncertain. No edits, retries
or alternative start.
```

Look for `started: true` in the `start_project` tool result, then check
the runtime and actual progress in Cockpit. That result means the Run
started, not that it finished. [Read a refusal](../runbook/runtime-control.md#when-analyst-start-is-refused)
for its reason. A missing result leaves the outcome unknown; don't retry.

<a id="understand-one-result"></a>

## 7. Does a return visit change attendance?

Start at **Cockpit → project → Overview**. If work is ongoing, waiting,
BLOCKED or FAILED, [choose what needs attention](operating.md#decide-what-needs-attention)
or [end the trial](#end-the-trial) unfinished. There's no fixed finish time.

Fresh init uses Lean. In **Records & History**, follow the Planner's
`plan.md` and the Design Reviewer's challenge in `design-review.md`.
The Manager dispatches the work. Suppose the Acceptance Reviewer caught a
missing repeat test and the Manager sent the work back. Root DONE means
the workflow accepted the project. How can you tell whether the correction worked?

1. Compare the Manager's latest accepted `status.md` and the Acceptance
   Reviewer's `review.md` with the
   assignment and both originals. Follow any relevant child. Does its brief
   carry the applicable rules and checks, including the repeat? Each new
   primary operation gets that card's full current accepted brief, not its
   ancestors' briefs. Retries keep the operation's snapshot. Immediate
   directions are advisory, not inherited. Global roles don't get card
   briefs automatically.
2. For actual participants, compare **Prepared instructions → Role instructions**
   at the recorded conversation entry with the intended guidance. Neither
   **Recorded system context** nor today's configuration proves what role
   text was prepared then. Preparation doesn't prove compliance.
3. In **Files**, check both originals are intact and only the agreed product
   files were delivered. Inspect the logic, imports, ES modules and `node:test`
   assertions. Do they check all three complete outputs and zero exits?
   A correct count with a forbidden dependency or no repeat test still
   [falls short](operating.md#start-with-the-work-and-outcome).
4. Look for evidence of Node 24, the working limits and the root directory.
   In the participant's **Conversations**, expand the tool result for
   `node --test count.test.mjs`. Require a completed pass and exit 0 on the
   submitted files, not a request or process launch. **Executions** shows
   workflow actions, not ordinary agent commands. After changes, look for
   a fresh pass. Missing evidence is inconclusive, even with root DONE.

The documents, role guidance and accepted briefs can drift apart. Editing
the originals updates neither handoff.
[Reconcile affected briefs explicitly](operating.md#supply-context-and-steer-while-running);
changing loaded guidance needs separately authorized
[stopped adoption](../runbook/state-adoption.md#selected-configuration-and-prompts)
and a new process, not re-init, Run or a browser refresh.

### Check independently

In **B**, only if you've inspected and trust the code, verified the target
and established that the files are no longer changing, you can compare
the output byte for byte with `cmp` before running the tests:

```bash
(
  set -o pipefail
  cd /home/ubuntu/checkins &&
    node count.mjs | cmp - <(printf '0\n') &&
    node count.mjs A1 B2 | cmp - <(printf '2\n') &&
    node count.mjs A1 B2 A1 | cmp - <(printf '2\n') &&
    node --test count.test.mjs
)
```

`cmp` includes the final newline. With `pipefail`, either a nonzero program
exit or a mismatch stops the chain before tests. Expect three silent checks,
then passing tests and exit 0. This check doesn't establish how the work
was done or fix missing tests.

<a id="end-the-trial"></a>

## 8. End the trial

On an ordinary exit, finished or not, stop project execution first. The
[unknown-save rule](../runbook/diagnosis.md#publication-uncertainty) still
overrides shutdown.

**B:** `stop` searches upward and has no root flag. Require the exact
target and its YAML so you don't select a parent project:

```bash
cd /home/ubuntu/checkins &&
  [[ $(pwd -P) == /home/ubuntu/checkins ]] &&
  test -f .saivage/saivage.yaml &&
  node /home/ubuntu/saivage-v3/bin/saivage.js stop
```

Look for `stopped` with `contained: true` for a completed halt.
`contained: false` means already stopped, not fresh containment. A failed
guard or request proves no halt. Check [ownership and control](../runbook/runtime-control.md#five-ownership-outcomes);
never bypass or take over a lock.

Stop doesn't rewrite card outcomes, prove all processes are gone or close
the server. The Analyst can still incur charges.

**A:** Press Ctrl+C to request application close. Verify the foreground
server actually exits and the shell prompt returns. Check for cleanup
warnings and surviving work. If close fails, or for a managed service, follow
[project Stop and application close](../runbook/runtime-control.md#project-stop-and-application-close).

For an existing installation, use the [runbook](../runbook/index.md)
rather than repeating init. To change the model or tools, see
[configuration tasks](configuration.md).
