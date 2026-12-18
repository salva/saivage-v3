---
pageClass: task-map embedded-map
---

# Develop Saivage

## Establish a development checkout

Work in the **source checkout**, not an installed release or a managed project.
From the repository root with Node `>=24 <25` and npm `>=10 <12`, install both
dependency trees and typecheck the backend:

```bash
npm ci &&
  npm --prefix web ci &&
  npm run typecheck
```

Stop on failure. The following test uses a disposable workflow fixture. No
`init`, running service, real project state or provider credentials are needed.

## Follow a typed action through the compiler

```bash
npm run test:direct -- --runInBand --runTestsByPath tests/runtime/card-process/workflow-action-compilation.test.ts
```

Look for passing tests for distinct typed branches, input binding and rejected
destinations. Open the [test fixture](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/card-process/workflow-action-compilation.test.ts)
and follow `acme-analysis.inspect`:

1. `compile` passes the plugin explicitly. The `inspect` node gets literal
   `scope: project`. On `finished`, the `partial` case goes to `assess` before
   the positive-count case can send work to `repair`; otherwise the fallback
   goes to `assess`.
2. Follow `count` across the edge. The receiving agent gets `findings: 3` in
   the binding assertion. Using private `paths` instead must fail. In the
   separate shell fixture even a named stdout record like `brief.md` fails
   if it is the bootstrap record.
3. Compare the smaller [operation declaration](#add-an-action-without-inventing-a-plugin-service).
   Compiling and selecting routes doesn't run the method, commit a node or
   exercise cancellation. For that boundary see the
   [execution tests](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/actors/operation-execution.test.ts).

Next, [find your owner](#pick-the-owner-before-editing), trace
[image inspection](#trace-one-feature-end-to-end), [change a workflow](#change-a-workflow-at-its-compiler-boundary)
or [select checks](../validation.md#select-a-profile). For repository work,
see [contributor tooling](#contributor-tooling),
[prompt composition](#author-prompts-at-the-effective-delivery-owner) and
[issue ownership](#fix-issues-through-the-development-agent-workflow).
[AGENTS.md](https://github.com/salva/saivage-v3/blob/master/AGENTS.md)
owns repository policy and issue-fix review; the [architecture](../architecture/index.md)
owns dependency direction.

## Trace autonomous work first

The [work loop](../overview.md#execution-and-review) spans distinct owners, not one
agent that does everything. The accepted root brief supplies objective context;
bundled Planner policy owns decomposition and correction through direct children;
Executor nodes own scoped implementation and verification. Configured Reviewer
nodes assess evidence rather than dispatch work. Root completion assessment is
separate from a child's success or an approved review.

For an implementation change, follow [activation and node execution](../architecture/system-architecture.md#activation-and-node-execution):
`SupervisorRuntimeApi` owns dispatch/activation lifetimes, `CardProcessActor` owns
graph progression, and `NodeExecution` owns shared acceptance while `AgentExecutor`
runs agent nodes. `classic-shared.ts::projectCompletion` declares the bundled root
assessment routes; it is not a deterministic software-quality checker. Accepted
records and actual work/test evidence support conclusions, not a blanket delivery
guarantee. The [question-to-owner map](../reference/agent-navigation.md#autonomous-work-and-completion)
connects these responsibilities to their exact contracts and source paths.

Backend/source code is TypeScript ESM; root and `web/` have separate package
ownership. The web runtime/build dependency relationship is described in
[browser presentation and build ownership](../architecture/system-architecture.md#browser-presentation-and-build-ownership).

<a id="contributor-tooling" name="contributor-tooling"></a>

## Find the checkout's contributor guidance

In OpenCode V2, you can work from the checkout root or a subdirectory such as
`src/`. The root `opencode.json` is the checkout's only OpenCode config, and its
only instruction entry is the relative `AGENTS.md`. OpenCode searches upward
within the project for that file. It also discovers the project's
`.opencode/skills/<ID>/SKILL.md` files natively by searching upward from the
active directory; the checkout does not set an explicit skill path.

In the original `/home/salva/g/ml/saivage-v3` checkout, OpenCode also merges the
ancestor config at `/home/salva/g/ml/.opencode/opencode.json`. That config
supplies the private workspace `AGENTS.md`, `WORKSPACE_HANDOFF.md`,
`CODEX_PROJECT_MEMORY.md`, and a separate skill set whose IDs do not overlap this
checkout's. A checkout moved outside `/home/salva/g/ml` still selects its own
guidance from the root or a subdirectory without pointing back to the original
workspace. Other sources applicable at the new location can still affect
selection: a later explicit definition with the same skill ID can override this
checkout's native definition. These are selection rules for
contributor tooling, not a check of what an existing session loaded or a change
to installed Saivage.

For GitHub Copilot, the manual route is `.github/copilot-instructions.md` → the
checkout's `AGENTS.md` → **Shared Skills** → the matching
`.opencode/skills/<ID>/SKILL.md`. Copilot's [documented skill locations](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills)
do not include `.opencode/skills/`; open the file in the checkout rather than
relying on automatic discovery. Both tools use the same files, not separate trees.

## Pick the owner before editing

- **Product behavior**
  Start with [system requirements](../spec/system-specification.md). Trace the
  domain or runtime owner, application projection and API/UI consumer.
- **Card or record meaning**
  Start with `src/cards/card-service.ts` and `src/persistence/authored-record-files.ts`.
  Follow the exact owning schemas and heads, configured gates, read models and history.
- **Agent tool**
  Start with `src/tools/runtime-tool-catalog.ts` and the owning provider binder.
  Check the input schema, invocation and result policy, exact grants, projections and presenters.
- **Deterministic node action**
  Start with `src/runtime/card-process/operation-contract.ts`. Follow compile
  options and routing through `NodeExecution` to retained execution evidence.
- **Workflow or input graph**
  Start with `src/schemas/saivage-config.ts` and `src/runtime/card-process/card-process-config.ts`.
  Check template configuration, the generated outcome contract, acceptance and presentation.
- **Prompt or task direction**
  Start with [prompt composition](../architecture/prompts.md). Trace the selected
  role, node, edge or fragment host, compiler, preparation and retention.
- **Operator route or UI**
  Start with `src/contracts/operator-api-*.ts`. Follow `src/server/routes/`,
  `src/application/read-models/` and the web API, store and view.
- **MCP integration**
  Start with `src/mcp/` for outbound or `src/server/analyst-mcp-server.ts` for
  inbound. Follow their distinct lifecycle, protocol and evidence owners.

Paths in this list are repository-relative. Exact exported contracts, routes and
scope-valid tools remain in the architecture's
[source-derived reference](../architecture/system-architecture.md#source-derived-reference).
Do not add a generic store, service bag or plugin registry to avoid locating an
existing owner. Persistence changes require the full
[durable-format policy](https://github.com/salva/saivage-v3/blob/master/AGENTS.md#durable-format-versioning),
not just a schema edit or mutable revision increment.

## Trace one feature end to end

Image inspection is a useful existing vertical slice:

1. Input: [`viewImageInputSchema`](https://github.com/salva/saivage-v3/blob/HEAD/src/contracts/view-image.ts)
   describes the tool arguments. [`workspace-provider.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/workspace-provider.ts)
   binds the same tool identity to actual card/global context.
2. Effect: [`project-file-tools.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/project-file-tools.ts) admits
   the path and [`image-decode.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/image-decode.ts) normalizes the
   static raster. Capability requirements are separate from file admission.
3. Settlement: [`invocation.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/invocation.ts) and
   [`tool-result-settlement.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/tool-result-settlement.ts) separate
   actual LLM conversation publication from call-local external-client image bytes.
   [`conversation-image.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/persistence/conversation-image.ts) owns
   selected PNG evidence, not a current-source fallback.
4. Projection: [`agent-operator-read-model.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/application/read-models/agent-operator-read-model.ts)
   and [agent API contract](https://github.com/salva/saivage-v3/blob/HEAD/src/contracts/operator-api-agents.ts) validate the
   exact session/segment/result/content occurrence before returning pixels.
5. Presentation: [image result presentation](../spec/operator-ui-contracts.md#image-result-presentation)
   distinguishes descriptors from explicit Inspect image pixels and current Files.
6. Validation: focused image/cancellation/publication/API tests plus
   [`image-inspection.e2e.test.ts`](https://github.com/salva/saivage-v3/blob/HEAD/tests/e2e/image-inspection.e2e.test.ts)
   cover the behavior at real boundaries. Screenshots alone do not prove it.

A change may touch fewer owners, but do not stop at the producer when the public
meaning changes. Keep input/output contracts, strict consumers, fixtures, docs and
deployment assumptions coherent. Prepared/recorded evidence must not turn into a
new delivery/perception guarantee.

## Add or change a tool at its existing binder

For an ordinary workspace tool, follow the `read`/`view_image` entries in
[`workspaceToolBinders`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/workspace-provider.ts). A `defineToolBinder`
declaration supplies exact name, description, result policy, context-dependent
input schema and executor. The runtime catalog groups binders by global/card scope
and provides concrete context. Unknown or duplicate identities fail compilation.

Keep responsibilities separate:

- Input schema owns strict arguments. The executor calls the domain/actor owner,
  not another HTTP route or a mirrored validator.
- The result policy owns observational versus operational evidence/retention.
  Publication uncertainty is not an ordinary failed ToolResult or retry request.
- [`tool-invocation-outbound.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/tools/tool-invocation-outbound.ts) owns
  tool-specific safe public projection; update source-adjacent API projections and
  web presenters when the public shape changes, not a generic raw-data escape hatch.
- In capabilities format 3, look under `agents.<name>.capabilities.grants[].tools`, not a
  sibling `agents.<name>.tools`. This is **one existing item** from the
  `classic-typed` Executor's list in
  [`classic-shared.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/system-templates/classic-shared.ts).
  The workspace resource belongs to this grant. Don't replace the list or
  append the item again; duplicate tool grants fail validation.

  ```yaml
  - tools: [view_image]
    resources: [{kind: workspace}]
  ```

  Follow the catalog entry through the configured role and the node's tool
  selection, then check invocation against the granted resources. Compare
  `toolCapabilityResources` in `tests/runtime/card-process/agent-capabilities.test.ts`
  with `src/schemas/agent-capabilities.ts` and `src/schemas/saivage-config.ts`.
  A grant doesn't override model capability or file admission. Trace the
  [safe result through presentation](#trace-one-feature-end-to-end) separately.
  Shared declarations don't expand the intended profile scope; installed
  inputs don't inherit a new source grant.

- Global Analyst-specific operations use the Analyst binders/application operation
  owner; external clients reuse selected configured canonical contracts, not a
  separately invented tool implementation. Oversight's allowed read-only set remains
  its own boundary.

Use [`tool-result-policy-catalog.test.ts`](https://github.com/salva/saivage-v3/blob/HEAD/tests/tools/tool-result-policy-catalog.test.ts),
owning tool tests and safe projection tests for relevant regressions. If adding a
public route too, update the operation/status schemas and both producer and browser
consumers; do not weaken contract discovery/parity guards to accept an omission.

## Add an action without inventing a plugin service

Use the existing [shell.run node](configuration.md#add-an-action-before-acceptance)
for a required command check. It needs no new production action mechanism.
`NodeExecution` invokes it without a model/session; `CardProcessActor`/Supervisor
own acceptance, natural commit and advisory postcommit hooks. Required checks go
before acceptance, never in a hook whose failure cannot reverse DONE.

For a genuinely new trusted compiled operation, the actual boundary is
`OperationDefinition`/`OperationPlugin` plus explicit
`WorkflowCompileOptions.operationPlugins`. There is no dynamic installation,
directory scan, YAML module path or general plugin server. Production composition
must deliberately supply a declaration; a test-only compile option is not product
installation support.

This **synthetic module example** declares a pure in-memory operation and compiles
the declaration only; it does not execute work, install a module or supply a full
workflow. Imports are repository-root-relative TypeScript source imports:

```ts
import { z } from 'zod';
import {
  compileOperations,
  type OperationDefinition,
} from './src/runtime/card-process/operation-contract.js';

const inspect: OperationDefinition = {
  id: 'example.inspect',
  provider: { kind: 'plugin', name: 'example' },
  contractVersion: 1,
  bindings: ['node'],
  config: z.object({}).strict(),
  inputs: { scope: { type: 'string', enum: ['project'], workflow: true } },
  outcomes: {
    finished: { count: { type: 'integer', min: 0, max: 1000, workflow: true } },
  },
  retainFields: ['count'],
  output: null,
  artifacts() {
    return [];
  },
  async run() {
    return {
      result: { outcome: 'finished', summary: 'Synthetic result.', values: { count: 0 } },
      output: null,
    };
  },
};
export const operations = compileOperations([], [
  { namespace: 'example', operations: { inspect } },
]);
if (!operations.has('example.inspect')) throw new Error('Missing declaration');
```

`compileOperations` combines namespace `example` and key `inspect`; the
lookup checks the matching ID. The method would return `count: 0` inside
`result.values`, with no separate output or artifacts. Importing the module
doesn't call it. `run` receives explicit capabilities and cancellation, not a service bag. Real
operations declare strict config, all finite outcomes, exact flat fields and public
workflow visibility. Reserved shell/git/saivage namespaces cannot be shadowed.
Return validation requires a nonempty≤2000-character summary and exact declared
values. [Typed input/routing constraints](../reference/configuration.md#typed-inputs-and-routes)
govern cases/handoff. No nested JSON, coercion or private-field routing.

For an integrated example, read
[`workflow-action-compilation.test.ts`](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/card-process/workflow-action-compilation.test.ts):
it explicitly passes `operationPlugins`, supplies a typed count from action to
agent and rejects invalid stdout destinations/private routes. Then inspect
[`operation-execution.test.ts`](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/actors/operation-execution.test.ts)
for actual owner/cancellation/acceptance evidence. Neither an execution log nor a
missing result authorizes replay of unknown effects.

## Change a workflow at its compiler boundary

1. Start from a complete profile/type fixture, not a partial deep merge. Keep one
   bootstrap record and a closed permitted-child map.
2. Add/adjust a node in `card_types.<type>.workflow`. Choose agent versus action;
   all graph nodes must be reachable and have a terminal path.
3. Supply every exact action outcome. For agent nodes, generated `emit_result`
   schema/description owns outcome names; don't handwrite an alternate contract.
4. Check every lifecycle entry, STOPPED recipient recovery, terminal promotion,
   pending-notification alternative, typed incoming supplier and record/context
   gate. For stdout, declare the nonbootstrap destination and continue/updated.
5. Compile using actual `effectiveSaivageConfigSchema` and
   `compileProjectWorkflows`, as the existing tests do. Structural compilation is
   offline. Runtime `bindRuntimeWorkflows` separately resolves model/tool capability
   and positive input capacity, without probing credentials or calling providers.
6. Update `compiled-graphs-projection.ts` and `workflow-presentation-projection.ts`
   only if their contract changes; action identity must not disclose executable
   script/config, and action nodes must not fabricate agent sessions.

Useful tests: [config compilation](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/card-process/card-process-config.test.ts),
[action compilation](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/card-process/workflow-action-compilation.test.ts),
[record initialization](https://github.com/salva/saivage-v3/blob/HEAD/tests/runtime/card-process/record-initialization.test.ts),
[offline CLI compilation](https://github.com/salva/saivage-v3/blob/HEAD/tests/cli/offline-workflow-compilation.test.ts), and
[workflow routes](https://github.com/salva/saivage-v3/blob/HEAD/tests/server/operator-workflow-routes.test.ts).

Source edits do not update a running installation. Participating retained identity
changes have [adoption consequences](../runbook/state-adoption.md#participating-identity-changes)
even when required-index startup succeeds. Do not rewrite old outcomes or add a
compatibility path to make a new graph appear historical.

## Author prompts at the effective delivery owner

Read the mandatory
[prompt-authoring workflow](https://github.com/salva/saivage-v3/blob/HEAD/.opencode/skills/saivage-prompt-authoring/SKILL.md)
before editing any prompt/template/instruction. Use
[exact prompt references](../architecture/prompts.md#exact-prompt-references-and-lookup)
to find the actual selected file, then the
[host contract](../architecture/prompts.md#compiler-and-host-contract) for allowed tokens/includes.

In development, who writes and who reviews model-facing wording is decided by purpose,
not topic: see the protocol's [author and reviewer pair](../development/issue-fix-protocol.md#choosing-the-author-and-reviewer-pair).
Technical documentation that explains prompts is ordinary documentation.

Role/shared text owns reusable method; node text owns the present task delta;
correction/edge messages own the observed handoff. Records/initializers are data,
not a shortcut for new prompt authority. `prompt-api.ts` compiles host closure;
`AgentExecutor` prepares role/node/tools/parent direction; the same-read supplier
captures record context for a logical model operation. Compaction has its own
retention contract. Editing docs or a materialized file proves neither delivery
nor model understanding, and does not hot-reload server configuration.

Review representative composed results, including re-entry/continuation cases
affected by the edit, then perform the skill's distinct final clean-room pass
after all changes. Keep runtime prompt selection separate from OpenCode/Copilot
development instruction loading; do not assume one reads the other's docs.

## Fix issues through the development-agent workflow

Issues in this repository are fixed by development agents, not by the runtime. The
complete maintainer protocol, including team ownership, adversarial design review,
freshness, the single implementation lock and aggregate checks, is the
[issue-fix protocol](../development/issue-fix-protocol.md). Each development role
carries its own procedure in its agent body. Read the protocol to understand or
change that workflow. It is contributor material, not runtime Saivage behavior.

Development assignments follow purpose. Ordinary documentation has its own author and
reviewer. Model-facing instructions, prompts, agent bodies, skills, and AGENTS wording
have a separate prompt author and reviewer. Design review stays separate from both. The
[author and reviewer pair](../development/issue-fix-protocol.md#choosing-the-author-and-reviewer-pair)
section explains author model selection and independent review. The
[canonical roles and transition](../development/issue-fix-protocol.md#canonical-roles-and-transition)
section names the canonical identities for new work and records the former pre-transition
profiles, which have been removed. Do not rename an in-flight session to normalize its identity.

## Choose validation and deliver the documentation

Trace the change to its consumers. For example, the
[compiler test](#follow-a-typed-action-through-the-compiler) can cover a new
rejection but not how a changed outcome appears in the operator UI.

For a broader owner, choose a focused set such as
`npm run test:focus:execution -- --runInBand`; select applicable typechecking,
documentation guards, builds, UI checks or broader profiles by risk, not as an
automatic consecutive recipe. See the [validation selector](../validation.md#select-a-profile)
for set boundaries, selection examples, prerequisites and reuse.
Source schema acceptance is not E2E qualification. Use actual owners, synthetic
fixtures and bounded no-provider checks; live services/providers require separate
authorization. Never print production config, tokens or backups into test evidence.

In the same coherent change, update the owning specification, task guide, field
lookup and examples; synchronize source-derived inventories and substantive negative
guard tests where necessary. A durable change also updates every affected existing
discriminator/producer/strict consumer/fixture and the
[format reference](../architecture/durable-format-changes.md), with honest release
applicability. Documentation-only work changes no format.

Report commands/results and limits, not just “tests pass.” CI classification follows
actual changed paths: script/test changes are not automatically docs-only. A green
ancestor is not exact-final-SHA evidence. Repository policy owns review, stable
commits and publication; validation grants no deployment, Run or migration permission.
