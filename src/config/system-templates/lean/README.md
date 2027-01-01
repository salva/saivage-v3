# Lean

Fresh `saivage init` (or `saivage init --profile lean`) separates design and
delivery decisions without a fixed sequence of stages on every leaf. Native Git
is off. Choose `classic-typed` for staged leaves or `classic-git` for
provisioned native Git. Init cannot switch an existing project; check
[state adoption](../../../../docs/runbook/state-adoption.md#selected-configuration-and-prompts) first.

On a project or goal, follow the accepted records in **Records & History**:

1. `brief.md` defines the assignment. For a goal responsible for delivery,
   find the destination, conditions for writing and expected proof. Follow
   that outcome through the Planner's `plan.md`.
2. The Design Reviewer challenges that plan in `design-review.md`, separating
   design defects from required delivery checks. Both verdicts go to the Manager.
3. Check `status.md` for the Manager's response to new direction and findings.
   After `revise`, look for a correction or split, replanning and fresh design
   review. After `approved`, follow required checks into child briefs and the
   Manager's integration evidence. Design approval doesn't prove delivery.
   Each leaf has one Executor, one `execute` node and its own `status.md`.
4. The Acceptance Reviewer judges the combined result against the brief in
   `review.md`. Repair goes to the Manager, redesign to the Planner. Candidate
   approval is not delivery or DONE. These returns can all occur within one
   goal activation while the project waits.

For example, compare two fixes in one release. A bounded parser correction
can go straight from project Manager to a `code` leaf. Follow its proof in
`status.md` back to the project's integration checks. A second issue needs
reference experiments, repair and independent verification. Look for one
`goal` whose brief fixes the shared interface, reference policy, writer
limits and delivery criteria but leaves the algorithm open. Its first
`design-review.md` might approve only the experiment. Follow the evidence
through the goal's `replan`, revised `plan.md` and fresh approval before
implementation. A different local algorithm needn't change the project plan;
a conflict over the shared reference policy goes back to its owner.

Suppose the parser check couldn't open a reference file. Does `brief.md`
hold comparison until a fresh digest matches, or require a return on any
failed attempt? In the first case, if local correction is authorized and
safe, look in the leaf's `status.md` for the failed path, the corrected
path from the accepted source, fresh digest proof and the separate comparison
result, all possible in one activation. In the second, look for the return
at that first failure. If clearance is unavailable and nothing else is
permitted, expect BLOCKED with the decision owner and resumption condition,
not FAILED just because the file didn't open.

Suppose the goal's writer must prepare a private candidate and
deliver it only after independent goal review. Look for both duties in the
original leaf brief. One candidate might contain two private commits under
project policy: a parser fix and a related diagnostic improvement, each
with its own tests and documentation. Look in `status.md` for the focused
checks at each tip. The outside review covers the whole series from the
agreed base through the final tip, not a separate gate after each commit.
If that outside check leaves no admissible work, the
leaf returns BLOCKED with the candidate, evidence and remaining duty in
`status.md`. The goal's `candidate_approved` returns to its own Manager.
Once authorized, Manager activates the leaf again with fresh direction,
without reopening or changing either brief. Compare the delivered result
and affected checks with the goal's fresh final `review.md`. This is a
second leaf activation, not a routine stop for every leaf or a new request
to the project.

What if the diagnostic edits disappear before the second commit? Look for
the same writer to leave the suspect checkout and index untouched, verify
the base and any surviving commit it uses, and rebuild independently. If
the first commit can't be trusted, both changes may need doing again. The
writer needn't identify who lost the edits or ask permission for each
ordinary step. Check that the proof and outside review cover the replacement,
not the old draft, and that delivery still waits for its own conditions.

If the approved plan forbids even the captures created by the only available
source check, look for the conflict in the goal's `status.md`, then `replan`
and fresh design approval before the affected work resumes. If only stale
activation advice stood in the way, fresh direction can suffice. Neither
changes a binding restriction in `brief.md`.

Changed, blocked or stopped planning work reenters through the Manager, not a
saved step. Prior evidence can still apply; an old verdict alone is not enough.
Look at the current result as well as the review: pending notices can send even
an approved review back through management and another acceptance pass.

Four conversations per planning card mean more handoffs. They keep separate
histories, not necessarily different models or fresh perspectives on each visit.
The root Acceptance Reviewer gets directions to evidence rather than a full
descendant listing. Neither lower cost nor better judgment is guaranteed.

See the [graph and record contract](../../../../docs/spec/system-specification.md#lean-design-and-delivery).
