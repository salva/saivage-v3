# What is Saivage?

Give Saivage a clear specification and start the project. Its AI team can
take the work through planning, implementation, testing, review and correction
to completion with minimal supervision. Instead of directing each task, you
resolve blockers, make decisions and check the result.

The most important decision may come before anyone writes code. An event
desk wants a count. Two tickets, `A1 B2`, give the same answer whether you
count scans or people. With a return visit, `A1 B2 A1`, that's three scans
but only two people. A program that counts either can pass the original
test. Which number did you want?

In the [first project](guides/getting-started.md), the desk wants attendance.
You work out the requirements outside Saivage: one ticket per person, so a
return adds nothing. The specification says **what** to build, including the
repeat case. Development guidelines say **how** to work and verify delivery,
including a ban on external packages.

## From objective to cards and workflows

The files don't configure the team or assign work by themselves. Check two
handoffs:

1. **Before first start**, a trusted external coding assistant helps
   [prepare the project](guides/getting-started.md#setup-reference).
   Compare the target's role guidance with the guidelines. At startup Saivage
   compiles the selected prompts, so a new child session or returning role
   gets its working rules without relying on the drafting conversation.
   Guidance doesn't grant permissions or guarantee compliance.
2. **After startup**, ask the built-in **Analyst** to read both files and
   [record the assignment](guides/getting-started.md#change-only-the-assignment)
   as `brief.md` on `project`, the root **card**. A card is a unit of work.
   Its records are separate from ordinary files. Compare the latest accepted
   brief with both originals: is the repeat test required? Are packages still
   excluded? A draft or a chat promise doesn't count.

Starting the server leaves execution stopped. When the assignment is right
and you want autonomous work to begin,
[ask the Analyst in a separate chat message to start the project](guides/getting-started.md#start-this-task).

## Execution and review

Here's one way the default Lean team could handle attendance. The **Planner**
proposes counting distinct tickets in `plan.md`. The **Design Reviewer**
challenges the assumptions: does each person have exactly one ticket?
Once the design passes, the **Manager** creates a child card for the
program and tests. Its own brief needs the
repeat case and applicable development rules. A direction to start work
doesn't carry the parent's assignment into future steps.

Each new primary operation on a card gets that card's full current accepted
brief. Retries keep the same snapshot. It isn't a live file or the whole
chain of ancestor briefs. Global roles such as the Analyst don't receive
card briefs automatically.

The child's **workflow** says who acts and which step follows each result.
An **Executor** might write `count.test.mjs`, implement `count.mjs`, run
the tests and report success in `status.md`. The child finishes.

Now suppose the **Acceptance Reviewer** checks delivery for the project and finds that
only the empty input and two different tickets were tested. The code counts
every scan. The tests passed, but the returning attendee counts twice.

The Manager can reopen the child for correction. The Executor adds the
missing test, counts distinct IDs and reruns the tests. The earlier pass
says nothing about these new files.

The Manager reports the combined delivery in `status.md`. The Acceptance
Reviewer checks the **whole assignment** again. Approval can finish the
project with `review.md`; pending notifications send it back to the Manager.
There's no prescribed tree or Reviewer on every leaf. Other
[workflows](guides/configuration.md#choose-a-fresh-profile) can assign the
[completion decision](spec/system-specification.md#shipped-project-completion-and-profile-graphs)
differently.

## Understand the outcome

Start at `project` in **Cockpit**. DONE means the workflow accepted the
project. It doesn't prove correctness or automatically publish or deploy
anything. Compare accepted briefs, status and review with the originals.
Open both deliverables. Do the tests check all three complete outputs and
zero exits, including `A1 B2 A1 → 2`? Are all imports built-ins? Find a
completed passing `node --test count.test.mjs` on those files in the
Executor's **Conversations**.

Correct counts don't excuse a missing test or a forbidden package. If all
you see is a command launch, the result is unknown.
[Retained evidence](runbook/evidence.md)
isn't a complete change log or proof of what a model saw.

## Observe and steer

Work can stall or fail. You can discuss counting across days with the
Analyst while the team works, but the Analyst can amend accepted briefs
only when execution is stopped or fully paused. First
[distinguish new scope from a correction](guides/operating.md#supply-context-and-steer-while-running).
Changing the original documents doesn't update briefs or loaded guidance.
Reconcile affected briefs explicitly. Changes to [role guidance](architecture/prompts.md#project-specific-guidance-hooks)
need separately authorized [stopped adoption](runbook/state-adoption.md#selected-configuration-and-prompts)
and a new process, not another init, Run or browser refresh.

If work must end, [choose the right control](runbook/runtime-control.md#choose-the-control):
Pause gates provider calls, not every command. Project Stop leaves the
server and Analyst available. Further chat can still cost money.

[Try the attendance counter in an isolated container](guides/getting-started.md)
or [follow a result in an existing project](guides/operating.md#start-with-the-work-and-outcome).
