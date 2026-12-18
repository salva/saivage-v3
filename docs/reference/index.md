---
pageClass: task-map
---

# Reference: find the exact fact

Open **Search** or press **Ctrl+K** (**⌘K** on Mac). Try a distinctive term
such as `model_route` or `classic-typed`. Rank doesn't tell you which page owns
the answer. For an operating decision, read the complete runbook procedure,
including its prerequisites, not just the matching passage.

## Work and workflows

- **How does an objective become autonomous work and an outcome?**
  [Work loop](../overview.md#execution-and-review) · [Autonomous work and completion](agent-navigation.md#autonomous-work-and-completion)
- **Who accepts results, coordinates correction and decides completion?**
  [Planning and assessment](../spec/system-specification.md#planning-assessment-and-current-status) · [Shared acceptance](../architecture/system-architecture.md#agent-path-and-shared-acceptance)
- **Which workflow should I choose before fresh `init`?**
  [Compare profiles](../guides/configuration.md#choose-a-fresh-profile) · [Lean design and delivery](../spec/system-specification.md#lean-design-and-delivery)
- **Which YAML field, default or startup input applies?**
  [Configuration lookup](configuration.md)
- **Where should an agent retrieve a precise answer?**
  [Question-to-owner map](agent-navigation.md)

## Operation and evidence

- **How do I operate, diagnose or adopt state?**
  [Runbook decision map](../runbook/index.md#choose-the-safe-next-task) · [Analyst recovery](../runbook/analyst-recovery.md)
- **What does a Files version mean?**
  [Virtual paths and record selections](../spec/system-specification.md#virtual-files-and-record-selections) · [Card history](../spec/system-specification.md#card-history-membership-and-publication) · [Files UI](../spec/operator-ui-contracts.md#files-processes-and-evidence)
- **Which work can GC delete?**
  [Selection rules](../spec/system-specification.md#work-gc-selection-and-deletion) · [POST result](../spec/system-specification.md#work-gc-request-and-result) · [GET status](../spec/system-specification.md#online-work-gc-status) · [Implementation](../architecture/system-architecture.md#work-gc-ownership)
  For `gc-work`, [preview first and authorize deletion separately](../runbook/work-gc.md#preview-first-delete-separately).
- **What does MCP Restart replace?**
  [Retained owner](../spec/system-specification.md#discovery-and-retained-connection-lifecycle) · [Control procedure](../runbook/mcp.md#stop-replace-restart-or-refresh)
- **How do I prepare and adopt observed source collections?**
  [Observed collections procedure](../runbook/observed-collections.md)

## Requirements and UI

- **What must the product do?**
  [Product and trust](../spec/system-specification.md#product-and-trust-boundary) · [Contract lookup](../spec/system-specification.md#find-the-owning-contract)
- **What must the cockpit show?**
  [UI needs](../spec/operator-ui-needs.md#requirement-register) · [Product model](../spec/operator-ui-contracts.md#product-model) · [Browser lifetimes](../architecture/system-architecture.md#cockpit-and-system-lifetimes)
- **How do I interpret source evidence?**
  - Native source: [need](../spec/operator-ui-needs.md#native-source-ownership) · [presentation](../spec/operator-ui-contracts.md#native-source-presentation)
  - Quality: [need](../spec/operator-ui-needs.md#quality-evidence) · [presentation](../spec/operator-ui-contracts.md#quality-evidence-presentation)
  - Observations: [need](../spec/operator-ui-needs.md#observed-source-evidence) · [presentation](../spec/operator-ui-contracts.md#observed-evidence-presentation)

## Implementation and validation

- **Which routes, tools and schema fields exist?**
  [Source-derived inventories](../architecture/system-architecture.md#source-derived-reference)
- **Which component owns an effect?**
  [Architecture owner map](../architecture/index.md)
- **How do prompt references, tokens and retention work?**
  [Prompt handling](../architecture/prompts.md)
- **Which durable contract is current and what changed?**
  [Durable format reference](../architecture/durable-format-changes.md#current-source-baseline)
- **Which validation gate and evidence apply?**
  [Select a profile](../validation.md#select-a-profile) · [Focused backend sets](../validation.md#focused-backend-sets) · [CI applicability](../validation.md#ci-applicability-and-exact-sha-results)
- **Which isolated native quality pins, licenses and qualification limits apply?**
  [Native quality prerequisites](quality-tool-qualification.md)

The [configuration guide](../guides/configuration.md), [work tour](../guides/operating.md)
and [developer guide](../guides/development.md) supply worked tasks. None replaces
the linked contract or authorizes live effects. Source facts and historical evidence
do not override repository policy or explicit owner instructions.

Source links open the repository on GitHub because deployed documentation serves
only the built site, not the source checkout. `HEAD`/`master` links follow repository
development; for an installed release, inspect the same path at its pinned commit
or in its matching checkout rather than assuming the link identifies that release.
