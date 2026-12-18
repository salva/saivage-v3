# Follow the work

In **Cockpit**, select `project`. Compare the accepted brief with the root's
recorded outcome. You do not need to watch each turn or advance the workflow.

- Continuing the tutorial? [Check the greeting program](#start-with-the-work-and-outcome).
- Looking for progress? [Find current work](#orient-in-the-cockpit),
  [choose a facet](#choose-a-facet-for-the-question) or [catch up](#pause-resume-stop-and-catch-up).
- Need to intervene? [Choose by state](#decide-what-needs-attention)
  before [steering](#supply-context-and-steer-while-running).
- Can't get in? Check [startup](../runbook/diagnosis.md#startup-does-not-reach-readiness)
  or [private browser access](../runbook/deployment.md#browser-access-across-namespaces).
  Public assets alone grant no protected access. See the [UI contracts](../spec/operator-ui-contracts.md)
  and [operator procedures](../runbook/index.md#choose-the-safe-next-task).

## Start with the work and outcome

Continue [the tutorial result](getting-started.md#understand-one-result).
The accepted `project` brief calls for two files, Node 24 and no dependencies.
Did the Run deliver both greetings and demonstrate that they work?

1. In **Records & History**, compare accepted `status.md` with the brief.
   In **Evidence → Load accepted versions**, check the exact versions and
   any applicable `review.md`. Follow relevant children if there are any.
   Neither a child nor an additional review is guaranteed.
2. In **Files**, read `greet.mjs` and `greet.test.mjs`. Check that the tests
   assert **both exits and both exact outputs**. `node greet.mjs` must exit 0
   and print just `Hello, world!` on one line. `node greet.mjs Ada` must exit
   0 and print just `Hello, Ada!` on one line.
3. In the participant's [Conversations](#read-a-conversation-without-losing-your-place),
   expand the tool result for `node --test greet.test.mjs`. Look for completed
   tests, passing results and exit 0, not just a request or process launch.
   Ordinary agent commands are not workflow **Executions**. Check whether
   the cited run covered the files you see now.
4. Return to `project`. A green test that checks only the default greeting
   leaves Ada untested. Even if the program handles names, the test requirement
   is unmet. Check later edits, settled results and unresolved findings before
   [raising the specific gap](#supply-context-and-steer-while-running).
   A child's DONE covers that child; root DONE is the workflow's decision,
   not independent proof. Nothing here automatically reruns a check.

### Decide what needs attention

- **Ongoing:** follow [the observed route](#follow-a-workflow-route). The tree
  describes work, not a dispatch checklist.
- **Waiting:** check [the session's provider wait](../runbook/diagnosis.md#provider-unavailable-or-overloaded).
  A scheduled check is not a send time. Do not resubmit.
- **Blocked:** identify the missing input and [who can continue](#pause-resume-stop-and-catch-up).
  Supply a decision you own rather than requesting an automatic retry.
- **Failed:** identify the card and failure evidence. Check
  [recovery and refusal choices](../runbook/runtime-control.md#when-analyst-start-is-refused)
  before requesting intervention.
- **Completed:** compare [accepted records and checks](#inspect-records-and-action-results)
  with the whole brief. If they agree, no new Run is needed.

Look for useful milestones toward the complete objective, not just edits, commits
or passing pieces. A bounded child's delivery may leave integration and other
requirements with its parent; a milestone inside a larger unchanged brief is not
completion of that child. Research that narrows uncertainty and evidenced no-change
are legitimate progress. Compare earlier and current gaps before concluding that
difficult or slow work needs a different approach.

During a Run, the Planner (Manager in `lean`) coordinates children and corrections.
The [overview](../overview.md#execution-and-review) explains who decides completion.
For a Lean project or goal, compare the accepted `plan.md` and `design-review.md`
with delivery in `status.md` and the verdict in `review.md`. Check the actual
result: candidate approval or pending notices can return work to the Manager.
A changed node or returning child can be normal progression, not a request for
human approval. Missing access or an unresolved owner decision may need you;
ordinary engineering choices remain with the assigned agents.

## Orient in the cockpit

The application has three destinations: **Cockpit**, **Files** and **System**, with
the Analyst panel alongside. Cockpit places the tree left and selected card in the
center. The global strip distinguishes project identity, runtime state, current
work, REST observation and socket connection. Selecting a different card does not
make it current work. **Go to current work** returns to the observed runtime target.
On a narrow screen, switch between **Workspace** and **Analyst** when the panel
is available. **Updates** in the global strip explains socket hints versus manual
Refresh.

<div style="aspect-ratio: 1440 / 900">

![Disposable checklist fixture: stopped project, selected root Overview, objective and accepted records, child tree and Analyst panel.](/screenshots/cockpit-overview.png)

</div>

*Overview of a fictional checklist in a disposable local fixture. Stopped/No current
work describes that settled sample, not a live deployment or a correctness verdict.*

<a href="../screenshots/cockpit-overview.png">Open the full-size checklist overview</a>

The screenshots on this page are retained **synthetic/disposable fixture** examples,
not current product qualification. Some show an earlier four-facet layout or older
conversation controls; current navigation also includes **Executions**, and the
instructions below describe current contracts. Open an image full-size for small labels.

Expand tree branches to discover children in committed sibling order. There is no
tree title/state search/filter; ask the Analyst to locate work by known information
or expand manually. The card header gives exact lifecycle text and **Observed
workflow step**; a workflow position is not evidence an agent is currently running.

### Follow a workflow route

Open **Workflow & technical details** on the card or in its session. Start with
**Configured outcomes** for the observed step, or scroll to **Configured workflow**
to trace possibilities from any **Node**. Find the entry under **Entries** or
look for **Observed node**. Use the node ID, not just the agent name: one agent
can have several steps.

Read each row from the outcome through the route ID (if different), condition
and any `when` test to the destination. Compare all rows for the same outcome:
`default` and `pending_notifications` can lead to different destinations.
For **to node**, find that ID's heading; **(same node)** loops back to this
step. A **to terminal** row ends that route, not necessarily with acceptance. The map
doesn't say which route ran or will run. For the whole graph, open System >
**Installed workflows**.

**Observed node** needs a matching node observation for this card and fresh
card detail. Ready, entry, terminal, missing, denied or mismatched observations
mark no node. If a runtime refresh fails with a retained position, read the **Last-observed workflow
step** timestamp; any associated outcomes refer to that earlier observation.
**Card detail is stale** also hides the marker, even if runtime refreshed
successfully. A missing marker does not mean work has stopped.

## Choose a facet for the question

- **Overview:** what was requested, who participated and what result was recorded?
  Check activity, declared records and relationships. Unknown waits stay unknown.
- **Records & History:** [compare drafts and accepted versions](#inspect-records-and-action-results),
  card snapshots and diffs.
- **Conversations:** [find the exact session and segment](#read-a-conversation-without-losing-your-place)
  for an agent's words and calls.
- **Executions:** [inspect a finite action](../runbook/evidence.md#action-execution-and-stdout),
  its outcome and selected output files.
- **Evidence:** use the **Evidence index** for card versions, accepted versions
  by record, segments by session and bounded card events. Open Conversations or
  Executions for details; use [Files and System](#files-and-system) for current observations.

`done` means accepted as done by the configured workflow, not independently verified
correctness. An ordinary successful tool envelope may describe a process that exited
1; read the disposition. A blank/unavailable result is not an inferred success.

## Inspect records and action results

<div style="aspect-ratio: 1440 / 900">

![Disposable checklist Records and History: accepted review text, prior card snapshot and comparison with current membership.](/screenshots/cockpit-records-history.png)

</div>

*The fictional review and card-version diff are retained fixture evidence, not a
review of a real deployment. Record document numbers and card/head revisions are
different coordinates.*

<a href="../screenshots/cockpit-records-history.png">Open the full-size review and card history comparison</a>

A **Baseline0** starter is not authored approval. A **Draft** may be newer than the
last **Accepted** document. Record history shows accepted documents; current head
revision plus UUID identifies the mutable selection. Select an exact historical
document/snapshot before comparing; never infer currentness from a number alone.
Authorship labels identify agent, runtime, action output or external principal;
none automatically supplies an independent review verdict.

Use **Executions** for an action or postcommit hook, not a missing agent transcript.
Refresh its retained rows explicitly, open one invocation and inspect selected files.
Missing completion does not mean still running; a selected workspace artifact may
be its current content, not a historical snapshot. A shell stdout accepted record
is the completed captured report with factual provenance, not semantic acceptance
of the software. Advisory hook failure does not reverse the card's prior acceptance.
See [action execution and stdout](../runbook/evidence.md#action-execution-and-stdout).
For optional [quality evidence](../runbook/evidence.md#quality-evidence), check
coverage and errors before counts. Clean lint does not replace type checks,
tests or review. Do not repeat an action through a tool just to inspect its report.

For image results, metadata is not pixels. **Inspect image** explicitly fetches the
exact recorded selected PNG into a dialog; current **Files** image inspection
reads a fresh current source. Neither proves what a provider perceived. Ordinary
JSON-looking image data is not an attachment. For missing process output use
[process state and missing output](../runbook/evidence.md#process-state-and-missing-output),
not an assumption of running/completed work or a retry of the old command.

## Read a conversation without losing your place

In card **Overview**, follow **Open [agent name] session status and conversation**
to open that exact session. **Open Conversations…** opens the card's Conversations
facet instead. In **Conversations**, choose the participant's session button
marked **View status and conversation**. **Active session** is a summary, not
evidence that the agent is making progress or waiting for a provider.

In the reader, **Waiting for provider** describes the selected session, not the
transcript segment on screen. **Scheduled reevaluation** is when eligibility is
scheduled to be checked again, not a dispatch time, evidence of progress, or a
timing guarantee. Treat **Last-known provider wait** as an earlier observation;
neither reconnection alone nor the scheduled time passing establishes current status.

**Pending outage** describes the candidate whose retry is due first among
local outages. **Consecutive failed attempts** counts its failures, not all
requests across the route. **Elapsed at observation** is the number of seconds
since the first failure when the wait was scheduled. It does not tick.
**Latest failure** can change without restarting the count. The route may check
another candidate before the **Outage eligibility check**. Neither time is an
estimate of recovery. A fresh status without a wait does not establish success.

Use **Segment history** for an exact retained segment.
It does not stitch all segments into one transcript. **Activation entries** links
to markers retained in that segment; absence of a marker or completion is not a
liveness signal. Direct session/entry links retain the same contextual cockpit.
An admitted global session instead shows its global purpose, not invented card context.
If card context is unavailable, an admitted exact transcript can remain readable.

<div style="aspect-ratio: 1440 / 900">

![Synthetic conversation fixture showing participant sessions, retained segment and activation coverage, command requests and later failed process results.](/screenshots/cockpit-conversations.png)

</div>

*This older synthetic example shows a failed process observation. The separate
request and result rows and expand/pause controls reflect the older layout.
A recorded call does not prove present execution.*

<a href="../screenshots/cockpit-conversations.png">Open the full-size conversation and failed process example</a>

In Analyst Chat and **System → Agent sessions → Conversation**, scroll up to read
earlier messages without being pulled back as new text arrives. Scroll back to the
bottom or choose **Jump to latest** to clear the new-entry count and follow updates
again. Neither action changes project execution. Runtime **Pause** is not a reading
control.

Read each tool row from the action through the target to the recorded outcome.
Choose the **action** to expand the evidence in place. Matched exchanges appear
at the request; **Result recorded later** means other entries intervened. The
expanded **Request** and **Result** each have their own entry anchor. Open
**Safe original request** or **Safe original result** separately to inspect or
copy the public values as received, not private provider wire data.

Choose a **linked name or path** to navigate instead. On a narrow screen this
also reveals Workspace from Analyst Chat. A recorded title can open a card
whose title has since changed. Files can likewise show current content unless
the link selects a specific version. Use the expanded result to see what the
tool actually returned at the time.

For instruction questions:

- **Currently configured instructions** lazily composes the server's loaded static
  declarations. It is not edited-on-disk text or a historical request. Refresh
  explicitly while open; closing discards the disclosure.
- **Recorded system context** shows retained preparation at its source position.
  Prepared text is not proof of delivery/perception.
- **Compacted context** separates accumulated summary, retained instructions,
  required model facts and source/continuation. A summary is context, not acceptance
  evidence or an assurance every old narrative fact survived.
- **Technical details** reads latest primary provider metadata for the session;
  selecting historical conversation does not make it historical request metadata.

See [exact activation and instruction evidence](../runbook/evidence.md#exact-activation-and-instruction-evidence).

## Files and System

In **Files**, open a virtual root-card record to see its selected prose: the
current draft if one is open, or the selected accepted content. Ordinary record
and work previews do not show a masking notice. The notice is only for the
effective configuration projection; it is not a safety check on ordinary text.
Directory observations can age; refresh when needed. Generated card/record paths
are virtual projections. Private configuration, provider diagnostics and repair
attic are not available as raw files. Images use explicit current-source inspection.

<div style="aspect-ratio: 1440 / 900">

![System Provider availability fixture showing four synthetic local model candidates and process-local availability text.](/screenshots/system-provider-availability.png)

</div>

*Synthetic provider availability is a local routing observation, not commercial
service health, credential validation, future dispatch or durable history.*

<a href="../screenshots/system-provider-availability.png">Open the full-size provider availability example</a>

In **System**, choose the reader that matches your question:

- **Control history** shows recorded outcomes of retained Analyst mutation
  settlements and historical Planner rows. For direct Pause, Resume, Stop, or
  Restart handler results, use **Events** instead. Neither is a complete history;
  missing evidence is not permission to repeat the operation.
- **Agent sessions** lists global and card sessions. Select the exact session ID,
  then choose **Conversation** or **Provider exchange metadata**.
- **Runtime diagnostics** shows the runtime status and current-card selection
  from the same observation as **State**. Its **Refresh** updates only that
  runtime observation. Cockpit shows current runtime and activation ownership.
  Follow the **System > Errors** link to read available diagnostic, actionable
  error, and failed MCP invocation rows. Look in **Events** for recorded
  direct-handler rejections; a missing row does not rule out a failure.
  **Recorded next action** is advice captured with an actionable error, not
  permission to perform or repeat a control. In **Errors**, **Last successful read**
  tells you when your browser received the displayed result; **Event time** tells
  you when the row's event occurred. Use the **Refresh** in **Errors** to read it again.

Other System sections, including **Processes**, **MCP**, **Provider availability**,
and **Configuration**, offer separate observations. **Installed workflows** shows
what compiled; saved YAML is not proof of hot-loaded workflow changes.
System is not a provider-secret
editor or general runtime control console; MCP observations do not launch a
browser for you.

Open **System > Events** to browse without a card filter. For one card, select
its **Evidence** tab and find **Retained events (card scope)** in the **Evidence
index**. The first load starts with the newest retained events. If **Browse from
the oldest page** is available, select it to start at the oldest retained page.
Use **Older page** or **Newer page** to move through retained pages, and
**Return to newest events** to reload the newest rows. **Refresh** and **Retry**
reread the last page or newest view that loaded successfully. If nothing has
loaded yet, **Retry** reads the newest events. Each page is a fresh, limited read,
so paging does not show a stable snapshot or prove the history is complete.

For no readiness, unauthorized views, provider errors or capacity refusal, use the
[diagnosis chapter](../runbook/diagnosis.md). For an upgrade or corrupt current data,
use [state-adoption decisions](../runbook/state-adoption.md#choose-the-operation).
There is no degraded repair UI, automatic prior-selector fallback or permission
to reset data from an observation error.

## Supply context and steer while running

Intervene when the objective changes, a genuine decision is needed, or evidence
justifies correction—not because each transition needs your approval. Use the
Analyst panel for ordinary project changes. A concrete request separates
observation, proposed action and execution intent:

> Inspect card-a's current result and accepted review. Explain the remaining defect
> with exact evidence links. Do not start another Run or change the brief yet.

Or, when actually authorizing a change:

> Send card-a this normal context: the accepted output must also support empty input.
> Preserve current work; report whether the notification queued or caused re-entry.

Normal context can queue during work. Urgent intervention is for justified
interruption, not a synonym for importance. Queueing, partial propagation or a
prose acknowledgment is not delivery or a guarantee of model action. Some mutations
are legal mid-run while record edits have stricter admission: let the supported
operation report its actual refusal rather than bypassing it with file writes.
For cancellation/reopening use [steering and cancellation](../runbook/runtime-control.md#steering-and-cancellation).

If startup selected **external-only Analyst**, internal history remains inspectable
but internal submission is disabled before ingress/provider work. Use the external
client, not a hidden composer. **Both** exposes concurrent operations, not a shared
chat or single-client lease. External body-free receipts do not supply an external
transcript. Setup and disconnect/process/image consequences belong to the
[inbound MCP procedure](../runbook/mcp.md#external-client-to-analyst).

## Pause, resume, stop and catch up

- **Pause** gates provider work, not all actions or commands. **Resume**
  continues that same settled-paused Run.
- **Project Stop** ends project execution, not the server, Analyst or external listener.
- **Run** launches stopped project work. Server startup and readiness do not.
- **Application close** needs exact foreground or service shutdown. A project
  Stop acknowledgment does not establish whole-application containment.
- **Restart server** requests confirmed replacement when available. Scheduling
  does not prove a replacement booted.

The global strip's only direct runtime mutation is confirmed **Restart server**
when its authenticated capability is available; project controls normally go through
the Analyst. CLI controls delegate through the verified lifecycle owner. See the
[full control procedure](../runbook/runtime-control.md#choose-the-control).

When returning to a long run, you can ask for a bounded catch-up with a supplied horizon:

> Since 14:00 UTC today, summarize accepted work, current work, failures and decisions
> needed. Cite exact cards, record versions or session entries; distinguish unknowns.

Saivage does not remember your last visit or maintain a guaranteed catch-up ledger.
Ask for evidence rather than a claim that every command/change was recorded.

For blocked or failed work, check **which card** returned and whether the Run
is still active. A queued notification does not dispatch a child. A paused Run
needs Resume, not another Run.

- **Child with an active parent:** Supply any missing input you own. If the
  brief is still right, the authorized parent (Manager in `lean`) can activate a BLOCKED
  child directly with fresh direction. No title or brief edit is needed.
  For an unchanged FAILED or DONE child that needs more work, the parent can
  reopen it to CHANGED once it has no activation owner, then separately
  activate it. A failed attempt need not mean the objective is impossible
  or that the next step is an immediate retry.
- **BLOCKED project root with execution stopped:** When progress is possible,
  an authorized Run can enter BLOCKED directly. Run starts at the root; it
  does not automatically retry the old leaf.
- **Terminal root with execution stopped:** Start refuses with
  `root_not_startable`. For unchanged DONE
  or FAILED work, an authorized, intervention-ready Analyst can reopen the
  root. Recheck for stopped runtime before a separately authorized new Run.
  CANCELLED cannot reopen.
  See [Start refusals](../runbook/runtime-control.md#when-analyst-start-is-refused)
  and [Analyst recovery](../runbook/analyst-recovery.md#choose-the-supported-next-action).

After project Stop or successful new-server recovery, a later explicit Run is
distinct. Stop can leave durable cards `running` after live owners/current work
have cleared; that is not proof of continued execution. See
[startup and Run recovery](../runbook/runtime-control.md#startup-and-run-recovery).

Oversight's optional default two-hour check starts after one full continuous
eligible server-monotonic interval; it does not run immediately on Run. Host sleep can pause this wait. The displayed remaining timer wait is only the last observation, not a live countdown, wall-clock check deadline or catch-up promise. It can send an evidenced
notification, not implement repairs itself. A lack of new children or messages
alone does not establish a stuck project. Its bounded assessment can consider a
recurring delivery gap despite local progress; advice is not acceptance or a
guarantee of action. See [shipped convergence guidance](../architecture/prompts.md#convergence-within-existing-role-decisions).
