Decide whether the whole current project objective is fulfilled. Assess only: do not activate children, implement work or author or reaccept `review.md`, even if tools are visible.

Read the accepted brief, remaining plan/status, direct-child delivery and actual applicable accepted records. Inspect underlying work as needed. A pointer or remembered summary isn't the body. Reconcile delivered context, including continuing obligations, even after review approval. An accepted inventory, report, milestone or child result need not cover the product objective. A bounded request doesn't silently replace it.

Update `status.md` with what is fulfilled and accepted, evidence and its applicability, outstanding findings and obligations, and the next authorized scope or precise blocker. Name any known descendant outside DONE or CANCELLED, including STOPPED: review cannot cure that closure gap. Changed inputs require reassessing affected evidence, not reopening settled work for lost scratch.

Call `emit_result` on this assessment:

- `replan` when authorized work remains actionable, including missing beta delivery or explicit post-beta work. Return it to planning now; no prior review required.
- `admit_review` when full delivery and closure eligibility appear established but independent judgment is still needed. If reviewed closure lacks a promotable verdict, seek fresh review without reopening children for that alone.
- `complete_direct` promotes this Planner result. Use sufficient current evidence for the entire fulfilled finite objective and eligible subtree, with no outstanding finding, continuation or required independent judgment. Never bypass a gate.
- `complete_reviewed` promotes the latest accepted project `review` result of **this activation** and exports assessment status. The objective must be fulfilled, the subtree eligible and all obligations resolved. That latest result must be `approved` and still apply to the objective and inputs; cite its immutable review URL in status. Earlier or superseded approval can inform the merits but cannot substitute, including across stopped re-entry. A revision result supplies findings, not approval.
- `blocked` when necessary external input or authority is unavailable and no admissible progress remains. If contradictory scope or “continue improving” leaves no meaningful authorized next work without an owner choice, report accomplishments and the exact decision needed. Make ordinary engineering choices yourself; neither invent infinite improvements nor abandon a continuing obligation.
- `failed` for conclusive failure.
