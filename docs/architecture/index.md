---
pageClass: task-map
---

# Architecture: find the owner

Read [the product overview](../overview.md) for the autonomous work loop, then trace
dispatch, execution and acceptance through their owners below.
Architecture explains implementation responsibilities; the [specifications](../spec/index.md)
own requirements and the [runbook](../runbook/index.md) owns operating procedures.

## Work and control

- **Where does a change belong?**
  [Ownership and dependencies](./system-architecture.md#ownership-and-dependency-direction)\
  Source boundary: owner-published package roots/ports; `scripts/check-import-boundaries.cjs`.
- **Who delegates, implements and accepts autonomous work?**
  [Activation and node execution](./system-architecture.md#activation-and-node-execution) · [Shared acceptance](./system-architecture.md#agent-path-and-shared-acceptance)\
  Source boundary: `SupervisorRuntimeApi`, `CardProcessActor`, `NodeExecution`, `AgentExecutor`; default root acceptance in `lean/template.ts`, alternative Planner assessment in `classic-shared.ts`.
- **Where does configuration become a workflow or action?**
  [Startup compilation](./system-architecture.md#structural-compilation-and-live-binding), then [node execution](./system-architecture.md#activation-and-node-execution)\
  Source boundary: `schemas/saivage-config.ts`, `runtime/card-process/card-process-config.ts`, `operation-contract.ts`, `NodeExecution`.
- **Who handles dispatch, Pause, Stop or cancellation?**
  [Control and recovery](./system-architecture.md#control-notifications-and-recovery)\
  Source boundary: `SupervisorRuntimeApi`, exact owner/lease and process-scope joins.

## Agents and integrations

- **What controls tool permissions and external Analyst access?**
  [Caller-specific tools](./system-architecture.md#caller-specific-tools-and-analyst-operations)\
  Source boundary: bound tool catalog and application Analyst operation surface; not agent names.
- **Where are prompts selected, composed or customized?**
  [Prompt handling](./prompts.md)\
  Source boundary: compiler/registry, preparation suppliers, context projector and declaration retention.
- **Who owns provider requests, admission and compaction?**
  [Provider context](./system-architecture.md#provider-context-and-compaction)\
  Source boundary: runtime source selection → agents request plan/attempts → direct conversation publication.
- **Where do outbound MCP results and images go?**
  [MCP owners](./system-architecture.md#outbound-mcp-connections-and-native-content) · [Connection lifecycle](../spec/system-specification.md#discovery-and-retained-connection-lifecycle) · [Image pipeline](./system-architecture.md#images-selection-materialization-and-inspection)\
  Source boundary: Manager/runtime/transports, producer-neutral result and exact source-session selection.

## Browser and API

- **Where does an API or browser feature get its data?**
  [Projection and browser state](./system-architecture.md#read-models-transport-and-browser-state)\
  Source boundary: shared operation contract → source-adjacent projector → exact resource/request owner.
- **Which file or version is this?**
  [Browser route](system-architecture.md#files-routing-and-store) · [Backend admission](system-architecture.md#files-backend-admission) · [Virtual selections](../spec/system-specification.md#virtual-files-and-record-selections) · [History](../spec/system-specification.md#card-history-membership-and-publication)\
  Source boundary: Files store, workspace and canonical-card read models.
- **When does a browser read expire?**
  [Leases](system-architecture.md#subscription-leases) · [Runtime and cards](system-architecture.md#runtime-and-card-requests) · [Inventory](system-architecture.md#agent-inventory) · [Selected conversation](system-architecture.md#selected-conversation) · [Cockpit and System](system-architecture.md#cockpit-and-system-lifetimes)\
  Source boundary: socket and sync client, stores and mounted consumers.
- **Where is the exact route, tool or configuration field inventory?**
  [Source-derived reference](./system-architecture.md#source-derived-reference)\
  Source boundary: checked tables at the canonical architecture owner.

## Source evidence

- **Where does native source evidence come from?**
  [Commissioning](system-architecture.md#initial-publication-and-commissioning) · [Source ownership](system-architecture.md#native-git-dependent-implementation-boundary) · [Need](../spec/operator-ui-needs.md#native-source-ownership) · [Presentation](../spec/operator-ui-contracts.md#native-source-presentation)\
  Source boundary: Supervisor, CardService and managed Git processes.
- **Who produces quality evidence?**
  [Quality tools](system-architecture.md#quality-tool-ownership) · [Need](../spec/operator-ui-needs.md#quality-evidence) · [Presentation](../spec/operator-ui-contracts.md#quality-evidence-presentation)\
  Source boundary: `QualityToolPort` and compiled operations.
- **Who owns search observations?**
  [Query owner](system-architecture.md#observed-source-query-ownership) · [Need](../spec/operator-ui-needs.md#observed-source-evidence) · [Presentation](../spec/operator-ui-contracts.md#observed-evidence-presentation)\
  Source boundary: `RetrievalPort`, separate deployment-owned ingestion.

## Storage and compatibility

- **Who owns cards, records and durable state?**
  [Canonical graph and persistence](./system-architecture.md#canonical-graph-and-direct-persistence)\
  Source boundary: direct card/record/conversation owners, current selector versus reached history.
- **Who excludes writers during work GC?**
  [Reservation and hold](system-architecture.md#work-gc-ownership) · [Selection rules](../spec/system-specification.md#work-gc-selection-and-deletion) · [POST result](../spec/system-specification.md#work-gc-request-and-result) · [GET status](../spec/system-specification.md#online-work-gc-status) · [Operator procedure](../runbook/work-gc.md#preview-first-delete-separately)\
  Source boundary: application reservation, Supervisor hold or offline lifecycle lock, shared collector.
- **What evidence supports release and state compatibility?**
  [Current durable baseline](./durable-format-changes.md#current-source-baseline), then named historical entries\
  Source boundary: owning schemas **and** semantic consumers; source evidence is not deployment permission.

For a practical change, trace the contract, effect owner, public projection and
consumer together, then choose focused checks from [validation](../validation.md#select-a-profile).
Do not introduce another store, scheduler, generic dispatcher or compatibility path
to avoid the existing owner. Documentation examples and static composition are not
proof of live delivery, model compliance, installed adoption or historical fidelity.
