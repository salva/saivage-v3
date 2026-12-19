# Control project work and server lifetime

Do you want to hold the next model call, end this Run, or take the server
down? Only the last of those closes the Analyst and listeners.

**Exception:** an uncertain Saivage publication, move, truncation or related
durability or release failure overrides even safety Stop. [Stop immediately](./diagnosis.md#publication-uncertainty):
no further read, inspection, logging, report, effect, retry, replay,
reconciliation, rollback, cleanup or release.

## Choose the control

Check the project and fresh runtime state. For CLI controls, [verify the
owner](#five-ownership-outcomes) first.

- **Hold future autonomous provider calls:** [Pause](#run-and-pause) with
  `pause_runtime({})` or `saivage pause`. A retry can keep costing money
  indefinitely. Only `paused` lets `resume_runtime({})` or `saivage resume`
  continue the same Run.
- **End project execution:** [Stop](#project-stop-and-application-close)
  with `stop_project({})` or `saivage stop`. Read `contained`. The global
  Analyst can still incur charges.
- **End the application:** [close the foreground process or exact service](#close-the-application).
  To replace it instead, use [confirmed server restart](#confirmed-server-restart).

To share information without requesting action, [publish a project notice](#publish-a-project-notice).
To change course without ending work, [steer the team](#steering-and-cancellation).
If work ended unexpectedly, [decide who can continue](#decide-who-can-continue)
before asking for another Run.

### HTTP control requests

HTTP Pause/Resume/Stop must **omit body and JSON Content-Type**. Any payload is
400 before control mutation. Restart alone uses exact JSON
`{"confirmation":"RESTART SERVER"}`. Analyst controls use their discovered tool
schemas. Wrong-state Pause/Resume are ordinary failed tool results; Stop joins its
existing halt including closing/error cases. Stopped needs Run, not Resume.

## Decide who can continue

Start with the exact card, current runtime and dated evidence, not just
the last line of chat. If a failed root might be under strict incident
handling, stop for the incident owner's determination **before** ordinary
inspection or intervention. FAILED alone isn't that diagnosis.

**A tool call lost its answer.** Unless the fatal exception above applies,
compare the [recorded result](./evidence.md#choose-the-evidence-surface)
with current evidence of effects. A command may have changed files before
the interruption. Withhold dependent work that would be unsafe either way.
Leave the effects unresolved if you can't tell. [Session recovery](#startup-and-run-recovery)
can record a failure without answering that question. STOPPED needs no reopen.

**A child failed or needs correction.** If the assignment stands, take the
specific gap to the active parent (Planner, or Manager in `lean`). It can
reopen its authorized immediate DONE or FAILED child once that child has
no activation owner. Verify CHANGED; activation with fresh direction is
separate. For BLOCKED, resolve the obstacle first. The parent can activate
directly when progress is possible. No edit or notification is needed to
manufacture a transition.

**The root won't start.** For an ordinary DONE or FAILED `project`, assess
the remaining work first. Leave a satisfactory result alone. With unchanged
requirements and authority to continue, the Analyst can use
`reopen_card({cardId:'project'})` while stopped or fully paused. Verify
success and CHANGED. Reopening doesn't launch anything. A paused Run still
needs Resume. For a new Run check `get_status` afresh for **stopped**, then
use separately authorized `start_project({})`. One request can already cover
both operations. An actionable BLOCKED root can enter directly on Run.
CANCELLED cannot reopen; ask the project owner how to proceed.

**The incident owner has diagnosed a strict failed root.** Use only the
[stopped incident procedure](#reopen-a-failed-root-then-explicitly-run).
Missing proof blocks it; don't fall back to ordinary reopening.

### When Analyst Start is refused

`start_project` success proves launch, not completion. Expected refusal returns an
ordinary settled failed tool result with `status`, `started:false`, `stopped` and
`refusal.reason`; the Analyst can explain it and continue in the same turn.

- `root_not_startable` includes `card_id:'project'` and the observed terminal
  `card_status`. No launch. [Distinguish ordinary assessment from a strict incident](#decide-who-can-continue).
- CANCELLED is not startable or reopenable by this operation. Ask the operator
  for the intended disposition; do not automatically reset or replace it.
- `runtime_not_stopped`: settled paused uses authorized `resume_runtime({})` for
  the same Run; running needs no new Start. For transitional/error status inspect
  `get_status` and relevant runtime/session diagnostics, rather than looping.
- `application_closing` requires the lifecycle/operator owner, not Start retries.
- `entry_refused` is a settled native Git refusal **after launch**. The project
  committed BLOCKED and the same root released naturally without processor
  activation or a provider turn. The error retains the entry summary. `started:false`,
  `stopped:true` and `status:'stopped'` describe that release, not a later Run.
  Inspect current status and diagnostics; the refusal does not authorize a retry.

**Publication uncertainty is fatal:** stop immediately without inspection, retry,
logging, halt or cleanup. No Start result follows that boundary.

An ordinary launch or settlement exception rejects Start instead of returning
a refusal. A failed chain check or publication can leave project `running`.
Stop can interrupt settlement even after BLOCKED commits, and a release
notification can fail after the runtime shows `stopped`. Rejection proves neither
absence of effects nor completed containment and grants no retry authority.
If containment starts, `closing` means it is still underway. Successful containment
leaves the runtime `stopped`; retained `error` blocks Run and requires a separately
authorized service restart.

Where available, `read_agent_session` diagnostics and exact messages can
date the failure. Neither retained text nor HTTP 500 proves a new attempt.
Don't repeat an unresolved request. [Optional Analyst guidance](./analyst-recovery.md)
addresses what the agent can safely do with incomplete evidence.

## Five ownership outcomes

CLI `status`, `pause`, `resume`, `stop`, `restart_server` classify the exact
`.saivage/locks/runtime.lock` under the nearest ancestor of cwd (including cwd)
containing the canonical YAML marker. This is not the exact-cwd rule for offline
mutations; see [command selection](../reference/configuration.md#command-specific-input-selection).
They never control runtime by reading/writing an
offline runtime-state file.

| Outcome | Meaning and CLI consequence |
|---|---|
| missing | No recorded owner. Status succeeds stopped; Stop succeeds stopped/`contained:false`; Pause/Resume/restart fail no-live. |
| live | PID **and process-start identity** positively match. Delegate only to its published non-null control endpoint/auth mode. |
| dead | Positive ownership death/identity mismatch. Same status/Stop no-live behavior, plus manual abandoned-lock instruction. |
| indeterminate | Read/probe/identity verification cannot prove ownership, including denial. Fail closed; not “live.” |
| malformed | Invalid/mismatched lock/project identity. Fail closed. |

A verified live null endpoint means exactly **active lifecycle owner; runtime
control unavailable**, not an inferred init/start/reset phase. Never rediscover
endpoint/auth from YAML, flags, defaults or process environment. Bearer delegation
requires the operator token; disabled mode sends no Authorization. Connection,
auth, response and schema failure have no fallback. Every existing lock blocks
new lifecycle acquisition; no classification automatically removes/takes it over.
Owners: `src/runtime/lock.ts` and `src/cli.ts`.

`gc-work` uses these classifications separately. Without `--list-files`, a
verified live owner with a published control endpoint delegates even when project
execution is stopped. [`--list-files`](./work-gc.md#list-selected-files-offline)
is offline-only and refuses a verified live owner before any HTTP request. Only
missing permits interactive offline bound-lock GC. Dead/malformed/indeterminate
and live null endpoint refuse. No failed delegation falls back. See
[work GC](./work-gc.md) for maintained writer exclusion, cooperative cancellation
without an elapsed deadline and release-before-result semantics.
This exception does not change ordinary controls or authorize source commissioning.

### Abandoned locks

Only after separately authorized exact abandoned-lock handling: stop the exact
service, prevent restart and positively prove no Saivage process owns the target,
including descendants where containment is in question. A stale PID or stopped unit
alone is insufficient. Resolve uncertainty before deletion, including malformed
first-write locks. Use only the lock-status diagnostic's exact manual removal
command for the canonical lock. Never scan/remove siblings or automate takeover.
Removal does not repair state, certify containment or authorize start/Run.

## Run and Pause

From a freshly **stopped** runtime, ask the Analyst for `start_project({})`
only when you want autonomous work. It may first settle an interrupted
chain, then starts at `project`, not the old leaf. Each child needs fresh
direction from its immediate parent. Check launch, then actual progress.

Need to edit a record mid-Run? Request Pause and wait for `paused`.
`pausing` still refuses the edit. The **Runtime guidance** chip explains
the last observation, not guaranteed access: operations check state, holds
and permissions again. Only stopped or settled paused is intervention-ready.

Pause works by waiting for the next autonomous provider call. An admitted
attempt may retry indefinitely. Tools, processes, actions and hooks can
continue; even a chain of actions can finish. If the root finishes during
Pause, the runtime can become stopped and clear the request. Don't Resume
that Run. If you need containment rather than a wait, use Stop.

## Project Stop and application close

Use `saivage stop` from the verified project or Analyst `stop_project({})`.
Read the reply before deciding you're finished:

- `status:'stopped', contained:true` means the project halt completed.
  It waits for card processes and admitted finite actions and hooks,
  including cleanup and evidence consumption, not just a leader's exit.
- `status:'stopped', contained:false` means there was no live halt to
  complete. It doesn't establish fresh containment or whole-service exit.
- `closing` means containment is underway. Concurrent Stop joins the same
  halt. A rejected Start, even `RuntimeStoppedInterruption`, doesn't tell
  you whether Stop succeeded. A closing notification can fail separately.
- Missing or rejected reply? Don't infer a halt or repeat the request.
  For ordinary failures check ownership and runtime. A retained `error`
  blocks intervention and Run; later Stop rejects with the same cause.
  Escalate to the deployment owner for separately authorized service restart.

Stop isn't `cancel_card` or card repair. A result or cancellation near
completion may or may not have been published. Stop invents no result and
a card can still say `running` until [later recovery](#startup-and-run-recovery).
The server, Analyst, external listener and outbound MCP services remain
available. Further Analyst work can still cost money.

### Close the application

For an authorized shutdown, identify the process by project, release and
launch command. In the [foreground trial](../guides/getting-started.md#end-the-trial),
press Ctrl+C in **A** and wait for the shell prompt. For a managed installation
have the deployment owner stop the **exact unit**, not every Node process.

Verify actual exit and check for surviving work and cleanup warnings.
Close shuts admission permanently and attempts project containment, cleanup
of Analyst, direct external and MCP processes, listener and subscription
shutdown and lock release. `closer_failed`, `cleanup_failed` or
`cleanup_timeout` means escalate the affected component to the deployment
owner. Timed-out work can continue. Neither local exit nor containment
proves that [remote or escaped work ended](./evidence.md#process-state-and-missing-output).
See the [cleanup timing contract](../spec/system-specification.md#exact-cleanup-timing-contract)
for ordering and limits.

Before offline work, [exclude restarts and positively establish absence of writers](./deployment.md#offline-exclusion-and-complete-backups).
On publication uncertainty none of these checks or cleanup steps follows.

## Confirmed server restart

Available only when operator auth is enabled and the verified live owner publishes
bearer mode; capability is projected in runtime status. The UI global strip shows
Restart server only then and requires confirmation. CLI `saivage restart_server`
asks for exact `RESTART SERVER`. Disabled mode has no restart action; a configured
Analyst restart tool reports unavailable rather than weakening auth.

The Analyst/MCP `restart_server` tool requests the separately authenticated operator
confirmation; its credential is not restart authority. Accepted intent enters App
terminal cleanup, not project Stop. REST acknowledgement is response-finish-based;
the live server exits with code 75 after cleanup. The delegating CLI prints acknowledgement
and returns normally. Verify the authorized service manager's replacement and
[health and readiness](./deployment.md#verify-startup-without-starting-work)
separately; scheduling, acknowledgement and exit 75 are not boot proof.

## Publish a project notice

Use the global strip's **Project notice…** for information suitable for
every project agent, including future sessions. Check the project, enter
nonblank plain text (at most 1,024 UTF-16 code units) and choose **Publish
to all agents**. Include dates for time-sensitive information. Never include
secrets: the text can reach model providers. Closing during publication
doesn't cancel the request.

The action uses operator-session admission, not Analyst chat. It works
with external-only Analyst and while running, paused or stopped. Keep
disabled authentication behind deployment-owned isolation. For bearer
mode use an authorized API client with the Authorization header, never
URL credentials. Send `POST /api/notices` with `application/json`, no
query parameters and only the `body` field, for example
`{"body":"The test environment is offline until 16:00 UTC on 19 December 2026."}`.

* **Published** (200) gives a notice ID and UTC time. It does not confirm
  delivery, understanding or action. Agents see batches on later ordinary
  model calls, not by interrupting a call in flight. Inactive agents might
  never see one. Direct external MCP clients don't receive a chat message.
* A declared 400 rejects invalid input, 401 denies access and 409 means
  work GC holds admission. None queues a send for later.
* **Publication unconfirmed**, a lost response or an invalid receipt:
  stop, don't resend. The notice may already have been published; repeating
  it can create a duplicate. If Saivage reports publication uncertainty,
  stop before **any** follow-up, including inspection.

Publication doesn't start work, reopen cards, reload instructions or change
records. For a specific card, use the separate notification path below.

## Steering and cancellation

If the team just needs context, leave it running. Normal notifications can
queue without Pause. Enqueue success means
admission, not delivery, understanding or model action. Urgent notifications can
interrupt an eligible exact active owner, settle/join it and enter recipient-first
recovery; parent direction survives, descendants need later ordinary activation.
Urgent root replacement goes through STOPPED within the same Run, not a second Run.
With no eligible owner it only queues; later execution needs explicit Run, and
terminal ancestors are not reopened by Run. Paused work still needs explicit Resume.

Only the workflow-designated recipient consumes pending context, appending context
before exact-ID removal. Nonrecipient DONE follows its configured conditional edge;
nonterminal nonrecipients do not inspect/remove pending. Cancellation/BLOCKED/failure
may clear already admitted context without delivery. Synthesized ancestor notices
skip terminal/BLOCKED statuses without forbidding direct BLOCKED notification or
ordinary parent activation. Claimed terminal winners reject later interruption.
Old `pending_tool_settlement` receipts are original enqueue evidence, not current
capability or a completed stop. There is no public queue count/body/membership API.
On request failure after possible enqueue, inspect supported evidence; never resend
blindly. [Evidence limits](./evidence.md#control-events-notifications-and-external-receipts) apply.

Analyst normal nonrecord write/edit, notification and cancel have operation-specific
running admission; create/reopen/delete/reconfigure/record mutation retain
their own intervention-ready gates. Tool possession is not enough: record mutation
requires exact active-linked current URL, scope/tool/write permission, supported
lifecycle and no open workflow draft. CHANGED correction can be admitted while
stopped/settled-paused without Run; cancelled targets remain denied.

Parent `cancel_card` (Manager in `lean`, otherwise Planner in bundled workflows)
is immediate-child, parent-owner-bound, owner-first; Analyst
rejects root and preflights the entire requested subtree, rejecting done/cancelled
members. Supervisor synchronously claims the complete installed target suffix only
after all owner/result/interruption conflicts pass, then publishes deepest-first.
Durable running without an exact owner is an invariant failure, never direct-write
fallback. Stop/close may interrupt unfinished cancellation; they never initiate it.

**Do not retry a rejected cancellation blindly.** Some descendants may already
be cancelled and their pending notifications cleared. Those changes stand.
On [publication uncertainty](./state-adoption.md#stop-on-uncertainty), stop
immediately without inspecting the outcome or attempting cleanup.

For an ordinary rejection, check runtime status. A conflict before the live
claim or a stored-only failure does not itself stop execution. After a live
claim, failure triggers containment of that Run unless a halt has already
taken over or the Run has ended. Rejection does not mean containment is
complete. Successful containment leaves the runtime `stopped`; failed
containment retains `error`, Stop rejects and Run is blocked. Even when
stopped, cards can still be durably `running`. See [Startup and Run recovery](#startup-and-run-recovery)
for how eligible running chains settle, not for replaying cancellation.

## Startup and Run recovery

After an ordinary launch failure, the project card can still be `running` even
when the runtime is `stopped`. Only startup or a new explicit Run can settle
that interrupted chain. Each service action or Run needs its own authorization;
both recovery and fresh activation can fail.

**Which calls ran?** All calls in a turn are recorded before the first can
run. A recorded skip means that call didn't run. A recovery failure means
the outcome is unknown: the call might have finished, started or never
entered. Recovery doesn't repeat it or infer effects from child status.

### Global sessions at startup

Once the server holds the lock and has admitted configuration and required
state, it checks the configured Analyst conversation first. It then checks
Oversight if its index exists, even when checks are disabled. An absent
Oversight index stays absent; a missing Analyst index or broken reference
blocks startup.

Only the last turn can have missing results. Its 1–16 calls must all be
declared together, followed by results in order up to the interruption
(possibly none). For each session, startup keeps that prefix and appends
one permanent uncertainty failure per remaining call in a single append
in call order, preserving identities, positions and policies.
There's no new submission, Oversight check, recovery notice,
provider request or tool execution. CLI init doesn't do this.

### Running cards at startup or Run

The Supervisor checks that all linked running cards form one continuous
chain. A fork or gap stops recovery. Starting with the leaf, it settles
that card's configured sessions and publishes its stopped history and head
before moving to the parent. Other startup and init reads, including
stopped sessions, records and evidence, still apply in full.

An outstanding group must belong to the latest interrupted activation.
Even if the last recorded result succeeded, the Supervisor closes the
unanswered suffix before adding the session's recovery notice.

Successful startup leaves execution stopped, before MCP setup, listeners
and operator access. It doesn't activate any card. A Run that had to
recover a chain enters `project` at STOPPED. Otherwise the card selects
BACKLOG, CHANGED, BLOCKED or STOPPED. So a blocked project still enters
at BLOCKED even though the runtime was `stopped`. A native entry refusal
skips activation. A recovery notice doesn't dispatch a child.

### When a session is next used

Just before fresh activation, the selected card session can receive the same
ordered failures for its unanswered suffix. A newly admitted ordinary internal
Analyst submission can do likewise before recording the new message.
Neither resumes old work or adds a recovery notice. Confirmed restart, live
Oversight, reading, Stop and repair don't close the suffix. Never append
results manually. Split declarations, gaps and later unrelated rows fail. Repeated HTTP
500 responses prove neither repeated execution nor permanent session failure.

Recovery is nontransactional: permitted tail truncations and global corrections can precede
a later topology/read failure. First failure stops that attempt, without rollback
or processing later ancestors. A genuinely new process may consume a valid committed
prefix; no lossless/exactly-once guarantee. Later MCP/listener failure does not undo
known correction. Stay stopped after failure; [repair](./state-adoption.md#current-format-repair)
requires its own gates. Outcome uncertainty permits no subsequent halt/cleanup.

## Reopen a failed root, then explicitly Run

Use this only when the incident owner explicitly diagnoses a **strict
failed-root incident** and determines that reopening and a new Run are
appropriate. There's no UI flag. If applicability is unclear, stop for that
owner's direction. For a known ordinary case [return to the decision](#decide-who-can-continue).

The incident owner's authorized deployment/evidence specialist must compare
the unchanged linked-card projection and audit settled calls byte for byte.
No general public interface for this audit is established. Bounded UI
views, events and chat aren't substitutes. If sufficient proof isn't
available through authorized means, block here. Don't inspect generated
streams or create a new access path. Don't read or change the root brief.

### Establish the incident baseline

Require current matching build,
verified live owner/published control authority, **stopped** runtime at entry
and positive evidence of no running card process. Record exact deployment/cause
and incident counts outside this reusable procedure.

Unlike ordinary intervention, this sequence does not accept paused. At entry,
before either submission and after reopen, active, paused, transitional, error,
failed or unclear runtime checks block progression. No implicit Resume, Stop
or repeat. [Publication uncertainty](./state-adoption.md#stop-on-uncertainty)
overrides even audit and safety Stop.

Derive every root card participant from the current compiled workflow, not default
role names or directory enumeration. Require strict root histories
`agent:<configured-name>:project`. A pre-existing valid unanswered suffix in a root
session is not itself a blocker: actual workflow selection determines if/when it is
settled; Run need not select all participants, and FAILED is not a running-chain
target. Conservatively require selected global Analyst
`agent:<analyst-name>:global` settled with no unmatched call for this procedure.

### Check before each submission

Capture the strict active-linked projection without scanning. Before each submission
re-establish expected failed/changed root, valid participant histories, settled global
Analyst, unchanged projection, same owner/control authority, freshly stopped
runtime and no running card process. No brief
head/content/version assertion is required.

1. Submit exactly one Analyst `reopen_card({cardId:'project'})`, no read/control call,
   then final prose. Wait for known settlement.
2. Audit the entire settled suffix byte-for-byte: exactly that one matching call/
   result, success, current root `changed`, exact ordinary `failed -> changed`
   history, unchanged linked projection, same owner, no running process and stopped
   runtime. Require its low-safety `card.reopen` control_action `ok`.
3. Denial, extra/different call, partial propagation, failed/unknown/unmatched result,
   unexpected state or uncertain observation blocks. No repeat, undo/compensation,
   generated-stream inspection/patch, reset or inferred intent.
4. Only with Run authority, all checks freshly satisfied and no safety Stop,
   submit a **separate** fresh one-call
   `start_project({})`, then final prose. Audit exact call/result, runtime, ordinary
   `changed -> running`, unchanged linked projection, owner/process/service health
   and first completed post-reopen root provider turn. Runtime control has no required
   control_action row. Never combine reopen and Run. Distinguish a [settled
   refusal](#when-analyst-start-is-refused) from launch success, subsequent fresh
   activity and eventual completion. Stop the sequence on refusal.

**Sole safety exception:** only when separately authorized and positively linking
a successful Start from a blocked submission to execution still active (for
example Start followed by an extra call), issue at most one authenticated
`POST /api/runtime/stop-project` without body or JSON Content-Type. Never on
uncertainty. Require a known `status:'stopped'` receipt. `contained:true`
establishes completed containment; `contained:false` means no live halt was
needed. Verify later stopped state, same owner, no running process and exact
root/history separately. Stop fabricates no transition, undoes no effects and
requires no `control_action` row. Divergence blocks; it neither changes the
receipt nor licenses another action.

Unknown submission/start/active relationship/Stop/settlement authorizes no safety
Stop, retry, compensation, stream mutation or further recovery submission. Report
the blocker. Newly submitted calls must settle exactly; allowing a pre-existing
unanswered suffix does not waive this audit. Installing a tool-target fix
or global startup settlement alone does not recover the failed root.
