# Your first project

Can the team write a greeting and prove it works? You'll ask for two files:
`greet.mjs` to print `Hello, world!` by default or `Hello, Ada!` when you
pass `Ada`, and `greet.test.mjs` to test both cases. Before the team starts,
you'll check what it agreed to deliver. At the end you'll open the files
and see whether a passing test really covers both greetings.

## Before you begin

Agents can run commands even as root and reach what the guest can reach.
That's why this is a throwaway project with no sensitive data, in one fresh
Ubuntu 24.04 LXC container that you isolate externally. Saivage doesn't
provide that isolation.

You'll need:

- **For the build:** Node 24 and npm 10 or 11 with native optional dependencies enabled.
- **For the team:** a private API key and access to a trusted Responses model
  with native tools, image input and known limits. No provider is included.
  [Step 3](#provider-routes-and-summary) explains how to check the fit.

On **that guest's desktop**, open a trusted browser and two Bash terminals
as `ubuntu`. Terminal **A** will build Saivage and stay open running the
server in the foreground. That leaves **B** free for checks and project Stop.

## 1. Build Saivage

**A:** You'll create the project beside the source checkout, so make sure
`/home/ubuntu` is writable and `/home/ubuntu/greeting` doesn't exist.
With the source in `/home/ubuntu/saivage-v3`, build it there:

```bash
cd /home/ubuntu/saivage-v3 &&
  npm ci &&
  npm --prefix web ci &&
  npm run build
```

Wait for the whole chain to exit successfully, including the build's smoke
checks. Fix any dependency or build failure before going further.

## 2. Create the project

**A:** `init` writes persistent project data in the current directory.
Failure can leave partial changes, and interruption or corruption can lose
data. Neither an error nor a missing response proves nothing happened.

::: warning If Saivage cannot tell whether a save took effect, stop immediately
For example, `PublicationOutcomeUnknownError` overrides **every** step below,
including troubleshooting and exit. Take no further action: no reading or
checking, retry, replay, logging, rollback, cleanup or ordinary shutdown.
See [publication uncertainty](../runbook/diagnosis.md#publication-uncertainty).
:::

Create the new directory and initialize it only if both directory commands succeed:

```bash
mkdir /home/ubuntu/greeting &&
  cd /home/ubuntu/greeting &&
  node /home/ubuntu/saivage-v3/bin/saivage.js init
```

Require exit 0 and both messages:

```text
Project layout initialized at /home/ubuntu/greeting
Configuration materialized from template classic-typed
```

If anything differs, including an existing directory, stop. Don't bypass
the guard, retry or delete files. For ordinary failures use
[startup diagnosis](../runbook/diagnosis.md#startup-does-not-reach-readiness).

The fresh default `classic-typed` leaves native Git off. In
`/home/ubuntu/greeting/.saivage/` you now have `saivage.yaml`, prompts in
`config/prompts/`, the project identity, a root work item (the `project`
card) and agent sessions. No team has started work.

## 3. Connect one model

**A:** Open `/home/ubuntu/greeting/.saivage/saivage.yaml` in your editor.
Use one model for the five jobs below and for summarizing older conversations
(`compaction`). The provider's own credentials serve as the implicit account.
Image support lets you keep the original tool permissions.

### Provider, routes and summary

Check the service before editing. It must support the
[Responses request format](../reference/configuration.md#public-responses-requests), native function tools
including `emit_result`, automatic tool choice with parallel calls disabled,
image inputs and up to 8,192 output tokens. Round 80% of its actual context
window down to a whole token: the result must exceed 8,192, and real requests
must [fit the remaining input space](configuration.md#wire-provider-routes-and-summary).
If capabilities, limits or credentials are uncertain, stop here.

In `/home/ubuntu/greeting/.saivage/saivage.yaml`, replace **only** the
three top-level sections below, once each, keeping
everything else. These are synthetic values, not a working service:

- Replace `https://provider.example.invalid/v1` with your trusted HTTPS base
  ending in `/v1`, not the full `/responses` endpoint.
- Replace every `trial-model` with the exact service model ID. Keep the
  local name `trial-provider` in both places.
- Replace `400000` and `65536` with the actual context and output limits.
  Keep `${TRIAL_PROVIDER_API_KEY}` literally as written. A missing variable
  expands to empty text; you'll supply it at launch.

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

Save the file with the three section names flush left.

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
      --project-root /home/ubuntu/greeting \
      --config /home/ubuntu/greeting/.saivage/saivage.yaml \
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
launch path with the top strip: **greeting** is just the final directory
name, not a unique identifier. In **Cockpit**, select the **project** root.
Expect a generic objective about defining and executing the greeting project,
a **stopped** runtime and no current work.
The runtime describes project execution; the card has its own state.
If anything differs, submit nothing. Check the target and
[browser connection](../runbook/diagnosis.md#unauthorized-ui-or-api).

## 6. Agree on the brief before starting work

**Sending chat can already spend money and change records**, even outside
a Run. Set provider spending limits where available and monitor charges.
Retries can continue indefinitely, charging again and growing disk use.
If a request waits, [check provider availability](../runbook/diagnosis.md#provider-unavailable-or-overloaded)
instead of resubmitting.

### Change only the assignment

In the Analyst panel paste this first message into **Ask the analyst…**
and choose **Send**. The address identifies the root's brief, not a file
to create alongside the program.

```text
Read record:///brief.md?card=project and check get_status({}).
Verify that the runtime is stopped and the brief is still the generic
initial brief (“Define and execute the greeting project.”) with no draft.
If you can't confirm both, change nothing and explain why.

Use write or edit at that URL to replace only the brief. The team's task:
Deliver only greet.mjs and greet.test.mjs for Node 24. Use no dependencies.
Do not publish or deploy. Both commands must exit 0. Standard output must
be exactly the greeting shown followed by one newline:
- node greet.mjs → Hello, world!
- node greet.mjs Ada → Hello, Ada!
In greet.test.mjs check both exit codes and both exact outputs.
Provide evidence that node --test greet.test.mjs passed.

Report whether the brief was accepted, refused or remains uncertain.
Don't repeat the update, implement anything, run tests or start work.
```

### Read what was saved

On `project`, refresh **Records & History** and check `brief.md`. In
**Evidence → Accepted record versions → brief.md**, choose **Load accepted
versions** and open the latest accepted version. A draft can coexist with
an older accepted brief. Neither a draft nor a chat promise is the assignment.

Check for just `greet.mjs` and `greet.test.mjs` for Node 24, no dependencies,
publishing or deployment, and these exact requirements:

| Command | Exit | Entire standard output |
| --- | --- | --- |
| `node greet.mjs` | 0 | `Hello, world!` followed by one newline |
| `node greet.mjs Ada` | 0 | `Hello, Ada!` followed by one newline |

The tests must check both exits and both exact outputs, with evidence of a
passing `node --test greet.test.mjs`. If anything differs, work has started,
the change is partial or the outcome is uncertain, **withhold Run**.

### Start this task

Only if you want the team to work autonomously on that accepted brief and
the runtime is still stopped, send this **separate** Analyst message:

```text
Start autonomous work only on the Node 24 greeting task I gave you.
Reread record:///brief.md?card=project and check get_status({}).
Check for a stopped runtime, no draft and a current accepted brief
matching my full assignment. If you can't confirm all three, explain
why and take no action.
Otherwise call start_project({}) once. Report whether it started,
was refused or is uncertain. Don't retry or try another way to start.
```

Look for `started: true` in the `start_project` tool result, then check
the runtime and actual progress in Cockpit. That result means the Run
started, not that it finished. [Read a refusal](../runbook/runtime-control.md#when-analyst-start-is-refused)
for its reason. A missing result leaves the outcome unknown; don't retry.

<a id="understand-one-result"></a>

## 7. Decide whether both greetings work

Start at **Cockpit → project → Overview**. If work is ongoing, waiting,
BLOCKED or FAILED, [choose what needs attention](operating.md#decide-what-needs-attention)
or [end the trial](#end-the-trial) unfinished. There's no fixed finish time.

Root DONE means the workflow accepted the project. Test that decision:

1. Compare the latest accepted `status.md` and any `review.md` with the
   brief. Follow the relevant child if the Planner delegated the work.
   A child's DONE covers only its assignment.
2. In **Files**, read both current files. Suppose a test compares only the
   first line. A second debug line violates the brief even if that test
   passes. If the tests omit Ada, the test requirement fails even if the
   program handles names.
3. In the participant's **Conversations**, expand the tool result for
   `node --test greet.test.mjs`. Look for completed passing tests and exit
   0, not a command request or process launch. **Executions** shows workflow
   actions, not ordinary agent commands. After a correction, look for the
   stronger assertions **and a fresh pass on those files**.

If the files meet the constraints, both exits and complete outputs are
demonstrated and findings resolved, the evidence supports accepting the
brief as met. A wrong line or missing test contradicts it. A missing or
stale result leaves the current behavior unproven, even with root DONE.
If the test skipped Ada, [follow that gap back to the team](operating.md#start-with-the-work-and-outcome).

### Check independently

In **B**, only if you've inspected and trust the code, verified the target
and established that the files are no longer changing, you can compare
the output byte for byte with `cmp` before running the tests:

```bash
(
  set -o pipefail
  cd /home/ubuntu/greeting &&
    node greet.mjs | cmp - <(printf 'Hello, world!\n') &&
    node greet.mjs Ada | cmp - <(printf 'Hello, Ada!\n') &&
    node --test greet.test.mjs
)
```

`cmp` includes the final newline. With `pipefail`, either a nonzero program
exit or a mismatch stops the chain before tests. Expect two silent checks,
then passing tests and exit 0. This check doesn't fix missing tests.

<a id="end-the-trial"></a>

## 8. End the trial

On an ordinary exit, finished or not, stop project execution first. The
[unknown-save rule](../runbook/diagnosis.md#publication-uncertainty) still
overrides shutdown.

**B:** `stop` searches upward and has no root flag. Require the exact
target and its YAML so you don't select a parent project:

```bash
cd /home/ubuntu/greeting &&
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
