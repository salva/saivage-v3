---
pageClass: task-map
---

# Agent navigation: question to owner

Start with the question, open the owning heading below, then follow its source
contract if the answer needs implementation detail. Cite the exact heading and
source you actually consumed; distinguish a current rule, historical observation
and unknown deployment fact. This is a retrieval map, not another policy document
or permission to operate a project.

## Choose the kind of authority

- **[AGENTS.md](https://github.com/salva/saivage-v3/blob/master/AGENTS.md) and explicit owner instructions**
  Use for: development/storage/safety/workflow policy.\
  Not evidence of: consent inferred from a design or passing test.
- **[System specification](../spec/system-specification.md), [UI needs](../spec/operator-ui-needs.md), [UI contracts](../spec/operator-ui-contracts.md)**
  Use for: required behavior and presentation.\
  Not evidence of: measured implementation conformance.
- **[Runbook](../runbook/index.md)**
  Use for: actual operating procedure and decision gates.\
  Not evidence of: automatic authorization to execute it.
- **[Architecture](../architecture/system-architecture.md), source/schema**
  Use for: ownership and exact implementation contract.\
  Not a replacement for an unmet requirement.
- **[Durable format reference](../architecture/durable-format-changes.md)**
  Use for: current source baseline and bounded dated change evidence.\
  Not evidence of: installation inventory, supported old reader or permission to normalize.
- **[Guides](../guides/getting-started.md), [overview](../overview.md), field lookup**
  Use for: learning/tasks/explanation/current lookup.\
  Not a competing normative policy.
- **[Issue-fix protocol](../development/issue-fix-protocol.md)**
  Use for: maintainer workflow that development agents follow when fixing issues in this repository.\
  Not evidence of: runtime Saivage behavior, product instruction or an installed prompt.
- **`docs/working/`**
  Use for: local task plan/review/provenance, when assigned.\
  Not evidence of: published authority or completed implementation.

## Autonomous work and completion

For orientation, read the [objective-to-outcome explanation](../overview.md#execution-and-review).
For exact behavior, start with the applicable entry rather than assuming every card
has the same graph or that DONE certifies the software independently.

- **Who owns the objective, scope and remaining authorized work?**
  Owning headings: [Planning, assessment and current status](../spec/system-specification.md#planning-assessment-and-current-status); [authored records](../spec/system-specification.md#authored-records-and-current-selections)\
  Source/contract: [`classic-shared.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/system-templates/classic-shared.ts), selected Planner/node prompt closure, [`authored-record-files.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/authored-record-files.ts)
- **How do delegation and Executor work reach actual execution?**
  Owning headings: [Activation and node execution](../architecture/system-architecture.md#activation-and-node-execution); [caller-aware admission](../spec/system-specification.md#caller-aware-operation-admission)\
  Source/contract: Planner delegates outside Lean; [Lean Manager](https://github.com/salva/saivage-v3/blob/HEAD/src/config/system-templates/lean/template.ts) dispatches children. [`supervisor-runtime-api.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/supervisor-runtime-api.ts), [`card-process-actor.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/card-process-actor.ts), [`agent-executor.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/agent-executor.ts)
- **Where are review acceptance and parent correction distinct?**
  Owning headings: [Agent path and shared acceptance](../architecture/system-architecture.md#agent-path-and-shared-acceptance); [planning and correction](../spec/system-specification.md#planning-assessment-and-current-status)\
  Source/contract: [`node-execution.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/node-execution.ts), [`supervisor-runtime-api.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/supervisor-runtime-api.ts), selected workflow edges and participant grants
- **When can the root finish?**
  Owning headings: [Shipped graphs](../spec/system-specification.md#shipped-project-completion-and-profile-graphs); [completion assessment](../spec/system-specification.md#planning-assessment-and-current-status). No runtime natural-language objective checker.\
  Source/contract: `classic`, `classic-typed`, `paad-typed`, `classic-git`, `newloop`: at [`projectCompletion`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/system-templates/classic-shared.ts) node `assess-completion`, direct or reviewed DONE exports `status.md`. Planner is already the recipient. Pending notifications reject the submission; Planner can reconsider at the same node if correction budget remains.
- **Which graphs finish through review?**
  Owning headings: [Newloop2](../spec/system-specification.md#newloop2-explicit-review-loop) and [Lean](../spec/system-specification.md#lean-design-and-delivery) export `review.md` on DONE. Pending notifications divert the review outcome instead.\
  Source/contract: [Newloop2](https://github.com/salva/saivage-v3/blob/HEAD/src/config/system-templates/newloop2/template.ts): Reviewer `debt-assessment.clear` diverts to Planner `resume-assess`; only `goal` can return for incorporation. [Lean](https://github.com/salva/saivage-v3/blob/HEAD/src/config/system-templates/lean/template.ts): Acceptance Reviewer `review.approved` diverts to Manager `manage`. Separately, `candidate_approved` returns to `manage`, not DONE.
- **What do results and tests establish, and where are action results?**
  Owning headings: [Understand the outcome](../overview.md#understand-the-outcome); [action execution and stdout](../runbook/evidence.md#action-execution-and-stdout)\
  Source/contract: [`node-execution.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/node-execution.ts), [`card-execution-log.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/card-execution-log.ts), exact cited work products and checks

Selected prompts carry role/node policy; configured graphs and tool admission
bound its effects. Public documentation is a retrieval aid, not another runtime
instruction source. Use [prompt selection](../architecture/prompts.md#exact-prompt-references-and-lookup)
to find the actual host instead of assuming the shipped text was delivered.

## Analyst, MCP and lifecycle

- **Can project Stop terminate the external Analyst listener?**
  Owning headings: [Project Stop and application close](../runbook/runtime-control.md#project-stop-and-application-close); [Calls, disconnect and lifecycle](../runbook/mcp.md#calls-disconnect-and-lifecycle)\
  Source/contract: [`server-services.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/server/composition/server-services.ts), [`external-analyst-operations.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/application/external-analyst-operations.ts), [`analyst-mcp-server.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/server/analyst-mcp-server.ts)
- **How do I choose internal/external/both and a tool subset?**
  Owning heading: [Inbound Analyst startup selection](configuration.md#inbound-analyst-startup-selection)\
  Source/contract: [`resolveAnalystStartup`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/analyst-mode.ts); [`cli.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/cli.ts)
- **How does an external client connect, initialize, get context and discover tools?**
  Owning headings: [Configure the inbound listener](../runbook/mcp.md#configure-the-inbound-listener) for the project-bound address and separate bearer; [Initialize, inspect context and discover tools](../runbook/mcp.md#initialize-inspect-context-and-discover-tools) for protocol 2025-11-25 and required headers\
  Source/contract: [`analyst-mcp-server.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/server/analyst-mcp-server.ts), [real SDK fixture](https://github.com/salva/saivage-v3/blob/HEAD/tests/server/external-analyst-mcp.test.ts)
- **Does disconnect cancel admitted work or permit replay?**
  Owning heading: [Calls, disconnect and lifecycle](../runbook/mcp.md#calls-disconnect-and-lifecycle)\
  Source/contract: [`external-analyst-operations.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/application/external-analyst-operations.ts), [`invokeTool`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/invocation.ts)
- **Where does external record attribution live?**
  Owning headings: [Authorship is not a verdict](../runbook/evidence.md#authorship-is-not-a-verdict); [Analyst operations and external clients](../spec/system-specification.md#analyst-operations-and-external-clients)\
  Source/contract: [`operation-author.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/operation-author.ts), [`record-author.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/record-author.ts), [`canonical-record-artifacts.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/canonical-record-artifacts.ts)
- **Are receipts a shared chat, complete audit or delivery proof?**
  Owning heading: [Control events, notifications and external receipts](../runbook/evidence.md#control-events-notifications-and-external-receipts)\
  Source/contract: [`external-tool-call.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/application/external-tool-call.ts), [app-log contract](https://github.com/salva/saivage-v3/blob/HEAD/src/contracts/app-log.ts)
- **Is outbound MCP the same listener?**
  Owning heading: [Saivage tools to configured MCP servers](../runbook/mcp.md#saivage-tools-to-configured-mcp-servers)\
  Source/contract: [`mcp-manager.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/mcp/mcp-manager.ts), [`server-definitions.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/mcp/server-definitions.ts)
- **Restart connection, refresh catalog, or restart remote server?**
  Owning heading: [Stop, replace, restart or refresh](../runbook/mcp.md#stop-replace-restart-or-refresh)\
  Source/contract: [`server-runtime.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/mcp/server-runtime.ts), [`streamable-http-transport.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/mcp/streamable-http-transport.ts), [`stdio-transport.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/mcp/stdio-transport.ts)
- **What are invocation deadlines, roots, native text/images and result limits?**
  Owning headings: [Deadlines, roots and process ownership](../runbook/mcp.md#deadlines-roots-and-process-ownership); [Native results and image limits](../runbook/mcp.md#native-results-and-image-limits)\
  Source/contract: [`server-runtime.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/mcp/server-runtime.ts), [`mcp-native-result.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/mcp-native-result.ts)
- **Pause versus Resume versus Run/Stop/close/restart?**
  Owning heading: [Choose the control](../runbook/runtime-control.md#choose-the-control)\
  Source/contract: [`supervisor-runtime-api.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/supervisor-runtime-api.ts), [`boot/app.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/boot/app.ts), [`restart-port.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/boot/restart-port.ts)
- **Which lock observation allows CLI delegation?**
  Owning heading: [Five ownership outcomes](../runbook/runtime-control.md#five-ownership-outcomes)\
  Source/contract: [`readRuntimeLockStatus`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/lock.ts), [`cli.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/cli.ts)

## Evidence and uncertainty

- **How do Baseline0, drafts and accepted document numbers differ from the head revision?**
  Owning heading: [Baseline0, drafts and accepted documents](../runbook/evidence.md#baseline0-drafts-and-accepted-documents)\
  Source/contract: [`authored-record-files.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/authored-record-files.ts), [`canonical-record-artifacts.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/canonical-record-artifacts.ts)
- **Does a recorded image establish provider perception or current source pixels?**
  Owning headings: [Current file versus recorded image](../runbook/evidence.md#current-file-versus-recorded-image); [Explicit image observations](../spec/system-specification.md#explicit-image-observations)\
  Source/contract: [`conversation-image.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/conversation-image.ts), [`tool-result-settlement.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/tool-result-settlement.ts), [`openai-content-serializer.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/agents/openai-content-serializer.ts)
- **Current loaded instructions, historical preparation, or exact provider request?**
  Owning heading: [Prepared, current and historical instructions](../runbook/evidence.md#prepared-current-and-historical-instructions)\
  Source/contract: [`activation-instructions.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/activation-instructions.ts), [`agent-operator-read-model.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/application/read-models/agent-operator-read-model.ts), [`bootstrap-context.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/records/bootstrap-context.ts)
- **Missing process output: running, completed or unavailable?**
  Owning heading: [Process state and missing output](../runbook/evidence.md#process-state-and-missing-output)\
  Source/contract: [`process-view.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/application/read-models/process-view.ts), [`operator-api-processes.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/contracts/operator-api-processes.ts)
- **Where is action/hook evidence rather than a conversation?**
  Owning heading: [Action execution and stdout](../runbook/evidence.md#action-execution-and-stdout)\
  Source/contract: [`node-execution.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/node-execution.ts), [`card-execution-log.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/card-execution-log.ts), [`operator-api-executions.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/contracts/operator-api-executions.ts)
- **Does a shell report author mean semantic approval?**
  Owning heading: [Authorship is not a verdict](../runbook/evidence.md#authorship-is-not-a-verdict)\
  Source/contract: [`record-author.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/record-author.ts), [`node-execution.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/node-execution.ts)
- **Why did startup/provider/auth/context fail?**
  Owning heading: [Diagnosis](../runbook/diagnosis.md) and its symptom heading\
  Source/contract: [`environment.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/environment.ts), actual named failing consumer, not only a dashboard
- **May I retry/read/clean up after uncertain publication?**
  Owning heading: [Publication uncertainty](../runbook/diagnosis.md#publication-uncertainty)\
  Source/contract: [`publication-outcome.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/contracts/publication-outcome.ts), [`replace-file.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/replace-file.ts)

Public evidence and sensitive private failed-request captures have different
owners. Missing evidence stays unknown. No entry authorizes secret disclosure,
provider perception claims, or a universal “everything recorded” ledger.

## Configuration, extension and retained state

For commissioning, first resolve [command-specific inputs](configuration.md#command-specific-input-selection)
and [browser access/setup](../runbook/deployment.md#browser-access-across-namespaces).
Before offline mutation, use the [effective-input gate](../runbook/state-adoption.md#offline-command-inputs),
not Start's selectors.

- **Why can't I relabel an old workflow to keep its protection keys?**
  Owning headings: [Workflow 2 to 3 literal-key change](../runbook/state-adoption.md#workflow3-literal-protection-keys) for historical interpretation; [Workflow object](configuration.md#workflow-object) for required format 7 today\
  Source/contract: [`env-interpolation.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/env-interpolation.ts), [`saivage-config.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/saivage-config.ts)
- **Which YAML/default/capability is current?**
  Owning heading: [Configuration reference](configuration.md), grouped field heading\
  Source/contract: [`saivage-config.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/saivage-config.ts), [`resolved-config-authority.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/resolved-config-authority.ts), [`provider.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/agents/provider.ts)
- **How do I add an action and validate it?**
  Owning headings: [Add an action without inventing a plugin service](../guides/development.md#add-an-action-without-inventing-a-plugin-service); [Change a workflow](../guides/development.md#change-a-workflow-at-its-compiler-boundary)\
  Source/contract: [`operation-contract.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/card-process/operation-contract.ts), [`shell-operation.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/card-process/shell-operation.ts), [`workflow-action-compilation.test.ts`](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/card-process/workflow-action-compilation.test.ts)
- **Where do tool grants/binding/projection belong?**
  Owning heading: [Add or change a tool at its existing binder](../guides/development.md#add-or-change-a-tool-at-its-existing-binder)\
  Source/contract: [`runtime-tool-catalog.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/runtime-tool-catalog.ts), [`invocation.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/invocation.ts), owning provider/projection
- **Where should reusable prompt method versus task delta live?**
  Owning heading: [Author prompts at the effective delivery owner](../guides/development.md#author-prompts-at-the-effective-delivery-owner)\
  Source/contract: [`prompt-api.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/utils/prompt-api.ts), [`AgentExecutor`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/actors/agent-executor.ts); mandatory prompt-authoring skill
- **Can a previous selector repair old-format state?**
  Owning headings: [Choose the operation](../runbook/state-adoption.md#choose-the-operation); [Current selections, previous slots and orphans](../runbook/state-adoption.md#current-selections-previous-slots-and-orphans)\
  Source/contract: [`repair-target.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/repair-target.ts), [`publish-head.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/publish-head.ts), exact current schema
- **Which source owns current conversation format, and which adoption is permitted?**
  Owning headings: [Current source baseline](../architecture/durable-format-changes.md#current-source-baseline); [Explicit external offline migration](../runbook/state-adoption.md#explicit-external-offline-migration)\
  Source/contract: [`canonical-conversation-artifacts.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/canonical-conversation-artifacts.ts), [`conversation-file.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/conversation-file.ts), AGENTS Storage Policy
- **Upgrade failure, current damage or intentional reset?**
  Owning headings: [Choose the safe next task](../runbook/index.md#choose-the-safe-next-task), then [state-adoption decision](../runbook/state-adoption.md#choose-the-operation)\
  Source/contract: exact source/target contracts and named failing consumer; readiness alone does not certify compatibility
- **Which check and CI evidence applies?**
  Owning headings: [Choose validation and deliver the documentation](../guides/development.md#choose-validation-and-deliver-the-documentation), [Validation](../validation.md)\
  Source/contract: [`package.json`](https://github.com/salva/saivage-v3/blob/HEAD/package.json), [validation workflow](https://github.com/salva/saivage-v3/blob/HEAD/.github/workflows/validation.yml)

For adoption questions, retrieve the **complete** selected procedure, not only a
single entry: current-format repair is not migration; reset has separate destructive
consent; external migration needs the explicit identified-project request and full
offline backup/candidate/validation/fidelity/loss/cutover gates. Start and Run remain
separate decisions. Historical equal-version incompatibilities remain historical,
not implicit normalization permission.

## Retrieve enough, not everything

Use local search or file search for the exact heading/symbol. Read its surrounding
contract, not a matching line alone; follow any required precondition link before
an action. If source and a requirement genuinely disagree, report the conflict
instead of weakening the requirement or improvising a product fix. Record the
pages/source retrieved and evidence limits when handing off an answer.

Public documentation is not automatically loaded into runtime agents. A static
composition or current-instructions view does not prove delivery or understanding.
Host development instructions, shipped role prompts, target project overrides and
conversation evidence are distinct inputs with distinct owners.
