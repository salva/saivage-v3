---
pageClass: task-map
---

# Functional Specifications

These are normative references: what Saivage must do and how the operator UI
must present it. They are not startup instructions or evidence that a particular
installation conforms. Begin with the [overview](../overview.md) for the autonomous
work and completion model,
the [runbook](../runbook/) for an operator task, or the
[architecture](../architecture/) for implementation ownership.

## Choose the authority

### Work and acceptance

- **What is the product/trust boundary?**
  [Product and trust](system-specification.md#product-and-trust-boundary) · [Contract lookup](system-specification.md#find-the-owning-contract)
- **Who delegates, corrects and assesses completion?**
  [Planning and assessment](system-specification.md#planning-assessment-and-current-status) · [Shipped completion graphs](system-specification.md#shipped-project-completion-and-profile-graphs)
- **Which caller may mutate which work?**
  [Caller-aware operation admission](system-specification.md#caller-aware-operation-admission)
- **How do card identity, lifecycle and records work?**
  [Cards](system-specification.md#card-identity-and-lifecycle) · [Authored records](system-specification.md#authored-records-and-current-selections) · [History and selections](system-specification.md#card-history-membership-and-publication)
- **What runs an agent or an action?**
  [Workflow engine](system-specification.md#workflow-engine) · [Actions and execution evidence](system-specification.md#workflow-actions-and-execution-evidence) · [Shipped policy](system-specification.md#workflow-configuration-and-shipped-policies)

### Execution and context

- **What do Run, Pause, Stop and restart mean?**
  [Runtime controls](system-specification.md#runtime-controls-and-application-containment) · [Startup recovery](system-specification.md#startup-and-run-recovery)
- **Which MCP direction am I using?**
  [External client to Analyst](system-specification.md#direct-external-analyst-service) · [Saivage to configured servers](system-specification.md#outbound-mcp-connections-and-tools) · [Restart and discovery](system-specification.md#discovery-and-retained-connection-lifecycle)
- **How do provider context, compaction and recovery differ?**
  [Context preparation](system-specification.md#provider-context-and-preparation) · [Construction and exact admission](system-specification.md#compaction-construction-and-exact-provider-admission)
- **What does retained conversation/instruction evidence prove?**
  [Conversations and instruction evidence](system-specification.md#conversations-and-instruction-evidence)

### Files and retained state

- **What does Files actually read?**
  [Admission](system-specification.md#files-admission) · [Paths and versions](system-specification.md#virtual-files-and-record-selections) · [History kinds](system-specification.md#exact-card-history-vocabulary) · [Browser selection](../architecture/system-architecture.md#files-routing-and-store)
- **What may GC delete?**
  [Retention](system-specification.md#work-gc-retention-and-matching) · [Selection](system-specification.md#work-gc-selection-and-deletion) · [POST result](system-specification.md#work-gc-request-and-result) · [GET status](system-specification.md#online-work-gc-status) · [Implementation](../architecture/system-architecture.md#work-gc-ownership) · [Procedure](../runbook/work-gc.md#preview-first-delete-separately)
- **What survives interruption, and what adoption is allowed?**
  [Persistence](system-specification.md#direct-file-persistence) · [Repair, reset and adoption](system-specification.md#repair-reset-and-adoption) · [Historical format evidence](../architecture/durable-format-changes.md)

### Operator UI and source evidence

- **What does the operator need to understand or do?**
  [Audit priorities](operator-ui-needs.md#reading-and-auditing-requirements) · [Requirement register](operator-ui-needs.md#requirement-register) · [Resolved owner decisions](operator-ui-needs.md#resolved-owner-decisions)
- **Which exact routes, labels and evidence disclosures apply?**
  [UI contracts](operator-ui-contracts.md#product-model) · [Navigation](operator-ui-contracts.md#identity-routes-and-navigation) · [Records](operator-ui-contracts.md#records-versions-and-diffs) · [Conversations](operator-ui-contracts.md#conversation-readers) · [Analyst modes](operator-ui-contracts.md#analyst-panel-and-external-only-mode) · [Files](operator-ui-contracts.md#files-processes-and-evidence)
- **Which source owns a change?**
  [Native Git](system-specification.md#native-git-source-facts) · [Operator need](operator-ui-needs.md#native-source-ownership) · [Source presentation](operator-ui-contracts.md#native-source-presentation)
- **Does analysis imply acceptance?**
  [Quality tools](system-specification.md#configured-quality-tools) · [Operator need](operator-ui-needs.md#quality-evidence) · [Report presentation](operator-ui-contracts.md#quality-evidence-presentation)
- **Is a search hit current?**
  [Observed collections](system-specification.md#advisory-observed-source-collections) · [Operator need](operator-ui-needs.md#observed-source-evidence) · [Result presentation](operator-ui-contracts.md#observed-evidence-presentation)

## Reading the contracts

For implementation lifetimes see [subscriptions](../architecture/system-architecture.md#subscription-leases)
and [cockpit and System owners](../architecture/system-architecture.md#cockpit-and-system-lifetimes).
For checks, [select a validation profile](../validation.md#select-a-profile).

Stable F identifiers and priorities belong to the needs register; exact UI behavior
belongs to its paired contracts register. A failed or unverified implementation
does not retire a requirement. Exact marked source-derived value blocks remain in
their system/UI owners and are checked mechanically; passing those checks is not
a prose, usability, delivery or model-perception guarantee.

Policy remains in repository `AGENTS.md`. Procedure/source-format links do not
authorize deployment, repair, reset, migration or project Run.
