# Find evidence and interpret its limits

## Choose the evidence surface

The status says the tests passed. Was that the current brief? Did the
command finish? Start with the exact card and follow the claim back to
its source. Interruption can lose evidence. On [publication uncertainty](./diagnosis.md#publication-uncertainty)
stop immediately without investigating.

- **What was requested and accepted?** Compare [Records & History](#baseline0-drafts-and-accepted-documents)
  with the result. [Authorship](#authorship-is-not-a-verdict) does not prove correctness.
- **What did the agent receive or call?** Open the [exact activation](#exact-activation-and-instruction-evidence)
  and its Conversations. Compare [prepared and current instructions](#prepared-current-and-historical-instructions);
  neither proves perception. Use Technical details for provider evidence.
- **What actually finished?** Check [Executions](#action-execution-and-stdout)
  for actions, hooks and native Git, [quality coverage](#quality-evidence) for
  optional analysis, or [Processes and streams](#process-state-and-missing-output)
  for liveness and output. A request is not a completion.
- **What was captured?** Compare [recorded pixels](#current-file-versus-recorded-image)
  or a tool observation with [current Files](#filesystem-reads-and-tool-observations).
- **Who acted?** Check [Events, Control history and external receipts](#control-events-notifications-and-external-receipts)
  for distinct settlements, not delivery proof.

[Follow a Run](../guides/operating.md#start-with-the-work-and-outcome) or
[choose another task](./index.md#choose-the-safe-next-task).

Current card selection freshness uses exact `head_id` **and** mutation revision.
Historical ordinary artifact version/UUID is immutable provenance, not today's
head. Queue-only changes can alter revision without a new ordinary version;
history/diffs are queue-free. Re-read through supported surfaces before acting;
an old screenshot, tool observation or reviewer verdict is not current authority.

## Baseline0, drafts and accepted documents

Suppose `review.md` already has text when the reviewer arrives. In
**Records & History**, look at the label before reading that text as a
verdict.

1. **Baseline v0 — not authored or accepted** is a starter. Opening it
   creates draft 0 targeting document 1. Nobody has authored a review yet.
2. A substantive change produces draft 1, eligible for acceptance as
   document 1. Without a starter the first draft starts at 1. Opening alone
   doesn't meet an `updated` requirement. Neither an empty draft nor draft 0
   can borrow an older acceptance.
3. In **Evidence → Accepted record versions**, choose **Load accepted
   versions** for `review.md`. Note the cited version and its publication
   time. Open that version and check the author under **Selected accepted
   document**. A draft URL or versionless link might now return different text.
4. Note **Observed card mutation revision** and follow the **ordinary history**
   version link. Compare the card at that point with what the reviewer
   described. The card revision, card history version and accepted document
   number can differ. Check the actual outcome too: accepting a document
   that reports a defect doesn't resolve it.

The UUID after `#entry=` in the `card:///` locator identifies the **card
history entry** (`card_history_entry_id`). The record's own source entry
UUID is in `artifact.accepted.source_entry_id` in the record version
response. This view doesn't display it.

**Why didn't the template change?** Continue preserves work. Clean discards
the draft, keeps accepted backing and opens the existing starter or an
empty draft. It doesn't regenerate a starter. Only absence of the record
head permits initialization, not even a head left empty after discard.
Restart, reads, creation and ordinary writes don't backfill templates.
Analyst acceptance prevents later initialization without taking over a
workflow draft. See [how starters are selected](../guides/configuration.md#initialize-records-without-inventing-authorship).

### Authorship is not a verdict

| Author | What it establishes |
|---|---|
| `card-agent` | `Agent · <agent> · <card_id>` identifies the agent and the card it acted from. That can differ from the card whose record you're reading. |
| `agent` | `Agent · <agent>` names the agent without an author card. Don't supply the target card by inference. |
| `external-agent` | The configured external credential-holder principal, not verified person/model identity |
| `runtime:bootstrap` / `runtime:repair` | Procedure-owned structural bootstrap or visibly synthetic repair, not old work/approval |
| `action-output` | Exact operation/contract/provider, activation/invocation/node/ordinal, actual nullable process/leader facts, outcome and body-bound source/byte-size/SHA256; returned-text is not native stdout |

Child creation and root bootstrap have their actual owner attribution; do not
relabel every initial document as runtime work. External attribution lives in
`src/schemas/operation-author.ts`, `record-author.ts` and immutable accepted-record
provenance. Receipts deliberately contain no record body. A synthetic repaired
FAILED card has placeholder requirements, not recovered acceptance; see
[card loss](./state-adoption.md#separately-confirmed-card-loss).

## Exact activation and instruction evidence

To check a claim about a particular turn, open the participant's conversation
in Cockpit. **Activation entries · N** lists retained markers in the current
or explicitly selected segment only, even after loading older messages.
The count is markers, not distinct card activations, provider calls or
completed work. Card Evidence's segment catalog selects the exact numeric segment.
**Open entry** focuses its actual marker, including marker-only rounds. Share the
router-built `/agents/:id?segment=N&entry=ID` link; reload/Back retain exact selection.

**Activation entry recorded** establishes only that the marker was saved.
It doesn't give duration, completion, present execution or proof of a
provider call. A segment without markers doesn't rule out earlier work.
Inherited open-round context isn't a second activation.

### When a shared link misses

`segment` is a single decimal positive safe integer. Omission means current.
Entry IDs are opaque nonempty scalar strings, including composite IDs: preserve
and router-encode exactly, never extract UUID/trim/double-decode. Empty/nonscalar
entry gives no target. Invalid segment, unavailable segment, read failure and
missing entry within accepted segment are distinct; none searches other segments
or substitutes current. An entry-only link checks current entries, not older
messages visible in the same pane. Arrivals do not displace exact selection. The special
identity-resolved Analyst inspector does not promise the ordinary activation index.

### Prepared, current and historical instructions

To answer “what was prepared then?”, use **Prepared instructions**, not
the current template. At each recorded card agent-node entry it retains rendered
historical role and full node text, with agent/node/time. Multiple entries can share
one card activation and configured session. Model-backed global Analyst submissions
and Oversight checks record prepared role text at ingress, without node text.
Expand Role instructions / Node instructions and copy complete privacy-filtered
public text. Retained configured
workflow rows are **Recorded workflow instruction** at original/repair positions;
protected details keep provenance/source, not original adjacency. Unmarked adjacent
text is not retrospectively reclassified.

**Historical instructions unavailable — not recorded** means missing evidence;
never substitute today's template, private diagnostics, a hash or similar text.
**No model invocation for this ingress** identifies confirmation-only ingress.
If the activation start is outside the displayed messages, choose how to look back:

- **Trace the exact segment.** **Open entry** selects one segment. If it's
  compacted or restarted, choose **Inspect source segment N** below the
  context disclosure. Exact mode doesn't load earlier messages inline.
- **Read continuously.** If you're in exact mode, first choose **Segment
  history → Current segment** to leave that selection. Scroll up near the top
  or choose **Load older messages**. To inspect one source separately, open
  **Compaction** or **Conversation restarted** and choose **Inspect source segment N**.

At a restart, the entire preceding segment belongs before the line. There
are no copied rows or summary. A current inherited refusal or recovery
notice isn't a new event. For the physical marker, activation, tool exchange
or recorded image, inspect the exact segment containing it. An entry-only
link checks current context; loading older messages won't retarget it.
The parent's `restart_child_conversation` receipt identifies the child,
agent and previous and selected segments. It proves selection, not launch.
Missing results don't establish effects or authorize another attempt.

To answer “what would the loaded configuration supply now?”, open
**Currently configured instructions**. It renders composed static instructions
from **server-loaded configuration**, covering each matching current node binding
or global participant. Refresh explicitly while open; close discards observation,
reopen reads anew. Edited files not loaded by a new server are not that config.
It remains labeled current while viewing history, and failure stays local to the
disclosure. It is neither historical request reconstruction nor the actual in-flight
provider request. **Technical details** separately reads latest session-scoped primary
exchange metadata, not the selected historical segment's request.

An error can appear during retry sleep. **none** means this attempt has no
terminal conversation link, even if the turn later ends in error. Internal
summary attempts never replace the displayed primary attempt. Refresh reads
the whole session evidence stream, including summaries, so repeated refreshes
can be expensive after a long outage. This is metadata, not a private diagnostic
capture or a complete delivery record. Neither a row nor a gap proves progress
or authorizes resending the request.

Preparation, admission, turn-start, cancellation and exchange outcome do not prove
provider receipt, attention, interpretation or obedience. Static role/node/tools
and same-read current-record snapshots contribute to request preparation; source
rows are not a complete wire request. Each new logical operation can select changed
records; retries/maintenance preserve that operation's frozen selection.

### Record observations and compacted context

Expand **Recorded record observations** for actual recorded current/historical
selection and metadata/slice/full/reference/excerpt exposure. An excerpt is neither
a contiguous source slice nor full body. Oversized notices disclose encoded
display and omitted display bytes, plus a versionless latest-effective pointer
that may now return newer content/draft. Safe JSON-string quoting is retained;
public evidence selects supported text and metadata, not raw private storage.

Prepared-bootstrap descriptors do not retain historical full-body text. The accepted
bootstrap supplied to the model stays complete and can dominate capacity. Compacted
facts retain original coordinates/time, not recalled body bytes or new observations.
Record observations and **Required model facts** are retained audit/preparation
context, not evidence of injection into a request: primary and summarizer requests
do not automatically receive an observation ledger. Explicit authorized session
inspection and actual tool/prompt content remain available.
**Inspect immutable record evidence** opens the selected accepted artifact, not a
reconstructed request. Template changes or a server restart don't re-fire
unchanged conditional selections by themselves. A child conversation restart
clears observation knowledge, so even unchanged records can be supplied again.
Indispensable procedure belongs in its prepared node host.

Open **Compaction** where the new segment began. Compare the visible **Accumulated
summary** with **Retained instructions**, **Retained entries**, **Required model
facts** and **Source and continuation**. Carried messages precede the line;
their context copies and inherited notices aren't new events or an actual request.
In an exact segment, open **Compacted context · from segment N** for the summary,
instructions, facts and continuation. Ordinary segments have no such context.
If earlier history is unavailable or changed, don't infer absence from the gap.
Use **Retry earlier history** when offered or inspect the exact source separately.
Declared local omission can lose days of decisions/detail while keeping protected
instructions/newest facts/continuation; indexed history is available only through
explicit authorized reads, not automatic recall. See [compaction diagnosis](./diagnosis.md#compaction-and-context-capacity).

## Action execution and stdout

Open **Executions** for a workflow action, hook or native Git step. For an
agent command, expand its result in **Conversations** instead. Match the
invocation's start with its finish. A start doesn't prove a process spawned.
Without a finish, **effects are unknown**. Don't run it again to find out.

Check the outcome and both stream errors before trusting a report. A
`failed`, `signalled` or `timed_out` shell command can leave a perfectly
valid report. Conversely, an `unavailable` finish with exit zero and intact
stdout can't produce a report if stderr capture failed. Neither tells you
all the external effects.

### What can I still open?

Captured runner stdout/stderr is distinct from declared artifact paths, which are
mutable **current workspace sources**, not historical snapshots. Missing files stay
unavailable; absent artifacts have no invented link. Preview selects bounded Files
text; **Download text** returns the same text encoded as UTF-8. Both keep Files
source protections, including resolved-alias and attic refusal, with no raw-byte
bypass. Ordinary output can contain sensitive text; do not copy it into a report
without checking it. Never replay logs or infer a verdict from capture presence.

### Did the whole Git step finish?

For opted-in, [commissioned native Git](../guides/configuration.md#commission-native-git)
(`classic-git`), inspect sequential command starts and finishes under one logical
step. Each command has its own process/captures and allowed exit codes. A killed
command with leader exit zero is containment, not success; missing logical finish
retains an interrupted prefix, not restart authority. Logical finish selects domain
facts and operation artifacts, never a fictitious aggregate process or success
inferred from individual exits. A settled [entry refusal](./runtime-control.md#when-analyst-start-is-refused)
(`entry_refused`) follows launch: the root committed BLOCKED and released
without processor activation or a provider turn.

### Did this check affect acceptance?

Required checks belong before DONE in ordinary workflow nodes. The optional single
`after_activation_commit` hook runs only for matching natural done/blocked/failed
publication, before owner release. It is advisory: report failure cannot undo DONE.
No hook on recovery/Stop/cancel/reopen/create/record/queue changes; no retry/background
queue/replay. Actions select no LLM prompt/session/provider and invent no conversation.

For accepted action output, check the operation's declared source and explicit
`output_record` binding to its own nonbootstrap record with `continue`/`updated`.
Agents and hooks cannot use this binding. An open draft blocks launch or later
publication. Without the binding, a capture isn't an accepted document.
See [how to add a check before acceptance](../guides/configuration.md#add-an-action-before-acceptance)
and **shell.run config** under [action execution](../reference/configuration.md#agent-and-action-execution).

For bound `shell.run`, completed stdout alone must be substantive valid UTF-8
of at most 1 MiB.
Nonregular/missing/unreadable/invalid/NUL/empty/whitespace/oversize output fails without
truncation, stderr fallback or placeholder. BOM/CRLF/Unicode/trailing newline survive.

Cancellation before publication writes no report; later gate failure may leave a
report without node acceptance. Equal text from a new shell invocation can become a
new accepted version with different provenance/empty diff. Accepted text no longer
depends on capture availability; that is not capture deletion permission.

### Quality evidence

Does a count of zero mean the code was clean? Check the outcome, files
actually covered and errors first. Unmatched or ignored files, missing
typed observations and native or configuration errors can leave gaps.
Follow the report's Files links for full findings and metadata while the
files are still available.

Native analysis is optional. [Qualify and preprovision the pinned dependencies](../reference/quality-tool-qualification.md)
and trusted offline configuration before [opting in](../guides/configuration.md#opt-in-to-native-quality-evidence).
Identify the invocation already recorded; do not run it again to inspect the result.
An optional agent tool returns evidence in Conversations and never publishes a
record. A [quality action](../reference/configuration.md#quality-actions) appears
in Executions; only an explicit output binding can produce accepted action output
from its declared returned text, not from shell stdout.

## Process state and missing output

Choose **System → Processes → Refresh**. Match the exact launch with
its recorded result. Check the leader's exit, signal or error, the process
group, timeout and each stream's state and capture error. Look for the
returned `stdout_url` and `stderr_url` in the tool result.

- **Done and complete:** use each complete inline head directly.
- **Running or partial:** follow the whole returned URL for that stream
  with an admitted reader. An open pipe isn't a finished capture.
- **No URL:** don't construct one. Check the recorded finish in
  [Executions](#action-execution-and-stdout) where applicable. If needed
  output remains unavailable, leave that part of the result unproven.
- **URL but no file:** [check what the link selected](#the-file-is-missing).
- **Evidence unavailable:** [escalate containment](#the-group-cannot-be-verified).

**Timed out: Yes** means the command owner chose to terminate
the command at its execution deadline. Check the leader's exit code or signal
and the group state separately. The leader may have exited successfully while
descendants remained, and the label does not confirm that the group is gone.
A signal alone or an expired `run_command` or `wait_process` wait does not set
the label. After a wait expires, the command may still be running.

**Refresh** can miss a timeout if the owner has already retired the row.
For the recorded outcome, check the execution finish evidence when available.
A saved process list shows only what was reported at the time.

### The file is missing

A 404 doesn't tell you why. The recorded result can survive while the
attachment changes or disappears. Webfetch stash text is disposable too.
Don't delete history or repeat a command to fill the gap.

[Explicit work GC](./work-gc.md) selects files afresh only on reached live
`done` or `cancelled` cards, including `project`. Other cards and global work
stay and can leave a target shortfall. A global stdout/stderr or Webfetch stash
URL tells you where to look; it adds no advisory mark. Current content can
protect concrete work in a specific card.
A process owner or unfinished capture selection can protect a capture
independently of the URL. Historical-only references do not protect attachments.
Card compaction horizons can retain additional work, but eligible files with old
mtimes or only excluded shell references can be deleted. Missing-file/404
presentation is not permission to delete selected evidence. GC does not promise
source availability or lossless retention and does not delete canonical history
or canonical images.

### The group cannot be verified

EPERM group probes or failed signal dispatch permanently revoke that launch's
numeric-PGID authority. **Evidence unavailable** exposes the first safe diagnostic;
EOF may coexist with capture failure and leader success/closed pipes do not prove
group absence. Waits fail promptly even with inherited FDs. Failed scope/entry is
retained; repeated cleanup cannot probe/signal/forget/transfer it to a later activation.
List success is observation, not containment. Never kill a stale numeric PGID or
erase a lock to clear the display.

Failed containment is not successful project Stop and may block Run/MCP replacement.
Intentional stop/EOF can instead show Process containment failed; neither permits
replacement. Separately authorized deployment intervention must stop/prevent restarts
and positively verify actual server/descendant absence before authorized start.
Restart does not itself certify privileged descendant containment. Current absence
cannot reconstruct old exits/output/effects. Do not delete canonical history to hide
an unavailable process.

## Current file versus recorded image

To compare a screenshot with today's file, use **Inspect image** on the
recorded result and **Current source** in Files. Different pixels needn't
mean a broken record: the source can change. Neither view proves what the
model perceived. Never capture credentials, configuration or authenticated
operator pages; pixels can't be certified secret-free by pattern matching.

Ordinary text `read` is not image inspection. `view_image` and successful native MCP
images normalize static PNG/JPEG/WebP, orientation/size/sRGB and select ordered PNG
occurrences only at the real LLM settlement boundary. Snapshot descriptors carry
UUID/dimensions/length/hash under the source conversation; missing/corrupt bytes
fail selected reads, never fall back to the original. Metadata/startup does not
decode an image inventory. No snapshot scan/GC/dedup/selective cleanup exists;
unselected bytes remain ignored. Full backups include selected snapshots; reset
removes their roots; eligible card discard moves conversations wholesale.

In current or historical Conversations, **Inspect image** resolves exact session,
segment UUID/version, result row, content index and image UUID. Use Fit or 1:1;
Previous/Next stays within that result, Escape returns to reading position. Ordinary
Files eligible PNG/JPEG/WebP uses the viewer labeled **Current source**, freshly
decoded dimensions; it can differ from the recorded model-input pixels. Image row
metadata is not inspected pixels. The viewer is neither provider delivery receipt
nor model perception. Compaction summary is lossy prose, not permanent visual recall.
External callers receive call-local bytes, not fabricated internal snapshots.
[MCP limits](./mcp.md#native-results-and-image-limits)
and [native dependencies](./deployment.md#native-image-dependencies) apply.

## Filesystem reads and tool observations

Why could a tool open a file that search didn't find? Search can skip
directories without blocking a direct read. Check the address and caller.

Native absolute `read({path:'/work/sibling/docs/notes.md'})`,
`glob({directory:'/work/sibling',pattern:'**/*.md'})`,
`grep({path:'/work/sibling',pattern:'TODO'})` need no registration. Relative paths
default to target; external discovery returns reusable absolute paths. Explicit
ordinary symlinks resolve, recursive discovery does not follow encountered directory
symlinks and omits fixed build/dependency/cache/.git directories. Direct ordinary
build/dependency files remain readable. [Project discovery exclusions](./deployment.md#project-discovery-and-exclusions)
can narrow recursive scope without changing direct access.

Credential paths/generic `.saivage` namespaces fail before access, including aliases
and system resources. Use intended `record:///`, read-only `work:///`, admitted
`tmp:///`; `project:///` stays contained. A capture or stash under `work:///` is
read-only evidence subject to availability, not a write address.

To inspect another card's file through a bound workspace tool, use the whole
original `cardwork:///` address from the handback or receipt. No copy or
translation to `work:///` is needed. The caller needs its own card binding and
the selected tool's workspace grant; a locator, command variable or old `shell`
alias cannot grant access. For write, edit or Webfetch save, use the
[managed card workspace contract](../spec/system-specification.md#managed-card-workspace-addresses).
A peer write to `public` or `tmp` needs an existing ordinary target work root;
a `repos` write needs an existing ordinary named checkout for either caller.
Webfetch save checks both the `webfetch` and `write` grants before the request
and again at save time. Native text access does not widen patch, `view_image`
or authenticated operator Files authority.

When a card agent with the separate `resolve_workspace_url` grant needs a
native path for an independently authorized command, the tool can resolve the
whole admitted workspace URL rather than guessing its on-disk layout. A file
result gives `path` and its parent `directory`; a directory result gives only
`path`. For Bash, treat each returned string as literal data: pass it as one
single-quoted argument, representing an embedded apostrophe with `'\''`.
The result is not already shell-escaped. It grants no command, read or write
permission and does not establish that the target still exists when used.
`record:///` and `card:///` are logical evidence addresses, not input to this
filesystem workflow.

These are mutable workspace addresses, not immutable evidence selectors. A read
observes the bytes at that time; another granted writer can change them, and
ordinary work GC rules still apply. A receipt or status reference does not
guarantee the bytes remain available, unchanged or accepted. Check them when a
decision depends on them. If required bytes cannot be read, record what is missing
and what it prevents, and route the gap to the responsible owner rather than
crediting delivery. Missing optional scratch alone does not reopen settled work.

Current glob/grep envelopes are 512..32768 requested bytes with stateless
`matches.next`; historical opaque results are not rewritten/retroactively bounded.

## Control events, notifications and external receipts

**Did the operator's request reach the handler?** For direct
Pause/Resume/Stop/Restart, use **System > Events** (`/api/events`).
It can show bounded `operator_runtime_control.result` rows, including when a
delegated CLI call reaches the handler. They describe returned status or containment,
restart scheduling, or an explicit handler rejection, not complete
halt, delivery, or replacement. These global rows are absent from card-filtered
Events and are not shown in **Control history** or **Errors**. Status reads,
prehandler auth/routing/schema denial, thrown failures and transport loss have
no promised row. Event append can fail after effect; no undo/retry. Restart
append precedes finish-ack installation.

**Was it the Analyst?** Analyst controls and confirmation keep their own conversation/tool evidence without
duplicate direct-control events. **System > Control history** (`/api/control-actions`)
shows retained settlements from the bounded audited Analyst mutation surface
and valid historical Planner rows, with recorded actor, target, time, and result.
Current parent reopening (Manager in `lean`, otherwise Planner in bundled
workflows) uses tool results, not a control-action row. Retained
`card.reorder_child` audit rows and historical reorder calls, results and card
versions remain evidence of past activity, not available operations.
Neither Events nor Control history is a complete ledger. A missing row or HTTP
failure establishes neither that there was no effect nor permission to repeat
the operation.
Use authenticated `/api/events` or `read_runtime_events` for explicit event queries;
**System → State** shows current observations, not a timeline of commands,
activations, actionable errors or recovery. There is no content-supervision endpoint.

**Did anyone act on the message?** Notification success is enqueue, not delivery; even interrupted does not promise
model action. Queue bodies/counts/membership/history are not ordinary query resources.
Generic revision/time/diff hints are not a supported queue API. On a failed enqueue
request use existing call/result/audit/runtime evidence, never blind resend.

**Was a project notice seen?** The [publication receipt](./runtime-control.md#publish-a-project-notice)
identifies an announcement and time, not recipients. No Control history
event or conversation row records its presentation. The private session
cursor is progress, not an acknowledgment; presentation can repeat or
never happen. Files is not a feed or cursor inspector. A GC result's
`deletion_notices` describes publication for confirmed losses, not a path
inventory, proof of present absence or evidence that an agent acted.

**Which external client called?** External settled receipts identify the
configured principal, not the person or application. They contain invocation ID, principal, project digest,
selected tool (unsupported fixed marker), timestamp, execution class and outcome.
An authenticated SDK call to the retired name can record `<unsupported>`,
`rejected_before_execution`, `error`; this is not a successful mutation audit.
A stale launch list fails startup instead and is not an SDK call or receipt.
No args/results/start row/client identity/body, no completeness or exactly-once
guarantee. Native response, receipt and acceptance attribution are distinct evidence.
Publication uncertainty is fatal before receipt/logging/cleanup.

Provider exchange usage is provider-reported: omitted input/output/cached/reasoning/
total counts are **unknown**, not zero or locally backfilled estimates. Reported
usage is not billing. Latest primary evidence is source-session-owned; internal
summary evidence is separate and not the latest-primary inspector. See
[diagnosis](./diagnosis.md#network-exchange-observations) for transport phases and
private capture limits.
