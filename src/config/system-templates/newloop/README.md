# newloop: intent-to-delivery quality on typed workflows

Choose `newloop` when the evidence of success depends on what the team
delivers. A passing build can support a code change. It can't tell you
whether a reader can follow a guide or whether a dataset means what its
label says. This profile changes guidance within typed workflows, not the
sequence of steps.

- **Code:** behavior and integration on the intended inputs.
- **Documentation:** factual consistency and usability for the audience.
- **Research:** credible sources, method and limits.
- **Data:** meaning, provenance and required validation.
- **Design:** system fit and feasibility.
- **Operations:** authorized, observed effects.

## Method and ownership

Suppose a guide and its plan agree on a command that the current product
doesn't support. Agreement between the two isn't enough. The Planner checks
the premise against current facts, details the next useful part of the work
and keeps the rest visible in `status.md`. A research or architecture child
can inform that choice without completing the parent.

The Planner delegates production to direct children rather than editing,
building or testing the product. The Executor checks the actual result.
Independent review compares it with the original need as well as the plan,
verifies findings and distinguishes a defect from a proposed remedy. A guide
may need restructuring, but unrelated cleanup isn't an acceptance condition.
Small tasks can finish directly where permitted; required review still applies.

A wrong command might be an execution mistake, a plan gap or a design error.
Correction returns to the responsible owner. A failed tactic doesn't prove
the goal impossible. If progress needs a decision outside the team's authority,
BLOCKED reports the evidence, impact and options. Direction alone cannot
amend an assignment. A parent can amend an eligible inactive child's brief
without weakening upstream requirements. Root decisions go to the Analyst
and operator. Uncertain effects and refusals don't justify replay or evasion.

## Configuration and adapted hosts

The [template](./template.ts) selects its own complete standalone physical prompt
tree and directly reuses the deeply frozen `CLASSIC_TYPED_BASE_CONFIG` shared
with `paad-typed`. This retains the typed graphs, agents, routes, child permissions,
record initialization/feeding and generated result contracts without the default
`classic-typed` Planner, Executor and Reviewer grants for `resolve_workspace_url`.
Project review receives the detailed descendant inventory instead of the
default's on-demand cue. Native Git and optional quality tools are off.

The original adaptation introduced guidance in eight hosts under `prompts/`;
this is not an exhaustive comparison with the current default:

| Host                                     | Responsibility                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `agents/_shared/planner.md`              | Consolidated interpretation, design/planning, delegation, revision and completion method.                              |
| `agents/_shared/executor.md`             | Task interpretation, actual output alignment and asset-appropriate production/validation within the current leaf node. |
| `agents/_shared/reviewer.md`             | Independent alignment, verified findings and proportionate quality/debt assessment.                                    |
| `process/_shared/specialized-plan.md`    | Goal's current analysis, next slice, delegation and full remainder.                                                    |
| `process/project/specialized-plan.md`    | Root objective and existing assessment handoff, not direct DONE.                                                       |
| `process/_shared/specialized-recover.md` | Recover relevant reasoning and plan from evidence; retain sound work.                                                  |
| `process/project/specialized-recover.md` | Root recovery with complete objective and historical-review limits.                                                    |
| `process/_shared/specialized-review.md`  | Current integrated goal/project assessment and supported verdict.                                                      |

The first three files supply reusable method; the other five supply current
tasks. Primary requests retain both after compaction. The summarizer gets
the current task for orientation, not the primary role. See
[prompt handling](../../../../docs/architecture/prompts.md#optional-newloop-guidance)
for how the files combine with current evidence.

## PAAD input and deliberate adaptation

Conceptual source: Curtis "Ovid" Poe's **PAAD — Pushback, Alignment, Architecture,
Discipline**, especially the [course](https://curtispoe.org/paad/) (displayed
v1.24.1 when consulted), modules 2–4 and 6–9. Its concerns about weak input,
missing context, intent/action drift, structural debt and verified review inform
this profile. Wording here and in the eight hosts is original local expression,
not copied upstream skill/course text or paad-typed's licensed adaptations. No
upstream endorsement or change to Saivage's license is implied.

Newloop adapts a human-decision-oriented method to existing autonomous ownership:
ordinary decisions stay local; consequential missing context or requirement
authority is escalated honestly. Cohesive slices preserve the complete owner need,
not a size quota. Review uses relevant quality lenses, not mandatory specialist
fan-out, a report for every dimension, fixed history scans, branch rituals,
periodic audits or human approval after every finding. The typed code workflow
stays because it is the selected base, not a rule for every kind of asset. PAAD
examples do not import new recovery guarantees, threat models or accessibility
standards into target requirements.

## Fresh selection

Use `saivage init --profile newloop` for a fresh target. The
[default](../../../../docs/guides/configuration.md#choose-a-fresh-profile)
is `classic-typed`. This is a choice of guidance, not a measured improvement
in model behavior.

## Evidence and adoption limits

Init preserves existing YAML, prompts and marker. It doesn't switch profiles.
Matching identities and contracts need no migration for prose alone. Check
[installed instructions](../../../../docs/architecture/prompts.md#loaded-configuration-and-installed-adoption)
and [capability inputs](../../../../docs/runbook/state-adoption.md#current-agent-capability-input-cutover)
before separately authorized stopped reconciliation. Preserve custom guidance
and check retained-state compatibility before starting a fresh process.
