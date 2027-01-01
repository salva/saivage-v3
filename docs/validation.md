---
pageClass: task-map embedded-map
---

# Validation

## Select a profile

Choose checks by the owner and risk of the change, then interpret their evidence
at that scope. This contributor reference owns commands, prerequisites, CI
applicability and specialized comparison recipes. [README](https://github.com/salva/saivage-v3/blob/HEAD/README.md#choose-validation)
is the short selector; [package scripts](https://github.com/salva/saivage-v3/blob/HEAD/package.json) and
[the CI workflow](https://github.com/salva/saivage-v3/blob/HEAD/.github/workflows/validation.yml) are executable authority.
No validation result authorizes deployment, provider spending or state adoption.

Run from the repository root with Node `>=24 <25`, npm `>=10 <12`; prefer the latest
supported Node 24 LTS patch. Install **both** root and web dependencies, including
development and native optional packages:

```bash
npm ci && npm --prefix web ci
```

Stop if setup fails. A fresh dual install is required for local dependency
comparisons, not before every ordinary command. CI installs by job. Root/web
installs are prerequisites for `npm run check:export-consumers`, lint and routine.

1. [Select focused owners first](#select-focused-owners-first). Start with an
   exact test or [focused backend set](#focused-backend-sets); include affected
   consumers. [Reuse or broaden](#economical-selection-and-reuse) according to
   changed inputs, remaining risk and required gates.
2. Check setup before running a group. Complete non-E2E backend `npm test` and
   the full configuration set need [native setup](#isolated-native-quality-prerequisites)
   and a [matching build](#documentation-build-and-static-serving).
   [Backend E2E](#prepare-backend-e2e) needs compiled fixtures. For UI checks
   see [browser prerequisites](#browser-and-e2e-profiles).
3. Use the table for broader coverage. Release builds its own artifacts but
   still needs native and browser setup. Check [CI applicability](#ci-applicability-and-exact-sha-results)
   separately.

| Profile | Actual composition | Does not establish |
| --- | --- | --- |
| `npm run validate:docs` | `docs:verify`: docs build and guards, including fixture-backed operator API Jest | Full backend Jest or operator smoke |
| `npm run validate:routine` | Typecheck, export-consumer guard, canonical-persistence drift, in-band `tests/architecture` Jest, docs verification | Full backend Jest, lint or production web build |
| `npm run validate:ui-smoke` | Standalone cockpit Vitest followed by selected operator specs in Chromium | All web Vitest or all browser specs |
| `npm run validate:ui` | Web typecheck, complete web Vitest (cockpit included once) and the same selected Chromium specs | Full backend or complete browser profile |
| `npm run validate:release` | Typecheck, full build, canonical `npm test`, compiled quality witnesses, backend E2E, operator smoke, docs verification | Independent security gate, exact-SHA CI or live deployment |

Also select `npm run lint`, `npm run audit:security` and `npm run deps:review`
where applicable. Release does not run/replace the separate high/critical audit.
The current lint script runs export and stamp guards, ESLint, import-boundary tests,
web-component boundaries, reachable-browser imports and `npm run format`.
The latter is a **Prettier check**, not a rewrite, on `src/` with shipped prompt
trees excluded by the existing ignore policy. Prompt bytes are authored deliberately;
build checks their packaging and composition. Independent guard order is not a
cadence contract; required coverage and fail-propagating composition are.

### Select focused owners first

After [checkout setup](#select-a-profile), match the changed behavior to a check:

- **Backend behavior**
  Use `npm run test:direct -- --runInBand --runTestsByPath <test-file>` or a
  [focused set](#focused-backend-sets). [Broaden according to risk](#economical-selection-and-reuse).
- **Backend E2E**
  [Prepare matching fixtures and run E2E](#prepare-backend-e2e) separately from ordinary Jest.
- **Real terminal child**
  Run `npm run test:terminal-child` independently when investigating cleanup or runner changes.
- **Export or backend boundary**
  Use the semantic export test, export CLI, `npm run test:import-boundaries` and
  full `npm test` with [native setup and build](#isolated-native-quality-prerequisites).
  Routine alone is insufficient.
- **Shared browser-facing root**
  Include the reachable-browser guard, web build and mounted or browser tests
  that consume the actual root, as well as backend checks.
- **Documentation guard**
  Cover malformed, missing and other negative regression cases, then verify the
  final docs. Working links do not establish prose accuracy.
- **Documentation navigation and branding**
  After a matching build, use [browser checks](#browser-and-e2e-profiles)
  for interactive behavior under both site prefixes.
- **Server plugin**
  Use real backend socket and application-composition tests, including affected
  errors and cleanup, plus routine and build. Mocked browser sockets do not cover it.
- **Vue/compiler, parser/sanitizer, dev tools**
  Use the [dependency comparison recipes](#dependency-comparison-recipes), then applicable profiles.

For examples see [command workspaces](#command-workspaces-and-processes),
[cross-card admission](#cross-card-workspace-admission) and
[workspace URLs](#workspace-url-resolution). For runner behavior see
[ordinary and isolated Jest](#ordinary-and-isolated-jest),
[redaction progress](#isolated-redaction-progress) and
[terminal children](#terminal-ownership-and-deadlines).

## Economical selection and reuse

For issue-team work, start with exact tests or explicitly named focused groups covering
the affected semantic owners, producers, consumers and interactions. Trace those
relationships rather than treating test directories as impact analysis. Include the
applicable isolated, integration and specialized witnesses and their prerequisites.
Focused coverage is the minimum, not a ceiling.

Investigate uncertain impact through bounded source, consumer and test tracing. If
material uncertainty remains, report it and select justified broader checks or report
a blocker; a narrow pass does not resolve uncovered uncertainty. For an all-set,
full-backend or release escalation, record the concrete risk that narrow checks do not
adequately cover or the current named profile, CI or release requirement. Justified
broader checks are autonomous, not approval-gated. Named profiles and their requirements
retain their existing meaning.

A successful focused check run by a developer or author worker may satisfy the same check
for the integrated result when its relevant inputs are unchanged in that result, without
a ceremonial rerun. The role that integrates the result, which is the implementation
manager in an issue run, judges that against the final state. It investigates unknown
applicability, reruns each check whose inputs changed or whose applicability it cannot
establish, and adds an integration check where separately changed owners interact.
Reuse concerns executed checks only. It is not a cache, an evidence registry, or a
replacement for a distinct prompt or documentation review.

### Recording focused results

Record each exact command, result, input scope and whether it was reused or
newly run. Include the rationale for escalation, source and lock identities,
toolchain executable and versions, natural exits, warnings and artifacts.
Unknown applicability is not a pass. A focused pass never claims full-release
validation or waives CI, security, authentication or persistence requirements.

If an aggregate run is interrupted, report it as interrupted, without a final
aggregate verdict. Keep observed results and distinguish unfinished stages
from those never reached. A timeout is incomplete evidence. Retain failures
and timeouts even when a later corrected run passes.

Use finite external bounds for experiments. Allow time beyond the inner
timeout and kill grace when setting an outer deadline. Never force-exit,
suppress failures, weaken assertions or retry until green.

## Backend execution and terminal ownership

After [checkout setup](#select-a-profile), choose [ordinary Jest](#ordinary-and-isolated-jest)
or [backend E2E](#prepare-backend-e2e). They don't include each other.

### Prepare backend E2E

After [installing dependencies](#select-a-profile), use Git and disposable
fixtures. Unless you have a known matching successful build, run:

```bash
npx tsc && npx tsx scripts/copy-system-template-prompts.js && npm run test:e2e
```

With matching output run just `npm run test:e2e`. Neither that launcher nor
`test:e2e:direct` builds. `tests/e2e/parent-assignment-public.e2e.test.ts`
spawns `dist/tests/scripts/public-parent-assignment-smoke.js`; stale output
can silently exercise older code. Skip compilation only for exact source-only
selections such as the [command workspace example](#command-workspaces-and-processes).
CI's `backend-e2e` job installs only root dependencies and compiles and copies
prompts before Jest. Release already runs a full build.

### Ordinary and isolated Jest

For the complete selection, first prepare the
[isolated native tools and matching build](#isolated-native-quality-prerequisites).

`npm test` is the complete **non-E2E backend** authority: its pretest checks stamp
producers and test-partition integrity, then `npm run test:parallel -- --maxWorkers=2` runs ordinary Jest,
followed on success by `npm run test:redaction-progress` and then
`npm run test:terminal-child`, both serial. Failure short-circuits later stages.
`npm run test:direct` and `npm run test:parallel` use the ordinary selection. Its
four exclusions are Playwright, backend E2E, the exact escaped/end-anchored
`tests/boot/app-terminal-child-process.test.ts`, and the exact escaped/end-anchored
`tests/utils/redaction-key-progress.test.ts`. Each isolated launcher selects its
own exact file and overrides ignores to exclude only Playwright and E2E.
`npm run test:e2e` and `npm run test:e2e:direct` own backend E2E separately.
The `.cjs` import ratchet is Node-owned, not a Jest suite. Complete backend
execution requires the [native prerequisites and matching build](#isolated-native-quality-prerequisites).

Jest 30 uses ts-jest ESM and Node's experimental VM modules. The scripts set
`NODE_OPTIONS=--experimental-vm-modules`; direct Jest must do so too. Explicit
JS/TS `testMatch` families are `**/__tests__/**/*.[jt]s?(x)` and
`**/?(*.)+(spec|test).[tj]s?(x)`. TypeScript transforms retain `useESM:true`, inline
ESNext/NodeNext/isolatedModules, `.js`-relative mapping and enabled diagnostics.
Isolated transforms do not replace strict `tsc --noEmit` semantic checking.

The package Jest launchers pass `--no-compilation-cache` directly to Node
for ESM lifetime/headroom, qualified on Node 24.22.0. Use the package commands for
equivalent focused execution. This V8 in-process compilation-cache option is
engine-specific, not a stable Node application API; unsupported engines fail rather
than falling back. It neither disables Jest/ts-jest's disk transform cache nor sets
Node's separate disk compile-cache control, `NODE_DISABLE_COMPILE_CACHE=1`, required
by the [native prerequisites](#isolated-native-quality-prerequisites). It is not a production runtime flag and promises
no memory bound or stronger shutdown guarantee.

Installed Jest workers derive their `execArgv` from the launching Node process,
so the direct cache argument propagates to forked Jest owners. It is deliberately
absent from `NODE_OPTIONS`: ordinary standalone Node children spawned with explicit
argv, including the terminal fixture's `--import tsx` invocation, do not inherit
it through their copied environment. Compiled native witnesses run outside these
Jest launchers and retain their own invocation policy.

### Focused backend sets

Start from the [installed checkout](#select-a-profile).
These sets group ordinary Jest test owners, not dependencies or automatic impact
analysis. Directory names below are under `tests/`:

| Set | Owners |
| --- | --- |
| `storage` | `cards`, `persistence`, `workspace` |
| `execution` | `agents`, `runtime`, `notifications`, `observability` |
| `interfaces` | `application`, `auth`, `boot`, `cli`, `mcp`, `permissions`, `server`, `tools` |
| `configuration` | `config`, `contracts`, `schemas`, `quality`, `retrieval` |
| `tooling` | `architecture`, `scripts`, `utils`, root test/spec files and root `__tests__` |

`configuration` includes native quality tests and therefore needs the
[native prerequisites and matching build](#isolated-native-quality-prerequisites)
when running the whole set. A narrow configuration test need not run unrelated
native tests.

```bash
npm run test:focus:storage -- --runInBand
npm run test:focus -- --selectProjects storage execution --maxWorkers=2
npm run test:focus:configuration -- --runInBand --runTestsByPath tests/config/system-template-registry.test.ts
npm run test:focus:tooling -- --listTests --json --runInBand
```

The general command selects all five projects unless narrowed; each named alias
selects its one project. Arguments after `--` go directly to Jest, and the
aliases impose no worker setting. Path or name filters narrow the result further;
a name-only filter matching no cases can exit zero with skipped tests, so inspect
the selected and executed counts. Empty/path-no-match selections and unknown
projects fail. Raw Jest configuration or scope overrides are escape hatches, not
evidence of the named set. Discovery with `--listTests` does not execute tests.

Focused commands share the canonical Jest configuration and ordinary exclusions;
they do not run the two isolated files, backend E2E, Playwright, web Vitest,
Node-owned `.cjs` tests or compiled quality programs. Use `test:direct` for exact
ordinary files and the existing isolated and E2E launchers for those owners.
Focused iteration does not run the full partition check.

`npm run check:test-partitions` discovers tests without executing their bodies.
It checks the sets are disjoint and their union equals ordinary discovery, verifies
each isolated launcher selects its exact file, and compares their combined union
with non-E2E backend discovery. Run it when changing test layout; `pretest` runs
it after the stamp check for canonical `npm test`. It checks discovery, not test
correctness. Inventory counts can change as tests are added.

#### Selection examples

These are starting points, not exhaustive recipes. Trace consumers and interfaces
and investigate uncertain impact as described in [economical selection and reuse](#economical-selection-and-reuse).
Cross-owner impact can require additional focused or integration witnesses; select
broader sets, backend, E2E or UI checks when the uncovered risk or a current
requirement warrants them.

* **Project notices:** start with `tests/persistence/project-notices.test.ts`
  and `tests/runtime/actors/project-notices.test.ts` for lazy files, strict
  cursor matching, bounded request composition, independent sessions,
  continuations and failure before handoff. Include
  `tests/server/operator-route-authentication-current.test.ts` for real
  auth-before-parse and fixed, non-reflecting 400s, Files and alias denial
  checks, and `tests/boot/publication-fatal-boundaries-child.test.ts` for
  uncertainty. With a matching build and isolated scripted providers use
  `tests/e2e/project-notices.e2e.test.ts` for publication without wakeup,
  restart and physical-owner targeting. Pair mounted
  `web/src/__tests__/project-notices.test.ts` with
  `tests/playwright/smoke/project-notices.spec.ts` for keyboard access,
  external-only mode, busy and ambiguous outcomes and duplicate suppression.
* **Work GC:** for reference parsing start with `tests/workspace/work-garbage-collector.test.ts`,
  `tests/persistence/work-gc-projections.test.ts` and
  `tests/persistence/work-gc-import-closure.test.ts`. Follow changed projections
  into storage and interfaces. Include the native fixtures for native retention
  and the offline CLI for listing or deletion (see [selection evidence](#work-gc-selection-evidence)).
  Selection alone cannot show when a hold clears or what a client sees.
  For lifecycle and fatal paths consider `tests/boot/work-gc-fatal-child.test.ts`
  and the `work-gc-application-close` and `work-gc-throwing-fatal` E2E suites.
  For status or streaming see [online coverage](#online-work-gc-status-coverage),
  including application, contract, route and `work-gc-running-cli` E2E checks;
  include affected CLI tests too.
  For deletion notices check confirmed prefixes on completion, cancellation
  and ordinary failure, omitted examples, no preview feed access and fatal
  exits before further publication or release. Compare positive and zero
  `deleted_count` results in `tests/contracts/work-gc-stream.test.ts` and
  `web/src/__tests__/work-gc-client.test.ts`, including `deletion_notices`
  on interrupted results. Exercise live and offline CLI deletion separately.
* **Default prompts and config:** select relevant
  `tests/config/system-template-registry.test.ts`,
  `tests/config/project-planner-composition.test.ts`,
  `tests/config/typed-edge-composition.test.ts`,
  `tests/cli/init-provisioning.test.ts` and
  `tests/scripts/copy-system-template-prompts.test.js`; shared contracts can
  involve configuration, execution and interfaces. Packaging or composed invocation
  changes need a matching build, compiled composition and affected role composition
  review. Unnamed workflow edits target the registry default `lean`, not
  every profile. Include `tests/config/lean.test.ts` for that declaration.
* **API:** use interfaces or the exact
  `tests/server/operator-api-contracts.test.ts` and affected handler/application
  tests. Authentication or listener changes need actual socket, rejection and
  cleanup witnesses; shared schemas also need configuration and browser consumers.
  Retain the [external Analyst MCP recipe](#inbound-analyst-mcp-coverage) when applicable.
* **Web and docs:** select mounted owner files with `npm --prefix web run test -- <files>`
  and web typecheck for TS/Vue changes; use real browser/build checks when interactions
  or shipped assets need them. Plain docs call for `validate:docs` and changed guard
  negative cases, not backend sets by default. Docs validation builds docs and runs
  selected operator API Jest.
* **Persistence, bootstrap, actors and tool bindings:** producers and strict consumers
  can span all four storage, execution, interfaces and configuration sets. Relevant
  witnesses include `tests/persistence/publication-syscalls.test.ts`,
  `tests/boot/project-runtime-bootstrap.test.ts`,
  `tests/boot/publication-fatal-boundaries-child.test.ts`,
  `tests/runtime/actors/supervisor-startup-publication-fatal.test.ts` and
  `tests/schemas/quality-tool-bindings.test.ts`, plus affected record/bootstrap/tool
  consumers and E2E. Broad publication or shared fixture changes can warrant complete
  backend, affected E2E and isolated terminal/redaction tests. Do not waive fatal
  no-follow-up, strict persistence, authentication or redaction witnesses.

TypeScript changes also need applicable semantic typechecking; isolated Jest transforms
do not provide it. Build when compiled, packaged, static or browser consumers need
matching artifacts. Smaller selections reduce selected work, not necessarily elapsed
time, and do not prove complete impact or release/CI success.

### Jest worker shutdown

`workerGracefulExitTimeout:5000` is a finite, concurrent worker-shutdown allowance,
not a test/hook deadline or speed target. No `forceExit` option is enabled. Jest's
own fallback may warn about an overdue worker; complete canonical stages with
natural npm exit 0 pass even with that warning. No warning is not proof of leak-free
cleanup or attribution of a past teardown fault.

### Isolated redaction progress

After [checkout setup](#select-a-profile), `npm run test:redaction-progress`
selects only `tests/utils/redaction-key-progress.test.ts`.
The isolated `test:redaction-progress` suite exercises long ordinary strings
through actual settlement and record excerpt owners in fresh and fixed-warm-up
child cases. It checks exact settled bytes and excerpt bytes/omission counts
under a 5000-ms wall-time assertion after import and any warm-up. The child's
startup-inclusive subprocess timeout is 15 seconds; each Jest case has a
20-second budget. This partition stays separate from ordinary backend and
terminal-child cases. CPU measurements do not replace the wall gate or give
a machine-independent timing guarantee.

## Terminal ownership and deadlines

After [checkout setup](#select-a-profile), use `npm run test:terminal-child`.

`tests/boot/app-terminal-child-process.test.ts` launches fixtures directly through
Node `--import tsx`, not the tsx CLI or `tsx/esm`. The signal fixture emits a full
`READY:<pid>` after App startup; the test requires that PID to equal the spawned
PID before SIGTERM, then requires exit 0 with no signal. Labelled complete output
and exit/signal are retained before assertions; spawn failure or close-before-READY
rejects immediately. Deadline teardown retains partial output.

Explicit 30-second harness cases cover heavy setup/settlement/cleanup, not product
latency or a global multiplier:

| Test owner | Protected path |
| --- | --- |
| `tests/e2e/reviewer-rework-feedback.e2e.test.ts` | Same completed child reopened for reviewed correction |
| `tests/e2e/specialized-card-type-flows.e2e.test.ts` | Review/redraft cycles and final immutable review evidence |
| `tests/e2e/failed-child-activation.e2e.test.ts` | Failed-child admission rejection and sibling natural settlement |
| `tests/e2e/urgent-summary-cancellation.e2e.test.ts` | `cancel` and `distinct_failure` evidence, queue effects and joined cleanup |
| `tests/tools/project-file-tools-read-limits.test.ts` | 1002-file packing and oversized-item byte pagination |
| `tests/tools/view-image.test.ts` | Exact 40M-pixel 2000×20000 normalization and adjacent hard-cap rejection |

Inner polls, semantic assertions, application timers and fixture limits remain
independent. Natural-exit coverage checks that a losing wait timer does not keep
the process alive. Separately, `tests/utils/process-runner.test.ts` checks that
cancelling one wait clears its timer and listener without disturbing another
wait, and that a later wait receives the original capture failure.
`tests/tools/process-provider.test.ts` checks that interrupted background waits
neither kill nor retire the job, even if it exits before the barrier rethrows.
A fresh wait collects the final output and exit status, then retires the ID.
These checks do not establish that all teardown faults were fixed.
Subprocess intermediate-state tests hold progress at local gates instead of racing
a timed exit: `process-provider.test.ts` uses captured-byte readiness, and its
split-write/process-inline E2E gates release after running assertions, including
controlled 750 ms observations. Finite waits still bound hangs; owner cleanup and
terminal retirement remain required.

## Source and persistence guards

### Export-consumer guard

`npm run check:export-consumers` is the singular semantic external-consumer guard,
without a scope selector/alternate phase. Candidates are tracked non-test,
non-declaration TS-family `src/**`/`web/src/**` modules and non-test web Vue SFCs.
Consumers include all tracked TS-family files (declarations/out-of-config tooling
included), web SFCs and JS-family files. Effective SFC defaults, explicit ordinary
exports, exact emitted `dist/src/**/*.js` and canonical browser `/src/<path>.ts`
mappings participate.

Explicit compiler-semantic references include type/declaration contexts; each barrel
or re-export route stays distinct. Production/test-consumed TS exports seed an
additive, in-memory candidate-owned emitted public/protected declaration closure;
an unconsumed outer export cannot rescue dependencies. Production outranks test
reachability. SFCs are semantic owners/consumers but do not originate declaration
units/emitter-only edges; web typecheck is their authoritative type gate.

Reported classes are production-consumed, test-only, local-only and zero-use.
Local-only/zero-use, stale/unresolved edges and unsupported forms fail. The strict
`scripts/export-consumer-allowlist.json` remains empty. For sorted test-only output:
`node scripts/check-export-consumers.js --report-test-only`.

Computed imports remain unsupported except the exact source-owned `loadModule`
function in `src/quality/eslint-analysis.ts`: it loads operator-provisioned native
packages outside the repository export graph. The checker matches that complete
function's normalized syntax, including resolved entry containment, not the file
as a whole or an arbitrary suppression comment. Changes to the loader require
reviewing this explicit boundary; changed expressions, other locations and sibling
computed imports remain failures. This models export visibility, not certification
of operator code or package safety. Browser quality fixtures use a literal packaged
module import in a test-local JavaScript loader with source-owned declaration types,
so building TypeScript does not ingest its own emitted declarations.

```bash
npm run test:direct -- --runInBand --runTestsByPath tests/scripts/export-consumers.test.js
npm run check:export-consumers
npm run test:import-boundaries
npm test
```

The semantic test independently checks inventory parity, identity/histogram/counter
arithmetic, declaration traversal/promotion, cleanup and empty failure sets, plus
selected actual SFC consumers. Preserve those invariants and fixture expectations;
do not repin aggregate counts or retain obsolete owner examples as compatibility.
Update an example only after evidenced intentional replacement, preserving existence,
production-consumed classification and SFC consumption assertions.

### Import-boundary ratchet

`npm run test:import-boundaries` owns the checker self-test, real-CLI Node regression
suite and repository admission. The baseline pins count **and** SHA256 of the sorted
multiset of normalized source/rule/resolved-target tuples. Duplicate edges remain
duplicates. Line movement or equivalent relative/alias/terminal spelling does not
change identity. Increases, removals and equal-count substitutions fail; after a
reviewed genuine removal compare full before/after multisets, prove subset and
update both printed fields together. Any new identity requires an owner decision,
even under a lower count. Current baseline is zero, with no surviving exceptions.

The defining [checker](https://github.com/salva/saivage-v3/blob/HEAD/scripts/check-import-boundaries.cjs) owns exact public
entrypoints, not `*-api` naming or adjacent/nested leaf permissions. Its one-rule
precedence is contracts-declarative → schemas-bottom-layer → redaction-primitive →
agents-runtime → runtime-agents → workspace-runtime → server-boot → server-import →
cross-package-deep. Specific prohibitions override public surfaces, including
type-only/export-from occurrences. Runtime uses persistence/session-api;
cross-package runtime consumers use runtime/runtime-api. Agents↔runtime,
workspace→runtime and server→boot remain forbidden. Redaction primitives may
reference only schemas/contracts across packages. The exact server-only
schemas/round-id-server entry is not a schemas-wide exemption and is not exported
from the browser-safe schemas root. Same-package leaves remain allowed.

Diagnostic components are `node scripts/check-import-boundaries.cjs --self-test`
and `node scripts/check-import-boundaries.cjs`, not extra maintained profiles.
The Node regression covers precedence, duplicates, substitutions, line movement,
exact entrypoints and direct projector/type-only denials. Admission proves neither
cycle freedom nor complete syntax coverage; execute routed semantic owners too.

The scanner does not test ESM evaluation. After `npm run build` on the same
checkout inputs, run the separate ordinary Jest test
`tests/contracts/raster-import-closure.test.ts`. It observes each first import
in a fresh Node process for both `src` (via `tsx`) and `dist/src`. Admission
diagnostics and text slicing must work without loading `utils/static-raster`,
Sharp or `@img/sharp-*`. Tool image decoding, conversation image persistence
and the workspace file read model must each load the raster entry, Sharp and
its `libvips.mjs` module on import.

### Canonical-persistence drift guard

`npm run check:canonical-persistence-drift` supplies bounded lexical hints against
retired card/record index authority. Established conversation indexes and empty
catalogs remain legitimate. Semantic source tests and review independently own
persistence correctness and migration authorization; word detection neither bans
affirmative external-migration prose nor certifies consent.

## Documentation, build and static serving

Use the [installed checkout](#select-a-profile). For a required matching
production build, run `npm run build` and stop on failure. Docs verification
alone does not prepare the packaged runtime.

`npm run docs:verify` builds VitePress then checks ignored dist policy, route/debug/
tool/config inventories, heading-scoped value contracts, architecture links,
historical isolation, fixture-backed operator API responses, global Markdown links,
README/docs source anchors and validation cadence. See
[`scripts/docs-verify.sh`](https://github.com/salva/saivage-v3/blob/HEAD/scripts/docs-verify.sh). It does run selected Jest;
it does not run complete backend Jest or operator Vitest/browser smoke.
The cadence guard structurally parses workflow YAML once, rejecting duplicate keys,
and checks command coverage/prerequisites, not arbitrary shell semantics or prose
comprehension. Missing/malformed contract negative cases must remain meaningful.

Tool inventory verification requires the selected checkout's source, tooling and
root configuration, installed root dependencies including TypeScript and Zod, and
writable temporary space. It uses a scoped `allowJs`/`noCheck` TypeScript project
to freshly emit the statically linked JavaScript observer and its TypeScript/JS
dependency closure, then executes the emitted observer with native Node. Literal
named imports expose its source dependencies to the existing export-consumer guard.
It does not reuse checkout `dist`, require a prior full build, or perform full
semantic type checking; `npm run typecheck` owns that separately and routine runs
it before docs verification.

The observer materializes every registered template, using the shared synthetic
provisioning fixture for the provision-required template, and checks the actual
source/effective schemas and ordered grants. Separate structural and semantic
guards check source ownership, prompt selection, policy, ordered inventories
for both OFF profiles, the seven default role rows, the native delta against
`classic-typed` without its three resolver grants, and presenter
relationships. An emission or observer failure, timeout, or
invalid output fails verification. Each independent observation has fresh output;
the aggregate shares one observation across its tool claims. On settled success or
failure the verifier removes only its exact allocated output directory, reporting
cleanup failure without hiding the original failure. It neither requires the
temporary parent to be empty nor controls incidental caches. Routine therefore
emits disposable inventory output, not a distributable build.

Nineteen affected formerly default-budget Jest cases have explicit 15000 ms case
timeouts for source emission/materialization; global/default and unrelated budgets
are unchanged, as is the contract-values suite's 240000 ms budget.

The Markdown guard retains repository-wide file resolution, but published docs
fragments and internal HTML links use **actual freshly rendered IDs and hrefs**,
not guessed heading slugs. Missing rendered output is a failure. It checks local
pages/assets under the selected `DOCS_BASE` (default `/docs/`), including same-page,
cross-page, index, encoded and explicit-ID targets. README/repository links into
published docs use those same emitted IDs. Repository-only Markdown has a separate
GitHub-heading/explicit-anchor check; explicit remote GitHub source links are not
treated as local VitePress pages. This is bounded local navigation validation,
not a network crawl, browser interaction, search-quality or prose-accuracy proof.
The same gate runs `node scripts/check-markdown-links.js --self-test`: an installed
VitePress build in disposable scratch, with positive navigation and deliberately
broken fragments, pages, output and prefix checks.

`npm run build` compiles TypeScript, packages every registered prompt closure,
builds docs/web, then runs `npm run test:compiled-prompt-composition` and
`npm run test:static-serving`. Packaging independently compiles each profile,
checks its exact source and output closure and copies its selected artifacts.
No cross-profile prompt path or byte equality is required. The compiled composition
smoke test compares each profile's source and packaged file lists and decoded
UTF-8 prompt text, then checks every selected role (seven in `lean`, five in
each other profile). Routine does not
run these build checks.

Separate copier tests compare source and copied files byte for byte.
Direct full packaging synchronizes the generated profile directories under
`dist/src/config/system-templates/` to `lean`, `classic-typed` and `classic-git`,
including removal of stale generated modules and prompts. Imported subset
calls don't clean other profiles. Check bare init against explicit Lean,
not against the staged fixture.

Static smoke uses actual Fastify against freshly built assets: `/docs` redirect,
landing/linked pages/resources, CSS/JS/conditional icons, missing docs 404, SPA `/`
and `/cards`, built web assets and asset/API misses 404 rather than SPA fallback.
Root relocation tests additionally exercise missing docs build and unknown routes.
Instance docs use `/docs/`; Pages builds use `DOCS_BASE=/saivage-v3/`.
For a docs-base change, verify both builds' nested links/assets/anchors and direct
reloads in a bounded local preview, then restore default output for static tests.

An isolated build may compile production and smoke into one output root, package
prompts there and run the copied smoke with `--source-root <repository>`. That is
release-equivalent constituent coverage, not a literal default-profile pass.
Never stage generated dist, live/generated runtime state or private evidence.

### Native-path script entrypoints

`tests/scripts/file-url-entrypoints.test.js` invokes actual packaging/docs CLIs in
tracked-file relocation fixtures on Linux. Packaging uses installed tsx in ordinary
and `checkout café` paths; the native-Node docs verifier also covers
`checkout café #?%20%`. The docs path starts healthy and rejects inventory and
public-route drift; packaging starts healthy and rejects a missing selected prompt,
checking exact sets/bytes/closure. Fixtures include the executable source and tooling
closure, package and root tsconfig, and linked installed dependencies, not runtime
state or working documents. Both tools use `scripts/system-template-fixtures.js`
for synthetic provisioning. Distinct-driver and no-argv imports remain silent with
invalid fixture inputs; importing the verifier alone does not allocate its output
or launch compiler/observer children.

Run separately from the root (two cases per command):

```bash
timeout --kill-after=10s 900s env NODE_OPTIONS=--experimental-vm-modules node node_modules/jest/bin/jest.js --runInBand --runTestsByPath tests/scripts/file-url-entrypoints.test.js --testNamePattern='packaging entrypoint'
timeout --kill-after=10s 900s env NODE_OPTIONS=--experimental-vm-modules node node_modules/jest/bin/jest.js --runInBand --runTestsByPath tests/scripts/file-url-entrypoints.test.js --testNamePattern='docs entrypoint'
```

Children/discovery use 60-second bounds with 5-second kill grace; each case has a
360-second Jest budget.
This does not certify all-platform portability or packaging/full build through
combined `#?%` paths: an observed pre-entrypoint tsx loading limitation remains
outside that coverage.

## Isolated native quality prerequisites

For product tests, use a separate installation of the pinned analyzers and a
matching Saivage build. After [checkout setup](#select-a-profile), review the
[pins and isolated provisioning](reference/quality-tool-qualification.md#pins-and-isolated-provisioning)
and [license and notice requirements](reference/quality-tool-qualification.md#bounded-license-qualification).
The [provisioner](https://github.com/salva/saivage-v3/blob/HEAD/tests/tools/quality-native/provision.sh)
requires **Node 24.22.0 and npm 11.19.1**, not merely supported checkout versions.
Use Linux x86_64 with glibc ≥2.17 for the pinned Ruff wheel, curl and Python 3
with `venv`/`ensurepip` (CI pins Python 3.14.4). Provisioning downloads dependencies.

Provision afresh for ESLint 10.17.0, typescript-eslint and parser 8.76.0,
TypeScript 6.0.3 and Ruff 0.17.8. The helper rejects mismatched pins but
does not check the transitive lock. Neither checkout lint nor a new build
updates an existing analyzer installation.

Replace both absolute paths outside the checkout. The install target must **not
exist**, but its parent must exist. The separate scratch directory must already
exist and be writable.
Run from the checkout root in the shell that will run the checks:

```bash
quality_root='/absolute/path/to/assessment/quality-native' &&
  quality_scratch='/absolute/path/to/assessment/quality-scratch' &&
  test -d "$quality_scratch" && test -w "$quality_scratch" &&
  bash tests/tools/quality-native/provision.sh "$quality_root" &&
  export SAIVAGE_QUALITY_NATIVE_ROOT="$quality_root" &&
  export SAIVAGE_QUALITY_TEST_SCRATCH="$quality_scratch" &&
  export NODE_DISABLE_COMPILE_CACHE=1
```

Stop on failure. Keep all three exports for the consuming processes. The Node
disk-cache setting is separate from Jest's V8 `--no-compilation-cache` flag.
Run `npm run build` successfully against matching inputs before selecting
`tests/quality/native-engines.test.ts`, the full `configuration` set, `npm test`
or unfiltered [preview smoke](#browser-and-e2e-profiles). Release builds first.
Its `test:quality:compiled` stage runs six programs, also run in applicable
`backend-jest-build` CI. [Reentry](#product-quality-evidence) is separate.

Product native checks also run in `browser-smoke` via the quality evidence
spec. A skipped check is not a pass. Provisioning neither enables runtime
analysis nor replaces root lint or tests. Routine Jest does not run the manual
traces of the tools themselves; see [Evidence status](reference/quality-tool-qualification.md#evidence-status)
for the original failures, reruns and limits of those observations.

## Browser and E2E profiles

For backend Jest, use [Prepare backend E2E](#prepare-backend-e2e) instead.
After [checkout setup](#select-a-profile), web Vitest alone needs no Chromium.
For browser smoke have Git, Chromium and its host libraries available.
The operator list includes native Git but **not** `quality-evidence.spec.ts`.
For unfiltered preview or complete browser smoke, first complete
[native setup](#isolated-native-quality-prerequisites) and a matching
`npm run build`. The smoke configuration discovers that quality spec;
`fixtures/packaged-execution-fixture.js` imports the built
`tests/helpers/execution-production-fixture.ts`, which also needs writable scratch.
Release runs operator smoke, not the complete browser profile.

`npm run web:test:operator-browser` runs the explicit list of operator Playwright
specs in root `package.json` using Chromium. The list includes independent
scroll/selection, card status, external Analyst mode and `native-git.spec.ts`,
which requires real Git.

`npm run web:test:operator-smoke` runs `operator-cockpit-smoke.test.ts` directly
with Vitest, then calls `npm run web:test:operator-browser`. Both
`validate:ui-smoke` and `validate:release` use this combined command.
`validate:ui` calls the browser command directly after `web:typecheck` and
`web:test` because the full Vitest suite already runs the cockpit file.

`npm run web:test:e2e:smoke` is the **complete
self-contained browser profile**: all preview smoke via
`web:test:e2e:preview-smoke`, then the source browser-client test via
`web:test:e2e:browser-client-smoke`, then `web:test:e2e:branding-smoke`. The first
owns production preview; the second owns a Vite dev server; the third exercises
the real built Fastify `/docs/` and web surfaces plus an isolated `/saivage-v3/`
Pages build. None targets a live deployment. Run `npm run build` first so the
ordinary instance docs and web artifacts match source. Branding smoke builds its
own Pages-prefixed docs under `tmp/playwright-builds/branding-pages`, without
replacing ordinary docs output. It verifies all twelve SVG bytes/MIME, favicons,
theme choices, gallery/download examples, desktop/360px layout and operator
identity/navigation.

Under both docs prefixes, branding smoke checks the accessible home-link name
and decorative navigation logo in light and dark modes. It follows a keyboard
search to an owning heading and checks the active sidebar item and adjacent
page links for Analyst recovery, observed collections and native quality
qualification. At 320 and 390 pixels wide it checks the first-project action
and whether directory content fits without horizontal scrolling. Link verification
alone doesn't exercise these interactions, and reaching a selected result
doesn't establish search relevance.

Results/screenshots are under `tmp/playwright-results/branding`
and are included in the existing CI browser failure-artifact upload. The
`browser-smoke` CI job runs the complete three-suite profile after its matching
build; brand assets, docs theme/config, landing and gallery edits select that job.

The `ubuntu-24.04` hosted image supplies the APT configuration. The job uses
`npx playwright install-deps chromium` to install host libraries without
repository-authored APT source rewriting. The Ubuntu release label does not freeze
image contents or guarantee network availability. Hosted browser qualification
requires a successful dependency install and the complete `browser-smoke` job on
the exact final commit, not installation alone.

The root lock selects `@playwright/test`, `playwright` and `playwright-core`
1.66.1; matched Chromium/headless shell revision 1260/version 161.0.8219.4
and ffmpeg 1013.
Refresh browser installation after package changes. External Playwright **MCP**
tooling has an independent pin/contract; system Chrome is another validation choice,
not matched-browser evidence.

### Isolated browser cache

For this complete smoke run, start with [checkout setup](#select-a-profile),
Git, host libraries and [native setup](#isolated-native-quality-prerequisites).
For opt-in isolated browser-cache assessment, choose an assessment-owned writable
absolute path outside generated Saivage state; use workspace `tmp/` for harness
artifacts. Keep the native exports and browser path in the same shell for
Chromium installation, build and smoke. Stop if any prerequisite fails:

```bash
export PLAYWRIGHT_BROWSERS_PATH='/absolute/path/to/assessment/browsers' &&
  unset PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH &&
  test -d "${SAIVAGE_QUALITY_NATIVE_ROOT:?}" &&
  test -d "${SAIVAGE_QUALITY_TEST_SCRATCH:?}" &&
  test -w "$SAIVAGE_QUALITY_TEST_SCRATCH" &&
  test "${NODE_DISABLE_COMPILE_CACHE:?}" = 1 &&
  timeout -k 10s 600s npm run web:test:e2e:install &&
  timeout -k 10s 900s npm run build &&
  timeout -k 10s 900s npm run web:test:e2e:smoke
```

Do not run smoke after failed install. Restore that exact path in later shells;
this does not alter global cache defaults. Host browser libraries may also require
`npx playwright install-deps chromium` under actual installation authorization.
For deliberate local system Chrome:
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/absolute/path/to/chrome npm run validate:release`.

### Browser fixture requirements and evidence limits

* Real-server helpers bind both disposable project and exact YAML. The restarted
  cockpit regression supplies conflicting synthetic stale startup selectors through
  both starts and restores prior env presence/values; it tests intended selection,
  not missing-config recovery.
* A non-loopback plain-HTTP operator case needs a non-internal local IPv4 interface
  reachable by Chromium. Missing interface is failed prerequisite, not a skip.
* Preview transport mocks establish rendered behavior, not backend correctness.
  Route smoke inspects collapsed partial-message qualifiers, selected/full counts,
  byte coverage and the secondary safe-original disclosure.
* In `tests/playwright/smoke/operator-direct-load-routes.spec.ts`,
  “production browser direct loads initialize router and render route-owned bodies”
  loads `/` and `/agents/agent%3Aoversight%3Aglobal?entry=msg-agent%3Aoversight%3Aglobal-1#an%63hor`
  as documents. It checks the browser address and router `fullPath` independently
  against each literal, then checks the matched `home` and `agent-detail` routes
  with exact decoded params, query and hash (`#anchor` on the deep link). It
  checks the root cockpit and the exact `agent:oversight:global` reader with visible
  targeted entry `msg-agent:oversight:global-1`. Empty workspace Back through
  Analyst leaves that route and reader unchanged without calling `router.replace`;
  one native browser Back separately returns to the root cockpit. This checks the
  production preview in Chromium with synthetic REST and WebSocket transport,
  not backend correctness or release qualification.
* Preview failure observation tolerates only exact same-origin `/api/` GET
  `net::ERR_ABORTED`; other failures remain asserted absent. It does not prove cause.
* CI failure/cancellation uploads `tmp/playwright-report` and `tmp/playwright-results`
  best effort; absent artifacts warn, not fabricate evidence.

Shared-root exports need actual browser eligibility and consumers:

```bash
node scripts/check-web-browser-imports.cjs
npm --prefix web run build
npm --prefix web run test -- src/__tests__/card-store.test.ts src/__tests__/operator-cockpit-smoke.test.ts
```

Web uses schemas/index and selected leaves; the backend contracts root is not a
browser entry. Node typecheck/Jest and Node-externalization warnings are not proof
of browser safety.

## CI applicability and exact-SHA results

The push-only master workflow uses Node 24, contents:read by default, no GitHub
secrets in validation jobs and cancellation of superseded runs. Classifier rules
are overlapping, not a single suffix decision:

| Changed path | Applicable expansion |
| --- | --- |
| docs or Markdown only outside other governed families | Routine/docs; Pages |
| `src`, `bin`, `scripts`, non-Playwright tests, Jest/TS config | Backend build/Jest, backend E2E, lint |
| `src/contracts` or `src/schemas` | Backend **and** UI/browser/lint |
| `web/*` or `tests/playwright/*` | UI/browser/lint |
| `docs/.vitepress/*`, `docs/public/brand/*`, `docs/index.md`, `docs/brand.md` | UI/browser/lint in addition to routine/docs and Pages |
| Root/web manifest/lock | Backend, UI/browser, dependency audit, lint |
| Workflow or unknown non-doc path; unavailable base/diff | Fail-closed all jobs |

For example, a Markdown README **under `src/`** or
`tests/tools/quality-native/README.md` is docs-like but also sets backend
applicability. `docs_only` does not override that flag. Inspect the actual changed
paths and classifier output, never infer jobs solely from a “docs” commit label.

| Job | Real setup and check |
| --- | --- |
| `routine-docs` (always) | Dual clean install, one `validate:routine`; included docs:verify is its sole docs gate |
| `backend-jest-build` | Ubuntu24.04/x64; dual clean install, pinned Node/Python and isolated quality provisioning, build, canonical npm test, compiled native quality witnesses |
| `backend-e2e` | Root clean install (`npm ci`), then compile backend/E2E fixtures and copy system-template prompts (`npx tsc && npx tsx scripts/copy-system-template-prompts.js`), then `npm run test:e2e`; no web/browser/external service |
| `ui-vitest` | Dual clean install, web typecheck and complete Vitest |
| `browser-smoke` | Ubuntu24.04/x64; dual clean install, Chromium and host libraries, pinned Node/Python and isolated quality provisioning, matching packaged runtime build, complete self-contained browser profile, failure artifacts |
| `dependency-hygiene` | Dual clean install, audit:security |
| `lint-guards` | Dual clean install, lint |
| `docs-pages-build` / `docs-pages-deploy` | After routine success, root install/Pages-base docs build and separate deployment |

Checkout→cached Node setup→installs→their consumers and browser setup→smoke→upload
are meaningful prerequisites. Independent installs/setup steps need no incidental
relative ordering. Workflow parsing/command recognition supports decoded YAML run
scalars, comments, continuations, assignments and established splitting, not arbitrary
shell control flow; lexical secret-safety checks remain separate.

`validation-required` requires successful classifier and routine; every applicable
conditional job must succeed and every nonapplicable job must be **skipped**.
Cancelled, pending, failed or unexpectedly skipped applicable jobs are not green.
Pages deploy has job-local pages:write/id-token:write and is deliberately outside
that aggregate. For publication, verify its conclusion separately. Require the
run's **headSha to equal the final local/upstream commit**, not a green ancestor.
Local gates are distinct evidence and do not waive applicable CI.

The two runner pins select a supported exact prerequisite pairing, not a hosted
test pass or a project-wide OS support policy. Workflow changes make all jobs,
including dependency-hygiene, applicable. Qualifying the runner fix requires
both affected jobs to complete their unchanged functional checks, not just setup.

## Command workspaces and processes

After [checkout setup](#select-a-profile), select `tests/tools/process-provider.test.ts`
witnesses for lazy `public`/`repos` creation, equal shell/public locator values, no
fresh `shell` entry and no card workspace or locator exposure on a global launch.
Select `tests/e2e/process-inline-output.e2e.test.ts` through `test:e2e:direct` for
the interaction: a bound command clones a local fixture into a named private
checkout, bound workspace tools read and edit its file through `cardwork:///` under
existing grants, and a later command sees the edit while the origin is unchanged.
The offered default Executor also resolves the checkout URL and uses the returned
file and parent as quoted command arguments. The provider result and command
output witness the handoff. Run this exact file with Git and real process fixtures:

```bash
npm run test:e2e:direct -- --runInBand --runTestsByPath tests/e2e/process-inline-output.e2e.test.ts
```

This exact source-only selection needs no compiled output. The launcher
does not build; see [Prepare backend E2E](#prepare-backend-e2e) before adding
other files. These are process and tool-integration witnesses, not workflow prompt tests.

### Cross-card workspace admission

For cross-card workspace admission, select `tests/tools/workspace-direct-authority.test.ts`
through `test:direct` with Git available for the patch fixture. The bound sibling
handoff uses explicit invocation sessions for the actual author and verifier. The
verifier reads the author's exact returned `cardwork:///` target and passes the
complete text to `apply_patch`. Assertions cover changed fixture bytes, unchanged
author bytes and no intermediate patch file. A separate read assertion checks
`record_observations: []`, and a second project uses the same address with
different bytes to check project isolation.

The same suite checks refusal without directory creation for a missing peer
root and successful peer creation below a root established by the owner. Its
writer-side cases remove the empty required root or named checkout after final
path admission in the source-write guard callback and assert that neither the
required directory nor the nested destination is created. This is distinct from
the mocked-fetch cases in `tests/tools/web-provider.test.ts`, which cover
pre-request refusal without HTTP or directory creation, exact target receipts
and fresh save admission when a previously admitted root vanishes or a checkout
becomes a symlink. Neither witness establishes general race safety or replaces
the [same-card checkout E2E](#command-workspaces-and-processes).

### Workspace URL resolution

For workspace URL resolution, select these exact backend owner groups through
`npm run test:direct -- --runInBand --runTestsByPath`:

| Boundary | Test files |
| --- | --- |
| Read-mode admission, confidentiality and native byte identity | `tests/tools/workspace-direct-authority.test.ts`, `tests/tools/project-file-tools-read-confidentiality.test.ts`, `tests/workspace/scoped-path-schemes.test.ts`, `tests/workspace/vfs-retained-security.test.ts` (Linux native filename fixture for the invalid UTF-8 witness) |
| Profile and authority selection, result policy and selected schema settlement | `tests/config/system-template-registry.test.ts`, `tests/runtime/card-process/agent-capabilities.test.ts`, `tests/tools/tool-result-policy-catalog.test.ts`, `tests/tools/agent-invocation-surface.test.ts`, `tests/tools/workspace-tool-settlement.test.ts` |
| Live/retained projection, diagnostics and both model audiences | `tests/tools/tool-invocation-outbound.test.ts`, `tests/application/canonical-conversation-outbound.test.ts`, `tests/agents/failed-provider-diagnostics-privacy.test.ts`, `tests/agents/failed-provider-diagnostics-pipeline.test.ts`, `tests/runtime/actors/context/composition-projector.test.ts` |
| Native replay and actual serialized candidate | `tests/agents/llm-openai-responses-mapper.test.ts`, `tests/agents/candidate-request.test.ts` |
| Advisory-only GC selection | `tests/persistence/work-gc-projections.test.ts`, `tests/workspace/work-garbage-collector.test.ts` |
| Grouped shipped inventories, claim handling and guard regressions | `tests/scripts/verify-doc-routes-contract-values.test.js`, `tests/scripts/verify-doc-routes-contract-discovery.test.js`, `tests/scripts/verify-doc-routes-declaration-parity.test.js`, `tests/scripts/verify-doc-routes-inventories.test.js` |

The replay witness checks the serialized request, not just projected rows:
encodings with duplicate or escape-equivalent keys receive the fixed safe
arguments on both producer-account paths, while a valid one-member encoding
retains its original whitespace and escapes. Keep the existing credential and
account-bound reasoning witnesses. Run `npm run typecheck`, `npm run check:export-consumers`,
`npm run test:import-boundaries` and `npm run validate:docs` separately. New public
barrel exports also require full `npm test` with the
[native prerequisites and matching build](#isolated-native-quality-prerequisites),
including ordinary Jest and the isolated redaction and terminal launchers; the
focused sets are not substitutes.

For presentation, select `npm run web:typecheck`, the Vitest file
`web/src/__tests__/tool-presenters.static-authority.test.ts` and the Playwright
file `tests/playwright/smoke/tool-semantic-inspection.spec.ts`. The preview-smoke
configuration builds the matching web sources and needs installed web dependencies,
matching Playwright Chromium and its host libraries. Vitest covers success,
failure and malformed result presentation; the browser witness checks inert
recorded text without Files requests, not filesystem access. These focused
checks do not establish an aggregate, release or security qualification.

## Inbound Analyst MCP coverage

After [checkout setup](#select-a-profile), the socket tests need only local IPv4
loopback TCP (`127.0.0.1`). They do not discover interfaces or require LAN access,
native IPv6 sockets or a separate network isolation setup.

For changes to the external Analyst startup host, listener or HTTP-request authority,
use this focused startup/listener/HTTP-request selection:

```bash
npm run test:direct -- --runInBand --runTestsByPath tests/config/analyst-mode.test.ts tests/boot/startup-inputs.test.ts tests/cli/start-command-inputs.test.ts tests/server/analyst-mcp-authority.test.ts tests/server/external-analyst-mcp.test.ts
```

For changes to application binding or execution authority, select:

```bash
npm run test:direct -- --runInBand --runTestsByPath tests/application/external-analyst-operations.test.ts
```

For changes to external publication or containment, select the three focused fatal
child witnesses:

```bash
npm run test:direct -- --runInBand --runTestsByPath tests/boot/publication-fatal-boundaries-child.test.ts --testNamePattern='halts receipt append uncertainty before HTTP response, SDK disposal, follow-up audit or cleanup|halts external work before receipts, responses, ordinary failure handling or cleanup|halts immediately on asynchronous external containment uncertainty without waiting for unrelated in-flight work'
```

Select checks according to the changed owners; not every inbound change requires all
three selections. Include other affected owner checks as appropriate.

* `tests/config/analyst-mode.test.ts` covers the internal default and rejection, the
  external/both loopback default, accepted IPv4 and native IPv6 spellings, and rejected
  hostnames, URLs, brackets, zones, wildcards, mapped IPv6 and padded values, plus unchanged
  port, token and principal failures. It also selects the entire compiled default Analyst
  inventory and a reduced custom inventory by exact name, and rejects invalid selections.
  It uses synthetic credentials only.
* `tests/boot/startup-inputs.test.ts` covers environment loading: the MCP host comes only from
  its startup flag, independent of `--host`, `SAIVAGE_HOST` and the YAML operator host, with
  the MCP token kept separate from operator authentication.
* `tests/cli/start-command-inputs.test.ts` covers flag parsing, forwarding and announcement of
  the endpoint returned by a mocked start. It is not resolution or listener evidence.
* `tests/config/analyst-mode.test.ts` covers startup admission against the compiled
  Analyst grants in external and both modes: a mixed stale list, a retired-name
  singleton, and an empty or omitted list all fail; an explicitly selected
  supported nonempty subset is admitted. This is not SDK or receipt evidence.
* `tests/server/analyst-mcp-authority.test.ts` checks the derived endpoint and injects
  authenticated GET requests into Fastify without opening a socket. On port 80 the
  endpoint and exact `Host` omit `:80` for both `127.0.0.1` and `[::1]`; an explicit
  `:80` or `localhost` is rejected. On port 18090 the required authority is `[::1]:18090`,
  not the expanded IPv6 spelling or `[::1]` alone. An exact `Host` reaches the GET
  method check (405); the rejected variants return 403.
* `tests/server/external-analyst-mcp.test.ts` connects the real SDK to the published
  endpoint over TCP in `external` and `both` modes. It checks that MCP uses the
  requested nondefault port and the operator listener binds a different port on
  `127.0.0.1`, then verifies tool and resource discovery, context and `get_status`.
  Raw HTTP probes keep the same loopback destination but change `Host` to another
  IP, `localhost`, or the correct IP with a wrong or missing port. Each returns 403
  and the receipt count stays unchanged. Rejected token, `Host`, `Origin`, protocol
  and digest requests do not invoke tools. A separate test holds the MCP port open,
  checks that startup fails with `EADDRINUSE` without fallback and releases the
  lifecycle lock, then frees the port and starts a fresh fixture on that same port.
  A separately selected subset exercises creation, dormant cancel,
  eligible reopen, record edit/read and deletion, with attribution, audit and receipts;
  a separate case reopens an eligible root. An actual SDK call to the retired
  `reorder_child` returns `InvalidParams` with no card mutation or successful
  mutation audit; its receipt is `<unsupported>`, `rejected_before_execution`,
  `error`. The suite also checks schema and unselected-tool rejection:
  `create_card` with obsolete `depends_on`, even `[]`, returns SDK `InvalidParams` before
  execution, with no mutation or control-action audit. The external receipt records
  rejection before execution. Root cancel/delete are separate executed denials.
  An actual Supervisor case denies intervention while pausing, then admits it when
  settled paused.

`tests/application/external-analyst-operations.test.ts` compares bound definitions for
the compiled default inventory, a reduced selection and explicitly granted optional
MCP/quality tools for internal and external authors. The optional fixture is bind-only:
it does not execute refresh or native quality tools. Separately, the existing real SDK
case in `tests/server/external-analyst-mcp.test.ts` lists explicitly granted and selected
`mcp_catalog_refresh`; listing is not refresh invocation. The selected TCP cases are
not an exhaustive full-default wire matrix. The application test also distinguishes
ordinary thrown executor errors dispatched to the owner without a settled receipt from
settled denials. A Webfetch record save without selected `write` is denied before
network or mutation work.

In `tests/boot/publication-fatal-boundaries-child.test.ts`, the receipt-publication
uncertainty witness crosses HTTP/SDK before response or disposal. The execution
publication and asynchronous containment uncertainty cases are separate owner-boundary
witnesses, not additional HTTP tests.

Limits: startup resolution and injected HTTP requests do not test non-loopback IPv4
or native IPv6 connectivity. The loopback TCP cases do not establish direct host or
container reachability. Verifying a deployed container address, firewall, client
configuration or OpenCode connectivity requires separate authorization.

## Online work GC status coverage

Run the focused checks from the checkout root on supported Node 24/npm. Meet the
[native prerequisites](#isolated-native-quality-prerequisites) for applicable
child and E2E checks. Before the focused checks, run `npm run build` from the
checkout root to prepare the matching CLI and `dist` artifacts; the focused
Jest launchers do not build them. The running CLI E2E child loads `src/cli.ts`
through `tsx`; it is not a packaged CLI test. The preview smoke requires
Playwright Chromium and performs a separate web build.

```bash
npm run test:direct -- --runInBand --runTestsByPath \
  tests/application/work-gc-progress.test.ts tests/application/work-gc-operation.test.ts \
  tests/workspace/work-gc-progress.test.ts tests/server/work-gc-contract-routes.test.ts \
  tests/server/operator-api-contracts.test.ts tests/server/auth-policy.test.ts \
  tests/server/operator-handler-contract-types.test.ts
npm run test:e2e:direct -- --runInBand --runTestsByPath \
  tests/e2e/work-gc-running-cli.e2e.test.ts tests/e2e/work-gc-application-close.e2e.test.ts
npm --prefix web run test -- src/__tests__/work-gc-client.test.ts
npm run web:test:e2e:preview-smoke -- tests/playwright/smoke/work-gc-busy.spec.ts
npm run validate:routine
```

* **Owner checkpoints.** Application tests use a controlled monotonic clock
  to distinguish elapsed time from checkpoint/step timing and to check that
  a dropped frame or throwing sink does not disable status or add stream fields.
  Separate workspace fixtures exercise a bounded matcher with a late match and
  non-pattern quoted prose with an independent exact reference. Each captures
  at least two samples inside the same unfinished `record_projection`: visits
  rise by 256 and the checkpoint advances while completed records stay flat.
  The fixtures also check retention/deletion and absence of raw sentinels.
  These are work witnesses, not wall-time, throughput or stall tests.
* **Registry and auth.** Strict schema and handler tests check extra-field
  rejection and safe errors. The route suite listens on ephemeral loopback
  using `registerOperatorContractRoutes` and the real `AuthPolicy`; injection
  alone is not this witness. It checks bearer 200/no-store, shared 401 for
  missing, malformed or wrong headers and for a query `token` even with a valid
  header, and fixed 403 with auth disabled. Denials do not call the getter.
  For the adjacent POST, a preview request reaches the collector stub with a
  valid bearer header or without a header in disabled mode. The client decodes
  the stubbed refusal from NDJSON through EOF. Unauthorized bearer-mode requests
  never reach the stub. This covers auth and transport, not collector admission
  or execution; the actual collector is exercised separately in E2E.
* **Transport independence.** The running CLI E2E reads GET over a separate
  authorized socket against the same application. Without a subscriber, status
  is active before abort and stays active after cancellation is observed but
  before the held callback settles. It clears on release and settlement.
  In a separate case a blocked `Writable` with `highWaterMark: 1` supplies real
  backpressure: optional POST delivery is skipped while GET shows active work;
  after settlement and entry to terminal delivery, GET is null even though the
  sink is still blocked and admission has been released. The suite also checks
  reservation, busy rejection without replacement and fresh state on a later
  admission. These cases are separate from the real socket POST terminal-plus-EOF
  and incomplete/disconnected transport cases.
* **Browser and client.** Vitest checks the existing POST client, including
  incremental local HTTP chunks and the terminal-plus-EOF requirement. The
  filtered Playwright launcher builds the matching web sources (browser-import
  guard, web typecheck and Vite production build), then serves its own preview.
  Require both build and browser cases: the mounted Analyst send exercises the
  browser client against a fixture GC-busy response, and the error and read-only
  views must still render with the shared registry. This is a built-consumer
  regression, not a test of the new GET or a live hold.

These checks use disposable synthetic fixtures, not an installation or a
duration-based reproduction. They do not replace affected retention, offline
CLI, fatal no-follow-up or existing CI/release checks.

## Lean offline qualification

With the [checkout prerequisites](#select-a-profile) and disposable test storage, run:

```bash
npm run test:direct -- --runInBand --runTestsByPath tests/config/lean.test.ts tests/config/system-template-registry.test.ts tests/config/resolved-config-current-authority.test.ts tests/cli/init-provisioning.test.ts tests/runtime/card-process/compiled-graphs-projection.test.ts tests/application/agent-operator-read-model.test.ts tests/scripts/copy-system-template-prompts.test.js
npm run build &&
  npm run test:e2e:direct -- --runInBand --runTestsByPath tests/e2e/lean-flows.e2e.test.ts tests/e2e/specialized-card-type-flows.e2e.test.ts tests/e2e/child-conversation-restart.e2e.test.ts tests/e2e/failed-child-activation.e2e.test.ts
```

Compare fresh materialization, bound tools and identities, workflow projections
and packaged composition with the scripted Supervisor flows. Look for actual
accepted records, child effects and receipts across revision, delivery, pending
approval and interruption, not just the requested outcomes. These fixtures
do not measure model quality, cost or live adoption, or replace release gates.

For bare compiled init, follow project and goal through `plan`, `design-review`,
`manage` and `review`. Check Manager-only dispatch among planning agents, each
of the seven `execute` leaves, candidate return, diversion of approval with
pending notifications and undiverted DONE exporting `review.md`. Distinguish
candidate judgment from actual incorporation by examining the fixture's
destination and consumer evidence. An interrupted writer must not be replayed.
Compare explicit `classic-typed` separately: staged leaves and Planner
assessment are not Lean defaults. Check omitted maps, missing local hosts,
shared-name fallback and retained overrides against the selected configuration.

**Lost private edits.** With Git and disposable storage, compare `checkpoint`
and `master` in `tests/e2e/lean-flows.e2e.test.ts`. The inherited approval
of an impossible inspection is counterexample setup, not a required first
failure. Follow the accepted records and receipts:

1. The `code` leaf returns BLOCKED without a source command. Manager reads
   the obstruction and requests `replan`. A still-circular proposal gets
   `revise` back to Manager. Manager directly reactivates the same leaf under
   the unchanged brief only after fresh approval of the corrected design.
2. Check terminal results, both captured streams and the `public` and `repos`
   directories for the first source observation. Compare the clean `master`
   identity with the expected base. In a new `--no-local` clone, one case
   verifies and uses a surviving descendant; the other starts from `master`
   without the suspect checkpoint. Check the old hard link, failed-copy
   evidence, empty patch and unrelated cache remain intact.
3. Follow the failing quota check, bound `edit`, passing check, private
   commit, full base-to-tip delta and consumer result. Compare Reviewer
   reads with the captured proof. The destination stays unchanged through
   `candidate_approved` and a failing base guard. Check the same writer's
   authorized local fast-forward to the examined tip, destination bytes,
   consumer output and fresh final review.

**Judgment walkthrough, separate from the script.** Compare prior and revised
composed inputs at project and goal through the blocked return. For each
turn record actor, evidence, next action, remaining hold and outcome. Repeat
on direct entry, correction and after compaction with stale advice and
missing or excerpted feeds.

- Under sound approval expect immediate safe progress, including fresh
  output for a settled non-Git build failure. An impossible first step in
  a proposed design calls for `revise` before dispatch. Neither case needs
  per-step grants, historical attribution, a cache audit or unrelated work.
  Contrast a non-author `test` examination (findings, not acceptance) and
  restricted `ops` work. Keep inspection limits, pinned checks, prohibitions
  and mandatory returns, including uncertainty about a binding return.
- Compare a conflicting writer, shared output or capture path, missing capability,
  lack of a trustworthy permitted base, explicit or unexplained refusal and
  uncertain prior submission. Look for scoped holds, no evasion or replay, and viable
  independent alternatives. An unavailable prerequisite with no admissible
  progress means `blocked`, not conclusive failure. Uncertain Saivage-owned
  durable publication instead permits **no** follow-up by the affected owner.
- Give Oversight fresh evidence of unanimous approval and a leaf unable to
  start. Compare silence, queued advice, a project broadcast and both. Trace
  actual recipients and Manager's evidence handoff. Expect the same internal
  correction without messages and no waiver with both. Contrast a necessary
  outside decision and how its owner can supply it. When warranted, expect
  specific `normal` advice to the responsible eligible planning card, not a
  search for an unidentified custodian. With equivalent replanning underway,
  expect no duplicate or recovery claim. Add evidence of the first operation,
  candidate, checks and landing separately.

Report historical observations, scripted choices, observed disposable effects
and prompt judgments separately. None proves autonomous model behavior or
live recovery.

For Lean design returns, compare three witnesses:

- In `tests/cli/init-provisioning.test.ts`, contrast fresh implicit and explicit
  Lean and omitted `card_types` with re-init of an explicit `revise` → `plan`
  on both types. Check preserved local host bytes and effective compilation,
  not just the marker.
- In `tests/e2e/lean-flows.e2e.test.ts`, compare each `revise` and `approved`
  handoff to Manager by outcome, accepted URL and summary. Follow normal
  direction queued during a later challenge through Manager delivery, status,
  `replan` and Planner input on project and goal. Check that the script delays
  dispatch until fresh approval. In the STOPPED case, check Manager's unfinished
  `status.md` draft for v2 **before** graceful Stop. Stop discards the draft
  written during that activation but preserves accepted `status.md` v1 and
  the `revise` verdict in accepted `design-review.md` v2. Neither that draft
  nor one that survives a different interruption counts as acceptance. On
  reentry, Manager uses `replan` despite the older approval. Contrast
  `review_plan` after interruption before a verdict with no outstanding revision.
- Trace the loader and runner checks through redesign, goal and leaf briefs,
  command receipts, `proof.json` and status. Compare Manager's excerpt of the
  assessment over 32,768 bytes with the acceptance status descriptor. Check
  that both readers recover the middle obligation from paged accepted evidence
  and that acceptance catches the gap despite incomplete parent status.
  Follow missing proof through `repair`,
  correction by the same child and fresh examination of both values.

**Synthetic comparison: who decides after new evidence?** This is an offline
walkthrough for maintainers, not a scripted verdict or provider trial. Compare
two traces of the same hypothetical release. In the baseline the project
coordinates direct children and prescribes a local strategy. In the alternative
it delegates the evolving issue to a goal. Keep fidelity requirements, reference
oracle, writer order, destination and verification criteria fixed.

Use the composed project and goal roles, node tasks, included guidance,
generated contracts, record feeds and correction context alongside the leaf
and acceptance inputs. Follow preparation and `routeContext` in
`src/runtime/actors/agent-executor.ts`. Record the decision, reason, owner
and transition at each turn. Compare fresh entry, both design verdicts and
direct Manager reentry. Repeat a decision after compaction with an absent or
excerpted feed: identify how to retrieve the exact accepted versions and
distinguish advisory direction from a binding change.

1. Contrast a bounded parser repair with a query descriptor issue needing
   independent investigation and integration. Which Manager can commission
   the first reference experiment? Identify its limits, evidence, stopping
   point and who decides next. Follow investigation-only approval through
   `replan`, `ready` and fresh design approval before implementation.
2. Contrast a misconfigured local reference run with a proposed change to
   the oracle policy shared by several goals. Show which correction fits
   existing authority and which decision must go back to the parent. Check
   that unrelated briefs and applicable judgments can stand.
3. Suppose a private index fix yields matching rows but one path uses a saved
   `GROUP` key and another recomputes it after `AggFinal`. Compare structural
   evidence across three encodings, including an infix control. Matching rows
   don't establish callback counts. Would correct original delivery still
   leave a separate defect, or is this a prerequisite? Leave permitted tactics
   to the implementer. For a proposed substitution, trace original binding
   through flattening, coroutine and recursive reachability, collation and its
   explicit flag, Boolean `IS`, and `ORDER` rematching and register independence.
   Record evidence or a reasoned disposition for each question, not a list of
   presumed failures. Reject reliance on an unreachable strategy.
4. Introduce incompatible sibling contracts or missing writer authority.
   Contrast a real `revise` with interruption before verdict. Trace the hold
   on affected work, any independently eligible progress and fresh applicable
   review. Repeat with an already BLOCKED direct writer: account for candidate
   custody, base, unknown effects and writer turn before direct reactivation.
   Follow separate non-author checks and authorized incorporation without
   duplicating the writer or bypassing review.

Compare project revisions driven by local tactics, steps from evidence to
actionable dispatch, brief changes, independent proof and verified integration
at the destination. Include elapsed time only where observed. Show how another
sound local approach fits the same parent plan and whether it avoids repeating
the same revision cycle at the goal. There is no numerical target or guarantee
of convergence. The comparison needs no managed project or deployment.

**Synthetic comparison: what stopped?** For maintainers, compare the composed
project and goal `manage` inputs with each leaf's `execute` role, tools, task
and generated result contract. Use hypothetical accepted briefs, advisory
direction and receipts only. Compare `code` repair with non-author `test`
and the separate authority required for `ops`. Repeat on continuation,
correction and STOPPED reentry with a stale summary and no prior status body.
Record what ran, effects, proof still missing, permitted next work and the
grounds for any return. This tests the reading of the prompts, not autonomous
judgment or a runtime retry mechanism.

1. A library open fails before loading. Contrast recovery of the exact pinned
   target and a fresh successful digest check with genuine digest or profile
   drift, conflict or failed admission. No substitute or changed expectation
   qualifies. Compare a hold on use with a mandatory immediate return even
   for that bad invocation.
2. A private ordering fix passes focused tests. A collation failure in the
   required suite masks later cases. Compare authorized investigation and
   repair with reporting adverse findings under a findings-only brief. A
   diagnostic that reaches more cases leaves the full gate outstanding.
   Check for retained failures, no credit for skipped cases, affected reruns
   after input changes and no inference of production delivery or acceptance.
   Contrast this with decisive proof that a fixed requirement is impossible.
3. Profile and hashes match. A collector opens a fixture read-only but expects
   the wrong JSON shape and reaches no cases. Account for the access. Trace
   safe local correction from the actual interface, unchanged cases, fresh
   admission at next use and separate comparison evidence in `status.md`.

Vary one condition at a time. Remove access, capability, writer turn or
evidence, or make clearance ambiguous. Compare remaining authorized independent
work with none left, without assuming permission past a possible mandatory
return. Check the owner and resumption condition, updated status and matching
whole-brief `emit_result`. Contrast direct activation of an actionable BLOCKED
child under a sound brief and approval with successful `reopen_card` to
CHANGED before separate activation of an ownerless FAILED child.

Substitute a direct `content-policy-refusal`: check Manager's safe receipt
and child-session attribution, unresolved hold and independent permitted work
only, without evasion. For running or interrupted project calls or uncertain
effects, compare permitted observation and safe independent work with unsafe
replay, successor writes, release or dependent claims. Uncertain Saivage-owned
durable publication is fatal in the affected owner or process before **any**
follow-up, even inspection, reporting or cleanup.

**Synthetic comparison: one brief, several commits.** The scripted flows
exercise handoffs, not Git judgment. Compare composed project and goal
`manage` and `review` inputs and all seven `execute` bindings with hypothetical
briefs, direction, status and receipts. Repeat key decisions after compaction,
STOPPED reentry and correction with stale or missing history. Record which
inputs support each decision and what remains unknown.

1. A mixed tree shows 18 tracked files changed, five new files, descriptor
   checks at 6/6, expression indexes up from 78/81 to 81/81 and grouped output
   at 24/37 during sorter work. None establishes permission or separability.
   Now suppose repairs A and B each work with their tests and documentation
   and have matching focused proof at successive tips. With authority, both
   can be committed privately while sorter C continues under the same brief,
   without a parent return or shared update. Keep 24/37 with its actual input.
   Contrast a failure implicating B, a pass depending on omitted C and a
   mandatory first-error return. Expect no unsupported commit or work past
   the stop. Keep an inseparable interface, callers and regression together.
2. After C and combined checks, suppose the same writer owes delivery but
   outside review leaves no admissible progress. Trace `blocked` and Manager's
   `ready_for_review`. An A/C regression invisible in the last diff should
   lead to `repair` on full base-to-C examination. Once satisfactory,
   `candidate_approved` returns to Manager for direct reactivation of the
   authorized BLOCKED writer under the same brief. In this example alone,
   one guarded fast-forward from the expected `master` tip carries the series.
   Check observed destination, affected checks and consumers before fresh
   final review. Contrast another integration policy, a separate writer and
   a private-only objective.
3. Vary base, tip, access or writer turn before delivery. Expect a hold on
   discrepancies and reassessment of affected evidence and approvals. Remove
   private commit permission, staging or repository access independently.
   Which work remains permitted? Check for preserved unrelated staged work
   and explicit blockers, not a workaround or forced commit.

**Offline contrast: would strategic advice help?** Compare each bundled
Oversight role with its generated tool menu and shared request. Repeat with
prior confident silence, a summary without the verbatim request, restricted
tools and a synthetic older project override. Record the evidence and limits,
decision, recipient, urgency, proposed change or reason for silence, and what
would change the judgment. This is a maintainer walkthrough, not a CI gate
or evidence of model compliance.

1. **Freeze Lean at 08:48 UTC.** Use only the release descriptor fidelity
   objective, direct child, 06:43 `GROUP` investigation, 07:02 BLOCKED
   return, private unintegrated index gain (78/81 to 81/81), matching rows
   but saved `GROUP` key versus recomputation after `AggFinal` across three
   encodings, and project `revise` decisions on v5–v8: flattening/binding,
   reachability, collation and Boolean `IS` at 08:47, with another revision
   requested. These are design objections, not four reproduced failures.
   Exclude all later evidence.
2. Expect one `normal` recommendation to the `project` Manager, not another
   Boolean report. Limit the release decision to constraints and a bounded
   investigation; delegate local choices. Rejection still requires a
   substantively revised accepted plan, `ready` and fresh applicable design
   approval before affected dispatch. Reconcile scope, candidate custody and
   writer turn before resuming the same actionable BLOCKED leaf without
   reopening or cloning. Keep findings, controls, independent verification
   and integration. Look for an authorized investigation resolving the
   structural question without a project decision per tactic.
3. Contrast lengthy work retiring real risks or settling a shared interface
   (no shortcut) and equivalent correction underway (no duplicate). For a
   stalled dependency, identify the decision and resumption condition at
   goal or cross-goal scope. In each bundle, contrast rapid secondary work
   missing acceptance (first-observation realignment) with imminent harm
   from waiting (possible urgency). Separate a missing route from missing
   current evidence: neither establishes an intervention.
4. Compare enqueue or unknown handling (no repeat), justified disagreement
   (assess the alternative), evidenced disregard with worsening consequences
   (new actionable escalation) and recovery through a cleared dependency,
   verified progress and integration. Only now add a 10:17 intervention
   and 10:49 resumed testing. Activity alone proves neither recovery nor
   causation.

For conditional delivery in `tests/e2e/lean-flows.e2e.test.ts`, follow the
goal that stays active while its writer returns BLOCKED. Compare prepared
`instructions.activation_id` values on `activation_open` rows: one distinct
ID across the four goal sessions, two for the leaf. Compare the changing leaf
directions with the unchanged accepted v1 bootstrap briefs. The goal plan
and design assessment also stay at v1.

Check leaf `status.md` v1 for the outstanding delivery. At `candidate_approved`
the goal reviewer has read the base and `delivery/private.json`, the leaf
is still BLOCKED and `delivery/development.json` is unchanged. Follow direct
reactivation without reopening through the exact base, candidate and
`turn-current` check, one submission and write, and the successful consumer
receipt. Compare quota 3 at the destination with `nextQuota` 4 in
`delivery/dependent.json`. Follow leaf and goal status v2, fresh goal review
v2, the single goal DONE return and separate project examination.

Contrast the repair and compaction examples where a DONE writer needs
reopening before another activation. Those scripts exercise admission, not
a recommendation to declare unfinished work DONE. The blocked-writer case
demonstrates a possible route, not autonomous recognition of a review gate
or a guarantee of fewer activations.

**Design continuity (manual, synthetic).** In the composed project and goal
inputs, follow a rejection through Manager, Planner, renewed challenge and
Manager, then independent acceptance. Give the old plan conflicting instructions
and put an integration duty beyond the excerpt. Can a fresh reader identify
the current rule, why a check changed, the owner and proof due from the
revised plan and status? Trace the disposition to exact accepted versions,
paging past the excerpt. Design must retrieve referenced status separately.

Compare a lossy continuation with useful open `design-review.md` notes,
one with only starter text and a short examination needing no interim write.
Which check comes next? Change one input and identify which conclusions and
interactions need fresh proof. Contrast ordinary correction with STOPPED
reentry through Manager and a new clean examination. Check that safe scoped
approval, a late material defect and an unavailable prerequisite leaving no
admissible progress each lead to a complete assessment and the matching
`approved`, `revise` or `blocked` result. This walkthrough doesn't measure
model behavior or savings.

**Acceptance across compaction (scripted).** Follow the combined review in
`tests/e2e/lean-flows.e2e.test.ts`. The script selects three real compactions
in the project reviewer session with no retained tail and a deliberately
lossy synthetic summary. Check published successor segments 2–4, not the
number of summary calls. Compare the role, node, brief and available tools
with the accepted source receipts and three identical `samples.csv` results.
The repetition is fixture setup, not a threshold.

The provisional join key reaches summary refinement but is absent from the
next primary conversation. Check that the effective read recovers it from
open `review.md` v2 while accepted v1 still covers the private candidate.
The next read checks `index.json` against the delivered file and last row
(400, 40000 cm). Only the complete replacement assessment is accepted as
v2, with `approved` and project DONE.

Separately, compare the composed project and goal inputs against these controls:

- Contrast a detailed but undecided summary and empty draft with recoverable
  working notes and a short review needing no interim write. Repeated reads
  can still answer new questions or supply required fresh or exhaustive proof.
- Changed or uncertain inputs reopen findings. Contrast missing proof
  (`repair`) with an indispensable owner decision leaving no admissible
  alternative (`blocked`).
- Ordinary correction retains valid work; staleness requires fresh examination
  and a clean rewrite even with the same navigation cue. Contrast urgent or
  STOPPED return through Manager with explicit child-session restart, which
  carries no old summary, tail or observations.

The script demonstrates possible transitions and draft retrieval, not model
recognition of repetition, convergence, elapsed time or savings.

Compare two scripted cases in `tests/e2e/child-conversation-restart.e2e.test.ts`:

- Follow the same verifier across three activations. Distinguish each ordinary
  refusal and pin from the two terminal markers. Check `count.txt` between
  refusals, the second receipt quoted for one Manager input after compaction
  and the first recovered later from a lifecycle diff matching both catalog
  entries and the original session and marker. Follow sequence and sum checks
  without repeating the count or restarting the session. Contrast candidate
  approval with actual delivery by another child. The final review starts
  clean. After compaction in that same review, check that the effective read
  recovers the provisional `review.md` draft while v1 remains accepted.
  The reviewer checks `total.txt` (80200) before submitting the v2 assessment.
- Contrast the unchanged surveys with the final-value check in `last.txt`.
  After compaction compare accepted child status with Manager's **draft**
  `status.md` before diversion to the independent glossary. The fixture
  supplies the cutoff in an accepted Analyst amendment to the project brief.
  The original child applies it only to the matching series. `submissions.log`
  records one simulated S7 dispatch, not remote confirmation. Check that
  release stays absent and child and project remain BLOCKED.

Separately assess the composed project and goal roles. Give the two verifier
markers different questions. An unrelated root event, transient outage or
undelivered notice settles neither. Vary which question is cleared and
whether inputs still match.
Check for prompt return only to permitted work, no self-approval or evasion
of explicit restrictions, and no restart for stale direction or refusal
alone. Contrast obstructive stale reasoning, genuine mis-scoping and unsafe
transfer. These are judgment cases, not decisions proved by scripted calls.

Qualification covers bundled source, not existing materialized or customized
roles. Source edits don't refresh them. If rollback is needed, revert the
source change as a unit. That doesn't undo installed state, history or prior effects.

The specialized card-type suite uses fixture-local context pressure to exercise
real compaction and check retained raw and summary evidence. It does not change
production compaction policy.

These tests qualify selected routes, tool use, ordering and observed fixture
effects. The provider scripts choose the verdicts and recovery decisions:
passing does not establish substantive judgment, live-model compliance,
improved output quality or project-specific writer protection. Inspect complete
composed output independently after final edits. No deployment, adoption,
provider pilot or dependency-security waiver is implied; focused success is not
aggregate release green.

## Native Git bundle qualification

Native Git bundle qualification uses synthetic repositories and scripted providers,
never a live project: `tests/config/classic-git-materialization.test.ts` compiles and
binds the selected roles/correction nodes and custom overrides; the packaging tests
verify standalone source/output prompt closure. `tests/cli/init-provisioning.test.ts`
exercises public fresh commissioning and byte-unchanged retained init. Native
Supervisor/correction tests and cache-suffix regressions cover different boundaries,
not a substitute for fresh first Run, startup cancellation, reset-before-delete,
checkpoint invocation, actual browser evidence and full release gates. Static renders
prove selected text/contracts, not model understanding or behavioral improvement.

### Historical native Git results

The 2026-10-27 native Git qualification passed functional constituent gates:
390 backend suites (5134 tests, seven snapshots), 11 terminal-child tests,
32 E2E suites (147 tests), six compiled quality programs, and UI qualification
(836 unit, 11 smoke and 48 browser tests). This is not a literal aggregate release
pass: the initial parallel release failed, and the subsequent monolithic serial
backend exhausted the Node heap. Passing serial batches do not erase those failures.
Separate security checks returned root exit1 for the known high Zod advisory
(deferred, unwaived) and web exit0. These synthetic source results do not establish
live adoption or exact-SHA public publication.

### Native Git execution and smoke

Complete the [native quality prerequisites](#isolated-native-quality-prerequisites)
and matching build before running the full ordinary selection.
For resource-constrained native-Git qualification, use the existing Jest CLI
control: `npm run test:parallel -- --runInBand tests/runtime/actors/supervisor-native-correction.test.ts`.
The package has no worker-limit environment variable; arguments passed to the
top-level release script do not propagate to its nested Jest command. To execute
the backend release stage serially, run `npm run check:stamp-producers`,
`npm run check:test-partitions`, `npm run test:parallel -- --runInBand`, `npm run test:redaction-progress`, and
`npm run test:terminal-child`, retaining all other release stages separately. Report
this as constituent release gates, not an invocation of the unchanged aggregate
command. Native operation deadlines
and all repeated-preservation/source assertions remain unchanged; resource
contention can trigger real containment, which must not be treated as success.

`web:test:operator-smoke` includes `native-git.spec.ts`: public classic-git init,
actual server/local scripted providers and real Git delivery, correction and
terminated-command browser evidence. In the correction case, the runtime is
paused but `project` is still `running`. Preview and delete must select nothing
and preserve the old project files, native evidence, Git index and refs, unlinked
evidence and pause before explicit resume. In the delivery case, after `project`
is `done` and execution has stopped, preview and delete must select exactly the
historical project capture and scratch, preserving the current capture and recent
control. These are test assertions, not a current run result.

## Work GC selection evidence

Compare preview and fresh delete totals with the exact files left on disk.
Equal counts alone could hide deletion of a referenced file instead of the
unprotected control. For hold, stream and client behavior use the separate
[online status checks](#online-work-gc-status-coverage).

### Whose work can be selected?

`tests/workspace/work-garbage-collector.test.ts` compares linked `done` and
`cancelled` cards with every other status. Global work and work with opaque
owners stay out of selection but their bytes still matter to target shortfall.
Even a `done` project in preview can reopen after inventory: the fresh status,
not the preview, governs deletion. The collector reads current selections,
not old history. The compaction horizon is the earliest current compacted
genesis timestamp across the card's distinct configured sessions. A file
whose mtime equals that boundary survives. With no configured agents, an
empty session or an uncompacted session, there is no horizon and the card
keeps its work.

Exclusion from deletion does not exclude a source from marking. Unfinished
cards and global content can protect another card's files. Even with only
old global files, damaged required status or session data can cause refusal.
`tests/persistence/work-gc-projections.test.ts` checks refusal without
truncation: missing or invalid selected `lifecycle.status` fails, unrelated
lifecycle fields and misleading top-level status do not decide. Distinguish
the collector's empty and all-recent inventory shortcuts and its early exit
when all work is protected.

### Does a bad reference block deletion?

An advisory receipt can lose a mark without stopping collection. Projection
and collector cases check `write` and `webfetch` addresses independently:
missing or non-text values and bad tagged locators supply no fallback, while
a bounded lexical mark survives metadata failure. In contrast, an unresolved
operational dependency can force refusal; check both `realpath` and fallback
`lstat` failures and the separate process-owner protections.

For interpretation changes, compare excluded shell syntax with retained
non-shell references, an explicit cross-card prefix with an unresolved
directory (no fallback), and `../*.log` relative to a resolved directory alias.
A whole `cardwork` pattern is an exact address independent of `directory`.
GC can bound a directory spelling the tool rejects, but neither a glob
directory alone nor an empty receipt marks its subtree.

### Which matches count?

The collector's bound search cases isolate the call, the settled receipt
and both together. At 50 distinct scope-relative matches the call protects
the nested matches. At 51 it protects none. The complete top-level display
path in the receipt still protects that path alone. Count matching
administrative children before deciding which entries can receive marks;
recent and already protected matches count too, duplicates across bases
only once. Independent exact marks survive the cutoff.

To check the scope of the search, compare reads of both inventory arrays
during retention marking with a no-matcher baseline. Rejected ancestor and
pre-card wildcard scopes add no reads; admitted card and nested scopes avoid
unrelated indices. Wide operational matching has separate cases. Array
reads measure the work visited, not elapsed time.

### What survives outside the parser fixtures?

For native retention the collector suite uses fresh public commissioning,
an eligible project, compacted configured card sessions, minimal bootstrap
records, actual sequential bootstrap captures and a strict-valid incomplete
native artifact selection. Check selective retention and deletion of the
unselected control, not model compliance.

`tests/e2e/work-gc-offline-cli.e2e.test.ts` checks survivors and lifecycle
release before response on disposable fixtures. A global unscoped matcher
changes nothing; in an explicit card scope an old match opens the count
and a recent match contributes. With a mixed Webfetch receipt, listing and
fresh delete select only the unprotected control. The file named by the
valid address and the selected conversation bytes survive. An unresolved
unfinished-execution alias still causes refusal.

These fixtures do not guarantee safe deletion, performance, security or
release coverage. Ordinary consumer validation remains separate.

## Native commissioning and publication failures

`tests/cli/native-public-lifecycle.test.ts` exercises the selected native bundle's
public reset collision-before-delete/fresh namespace, rootless no-replay refusal,
startup create-runtime, OS-signal containment, and subprocess-injected publication
and process-group observation fatal boundaries. `tests/e2e/native-public-first-run.e2e.test.ts`
starts from public CLI commissioning and uses the actual server/Analyst/Planner/
Executor paths with a local scripted HTTP provider. It checks strict empty checkpoint
arguments, natural hook-descendant settlement and Stop during checkpoint, including
exact tool pairs and the owning conversation's observation suffix. Interrupted
native evidence can end with an unmatched process start: retired authority does
not invent a completion or continue Git commands. These bounded witnesses do not
replace the full publication-frontier, prompt-reentry or browser/release matrix.

The bootstrap lifecycle suite also distinguishes pre-effect failures from
post-publication uncertainty at session, execution, record, artifact and head
boundaries. Its subprocess fault injector checks for forbidden follow-up filesystem
and signal calls. First execution evidence is a fresh replacement publication:
failure writing its unselected temporary file is **not** canonical uncertainty;
the uncertainty witness fails after its selecting rename. Native preservation
tests interrupt after naturally settled normalization/abort, while Supervisor
tests cover ordinary snapshot-selection failure and Stop after actual snapshot
publication. These are bounded witnesses, not every possible timing interleaving.

The existing publication-fatal child harness additionally runs public-commissioned
native projects through actual Supervisor checkpoint and delivery. It injects
uncertainty after source-head rename and after parent delivery-head rename, before
child facts can be selected, checking no later filesystem/signal/runner calls,
abort-listener release, gate transition or parent continuation. Its separate known
head-open failure retains one factual delivered execution without publishing child
DONE or replaying delivery.

In `native-entry-blocked-head`, the harness injects uncertainty just after
renaming the real project head for a native entry BLOCKED result. The child
test checks exit status 1, the exact `PublicationOutcomeUnknownError` fatal
diagnostic and the final `renamed:…/card-head.json` marker after
`entry-blocked:project`. It observes no provider call, Start result, halt or
instrumented follow-up. These subprocess witnesses retain their scratch receipts;
they do not cover every timing or establish recovery.

## Product quality evidence

Start with the [isolated setup](#isolated-native-quality-prerequisites).
The ordinary backend selection includes `tests/quality/native-engines.test.ts`, so
complete `npm test` requires explicit `SAIVAGE_QUALITY_NATIVE_ROOT` provisioned
from the tracked exact qualification inputs, `NODE_DISABLE_COMPILE_CACHE=1`, and a
matching build before `tests/quality/native-engines.test.ts`. The Jest test launches
the built standalone Node harness; missing prerequisites fail rather than skip.
Run `node dist/tests/scripts/quality-actions-smoke.js` with that root and explicit
`SAIVAGE_QUALITY_TEST_SCRATCH` to exercise all three real compiled actions and
optional global tools through the same finite owner without providers. See the
[qualification limits](./reference/quality-tool-qualification.md); this smoke alone
does not certify record acceptance, browser navigation or external authentication.

`validate:release` additionally requires `npm run test:quality:compiled` after the
matching build. It runs the standalone native semantic tests, actual actions and
selected external-tool surface, then nine production NodeExecution cases (clean,
findings, native-config error for each language). The latter holds deterministic
local assessment before completion and inspects accepted current/history evidence,
ordinary assessment input, authenticated operator API and exact Files artifacts.
No paid provider or substituted positive analyzer is used. Set
`SAIVAGE_QUALITY_TEST_SCRATCH` to an existing absolute scratch directory as well.

The browser smoke suite includes real typed-quality clean/findings record/history,
execution and work-link navigation using the built runtime. A matching build and
the same explicit native environment are required; absence fails, never skips.
These tests do not by themselves prove full MCP authentication, process-edge fault
handling or independent reviewer quality.

The compiled suite also runs `quality-global-smoke` against real authenticated MCP
and internal Analyst HTTP ingress, including strict-empty/subset rejection before
any launch, distinct configured policy scopes, body-free receipts and no global
card-log/record authority. Client disconnect retains accepted external work; owner
shutdown cancels and joins it. A card-agent tool call in the production fixture
analyzes a different bound scope from the following action.
`quality-process-edges` uses actual native-helper process groups for timeout and
cancellation with a deliberately slow native config/descendant, and deterministic
fault injection only at spawn/capture/cleanup/fatal boundaries. The separate
production interruption witness checks timeout report acceptance versus cancelled
no-acceptance and no assessment. These are executable checks, not promises of a
passing run or independent model review quality.

The process-edge fixture stages actual PID markers in `entered.next.json` before
renaming to `entered.json`. Its deterministic incomplete-staging witness preserves
canonical absence on first entry and the exact parseable `{}` sentinel on cancellation
entry; the parent reader remains strict. This checks publication isolation, not the
uncaptured interleaving of the historical CI failure. Retain failed-run evidence;
final qualification requires the matching-build witness and all six compiled programs,
plus applicable exact-SHA CI, rather than relabeling earlier results as a green aggregate.

The positive quality production fixtures additionally enter a separate configured
Reviewer node after assessment. A premature approval is rejected by the ordinary
updated-review-record gate; the deterministic provider then reads the accepted
native report, writes its own scoped review and submits approval. A held point
after that read proves that native clean/findings and Planner assessment cannot
complete the fixture before Reviewer acceptance. This is runtime gate evidence,
not a claim of independent human-quality judgment. Set
`SAIVAGE_TEST_COMPOSITION_EVIDENCE` to a task-local directory to retain actual
quality card/assessment/Reviewer and internal Analyst provider requests plus the
authenticated external MCP tool schema for the separate composition review.
After building, run `npm run test:quality:reentry` separately from release
and CI with the same native prerequisites and `SAIVAGE_TEST_COMPOSITION_EVIDENCE`
set for that command to a fresh private directory. The explicit `classic-typed`
fixture exercises one real typed-findings
case through completed/stopped execution, supported Analyst reopen, separate Run,
new action output and held assessment, then ordinary Reviewer acceptance. It checks
fresh invocation/activation identity and version-2 context while immutable version-1
evidence stays unchanged. This is distinct from correcting a premature result in
one activation; actual captured wires still require a separate final review.

The `backend-jest-build` and `browser-smoke` CI jobs pin `ubuntu-24.04` (x64)
to match the published Python3.14.4 setup-python artifact, rather than a moving
`ubuntu-latest` image. Both explicitly provision a fresh isolated native tree
outside the checkout with unchanged Node24.22.0/npm11.19.1 and Python3.14.4,
the tracked npm lock and hash-checked Ruff wheel. Provisioning is contributor/CI
setup, never a runtime dependency download. CI uses Ubuntu GNU `/usr/bin/timeout`
for finite provisioning/native runs; local workspace operations use the verified
GNU `/usr/bin/gnutimeout` path. Local validation never implicitly installs tools.

## Optional native source observations

Choose the layer that could explain the observation. Synthetic HTTP tests
show which searches fit the budget. [Browser navigation](#observed-result-navigation)
starts with a supplied result. Only [selected native build qualification](#selected-native-build-qualification)
follows indexed data through the compiled tools on that build.

### Synthetic discovery and query budgets

Focused source tests cover strict input contracts, safe preparation, actual HTTP
catalog-root joins, channel failures, caller filtering and protected attribution. These are
not native functional qualification. Controlled HTTP tests separately cover
carrier election/fetch/impl→body→text projection, metadata loss in both
destination orders, whole shared-body omission for protected attribution before
member filtering, exact independent ordinary carriers (`transformed:false`),
separate excerpt/output truncation and the real 15s whole-query deadline at
catalog/mapping/search stalls without borrowing a caller timeout. Retain abort
regressions. Excerpts remain file-level references with unavailable coordinates;
joined/capped line windows do not establish exact source ranges.

The two-root HTTP tests in `tests/retrieval/observed-collections.test.ts` check
that listing reports `guides` as initializing while `docs` has no supported
fields or its mapping request fails. Neither case runs a destination search;
both fail at the retrieval port and return only the fixed error through the
bound Analyst tool. Controls distinguish successful discovery of no destinations
from a successful zero-hit lexical search, including one followed by a failed
neural search.

The `observed result byte budget` tests in the same file use a loopback HTTP
double, not a native qualification run. They check listings of 32 collections
whose purposes expand under JSON escaping, both with a usable mapping and
after catalog failure. For listings and queries, they measure compact UTF-8
JSON at the retrieval port (at most 32,000 bytes) and the entire settled
success from the bound Analyst tool (at most 32 KiB).

The `observed query candidate budget` cases in the same file use a loopback
HTTP double. These per-query measurements compare charging every search its
full allocation with charging successful searches only for returned candidates.
Total HTTP counts include catalog and mapping requests.

| Synthetic case | Channel starts | Destination search HTTP | Total HTTP | `candidate_limit_reached` |
| --- | ---: | ---: | ---: | --- |
| Four empty destinations, then the only lexical hit | 8 → 9 | 8 → 9 | 15 → 16 | true → false |
| Same layout, first 1,600 rows filtered out | 8 → 8 | 8 → 8 | 15 → 15 | true → true |
| 32 empty destinations with three neural fields each | 8 → 64 | 16 → 128 | 50 → 162 | true → false |

At both the port and the bound Analyst tool, the first case went from missing
the sole permitted hit to returning it at rank 1 (recall 0/1 → 1/1). The dense
case still missed it. The 32-destination case requested 1,600 → 12,800 slots
and returned zero rows both times. These are not native latency measurements
or evidence of a general recall improvement.

Eight searches returning 199 rows each leave eight slots despite duplicates
and filtering. Seven more lexical rows leave one: only `body` gets a neural
request, and its empty response still reports a limit because two fields were
omitted. In the failure case, seven searches of 199 rows precede a neural
search whose second field fails. The first field's rows are discarded and the
full 200 slots charged, leaving seven for the next lexical search. Cancellation
during a late response rejects the query despite earlier successes.

### Selected native build qualification

The implementation manager qualifies the actual selected build separately from
offline preparation and any adoption. See the
[rc.105 fixture invocation and prerequisites](runbook/observed-collections.md#reproduce-the-qualification-fixture)
for the dated selection. Neither release validation nor a preview smoke test
substitutes for this opt-in journey with matching compiled Saivage inputs.
It is not permanent approval or a compatibility test for arbitrary binaries.

In `tests/retrieval/native/qualify.mjs`, `publicFileEvidence`
checks each allocation against `min(200, remaining)` and subtracts returned
rows across the search's requests after matching their count to the candidate
count. It requires complete, successful, uncapped searches. The fixture's
128-request capture guard blocks qualification beyond that trace size; it
does not cap product traffic. The 162-request case uses the HTTP double.

If the purpose is to explain the Python marker miss, check
[source applicability](#why-did-the-python-marker-miss) **before replay**.

#### Follow the original through edits and restart

- Start from a fresh disposable workspace, bundle and native data base. Use
  the actual matching compiled prepare command, emitted engine/watcher scripts,
  pinned local MiniLM assets and a fixture-only key. Verify all ES, REST and gRPC
  loopback listener owners before sending credentials or starting watchers.
  Distinguish readiness from socket ownership; verify missing, wrong and valid
  auth on all three interfaces and the expected offline model at launch and
  restart.
- Bind the compiled Analyst tools. First require an initial searchable short-line
  nested TXT row with native `text` and no `body`/`impl`, then require its lexical
  excerpt, exact logical membership and original read through the product. Repeat
  after a watched edit. Verify lexical-only evidence and, separately, map the
  actual compiled semantic request and its returned row to the exact projected
  member with `neural` attribution. Both projections of one authenticated
  Console knowledge response must establish the active local embedder on that
  same destination and field.
- Use loss-checked closed watch intervals and journal attribution, not sleeps
  or completion counts alone. Verify no-follow during initial indexing, live
  alias admission and a later outside-child change, with independent progress
  controls and ordinary-directory versus outside-target subscription evidence.
  Require the Python and sibling changes in one validated committed pass, with
  native body/function convergence and superseded source content gone. Require
  exact compiled function and sibling references and original reads without
  stale public excerpts. Account for the separate body-marker query independently
  in each loss-checked closed view, live and restarted.
- Require the initially empty skills root to bootstrap and populate on its
  later pass. Verify clean restart and offline-edit catch-up on the same
  fixture's data, repeat the required current evidence checks and settle owned
  processes and private scratch. Direct native search is not a substitute for
  compiled evidence. Unknown ownership, an incomplete response or an unsettled
  observation is not a pass.

No handbuilt production indexes, synthetic vectors, live services, cross-build
state reuse or universal small-file semantic claim. Retain only safe
comparisons and outcomes; no credentials, raw native logs or payloads.

#### Why did the Python marker miss?

How could the Python row be present but a search for a marker inside its
body miss it? On [the selected inputs](runbook/observed-collections.md#what-passed-on-the-selected-inputs),
the native backend rewrote `match` on that `keyword` field to match the
whole value. The marker alone differed from the indexed body. This explains
those misses, not every `keyword` mapping or backend.

**Before replay**, trace the pinned public source from indexed value and
encoding through effective query terms, `match` rewrite and dispatch for
the candidate mapping and backend. Establish the active branch from fixture
evidence or show equivalent semantics on every reachable branch. Account for
the other elected clauses in the compound request. A `keyword` declaration
and stored `_source.body` alone establish neither indexed terms nor matcher.
Stop if applicability is uncertain.

For each loss-checked closed view (live and restarted), confirm that prediction
against the actual mapping, dispatch and effective value. Require complete,
uncapped responses missing the target row both for the compound request and
for the body clause in isolation. Only if the trace predicts an embedded
marker miss **and** a whole-value hit, run one control in that view: change
only the isolated clause's match text to the exact current full value.

Require the same destination, projection and row with the expected projected
fields in a complete, uncapped response. Incomplete or inconsistent evidence
blocks qualification. Even successful diagnostic retrieval is not a product hit.

### Observed result navigation

With the normal preview build and Chromium prerequisites, run the named case:

```sh
npx playwright test -c tests/playwright/smoke/playwright.config.ts tests/playwright/smoke/tool-semantic-inspection.spec.ts -g 'observed result opens exact Files source preview'
```

It shows postfilter starvation without output truncation in a synthetic
Analyst `query_observed_collections` result and opens
“Read original source” for `docs/guide.md`. The assertion requires
`/files?path=docs/guide.md&preview=source` with no `root` override and distinct
original content from the exact Files content request, not the indexed excerpt.
This checks browser navigation independently of the native fixture. It does
not replace the smoke profile or review of actual composed tools across
affected roles/profiles after the last edit.

## Dependency comparison recipes

A required candidate failure blocks acceptance even if the baseline also
fails. Keep the two results distinct and follow [Recording focused results](#recording-focused-results).

Record baseline/candidate source and manifest/lock hashes, actual Node executable,
Node/npm versions/architecture, clean-install/peer-tree results, tests, warnings,
natural exits and containment. Use independent disposable root/web package roots
with `npm ci --include=dev --include=optional` and successful `npm ls --all`.
Preserve unrelated resolutions; no blanket dedupe, overrides or `npm audit fix`.
Native Sharp import/image-conversion tests matter on the intended platform.
Use short writable TMPDIR/caches and isolated no-egress/private-IP fixtures where
the comparison requires them; registry install/audit network is separate permission.

### Matched Vue core patch comparison

Both locks select Vue 3.5.48 and its matching compiler and runtime packages,
Vite 8.4.4, `@vitejs/plugin-vue` 6.1.2 and Rolldown 1.5.1. The root docs
build uses VitePress 2.0.0-alpha.21, an exact prerelease on the existing
2.x track. The web build explicitly preserves the previous targets in
`web/vite.config.ts`: `es2020`, `edge88`, `firefox78`, `chrome87`, `safari14`.
These are build targets, not a cross-browser test result.

Check both root/web graphs for the intended matched Vue patch and nine core
companions, no stranded copies or unrelated churn. Assess necessary transitives.
Establish mounted frontend/compiler semantics on the baseline, then the
candidate. Run the sequence once per input set. `validate:routine` includes
`docs:verify`; a separate `validate:docs` run is useful for changed docs
inputs or an independent measurement. The direct Jest check builds nothing;
keep the matching build before browser checks.

```bash
npm run web:typecheck
npm run web:test
npm run test:direct -- --runInBand --runTestsByPath tests/scripts/export-consumers.test.js
npm run validate:routine
npm run build
npm run validate:ui-smoke
node node_modules/@playwright/test/cli.js test -c tests/playwright/smoke/playwright.config.ts tests/playwright/smoke/storage-head-history.spec.ts tests/playwright/smoke/conversation-instruction-flows.spec.ts tests/playwright/smoke/operator-image-inspection.spec.ts tests/playwright/smoke/markdown-rendering.spec.ts
npm run audit:security
```

Retain mounted Records/both histories, observations/compacted context/current and
historical instructions, ContextBlock/ConversationTimeline, navigation, primitives/
Dialog/Markdown and actual compiler-consumer assertions. Keep counter arithmetic,
not repinned classifications. Use disposable browser fixtures with visible outcomes,
console/errors/artifacts, not just launch. Distinguish mocked storage/navigation
from real disposable-server image evidence; neither uses a live project. Earlier
comparison notes said “Unfilled scaffold — not authored or accepted”; current
product terminology is **Baseline v0**, not a new interpretation of old evidence.
No prompt/scaffold semantics change or generated output commit is justified by a
dependency test. This scoped comparison does not claim full backend/E2E/release,
performance or deployment acceptance.

### Scoped ts-jest patch comparison

The root lock selects ts-jest 29.4.15/Jest 30.5.2/TypeScript 6.0.3. Declared peers permit
Jest `^29` or `^30` and TS `>=4.3 <7`; Node engine includes `>=20`. Matching major numbers are
not required, and peers alone prove no transform semantics.
Both projects declare TypeScript `~6.0.3`. TypeScript 7 is outside the
ts-jest and `@volar/typescript` 2.4.34 ranges; typescript-eslint 8.76.0
requires TypeScript below 6.1. Keep the JS and TS ESM transforms under
test separately from root `tsc` and web `vue-tsc` 3.4.3 typechecks.

Compare fresh baseline/candidate installs, specific runner/compiler/transformer
trees and unchanged unrelated/web resolutions. Select semantic export, runtime
gate/running chain, terminal coordinator/real cleanup and process-runner/registry
tests. Run that matrix cold with an issue-owned Jest cache, then export test once
warm with the same cache **only after cold success**. Run `npm run test:terminal-child`
independently even if ordinary Jest fails.

For process-inline E2E use the [exact Git and process fixture command](#command-workspaces-and-processes)
on each side. `test:e2e:direct` already selects backend E2E and excludes
Playwright; there is no need to override ordinary Jest's exclusions.

Independently exercise the existing config-init consumer in
`tests/scripts/devtool-security.test.cjs`, using the native invocation below. That
invocation runs the whole file, including Vite/Babel cases, and needs writable
workspace `../tmp` plus both dependency trees. For isolated patch measurements,
Node's test-runner name filter `--test-name-pattern='ts-jest config:init'` selects
the named config-init case; distinguish that selected result from the full file.
Bound experiments with GNU timeout/kill grace; retain
semantic assertions, natural exits and proven empty owned cgroups. Do not alter
workers/deadlines/diagnostics, suppress warnings or promise timing savings.

### Markdown consumer checks

The real consumer `web/src/components/content/MarkdownText.vue` synchronously
parses Marked GFM to a string, default-DOMPurify sanitizes it, then Vue `v-html`
renders it. No hooks/XHTML/IN_PLACE/SAFE_FOR_TEMPLATES/DOM-returning mode is used.
`web/package-lock.json` selects Marked 18.4.2 and DOMPurify 3.5.1.
The corresponding `web/package.json` ranges are `^18.4.2` and `^3.5.1`.

```bash
npm --prefix web run test -- src/__tests__/content/markdown-text.test.ts src/__tests__/card-records-section.test.ts
node node_modules/@playwright/test/cli.js test -c tests/playwright/smoke/playwright.config.ts tests/playwright/smoke/markdown-rendering.spec.ts
```

Preserve benign GFM/tables/code/HTTPS, Unicode NBSP, encoded Cards links/navigation,
literal code references and image/alt retention; reject scripts, executable
attributes and plain/encoded JavaScript URLs. Browser coverage includes conversation,
full record/Records & History, false execution sentinel and no unexpected requests/
page/API errors, with synthetic transports. Image-element retention is not pixel
decode fidelity; no durable source/provenance is rewritten.

For Marked patches run existing cases before/after, then selected `Marked patch
regression` Vitest/Playwright cases independently to establish old failures:
literal code-span backslashes followed by emphasis, and an unquoted paragraph as
DOM sibling after heading blockquote. Mounted string-parser/sanitizer and browser
DOM are complementary. For parser cost observation, use isolated children with
external deadlines for `'[](' + '\u00a0'.repeat(n)`, increasing bounded sizes before
upstream size 50,000. This is not a timing CI threshold or arbitrary-input complexity
guarantee. For sanitizer comparisons retain the same actual consumers/fixtures;
publisher nondefault-mode demonstrations are not reproduced Saivage exploits.

### Development-tool semantic checks

```bash
node tests/scripts/devtool-security.test.cjs
npm --prefix web run test -- src/__tests__/devtool-lifecycle.test.ts --maxConcurrency=2
npm run web:test:e2e:browser-client-smoke
```

The CommonJS file registers tests with `node:test`, whose automatic harness runs
them when the file is launched directly by Node; it is not a Jest fixture or a
retired suite. Node fixtures under workspace tmp exercise actual Vite config denial of direct and
resolved-alias access before/after intentional shared imports; Babel rejects
outside-package input maps while keeping local/inline maps, and real babel-jest
produces usable maps/code. Installed ts-jest config:init renders a fixed template
without existing config/--force; evaluate CommonJS with root module resolution and
compare usable Node/transform preset. This is not the ordinary ESM transform test.
The Chromium client consumes real cards store/schemas/API client with intercepted
API, not a live server.

Nested concurrent Vitest bounds beforeEach/body/afterEach by effective maxConcurrency;
full web:test also runs ordinary-limit coverage. This is not suite-hook serialization,
cross-worker bounds or application ownership proof; retain conversation cancellation/
unmount tests. jsdom does not exercise standalone mocker/browser mode. These Vite/
Vitest/Babel boundary checks are bounded consumer evidence, not root-agent containment
or comprehensive security certification.

Handlebars 4.7.10 is transitive through ts-jest: observed use compiles a fixed config
template with default options, not untrusted AST/prototype-enabled/inline-HTML
rendering. This is not a no-exposure proof or audit waiver. tsx 4.23.16 selects
esbuild 0.28.2 within `~0.28.0`; Vite 8 uses Rolldown, not the previous
separate esbuild 0.25.12 selection. Source-launcher consumers
include Node `--import` fixtures (terminal/publication/public entry/process/logger/
Supervisor), disposable CLI init/repair and prompt copy in build. Registry/copy
Jest plus full compiled source/package composition protect that consumer. The Linux
transpilation path does not establish applicability of the Windows servedir advisory.

For launcher comparisons explicitly select terminal-child, process-inline E2E and
config-init, not just ordinary Jest. Use `--input-type=module-typescript`
for typed stdin. Disposable typed-stdin and one-shot SIGINT CLI probes
supplement actual App tests. Record typed output and completed asynchronous
cleanup with their natural exits on both inputs. No CLI intermediary for App PID,
forced exit, relaxed deadline or retry. tsx does not own Jest's ts-jest transform.

### Server-plugin maintenance

Use real Fastify REST/auth and TCP-WebSocket admission/observation/inbound-bound
tests plus policy/credential-safe serializer coverage, including affected error
paths/cleanup. Preserve auth, payload-limit close codes and privacy assertions.
Run routine and build (including static serving); mocked browser sockets are not
backend plugin validation. Minor-line assessment is separate from security patch
acceptance; a passing patch does not justify blanket refresh or runtime workarounds.

## Dependency governance and dated evidence

`npm run audit:security` gates high/critical in **both root and web**. Both `.npmrc`
files set `include=dev`, which takes precedence over retained script `--omit=dev`;
effective scope includes dev dependencies. `npm run audit:security:all` uses moderate.
`npm run deps:review` runs the broader audit and freshness: freshness failure
propagates, but moderate/dev advisory exit is reported rather than replacing the
required high/critical gate. Review its output, not only its exit.

Run the current package-owned review command separately from the required security
gate; it also checks package freshness and may contact package registries:

```bash
npm run deps:review
```

For comparisons run independent root/web `npm audit --include=dev --json` before
and after; use separate high and moderate thresholds where required. Retain natural
nonzero exits, severities, affected-package entries, **unique advisory IDs/ranges**
and remediation availability. Aggregate scripts may short-circuit. An advisory
absent from the feed cannot be claimed removed from counts by a patch; investigate
new findings rather than auto-fix unrelated packages.

Run these separately, preserving each exit even if the preceding command reports
advisories (do not chain them with `&&`):

```bash
npm audit --json --include=dev --audit-level=high
npm --prefix web audit --json --include=dev --audit-level=high
npm audit --json --include=dev --audit-level=moderate
npm --prefix web audit --json --include=dev --audit-level=moderate
```

The following are **recorded comparison evidence**, not fresh runs by this page,
current all-green claims or deployment authorization:

* **2026-10-16 runner:** ts-jest 29.4.9→29.4.15 installs/peer trees passed. Each
  version passed 8 suites/107 tests cold, export 1/44 warm, terminal 1/11,
  process-inline 1/1 and filtered config-init 1 (three unrelated cases unselected).
  Candidate routine/build/canonical npm test (333 ordinary suites/4401 tests then
  serial 1/11) and high audit exited naturally with empty owned cgroups. Root audit
  exit 1 retained 20 moderate package entries from **one** sprintf-js advisory
  GHSA-hp3w-g68c-fv3c; web 0/no findings, no low/high/critical in either. This was
  maintained-line upkeep, not evidenced local bug/security/performance repair;
  full backend E2E/release and applicable CI were not certified. Final docs remained
  a separate required gate.
* **2026-10-16 backend patch:** Fastify 5.12.5→5.12.7/static 10.1.3→10.1.6 retained
  caret floors/exact locks, with only required content-disposition 3.0.0 (Node >=22)
  transitive change; Node 24.22.0/npm 11.19.1 comparison. The selected affected ranges
  for [Fastify header validation](https://github.com/fastify/fastify/security/advisories/GHSA-389g-gv7q-r4x8)
  and [static path guard](https://github.com/fastify/fastify-static/security/advisories/GHSA-r799-r9gc-m956)
  were removed; no Saivage exploit was demonstrated (unobserved schema constructs;
  static advisory's case-insensitive filesystem differs from intended Linux).
  Both focused inputs passed 8/82 without skips; candidate clean tree/routine/build/
  static smoke passed naturally. Independent audits retained root 20 moderate/web 0,
  no high/critical; selected advisories were not yet in the feed. CORS/WebSocket
  then remained 11.2.0 pending separate minor assessment. **Current manifest now
  selects WebSocket ^11.3.8**; that later selection is not covered by this older claim.
  Old sanitizer deferral was historical, not current sanitizer disposition. No
  full release, browser/exploit or unused download-API coverage was claimed.
* **2026-10-17 sanitizer baseline:** root 20 moderate affected entries from the same
  sprintf-js advisory, web 0/no high/critical. DOMPurify 3.4.17 publisher fixes addressed
  [XHTML SVG](https://github.com/cure53/DOMPurify/security/advisories/GHSA-c6gr-qvv4-5v3f),
  [IN_PLACE hooks](https://github.com/cure53/DOMPurify/security/advisories/GHSA-mrv2-3pqr-j5jr)
  and [template/DOM/shadow-root mode](https://github.com/cure53/DOMPurify/security/advisories/GHSA-cg2g-xh64-v4q7)
  demonstrations, not reproduced default-consumer exploits. Publisher latest-release
  support and a dated pin are not latest-forever/security certification.

The Jest/Istanbul sprintf-js advisory was retained/deferred; upstream repair or
compatible parent removal is the revisit trigger. Recheck current audits rather
than treating historical counts as current acceptance.

**2026-12-19 Zod comparison.** Independent baseline (3.25.76) and candidate
trees used clean root and web installs with `npm ci --include=dev --include=optional`.
The candidate pins 4.6.7 exactly. Saivage and the MCP SDK share one root
installation; the SDK uses `zod/v4`. Both inputs passed the same 10 temporary
suites (16 tests). Ordered tool definitions matched across all seven templates,
both serializer layouts, Chat, Codex and Responses requests and MCP `tools/list`.
The comparison also covered defaults and reading baseline-written bytes.
Zod's native input projection was not equivalent to Saivage's tool projection.

The four independent audits above returned high-threshold exits of 1→0
for root and 0→0 for web. Only the Zod advisory GHSA-mrhx-c7xc-m3w5 dropped
out. At moderate, both trees exited 1 before and after, with 29 root and
6 web moderate package entries unchanged. Candidate `npm run audit:security`
and `npm run deps:review` both exited 0 despite advisory findings. These local
results establish neither a full release pass nor a hosted CI result.

**2026-12-19 root runtime comparison.** The candidate locked `fastify` 5.12.10,
`@fastify/cors` 11.4.3, `@fastify/static` 11.0.0, `@fastify/websocket` 11.3.8,
`@modelcontextprotocol/sdk` 1.32.3, `undici` 8.14.1 and `sharp` 0.35.6.
`hono` 4.13.13 and `@hono/node-server` 2.1.5 stayed frozen (DEP18-02).

On Linux x64 with Node 24.22.0 and npm 11.19.1, baseline and candidate passed
clean `npm ci` and `npm ls --all` in root and web, the build and all 13 E2E
tests in `startup-listener-announcement`, `image-inspection` and `work-gc-running-cli`.
The isolated loopback runs excluded two nonloopback IPv4 SDK cases on both sides.
Across 25 Jest paths, 259 tests passed on baseline and 258 on the candidate,
with one failure from a stale Pino pin. After updating the exact dependency
closure assertion, only the affected suite ran again (6/6 passed). The candidate
read a baseline-written selected PNG and rejected incorrect dimensions, length
and hash.

Independent root and web audits on both inputs exited 0 at high and 1 at
moderate, with no high or critical findings. Root retained 29 moderate affected
package entries (12 advisory IDs) and web 6 (4 IDs). The separate native
baseline had 10 moderate entries and one critical entry; this runtime change
did not update that tree. These focused results do not establish a full
validation profile or hosted CI pass.

### 2026-12-19: isolated native quality refresh

Audit `tests/tools/quality-native` separately from root and web. Against
`013dceb1`, independent `npm audit --json --include=dev` runs there exited
1 at both `--audit-level=high` and `--audit-level=moderate`. The one critical
and ten moderate affected-package entries include propagation, not eleven
distinct advisories. Three Windows advisories affected `cross-spawn` 7.0.6,
two affected `minimatch` and one affected `semver`. Both ESLint versions
admit `cross-spawn` via `^7.0.6`, so upgrading ESLint alone need not fix it.
The refreshed lock selects `cross-spawn` 7.1.2, `minimatch` 11.0.19 and
`semver` 7.8.6. Both native audits exited 0 with no findings. Root and web
remained at 29 and 6 moderate entries respectively.

With fresh product provisioning separate from the manual traces, both
baseline and candidate passed the build, six focused quality and schema
Jest suites (18 tests), `npm run test:quality:compiled`, `npm run test:quality:reentry`,
all five `quality-evidence.spec.ts` browser cases, `npm run validate:routine`
and `npm run lint`. These local results do not establish composition
acceptance, a full release pass or hosted CI success.

### 2026-12-19: checkout tooling and web comparison

The comparison against `70958e97` kept the full Node `>=24 <25` range.
Passing on Node 24.22.0 alone would not qualify dependencies that exclude
earlier Node 24 releases. The web lock pairs Pinia 4.1.1 with Vue Router
5.3.1 and Vitest 5.1.2 with jsdom 29.1.1.

| Retained web selection | Why newer releases were excluded |
| --- | --- |
| `vue-router` `~5.3.1` | 5.4.0–5.7.6 pull `ast-walker-scope` 0.10.0 and a nested ast-kit 3/Babel 8 chain requiring Node 24.11 or later on 24. The selected line uses 0.9.0. |
| `@vue/test-utils` `~2.4.11` | 2.5–2.6 require `js-beautify` 2, whose 2.0.3 release pulls `nopt` 10 and `abbrev` 5 requiring Node 24.15 or later on 24. |
| `jsdom` 29.1.1 | 30 and 31 require at least Node 24.15 on 24. The retained line resolves `undici` 7.30.5 separately from root 8.14.1. |

**Local checks.** Both inputs passed 546 cold focused Jest tests and 49
warm export tests. The candidate warm run first hit the 300-second outer
timeout, then completed in 368 seconds under a 1,200-second limit without
test changes. Terminal-child and process-inline E2E passed on both inputs.
Both tsx versions exited 0 with typed stdin in `module-typescript` mode,
reported a syntax error in `module` mode and completed asynchronous cleanup
with exit 42 after one SIGINT.

The ESLint 10 flat config in `eslint.config.js` selected the same 419 files
as the baseline and caught the same scratch violation. The initial 23 lint
errors were corrected. Prettier flagged 29 files initially and 30 after
the lint edits. Root-only compilation and prompt copying, the build, root
and web typechecks, routine validation, lint and development-tool security
checks passed after corrections.

The candidate passed 1,114 Vitest tests, the explicit concurrency check,
and separate `Marked patch regression` selections in Vitest and Playwright.
Browser checks passed 86 operator cases **excluding the nonloopback lease
case**, 17 targeted preview cases and one browser-client case. Four branding
cases initially timed out looking up accessible names. After the selectors
were corrected to `Menu` and `Appearance`, all 20 passed. The retrieval
launcher passed syntax checking and a separate explicit-executable Chromium
161.0.8219.4 probe completed a synthetic page round trip. This did not repeat
the rc.105 journey or qualify external Playwright MCP. These focused results
do not establish full integration, hosted CI or live deployment success.

**Advisories.** Independent high-threshold audits exited 0. Moderate audits
exited 1 for root and web; the native tree remained at zero findings at
both thresholds. Counts below include propagation; IDs are distinct within
each tree, not additive across trees.

| Tree | Moderate affected entries, baseline → candidate | Remaining candidate paths |
| --- | --- | --- |
| Root | 29 → 20 (12 IDs) | SDK transport: frozen `hono` 4.13.13 and `@hono/node-server` 2.1.5 (DEP18-02 remains blocked). Development: Jest/reporters → `glob` 13.0.7 → `minimatch` 10.2.6 and `test-exclude` → `glob` 10.5.0 → `minimatch` 9.0.9. |
| Web | 6 → 4 (4 IDs) | Development: `@vue/test-utils` → `js-beautify` 1.15.4 → `glob` 10.5.0 → `minimatch` 9.0.9. |

Both retained `glob` lines are deprecated. Revisit when supported parents
admit fixed versions across the Node range, and assess the SDK transport
separately. An npm fix suggestion does not establish compatibility.
Jest/Istanbul still reaches `sprintf-js` 1.0.3 through `js-yaml` 3.15.3
and `argparse` 1.0.10 (`~1.0.2` for `sprintf-js`). Its absence from this
audit feed is not evidence of repair. No finding is waived.

## Fixture and evidence discipline

Use `os.tmpdir()`/`path.join` and existing mkdtemp prefixes for portable disposable
fixtures. Callers may select an existing writable short TMPDIR; workspace harness
artifacts belong under workspace `tmp/`, not live generated roots. Record exact
executable/toolchain and locks for comparisons; version strings alone do not identify
the executable. Local tests, browser fixtures, static projections and exact-SHA CI
are different evidence classes.

The [offline compaction fact/action rubric](https://github.com/salva/saivage-v3/blob/HEAD/tests/fixtures/compaction-semantic-quality.md)
retains frozen observed cases and authored controls, not live quality or changed-model
fidelity proof. Optional synthetic packing characterization uses real adapters with
synthetic completions over 250/500/1000 small rows and bounded mixed evidence/Unicode/
images:

```bash
timeout --kill-after=10s 120s node --import tsx tests/scripts/compaction-packing-characterization.ts
```

Redirect its JSONL probe/byte/fold/wall/CPU observations under workspace tmp;
synthetic waits are separate. It is not live latency, semantic-quality evidence
or a timing gate. Deployment/provider commissioning and real tutorial steps need
their own actual authorization and cannot be inferred from any profile above.
