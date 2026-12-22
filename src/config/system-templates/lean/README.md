# Lean

Fresh `saivage init` (or `saivage init --profile lean`) separates design and
delivery decisions without a fixed sequence of stages on every leaf. Native Git
is off. Choose `classic-typed` for staged leaves or `classic-git` for
provisioned native Git. Init cannot switch an existing project; check
[state adoption](../../../../docs/runbook/state-adoption.md#selected-configuration-and-prompts) first.

On a project or goal, follow the accepted records in **Records & History**:

1. `brief.md` defines the assignment. The Planner proposes `plan.md`.
2. The Design Reviewer challenges that plan in `design-review.md`, separating
   design defects from required delivery checks. Both verdicts go to the Manager.
3. Check `status.md` for the Manager's response to new direction and findings.
   After `revise`, look for a correction or split, replanning and fresh design
   review. After `approved`, follow required checks into child briefs and the
   Manager's integration evidence. Design approval doesn't prove delivery.
   Each leaf has one Executor, one `execute` node and its own `status.md`.
4. The Acceptance Reviewer judges the combined result against the brief in
   `review.md`. Repair goes to the Manager, redesign to the Planner. Candidate
   approval is not delivery or DONE.

Changed, blocked or stopped planning work reenters through the Manager, not a
saved step. Prior evidence can still apply; an old verdict alone is not enough.
Look at the current result as well as the review: pending notices can send even
an approved review back through management and another acceptance pass.

Four conversations per planning card mean more handoffs. They keep separate
histories, not necessarily different models or fresh perspectives on each visit.
The root Acceptance Reviewer gets directions to evidence rather than a full
descendant listing. Neither lower cost nor better judgment is guaranteed.

See the [graph and record contract](../../../../docs/spec/system-specification.md#lean-design-and-delivery).
