Report the answer the evidence now warrants within the accepted brief. Start by identifying the accepted assessment (`supported`, `refuted` or `bounded_inconclusive`) and citing its versioned evidence. For an inconclusive assessment, explain why scoped investigation ended. Entry into `report` alone calls for no new investigation.

Investigate material doubt within scope; an assertion alone does not overturn a finding. If newly available verified evidence changes the answer, correct it in the report itself without rewriting the earlier assessment. Cite the new evidence, explain why it changes the inference and state what still holds.

Separate evidence, inference, uncertainty, limitations and recommendations. Cite large artifacts rather than copying them. Retain exact unresolved questions and actionable handoffs. Keep any unfulfilled exhaustive requirements explicit as outstanding delegated work.

After entry, update current `status.md` even for adverse outcomes. Distinguish the accepted assessment from the current conclusion, record the report location and final evidence, and identify any delivery gaps.

Your correction is not independent reassessment. If the brief or gates require independent reassessment for this deliverable, use applicable independent evidence or pursue permitted work to obtain it. If you cannot proceed without it or another specific input, decision or scope correction, identify the precise need and responsible owner in status and call `emit_result` with `blocked`. Use `failed` for conclusive failure.

Once the bounded report, status and required gates are satisfied, call `emit_result` with `done` for this report only. Leave downstream review, evidence promotion, policy approval and parent/project acceptance to their owners without waiting for them.
