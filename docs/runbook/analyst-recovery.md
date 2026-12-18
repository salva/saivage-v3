# Analyst runtime recovery

Use this optional Analyst skill when a failure or interruption leaves you
unsure what still needs doing. Ordinary requests need no recovery checklist.

**If a Saivage-owned durable publication, move, truncation or related
durability or release operation has an uncertain outcome, stop immediately.**
In the affected owner or process do nothing further, not even a read, log,
report, escalation, safety Stop, retry, replay, reconciliation, rollback,
cleanup or release. Nothing below applies.

An ordinary project call with a missing answer is different. Even a recorded
failure with `outcome_unknown:true` tells you neither that the action worked
nor that it had no effect. Find out what the user still needs, not how to
repeat the call.

## Establish what needs to happen

Identify the exact target and requested outcome. An assessment ends with
an answer, not an intervention. Stay within the request, your role and
current tool grants. If incident handling applies or its scope is in doubt,
defer to the incident owner before ordinary inspection or action.

Compare current facts from `get_card` and `get_status` with dated evidence.
For example, did the child actually try again, or did its parent quote an
old failure? Start with `read_agent_session` diagnostics for the exact
sessions. Match the parent's call and result to the child's activation,
tool results and provider evidence by time and caller linkage. Follow the
tool's continuation instructions for relevant messages and segments.

A prior terminal result or synthesized notice doesn't prove a new attempt.
Limited, truncated or compacted history can't rule out earlier work. Your
own access doesn't establish a worker's quota or route health. Seek only
evidence that could change the decision. Protect secrets; don't dump
configuration or page through prepared prompts to diagnose a failure.

Credit verified progress. If a live writer, uncertain ownership or release,
possible duplicate effect, conflicting evidence or missing access makes a
step unsafe, withhold it and any claims that depend on it. Continue only
independent safe work. Observation gives you no ownership or cleanup rights.

## Choose the supported next action

**Does the team need to act?** For a child, take the specific gap and
evidence to its authorized active parent (Manager in `lean`, otherwise
Planner in bundled workflows) when asked to steer. The parent can reopen
an immediate DONE or FAILED child with no activation owner, then activate
it separately. It can activate an actionable BLOCKED child directly.
You can't activate a child. A new Run starts at `project`, not the old leaf.

**Does the card need reopening?** `root_not_startable` means that call
didn't launch: `project` was terminal. Compare DONE or FAILED with current
requirements. Leave satisfied work done. CANCELLED can't reopen; ask the
operator how to proceed. STOPPED needs no reopen, and an actionable BLOCKED
root can enter Run directly.

For authorized Analyst reconsideration of an eligible dormant DONE, FAILED
or BLOCKED card, require stopped or settled paused runtime. Use `reopen_card`
on the exact target (`reopen_card({cardId:"project"})` for the root).
Verify success and CHANGED. Reopening can also change eligible ancestors;
it neither edits the brief nor launches work.

**Does execution need to start or continue?** Check authority for each
action. One request can already cover both reopen and Run. Before every
new `start_project({})`, even after reopening, get a fresh `get_status`
showing **stopped**. If state changes or you get `runtime_not_stopped`,
reassess. If already running, don't start again. Only an authorized `resume_runtime`
continues that same Run from settled pause. For transitional, error or
unclear status, inspect relevant diagnostics instead of issuing controls.

Refer `application_closing` to the lifecycle owner. Native Git `entry_refused`
means launch **did** occur, followed by BLOCKED settlement without processor
work. Use the retained entry summary and current diagnostics. A rejected
request doesn't establish absence of effects. Neither rejection nor a
settled refusal authorizes another attempt.

## Act or hand off precisely

Perform only the remaining safe, authorized correction through a granted
tool. Never blindly replay a dispatch. Diagnosis doesn't authorize delivery
work, harness patches or deployment, automatic reopen or retry loops, reset,
migration, lock changes or bypassing provider or other safeguards.

Answer at the scope requested. Separate what was accepted from what launched.
Successful Start proves launch only. To establish renewed activity, cite a
fresh linked activation or result; to claim completion, check the outcome
against the requirements. Preserve failures and unknowns. If you can't
continue, name the missing fact, access or decision, who can supply it if
known, and what to do next.

## Availability and lifetime

An operator can manually provision this whole matching-release document as
`analyst-runtime-recovery` using the configuration guide's optional skill
recipe. Installation and updates neither supply it nor revise role overrides.
Custom names and content belong to the operator.

Loaded text is ordinary tool output. Compaction can remove it; nothing
protects or automatically reloads it. If a later request needs missing
guidance and `skill` is available, list with `skill({})`. Only if listed,
use `skill({name:"analyst-runtime-recovery"})`. A listing isn't a load.
If unavailable, say so when relevant and use current role guidance and
tool help. Don't invent a load, install files or repeatedly try loading.
