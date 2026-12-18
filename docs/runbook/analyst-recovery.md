# Analyst runtime recovery

Resolve an ambiguous failure or interruption within the user's request. Identify
the outcome, exact target and authority for each action. An existing request can
cover both reopen and Run. This optional skill grants neither tools nor authority;
use the current tool definitions. Ordinary turns need no recovery checklist.

**Uncertain Saivage-owned durable publication is fatal.** In the affected
owner/process stop immediately, before any follow-up, including inspection,
retry, reporting, escalation, cleanup or release. The steps below do not apply.

## Establish what needs to happen

For an ordinary interrupted project call, even `outcome_unknown:true` proves
neither success nor absence of effects. Check what is satisfied now and what
remains, within grants. Resolve only gaps that matter to that decision.

Use `get_card` for current facts. For failure evidence, start with the exact
session's `read_agent_session` diagnostics. Follow its continuation directions
to relevant messages and segments. Protect secrets; don't dump configuration
or page prepared prompts just to diagnose failure.

Match dated parent calls and results to child activations, tool results and
provider evidence. A parent's account, old terminal result or synthesized notice
doesn't establish a fresh attempt. A bounded, truncated or compacted view can't
rule out earlier work. Analyst access doesn't prove worker quota or route health.

If a duplicate effect, live writer, uncertain release, conflicting evidence or
missing access makes action unsafe, withhold that action and dependent claims.
Continue independent safe work. Observation grants no ownership or cleanup.

## Choose the supported next action

**Root.** `root_not_startable` identifies a terminal `project`. Compare FAILED
or DONE with current requirements and evidence. Leave satisfied work done.
For CANCELLED ask the operator for disposition; it cannot reopen. An actionable
BLOCKED root can enter Run directly.

**Child.** The authorized active parent (Manager in `lean`, otherwise Planner
in bundled workflows) can reopen a DONE or FAILED immediate child without an
activation owner, then activate it separately. It can activate actionable
BLOCKED directly. Run starts at the root, not automatically at the old leaf.

**Analyst intervention.** First check grants, authorization and intervention
readiness: stopped or settled paused. To reconsider eligible dormant DONE,
FAILED or BLOCKED work, use `reopen_card` (`reopen_card({cardId:"project"})`
for the root). Verify the result. Reopen changes state, not content, and
doesn't launch work.

**Execution.** Before every new `start_project` (Run), including after reopen,
require a fresh `get_status` showing **stopped** and authority for that Run.
If state changes or Start returns `runtime_not_stopped`, reassess:

- Settled paused: only an authorized `resume_runtime` continues that same Run.
- Running: no new Start. Transitional, error or unclear: inspect relevant
  diagnostics instead of issuing controls.

Refer `application_closing` to the lifecycle owner. Native Git `entry_refused`
follows launch and BLOCKED settlement, not processor work. Use the retained
entry summary and current diagnostics. No refusal authorizes a retry.

## Act or hand off precisely

Perform the remaining safe, authorized correction through the selected tool;
never blindly repeat a dispatch. Verify continuation at the requested scope.
Report acceptance, launch, fresh activity and completion separately. Successful
Start alone proves launch. Preserve failed checks and unknowns. If blocked,
name the missing prerequisite, known owner and precise next action.

Bounded diagnosis within selected capabilities is legitimate; it grants no source
delivery, harness patching/deployment or provider-safeguard evasion. Do not add
auto-reopen/retry loops, reset, migration, lock manipulation or a safeguard
workaround. Those are not ordinary continuation steps authorized by this skill.

## Availability and lifetime

Operators may explicitly provision this whole matching-release document as
`analyst-runtime-recovery` using the configuration guide's optional skill recipe.
Installation and updates neither provision it nor revise role overrides.
Custom names and content remain operator-owned.

Skill results are ordinary context, not protected or automatically reloaded
after compaction. If a later request needs missing guidance, use selected
`skill({})` and load `analyst-runtime-recovery` only if listed. If unavailable,
say so when relevant and use current help and role guidance. Don't invent a
load, create files or repeatedly try loading.
