# What is Saivage?

Saivage is a software development team of agents that works in your target
workspace. You decide what counts as success and authorize a Run. The team
can plan, implement, test and correct work without asking you to dispatch
each task. You can inspect the result or intervene when a decision is yours.

Consider the [first project](guides/getting-started.md): a Node 24 program
that prints `Hello, world!` or, given `Ada`, `Hello, Ada!`. You want one line,
exit 0 in both cases and tests for both. The deliverables are `greet.mjs` and
`greet.test.mjs`, without dependencies, publishing or deployment. How does a
conversation turn into those files, and how would you know they work?

## From objective to cards and workflows

The **Analyst** can turn that request into a change to `brief.md`, the
accepted assignment on the root **project card** (`project`). This Markdown
document is a **record**, not an ordinary workspace file. A chat reply is
not the record. Check the accepted text before requesting Run separately.

A card is a unit of work with a title, lifecycle state, records and a configured
**workflow**. An authorized parent agent can create children such as `card-a` and `card-a-b`.
Identity describes ancestry, not display order or a task's mutable title.

A workflow is a graph of **nodes** and outcome **edges**. A node either invokes a
named agent or runs a finite action. Its edges determine the next node or terminal
outcome. An **activation** is one execution of this graph, admitted and coordinated
by the runtime; it is not the same thing as an agent's persistent conversation.

The Planner might delegate the greeting and tests together to a code child.
The explicit `classic` profile gives leaves one execution node;
the fresh default `classic-typed`, `paad-typed` and `newloop` use specialized graphs, such as
code red→green→refactor and test diagnose/coverage/repair/verify paths. Those paths
are configured work policies, not a hard-coded universal development lifecycle.
See [profile selection](guides/configuration.md#choose-a-fresh-profile).

Cards use `backlog`, `changed`, `running`, `blocked`, `stopped`, `done`, `failed`
and `cancelled`. A state describes runtime acceptance, not independent proof that
the software works. An authorized parent may reopen its own done/failed child for
correction; cancelled work remains terminal. The complete
[lifecycle contract](spec/system-specification.md#exact-card-lifecycle-vocabulary)
owns the allowed transitions.

## Agents and actions

| Responsibility | Typical bundled role |
| --- | --- |
| Turn operator context into project changes and runtime-control requests | **Analyst**, a global agent |
| Plan work and revise the design | **Planner**, on planning cards |
| Order and activate children; coordinate corrections | **Manager** in `lean`, otherwise **Planner** |
| Implement, investigate, test or document the current task | **Executor**, on leaf work |
| Independently assess configured planning or architecture results | **Reviewer** |
| Periodically inspect running work and send evidenced notifications | **Oversight**, an optional global agent |

Names do not grant authority. Each declaration selects a prompt, model route,
session scope, exact tools and record-write patterns. The card type separately
restricts child types and workflow participants. Planning cards delegate rather
than implementing/building/testing themselves. Oversight is read-only apart from
its notification intervention; it is not another execution owner.

An **action**, such as `shell.run`, has no model or conversation. It receives typed
inputs, executes its compiled operation and returns a declared outcome. Required
checks belong before acceptance in the graph. An optional postcommit hook is
advisory and cannot turn an accepted DONE into an unaccepted result.

## Execution and review

1. After deployment and model configuration, you settle the root objective and
   acceptance criteria with the Analyst, inspect the accepted brief, then explicitly
   request a **Run**. Startup alone does not start work.
2. The runtime activates the root. Its authorized parent agent can create children and
   explicitly select an eligible immediate child to activate with current direction.
   That agent decides when the child has usable inputs. Sibling order does not
   start work, and the runtime does not enforce declared card prerequisites.
3. An Executor might write the two files, run the tests and summarize the
   results in `status.md`. A tool result is evidence of that check; the
   workflow separately decides whether to accept the record and outcome.
4. Suppose both tests pass, but review finds they ignore an extra output line.
   The parent can reopen its own done child for correction: check exact output,
   fix the program if necessary and gather fresh results. Another option is
   to replan or report a missing decision. Not every leaf has a Reviewer.
5. In the default and other classic-based root workflows, approved review returns
   to Planner assessment. `newloop2` ends with a Reviewer debt decision. In
   `lean`, a Design Reviewer examines Planner's `plan.md` before Manager
   dispatches single-Executor leaves, and a separate
   Acceptance Reviewer judges delivery against the brief. Changed, blocked or
   stopped projects and goals return to the Manager to decide what still needs
   doing. A finished child alone does not establish project completion.

These transitions do not normally require human approval between children. The
configured graph and each participant's authority determine what can happen;
autonomy does not supply missing access, decide an unresolved owner choice or
authorize work beyond the brief. See the exact
[planning and completion responsibilities](spec/system-specification.md#planning-assessment-and-current-status).

## Understand the outcome

Open both files in **Files**. Compare the actual default and named greetings,
exit codes and settled `node --test greet.test.mjs` result with the accepted
brief. Read the accepted status and any review findings. If the tests check
only the default greeting, a green test run leaves the `Ada` case unanswered.
Look at the root decision, not just the code child's result.

**DONE means configured workflow acceptance.** A completed child or milestone need
not complete the project, and a completed project is not independent proof of
software correctness, deployment or publication. There is no default guarantee of
commits or pushes. Work may instead remain ongoing, become blocked on a real input
or decision, or fail with unresolved obligations. Missing evidence remains unknown.
The [first-project tutorial](guides/getting-started.md#understand-one-result) walks
through interpreting one result; the [evidence runbook](runbook/evidence.md) owns
the exact distinctions below.

## Records, conversations and evidence

Cards own Markdown **records**. Bundled types use `brief.md` for their objective,
`status.md` for work status and, where declared, review records. Custom types choose
their own bootstrap and other names. A replaceable **head** selects the latest
accepted immutable document and any current draft.

- **Baseline0** is configured starter data, not authored acceptance. A draft may
  coexist with an older accepted document.
- An accepted **document number** is not the mutable head **revision**. Exact
  current selections also carry a head UUID. Historical selections have no current
  write authority.
- Authorship can be agent, runtime bootstrap/repair, shell stdout or external
  credential-holder attribution. Authorship alone is not a review verdict.

A named card agent keeps a stable **session**, normally `agent:<name>:<card-id>`;
globals have project-wide sessions. Its retained conversation may span multiple
indexed **segments**. Compaction summarizes covered history into a successor while
retaining required context under the owning contract. It is deliberately
loss-tolerant, not a promise that all old narrative survives.

**Prepared instructions** show retained preparation, not proof of exact delivery
or model perception. **Currently configured instructions** use the server's loaded
configuration, not edited disk files or a reconstructed historical request. Fresh
record context is selected for each logical model operation; a brief is not simply
frozen for an entire session. See [instruction evidence](runbook/evidence.md#prepared-current-and-historical-instructions).

The same distinction applies elsewhere: a recorded image selects captured pixels,
not the current source image or proof the provider saw them; missing process output
does not establish that a process is running or completed; action execution rows
are not conversations. Body-free external-operation receipts are not a universal
audit or delivery ledger. See [how to read evidence](runbook/evidence.md).

## Observe and steer

Inspection is available when useful, not a required every-turn checklist. Start
with the objective, recorded result and accepted evidence in the
[work tour](guides/operating.md); open deeper inspectors for a specific question.

- **Cockpit**: a tree plus Overview, Conversations, Executions, Records & History
  and Evidence facets for a selected card. **Evidence** opens the **Evidence
  index** for that card's retained sources; conversation and execution details
  stay in their own facets. Exact global sessions have no invented card.
- **Files**: admitted, server-projected workspace and virtual canonical documents,
  not unrestricted access to physical persistence or secrets.
- **System**: diagnostics, processes, configured integrations and loaded workflow
  observations. Provider availability is process-local, not a durable health guarantee.
- **Analyst**: ordinary operator conversation and supported mutations. Startup can
  instead expose an external Analyst MCP interface, or both interfaces. External
  tools are concurrent operations, not a shared internal chat.
- **CLI/API**: control and observation interfaces; the CLI delegates runtime controls
  using the verified live lifecycle owner's published endpoint.

The browser has no token-entry/sign-in flow. Deployment-owned isolation and operator
authentication decisions must be established before exposure. Saivage does not
create that isolation; trusted command-capable agents can modify the target and Git.
Provider calls can incur charges, including later Analyst calls after project Stop.

Normal notifications supply context; urgent notifications can interrupt exact
active work and cause recipient-first recovery. Queueing is not proof of delivery
or action. After a server interruption, successful startup settles the interrupted
linked card chain to stopped without launching work. A later explicit Run starts
at the root; descendants require ordinary parent activation.

**Pause** gates new provider work cooperatively; it is not a barrier for every
action or command. **Resume** continues the paused Run. **Project Stop** contains
project execution but leaves the application and Analyst available. Application
close and confirmed server restart are different operations. Use the
[control decision table](runbook/runtime-control.md#choose-the-control), not these
short definitions, when operating an instance.

## Persistence and adoption

Saivage-owned durable state uses ordinary files, not a database. Current selectors
and strict owning readers define what is canonical; unselected temporary/unlinked
artifacts are ignored, not discovered for recovery. Persistence supplies no
guarantee against loss after interruption or corruption.

An existing project that fails startup needs diagnosis, not another fresh-init
recipe. Current-format damage, incompatible adoption and intentional destructive
reset are different cases. The [state-adoption decision map](runbook/state-adoption.md#choose-the-operation)
owns their complete gates. Previous selectors are not normal fallback or old-format
converters. This documentation changes no format and grants no deployment, reset,
repair or migration permission.

## Glossary

| Term | Meaning / precise owner |
| --- | --- |
| Brief | Objective and acceptance context; bundled `brief.md`, not a universal custom record name |
| Card / node | Card is a work-tree item; node is a step in that card's configured workflow |
| Record / document / head | Record is the named product; document is an accepted immutable version; head selects accepted/draft state |
| Revision / selection identity | Mutable current counter / exact UUID selection; neither is a durable family format version |
| Session / activation | Persistent agent conversation / one admitted card workflow execution |
| Segment | One indexed conversation body; ordinal alone is not its UUID identity |
| Run / service epoch | Explicit project execution / one server-process lifetime |
| Notification | Pending card context for its designated recipient; not delivery confirmation |
| Prepared request / exact admission | Prepared context / candidate-specific check of complete serialized request capacity |
| Tombstone | Retained deleted-card selection that ends linked traversal |
| Publication outcome-unknown | Potentially committed write failure; [fatal no-follow-up boundary](runbook/diagnosis.md#publication-uncertainty), not permission to retry |
| Cutover | Adoption of changed contracts/identities under the [state-adoption procedure](runbook/state-adoption.md), not a format probe or automatic conversion |
| Lifecycle lock | Exceptional process-exclusion boundary; [five ownership outcomes](runbook/runtime-control.md#five-ownership-outcomes) |

## Next steps

Exact behavior belongs to the [system specification](spec/system-specification.md),
presentation to the [UI contracts](spec/operator-ui-contracts.md), and operating
procedures to the [runbook](runbook/index.md).

[Try a disposable project](guides/getting-started.md), [follow the work](guides/operating.md),
[configure an instance](guides/configuration.md), or [trace the implementation](guides/development.md).
For a precise question, use the [owner map](reference/agent-navigation.md).
