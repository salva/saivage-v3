# newloop2 — explicit goal review loop

Choose `newloop2` for extra handoffs: challenge the plan, judge the combined
result, then decide whether its structure needs work. Each project or goal
reuses one Planner session and one distinct Reviewer session across these
steps. Each handoff gives the team another decision to make, not a fresh
reviewer.

## Follow an approved change that hasn't landed

Suppose a goal requires a change on the project's accepted branch. Tests
pass on a private candidate, but the branch still lacks the change.

1. At `frame-plan`, the Planner records the analysis, approach, destination
   and remaining obligations in `status.md`, separate from `brief.md`.
   At `alignment`, the Reviewer challenges assumptions and compares the plan
   with the need in both directions. The Planner coordinates production
   children at `deliver`.
2. At `integrated-acceptance`, the Reviewer judges the combined candidate.
   At `debt-assessment`, the Reviewer examines structural problems introduced
   or exposed by the work. Sound structure needs no change. Necessary
   refactoring goes back through framing, alignment, delivery and both
   judgments. Unrelated cleanup isn't a condition of acceptance.
3. If both judgments support the exact candidate and only required versioned
   delivery remains, **only a goal** can return `ready_to_incorporate` to
   `deliver`. The accepted review identifies the work, destination and
   evidence. It isn't DONE, permission to write or proof of delivery.
4. That goal's Planner can commission a direct `ops` child, not a sibling
   writer commissioned by the parent. The writer needs usable approved work,
   the expected base, authority through settlement and either effective
   exclusion or a write conditional on that base. A changed base calls for
   reassessment. An uncertain attempt doesn't authorize replay.
5. Evidence must tie the actual destination to the approved change. A
   successful command alone doesn't do that. `candidate_ready` brings the
   result back through integrated acceptance and debt review. Only `clear`
   can finish the goal, subject to pending notifications. Already incorporated
   or nonversioned results need no invented second write.

The **project** inserts `objective-assessment` after delivery. The Planner
reconciles all goals and continuing obligations, not just this milestone.
There is no project incorporation return or direct Planner DONE. The
Reviewer still decides integrated acceptance and debt. A dependent consumer
needs the producing goal's DONE and applicable final `clear` export of
`review.md`, not its intermediate approval. The Planner decides when to
start that consumer; the runtime doesn't enforce this prerequisite.

## What survives a return?

BACKLOG starts framing. CHANGED, BLOCKED and STOPPED enter `resume-assess`
to locate affected obligations, not to resume a saved phase. STOPPED adds
recovery context. FAILED requires reopening before activation. Pending final
notifications can divert closure to the Planner, or the Executor for
architecture. Project, goal and architecture DONE export the current final
review, not a verdict from an earlier activation.

Code, research, data and architecture have selective Executor reassessment.
Test returns to diagnosis; doc and ops have distinct execution tasks.
Leaves cannot create children.

The three planning-card reviews check selected descendant status and
bootstrap inputs for changes through acceptance. They don't freeze workspace
files or every record on the reviewing card. The accepted brief arrives
separately. Conditional feeds can omit unchanged bodies or show excerpts;
the accepted review and clean draft are distinct. Only the required record
is initialized, and a scaffold or unchanged record cannot meet an update gate.

Reviewer guidance rules out repairing judged assets. The Reviewer lacks a
command tool but still has workspace write capability. Graph order alone
doesn't prevent early production effects. Parent direction doesn't amend
requirements: the parent can amend an eligible inactive immediate child's
brief, not its own or a grandchild's, and an open nonself draft blocks the
change. Successful propagation on BLOCKED selects CHANGED, not activation.

See the [exact routes and reentry rules](../../../../docs/spec/system-specification.md#newloop2-explicit-review-loop)
and [evidence and prompt limits](../../../../docs/architecture/prompts.md#newloop2-task-and-composition-ownership).

## Selection and attribution

Use `saivage init --profile newloop2` on a fresh target. Unlike `newloop`,
the [template](./template.ts) owns a separate nine-type graph and prompt tree.
It retains shared capabilities and model routes with native Git off. The
default is `classic-typed`. Init doesn't switch an existing project; check
[installed inputs](../../../../docs/runbook/state-adoption.md#selected-configuration-and-prompts)
and participating identities separately.

Original local wording draws on [PAAD v2.1.0](https://curtispoe.org/paad/)
(read November 10, 2026) for premise challenge, intent coverage, alignment,
verified findings and structural quality. It imports no mandatory human
approval, specialist count, coverage quota or Git ritual.
