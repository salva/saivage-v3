# Reference: find the exact fact

Use a reference to look something up, a guide to perform a task, an explanation to
understand the model, and the runbook for an operating decision.

| Question | Owning destination |
| --- | --- |
| How does an objective become autonomous work and an outcome? | [Work loop](../overview.md#execution-and-review), [autonomous ownership lookup](agent-navigation.md#autonomous-work-and-completion) |
| Who accepts results, coordinates correction and decides completion? | [Planning and assessment](../spec/system-specification.md#planning-assessment-and-current-status), [shared acceptance](../architecture/system-architecture.md#agent-path-and-shared-acceptance) |
| Which YAML field/default or startup input? | [Configuration lookup](configuration.md) |
| Where should an agent retrieve a precise answer? | [Question-to-owner map](agent-navigation.md) |
| What must the product do? | [Product and trust](../spec/system-specification.md#product-and-trust-boundary), [contract lookup](../spec/system-specification.md#find-the-owning-contract) |
| What does a Files version mean? | [Virtual paths and record selections](../spec/system-specification.md#virtual-files-and-record-selections), [card history](../spec/system-specification.md#card-history-membership-and-publication), [Files UI](../spec/operator-ui-contracts.md#files-processes-and-evidence) |
| Which work can GC delete? | [Selection](../spec/system-specification.md#work-gc-selection-and-deletion), [POST result](../spec/system-specification.md#work-gc-request-and-result), [GET status](../spec/system-specification.md#online-work-gc-status), [implementation](../architecture/system-architecture.md#work-gc-ownership), [procedure](../runbook/work-gc.md#preview-first-delete-separately) |
| What does MCP Restart replace? | [Retained owner](../spec/system-specification.md#discovery-and-retained-connection-lifecycle), [control procedure](../runbook/mcp.md#stop-replace-restart-or-refresh) |
| What must the cockpit show? | [UI needs](../spec/operator-ui-needs.md#requirement-register), [product model](../spec/operator-ui-contracts.md#product-model), [browser lifetimes](../architecture/system-architecture.md#cockpit-and-system-lifetimes) |
| How do I interpret source evidence? | Native [need](../spec/operator-ui-needs.md#native-source-ownership) / [presentation](../spec/operator-ui-contracts.md#native-source-presentation); quality [need](../spec/operator-ui-needs.md#quality-evidence) / [presentation](../spec/operator-ui-contracts.md#quality-evidence-presentation); observations [need](../spec/operator-ui-needs.md#observed-source-evidence) / [presentation](../spec/operator-ui-contracts.md#observed-evidence-presentation) |
| Which routes/tools/schema fields exist? | [Source-derived inventories](../architecture/system-architecture.md#source-derived-reference) |
| Which component owns an effect? | [Architecture owner map](../architecture/index.md) |
| How do prompt references/tokens/retention work? | [Prompt handling](../architecture/prompts.md) |
| Which current durable contract and historical change? | [Durable format reference](../architecture/durable-format-changes.md#current-source-baseline) |
| Which validation gate/evidence? | [Select a profile](../validation.md#select-a-profile), [focused backend sets](../validation.md#focused-backend-sets), [CI applicability](../validation.md#ci-applicability-and-exact-sha-results) |
| Which isolated native quality pins, licenses and qualification limits? | [Native quality prerequisites](quality-tool-qualification.md) |
| How do I operate, diagnose or adopt state? | [Runbook decision map](../runbook/index.md#choose-the-safe-next-task) |

The [configuration guide](../guides/configuration.md), [work tour](../guides/operating.md)
and [developer guide](../guides/development.md) supply worked tasks. None replaces
the linked contract or authorizes live effects. Source facts and historical evidence
do not override repository policy or explicit owner instructions.

Source links open the repository on GitHub because deployed documentation serves
only the built site, not the source checkout. `HEAD`/`master` links follow repository
development; for an installed release, inspect the same path at its pinned commit
or in its matching checkout rather than assuming the link identifies that release.
