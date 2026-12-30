# Follow the work

The tests passed, but one required case is missing. Should you start
another Run? First find out whether the team is still working. If you're
coming back to a project, [catch up in Cockpit](#orient-in-the-cockpit).
If you can't get in, check [browser access](../runbook/diagnosis.md#unauthorized-ui-or-api).

## Start with the work and outcome

Suppose [the attendance trial](getting-started.md#understand-one-result)
ended with a passing `node --test count.test.mjs`. The tests cover empty
input and two different tickets but skip `node count.mjs A1 B2 A1`.
Even if you tried the repeat yourself and got `2`, the accepted brief
required a **test**.
You found a delivery defect, not a reason to change the brief.

If you closed the trial, that's your conclusion. Leave it closed. On an
open installation, refresh both the `project` card and the runtime.
Check for a later correction before bringing the gap to the Analyst.
Chat itself can cost money and lead to changes. For an assessment, identify
the responsible card, test file and completed result:

> Read-only assessment: does `count.test.mjs` now cover all three cases
> in the accepted `project` brief, including exit 0 and exactly `2` plus
> one LF on stdout for `node count.mjs A1 B2 A1`? Check the agreed
> development rules too. Cite the responsible card and what the latest
> completed `node --test count.test.mjs` actually proved about the current
> files. Flag gaps. Don't run commands, notify anyone or change anything.

**Still working?** Raise the evidence through the Analyst with the active
team responsible for delivery. If a finished child wrote the tests, its
active parent can arrange correction. Don't send a notification to a
terminal card or launch a second Run.

**Root DONE and runtime stopped?** Read the assessment first. If the
defect stands and you want it fixed, use the [ordinary unchanged-root
reopen procedure](../runbook/runtime-control.md#decide-who-can-continue).
Check for CHANGED. Only after a fresh stopped observation and separate
authorization should a new Run begin.

Check all three zero exits and entire outputs (`0`, `2`, `2`, each with
one LF), the agreed development rules and a fresh completed pass on those
files. Without that pass the correction is unproven. If the whole brief
is satisfied, you're done. Counting across days would be
[a new decision](#supply-context-and-steer-while-running).

### Decide what needs attention

Compare what was missing before with what's missing now. Research that
rules out an approach can be progress without an edit. Conversely, several
finished children might still leave integration undone.

- If progress depends on access or a decision only you can make, supply
  that input. For BLOCKED, FAILED or an interrupted call, [identify who can
  continue](../runbook/runtime-control.md#decide-who-can-continue) first.
- If a session is waiting, [check the provider wait](../runbook/diagnosis.md#provider-unavailable-or-overloaded).
  Don't resubmit. If you need work to end, [choose a control](#pause-resume-stop-and-catch-up).
- If the team has what it needs, let it work. The Planner (Manager in
  `lean`) coordinates corrections. A return to a previous step needn't be
  an approval request. In Lean projects and goals, compare the accepted
  `plan.md` and `design-review.md`. Both verdicts go to the Manager. After
  `revise`, look in `status.md` for how the Manager handled new direction
  and what needs replanning. After design `approved`, check which assignments
  can proceed and what still waits. If only investigation was approved, look
  for replanning and fresh design approval on the responsible card before
  implementation.
  Trace required checks through child briefs and status to the evidence in
  `review.md`. Even candidate approval returns to the Manager for delivery.
  Check [who decides completion](../overview.md#execution-and-review).

## Orient in the cockpit

Say you left at 14:00 UTC. In **Cockpit**, check the project and runtime in
the top strip. **Runtime refresh failed** leaves you looking at an earlier
observation. Use **Retry runtime observation**. Retry stale card detail
separately. A reconnected socket doesn't make either read fresh; **Updates**
explains what refreshes.

The card you selected in the tree is what you're reading, not necessarily
what's running. When fresh current work points to another card, choose
**Go to current work**. Already there? Stay put. With **No current work**,
go back to `project` and check its outcome alongside the runtime; an empty
current selection isn't a completion verdict.

If internal chat is enabled, you can ask for a time-bounded account rather
than reconstructing every turn. On a small screen switch between **Analyst**
and **Workspace**. Give the time yourself; there's no guaranteed record of
your last visit or every change.

> Catch me up on this project from 14:00 UTC today until now. What was
> accepted, what failed and what's still underway? Do you need a decision
> from me, or can I keep watching? Cite card IDs and the record versions
> or session entries behind your answer. Say where coverage is incomplete.
> Read only; leave execution alone.

Check one claim. From **Overview**, note the objective and participant.
Open the latest accepted change in **Evidence → Accepted record versions**
and compare it with the previous one. Back in Overview, open that participant's
session and [expand the result](#read-a-conversation-without-losing-your-place).
If the team asks about counting across days, check the single-run scope
before answering. If it's already correcting the missing repeat test and
checking the fix, keep watching.

<div style="aspect-ratio: 1440 / 900">

![Disposable checklist fixture: stopped project, selected root Overview, objective and accepted records, child tree and Analyst panel.](/screenshots/cockpit-overview.png)

</div>

*Use this synthetic checklist to locate the tree on the left and selected
objective in the center. Older examples show four card tabs; today there's
also Executions. This sample is stopped.*

<a href="../screenshots/cockpit-overview.png">Open the full-size checklist overview</a>

Expand branches in sibling order to find related cards. There's no tree
search by state or title. If you know only part of the story, the Analyst
may be able to locate the work.

### Follow a workflow route

Does a review keep coming back? Open **Workflow & technical details** on
the card or in its session. Under **Configured outcomes**, compare rows for
the same outcome. A `pending_notifications` condition can lead somewhere
different from `default`. Read the route ID, condition and any `when` test
before following **to node** to that ID in **Configured workflow**. One
agent may own several nodes. **Entries** shows starting points; **(same
node)** loops back and **to terminal** ends a route, not always successfully.

That's what *could* happen. Compare actual activation entries and recorded
results before concluding there's a loop. **Observed node** requires a
fresh matching observation and fresh card detail. A **Last-observed workflow
step** and its outcomes belong to the time shown. Stale detail, entry,
ready, terminal, missing, denied or mismatched observations can all leave
the marker absent. Absence doesn't mean work stopped.

## Choose a facet for the question

A facet is a tab on a card. Start with **Overview** for the assignment,
relationships and activity. To find a particular snapshot, accepted version,
conversation segment or card event, open the **Evidence index** in **Evidence**.
Then follow the question:

- Did the assignment change? Compare **Records & History** below.
- Did an agent run a command? Open [Conversations](#read-a-conversation-without-losing-your-place).
- Did the workflow run an action? Use [Executions](../runbook/evidence.md#action-execution-and-stdout).

## Inspect records and action results

When two accounts disagree, compare the exact accepted documents with the
card snapshot from that time. A newer **Draft** hasn't replaced the
**Accepted** version and a **Baseline0** starter isn't approval. Check the
author, not just the record name. Current selections use a head UUID and
revision together; numbers alone don't establish freshness.

<div style="aspect-ratio: 1440 / 900">

![Disposable checklist Records and History: accepted review text, prior card snapshot and comparison with current membership.](/screenshots/cockpit-records-history.png)

</div>

*In this older synthetic layout, find the review text separately from the
card comparison. Even in today's five-tab layout a record version isn't a
card revision.*

<a href="../screenshots/cockpit-records-history.png">Open the full-size review and card history comparison</a>

If the record is a command report, refresh **Executions** and open the
invocation. Accepted stdout means the report was captured, not that the
software passed. Check the exit and both streams. A missing finish doesn't
prove the command is still running; a workspace link may show today's file.
An advisory postcommit hook failure doesn't undo acceptance. [Read the
execution](../runbook/evidence.md#action-execution-and-stdout) rather than
running it again. For [quality checks](../runbook/evidence.md#quality-evidence),
check coverage and errors before trusting counts.

## Read a conversation without losing your place

From Overview choose **Open [agent name] session status and conversation**.
**Open Conversations…** takes you to the tab instead; choose **View status
and conversation** for the participant. **Active session** isn't proof of
progress. **Waiting for provider** is about that session, even while you
read an old segment. [Check what the wait means](../runbook/diagnosis.md#provider-unavailable-or-overloaded)
before acting on a scheduled or last-known time.

Scroll up near the top or choose **Load older messages** to read back one
segment at a time. Open **Compaction** to see how the next segment started.
Messages carried forward appear once, before that line. If earlier history
can't load or doesn't match, keep reading current messages and use **Retry
earlier history** when available.

**Conversation restarted** means one child agent's old dialogue was left
behind without changing the card or launching work. In the shipped profiles,
only Lean Manager has this control.
The line can appear before any new messages. Open it for retained instructions
and recovery or refusal facts. Unlike compaction, there's no summary or
copied tail. Reading back doesn't put the dialogue back into the agent's
input. Check current records and direction before relying on earlier work.

For one exact segment, choose **Inspect source segment N** or use Cockpit's
**Segment history**. Choose **Current segment** there to follow live updates
again. **Activation entries** covers only the current or explicitly selected
segment, not everything you've scrolled through. A direct link
can still show an admitted transcript when card context is unavailable;
global sessions have their own purpose rather than a card.

In current Cockpit conversations, Analyst Chat and **System → Agent sessions → Conversation**, scroll up
to hold your place. Return to the bottom or choose **Jump to latest** to
clear the new-entry count and follow updates. If you opened a current entry
link, use **Jump to latest** to release the target. Don't Pause a Run to read.

<div style="aspect-ratio: 1440 / 900">

![Synthetic conversation fixture showing participant sessions, retained segment and activation coverage, command requests and later failed process results.](/screenshots/cockpit-conversations.png)

</div>

*Find the failed process result in this older synthetic transcript. Today's
reader groups matched results with requests instead of using the separate
rows and older expand/pause controls shown here.*

<a href="../screenshots/cockpit-conversations.png">Open the full-size conversation and failed process example</a>

Choose the **action** to expand **Request** and **Result** in place.
**Result recorded later** means other entries intervened. Each side has
its own anchor and **Safe original request** or **Safe original result**
for the public value, not private wire data. A successful tool call can
report exit 1. For a launch without output, [check the process](../runbook/evidence.md#process-state-and-missing-output).

Choose a **linked name or path** to navigate instead. That reveals Workspace
on small screens. Titles and files may have changed; unless the link selects
a version, use the expanded result for what came back then.

Wondering what role instructions applied? Open **Prepared instructions →
Role instructions** at the recorded entry, not **Recorded system context**.
Compare with **Currently configured instructions** for today's loaded
declarations. Refresh the latter while open; closing discards it.
Reading earlier messages does not put them back into the model's context.
Neither preparation nor summary proves recall. **Technical
details** still describes the latest primary exchange, not the selected
historical turn. [Trace an exact activation](../runbook/evidence.md#exact-activation-and-instruction-evidence).

## Files and System

**What's there now?** Refresh **Files**. A virtual root record can show
an open draft instead of accepted text. Only the effective configuration
projection carries its masking notice; don't assume ordinary previews are
safe to share. Private configuration, provider diagnostics and the repair
attic aren't raw file views. For images, **Inspect image** in a conversation
fetches the selected recorded PNG; Files reads the current source. Neither
metadata nor displayed pixels prove what a model perceived.

**Which model could run?** Check **System → Provider availability**.

<div style="aspect-ratio: 1440 / 900">

![System Provider availability fixture showing four synthetic local model candidates and process-local availability text.](/screenshots/system-provider-availability.png)

</div>

*Locate the candidate rows here, not the older card tabs. The synthetic
availability labels describe local routing, not service health. Read today's
session wait separately.*

<a href="../screenshots/system-provider-availability.png">Open the full-size provider availability example</a>

For a particular request, select the exact ID under **Agent sessions** and
compare **Conversation** with **Provider exchange metadata**. For a changed
configuration, compare **Installed workflows** with the intended graph;
saving YAML doesn't reload it. Reading **MCP** doesn't launch a browser.

**Did a control take effect?** **Runtime diagnostics → Refresh** updates
the runtime observation shared with **State**, not the event history.
Use **Control history** for retained Analyst mutations and historical Planner
rows, **Events** for direct Pause, Resume, Stop or Restart handler results.
In **Errors**, compare **Event time** with **Last successful read** in
your browser. Refresh there for new diagnostic, actionable or failed MCP
rows. A **Recorded next action** is advice, not a reason to repeat a call.

**What happened earlier?** **System → Events** starts with the newest
retained events across cards. For one card use **Evidence → Retained events
(card scope)**. Choose **Browse from the oldest page** when available,
then **Older page**, **Newer page** or **Return to newest events**.
**Refresh** and **Retry** reread the last successful view, defaulting to
newest before first success. Pages change between reads. Missing rows don't
rule out effects; [diagnose the symptom](../runbook/diagnosis.md).

## Supply context and steer while running

**News for everyone?** For example, the attendance test environment may
be unavailable during a scheduled window. Use **Project notice…** in the
global strip, include dates and a time zone, then **Publish to all agents**.
Use nonblank, nonsecret text up to 1,024 UTF-16 units. This uses operator
access even with external-only Analyst. Later model calls can see the news,
including on cards created after publication. It won't wake a card, change
the brief or reload instructions. A receipt confirms publication only.
If unconfirmed, don't resend: [a duplicate is possible](../runbook/runtime-control.md#publish-a-project-notice).

**Missing repeat test?** The brief already requires it. A normal reminder
can queue for an eligible recipient while the team works, without Pause.
Check the recipient first. Here's an example for `card-a`:

> Only if `card-a` is still active on the attendance tests under the
> accepted single-run brief, send it one normal notification: “Keep all
> three cases, including A1 B2 A1 → 2, and the agreed development rules.
> I'm not asking for counting across days.” Otherwise send nothing.
> Leave records and execution alone. Report skipped, queued, failed or
> uncertain. Don't assume delivery or retry.

Urgent intervention can interrupt work; use it only when that's intended.
Neither queueing, partial propagation nor a chat acknowledgment proves
delivery or action. A notification doesn't dispatch a child.

**Counting across days?** That's new scope. You can discuss it now. Agree
with the owner on what counts and update the original specification and
its checks together, rather than creating a competing copy. Chat,
notifications and file changes don't amend accepted briefs.

Before asking the Analyst to change a brief, check the runtime, not the
card status. Confirm execution is stopped or, if authorized, request
[Pause](../runbook/runtime-control.md#run-and-pause) and wait for `paused`,
not `pausing`. Pause gates autonomous provider calls, not commands.
The Run may finish instead, leaving execution stopped.

Ask the Analyst to reconcile the root brief and each affected child's
brief with both the specification and the development guidelines. Each
authorized edit needs the current record on a linked card, the right tool,
scope and write permission, an eligible card status and no open workflow
draft. An accepted edit can reopen resting work, but propagation doesn't
rewrite other briefs.

**If publication is uncertain, stop immediately, before any follow-up,
even verification.** Otherwise check the latest accepted versions and
what actually changed. On refusal, partial propagation or unclear effects,
withhold continuation. Don't bypass a refusal or retry blindly. See
[steering and cancellation](../runbook/runtime-control.md#steering-and-cancellation).

Once the changes are verified, decide separately whether to continue.
Ask the Analyst to Resume the same Run only if it's still `paused`.
For a new Run, freshly confirm stopped execution and project eligibility
before asking the Analyst to start it.

With **external-only Analyst**, you can read internal history but can't
submit chat. Use the [configured external client](../runbook/mcp.md#external-client-to-analyst)
for direct operations. **Both** allows concurrency, not shared chat or an
exclusive client. Body-free receipts don't reconstruct an external transcript.

## Pause, resume, stop and catch up

If you're [catching up](#orient-in-the-cockpit), leave execution alone.
To gate future autonomous provider calls, request Pause through the Analyst.
It can take indefinitely and doesn't freeze commands. Resume continues
only that settled-paused Run. To end execution, use [project Stop](../runbook/runtime-control.md#project-stop-and-application-close);
closing the server and its listeners is a separate task. Even after Stop a
card may say `running`. A new Run starts from stopped, not from readiness.

The strip's only direct lifecycle change is confirmed **Restart server** when
available. Scheduling doesn't prove a new boot. For CLI delegation and
refusals see [control choices](../runbook/runtime-control.md#choose-the-control).

**Should Oversight have intervened?** Its optional default check waits a
full two hours of continuous eligibility on the server's monotonic clock.
Host sleep can pause that clock. Remaining time is the last observation,
not a deadline. In all three bundles, one current observation can justify
strategic advice even while work progresses. Only `classic-git` requires
recurrence for a purely local, non-strategic finding.

Look at what Oversight learned **during that check**. A fresh read may show
unchanged work and support a brief reason why advice would add nothing there.
If only an earlier inspection was available, the check could not establish
current progress. Look for an explanation of that limitation, not an all-clear.
Neither silence nor a successful check proves progress or a stall.

Was the **remedy** already underway? A project plan revision may address a
valid review finding while still holding up execution for every local choice.
Oversight can advise the Manager in Lean or the Planner in the alternatives
to delegate those choices within approved limits. If that recipient is
already making the same correction, another notice adds nothing.

At the next check, look for a cleared dependency, verified progress or
integration against the accepted priority. A queued notice, interruption
or burst of activity alone proves none of these. The recipient may have
found another sound solution; unseen handling alone is no reason to repeat.
Return to [what still needs attention](#decide-what-needs-attention).
