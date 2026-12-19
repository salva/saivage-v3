# Observed source collections: prepare and adopt

Can the team find a guide after you edit it? A search hit tells you
where to look. Open the original to find out what it says now. If the
watcher is already installed, [test it against a known source](#verify-the-engine-and-original)
or [diagnose a miss](#when-the-original-and-search-disagree).

For a new installation, first qualify the native XERJ build away from the
project. Then [prepare a bundle offline](#define-and-prepare). That produces
files, not a running index. [Installing and starting the target](#authorized-installation-and-automatic-start)
is a separate decision: it starts watchers that can read the approved
trees even while Saivage is stopped.

## Select and qualify a native build

Choose a build you can reproduce. Qualify unmodified public source with the
matching compiled Saivage in a separate, disposable environment. Prefer the
latest public release at selection where feasible. Resolve the tag to a fixed
commit and record the source, toolchain, target, features and actual build
output. A moving `latest`, a version string or a successful offline prepare is
not qualification. Keep the selected executable unchanged in use: Saivage
records provenance but does not detect executable byte changes.

Use private disposable inputs and logs. Native startup logs can contain
bootstrap credentials. Verify the actual network boundary; offline model
settings don't prove absence of egress. Check the [pinned model files](#offline-model-assets), served identity,
listener ownership, readiness, authentication, initial indexing and watched
edits against originals. Unresolved ownership, timeout or incomplete evidence
blocks qualification. See the [dated build](#dated-build-and-fixture),
[fixture procedure](#reproduce-the-qualification-fixture) and
[observed hits and misses](#what-passed-on-the-selected-inputs) for one selection.

## Define and prepare

Choose only directories approved for private indexing. Don't count on
ignore rules to protect sensitive files: nested rules can override them.
With offline preparation authorized, verify the exact project, approved roots,
[qualified build](#select-and-qualify-a-native-build) and [model files](#offline-model-assets).
On [publication uncertainty](./state-adoption.md#stop-on-uncertainty) stop before
any follow-up. For these example roots create `.saivage/config/observed-collections.json`:

```json
{"format_version":1,"type":"observed-collections","collections":[
  {"name":"guides","purpose":"Find relevant source documentation","kind":"documentation","directory":"docs","include":["**/*.md"],"exclude":[]},
  {"name":"skills","purpose":"Find methods, then read originals","kind":"documentation","directory":".github/skills","include":["**/*.md"],"exclude":[]},
  {"name":"code","purpose":"Locate implementation references","kind":"code","directory":"src","include":["**/*.ts"],"exclude":["**/*.test.ts"]}
]}
```

Roots must exist, including intentionally empty roots. Identical canonical roots
share a watcher; distinct overlapping roots are rejected. Logical view edits do
not rotate prefixes. XERJ elects actual datasets, including nested repository
scopes; **never guess prefix-docs**. See the [strict fields](../reference/configuration.md#optional-observed-source-inputs).

Use actual provenance, not another build's example values. Supply `--native-release`
or `--native-source`, or both when known. Require a fresh output with existing
parent and an existing native storage base, both outside the project. A different
build requires a fresh base unused by engine or watch state. Private `.saivage`,
Git internals, engine/model/storage roots and escaping aliases are refused;
`.github/skills` is allowed.

```sh
saivage observed-collections prepare \
  --project-root /work/project --output /opt/observed-project-bundle \
  --executable /opt/xerj/bin/xerj \
  --native-release v1.0.0-rc.105 --native-source 7ba0069e4e48a1de64e81a39801f4061e472bcfb \
  --model-directory /opt/xerj/model \
  --data-directory /var/lib/observed-project --user saivage \
  --port 19880 --rest-port 19881 --grpc-port 19882
```

### Check what prepare produced

Look in the selected output for the private bundle, not search hits.
An omitted provenance field is recorded as `null`. Prepare resolves the absolute
executable path to the exact canonical path, checks for an executable regular
file, and does not read or run the binary.

Exact root metadata checks resolve aliases without walking source bodies or siblings.

The bundle contains the strict private v2 `observed-collections-native.json`,
`engine.toml`, `commands.json` with exact argv/environment, quoted watcher scripts and
instance-specific systemd units/target. Keep its selected absolute path.
Preparation does not read/copy tokens, walk sources, execute XERJ, download,
call HTTP, create indexes or operate systemd. On an outcome-unknown publication,
stop without follow-up reads, retries, cleanup or artifact inspection. File
creation uses ordinary umask.

## Authorized installation and automatic start

Before installing, match the authorized target, approved source roots,
qualified build, Saivage release and complete prepared bundle. Keep native
logs and storage private. For a different native
build, **prepare a new bundle and use a fresh native data base** unused by old
engine or watch state, even when the executable path, release and source are
unchanged. Changing only `--output` does not rotate engine/watch storage under
the supplied base. Do not replace the executable in place as a substitute for
adoption. For an existing installation, [exclude the old units first](#replacement-and-reversion).

### Bind the private key

1. Install the private descriptor at
   `.saivage/config/observed-collections-native.json`. Do not expose it through
   source, Files, logs or chat. Logical definitions are separate.
2. Install a strong private **64-character hexadecimal** token at `.saivage/config/xerj.key`, accessible
   to intended deployment/runtime users through deployment-owned controls.
   Contract: nonblank opaque text≤4096 UTF-8 bytes total, no embedded whitespace/
   controls, one optional final newline. The generated native deployment uses
   the 64-hex subset because XERJ's existing admin.key reader requires it; arbitrary
   opaque strings would trigger native key regeneration. The engine launcher
   rejects wrong shape or a different engine/client key before execution. No
   inline/URL/configurable-path token.
3. Create the exact engine/watch directories from `commands.json` / `ADOPT.txt`,
   owned by the service user. **Before starting**, link `engine_key`
   (`.../engine/admin.key`) to the installed fixed key. This is XERJ's supported
   existing-admin-key input, not a second credential family. Do not allow missing
   input to select native automatic credential generation. Preparation creates
   neither the link nor the key.
### Start the engine and watchers

1. Before enabling or starting the target, establish deployment-owned exclusion
   of unintended listeners on all three exact selected loopback ports (ES, REST
   and gRPC). If exclusion cannot be established, do not start the target.
2. Install the generated services/target and reload systemd under operational
   authority. Enable/start the target named in `ADOPT.txt`: it starts the private
   engine and all root watchers automatically. At startup the watchers read the
   fixed key into private `XERJ_API_KEY`; it never appears in argv. Keep
   scripts/flags intact. The qualification fixture checks listener ownership and
   readiness before launching watchers; the generated units do not enforce that
   gate.
3. Before any manual probe, positively verify ownership by the
   selected engine and loopback binding of all three actual listeners. This
   check does not gate the already-started watchers. Check readiness separately;
   a socket alone does not establish it. Stop if uncertain. Verify that each interface
   rejects missing/invalid auth and accepts valid auth. Use private Authorization
   headers, never URL tokens. Verify actual neural identity. Inspect actual
   catalog root/prefix/dataset associations; query a selected destination and
   read the original source to assess attribution. Empty catalog means
   initializing/unknown, not proven completely empty indexing.
4. After installing the matching inputs, start or restart the matching Saivage
   only under separate authorization. Saivage reads the private descriptor and
   key when it composes the query owner; replacing the files does not update a
   running client.

### Verify the engine and original

Require [listener ownership, readiness, authentication and actual model identity](#start-the-engine-and-watchers)
first. Pick a known passage in an approved file. For example, suppose a
guide describes cancelling just one request.

1. Use `list_observed_collections({})`. Look for the actual collection
   `name`, not its description or an inferred dataset prefix. A listing
   reports metadata, not successful searches.
2. Use the names you found. For the sample definitions one query is
   `query_observed_collections({collections:["guides","skills"],query:"cancel only the current request",intent:"conceptual",limit:10})`.
3. Follow an admitted path with ordinary `read`. Compare the original with
   the excerpt and attribution. A conceptual search can still return only
   lexical evidence, especially for small or structured files.
4. With separate authority for a known edit in the watched tree, check
   that a query finds the change and leads back to the updated original.
   That tests ongoing observation, not just initial indexing.

Use the shipped Analyst, Planner, Executor or Reviewer grants where
available, or explicit custom grants. Node ceilings and external Analyst
allowlists can still deny the operation. Oversight has no such grant.
If attribution or freshness is uncertain, use the originals with ordinary
`read`, `grep` or `glob` instead.

## When the original and search disagree

**The query failed.** Check access, readiness and the destinations that
were actually discovered. Suppose `guides` is `unavailable` and `skills`
is `initializing`. If only `guides` has a destination and its mapping
can't be read or lacks supported fields, the query fails. Including
`skills` doesn't turn failure into a successful empty search.

**The query succeeded with no hits.** With no destinations, both collections
can be `initializing` with `unknown` coverage. With destinations, a search
can succeed but find no admitted matches. Check `coverage.failed_channels`:
even a zero-hit lexical search counts as success if neural search fails.
In the [dated Python example](#what-passed-on-the-selected-inputs), a
`keyword` field matched the whole value. Marker searches missed a row
that a full-value control retrieved. A miss doesn't establish absence.

**Only some results came back.** Compare each collection's `limitations`
with `coverage.limitations`, `coverage.failed_channels` and
`coverage.candidate_limit_reached`. `metadata_unavailable` can leave
coverage unknown despite useful hits. Postfilter removals can reduce the
count without truncating output. Conversely a clipped `purpose` alone can
set `coverage.output_truncated` even in a listing.

**The result predates the edit.** A live watcher can fail a pass and wait
for another event. Check the actual root, dataset and watcher privately.
Don't force restarts on a timer or on ambiguous HTTP outcomes. Use the
updated original until [the watched-change check](#verify-the-engine-and-original)
succeeds.

### Search budgets

`limit:10` caps visible hits, not search work. Short or empty pages leave
room to search later destinations. If the shared 15-second deadline expires,
the query fails rather than returning earlier hits.

A full field response or too little budget for another neural field or
channel can set `coverage.candidate_limit_reached`. Duplicates and filtered
rows count toward 1,600 candidates. Failed searches spend their entire
allocation. Raising the hit limit doesn't recover skipped searches.

### Which excerpts can appear?

Supported excerpt carriers are native `impl`, `body` and `text`, in that precedence
order. Short-line notes/checklists may be native `text` windows rather than prose
bodies. Windows join nonblank lines and may be capped: reported coordinates remain
unavailable, not reconstructed from original reads. Plain mapped text is lexical,
not proof of a neural field. Across destinations, useful evidence can remain
available while `metadata_unavailable` discloses lost metadata and unknown coverage.

A grouped native candidate has one excerpt shared by its attributions. If its
representative or a supplied member identifies a protected raw source, the
selected configuration, a virtual-only physical card source or a reserved
publication-shaped name, Saivage omits the whole candidate before filtering its
members. This includes aliases identified by exact metadata. Neither native
ignores nor a permitted member authorizes release of that body. An independent
ordinary hit still has its own admission checks. The admitted carrier is clipped
directly; `transformed:false` describes that projection and `excerpt_truncated`
describes its cap. Postfilter loss can leave fewer hits without output
truncation. Use the admitted path to inspect the original; the excerpt is not
proof of exact source bytes.

### How watchers track changes

No manual indexes/mappings, copy pipelines/templates, dry-run/walk-only or
future-index monitor. Watchers use `--watch --no-graph --no-default-ignores
--code-analyzer code`, no symlink following or excluded-tree deep counting.
They index initially and after events, including later empty-root population.
Native ignores/visible private-name exclusions remain best effort; nested negation
may override them. Accepted private local indexing does not authorize disclosure.

## Lifetimes, resources and limits

Observation continues independently of app close/project Stop or query cancellation.
Units bind watcher/target lifetime to the engine; replacement restarts dependents
for native catch-up. Actual failures use `Restart=on-failure`, a 5-second delay and 3 starts
per 120 seconds. Review CPU/memory/task limits with unit drop-ins and size disk/inotify
limits for approved roots. Native preparation can be O(N), not O(changed bytes).

An incomplete walk or skipped incompatible file can remove a derived
observation without changing the source. Keep raw logs and payloads private.

## Replacement and reversion

The current consumer rejects the old private v1 descriptor. Logical definitions
remain v1. Adopt the matching Saivage, newly prepared private descriptor, bundle,
key binding and fresh native engine/watch storage together, under separate
authorization. For replacement or reversion, obtain separate authorization to
stop the exact old engine and watcher units and exclude their automatic restart.
Establish that they have stopped and cannot restart automatically before
installing or starting anything that would conflict with their unit names or
ports. Leave old native data and destinations untouched. Follow the [installation
and start prerequisites](#authorized-installation-and-automatic-start), including the separately authorized matching
Saivage start or restart after installing the selected inputs. Ordinary
content/ignore edits do not require a cutover.

Code rollback alone cannot consume the newer descriptor or establish native
storage compatibility. Reversion needs its own authorized, compatible selection
of Saivage, descriptor, bundle and credential binding. Switching native builds
still requires a new bundle and fresh data base, not reuse of the previous index
or watch state. There is no automated cutover, rollback, cleanup, scan or
migration. Saivage generated-state reset preserves definitions, descriptor and
key and does not own external native indexes. After replacement, [verify
the new observation against its source](#verify-the-engine-and-original).

## Dated build and fixture

On November 29, 2026 the selected latest public tag was `v1.0.0-rc.105`, commit
`7ba0069e4e48a1de64e81a39801f4061e472bcfb`. The qualification used a known build
from the full public tag tree, including `xerj-ux/` alongside `engine/`, not the
downloadable private-tree executable. With dependencies available offline, the
build used Rust/Cargo 1.100.1 on Linux x86_64, with default features
including local neural support. From `engine/`:

```sh
cargo build --offline --locked --release --target x86_64-unknown-linux-gnu -p xerj-server --bin xerj -j 8
```

The earlier tested `922921aec0d69b551ea714c40fca601eb331a759` build reported rc.98
but was not the published rc.98 at `28de5cfcb0ab5a2078ae001819fd21d8cf132f2e`,
which lacks the required incremental fix. These are dated selection facts, not a
supported-version list or a reason to fall back automatically.

### Offline model assets

Local MiniLM revision `1110a243fdf4706b3f48f1d95db1a4f5529b4d41` assets:

| File | SHA256 |
| --- | --- |
| config.json | 953f9c0d463486b10a6871cc2fd59f223b2c70184f49815e7efbcab5d8908b41 |
| tokenizer.json | be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037 |
| model.safetensors | 53aa51172d142c89d9012cce15ae4d6cc0ca6895895114379cacb4fab128d9db |

Configure neural mode/384 dimensions; expected live identity is
`c40475924188af9e851f7c38e0ed12acf92106cb2f6582bbb80ee7282c790d24`.
Validate it on the actual engine. Assets remain immutable while running; no
runtime model download or feature-hash fallback is configured. [Offline prepare](#define-and-prepare)
checks all three file hashes; served model identity is a separate check.

### Reproduce the qualification fixture

This opt-in launcher is specific to the [dated build](#dated-build-and-fixture).
Before using `--public-locked-build`, independently establish that `--binary`
is the output of that reviewed complete public tree and unmodified locked default
build. The flag records operator confirmation; it does not attest the executable.
A different build needs its own qualification, not a replay with false provenance.

Use only the launcher's fresh synthetic fixture with private scratch and
isolated loopback, never a live project's data, keys or listeners. Keep raw
native logs, payloads, headers and credentials private. A timeout, unresolved
ownership or incomplete observation is not a pass. If publication or namespace
settlement is unknown, stop without inspecting, retrying or cleaning up the
affected artifacts.

Run as a non-root user on Linux x86_64 with Python 3, bubblewrap and working user,
network and PID namespaces, Linux inotify, and `libxxhash.so.0`. The launcher
needs its private workspace scratch location (`WORK` in `qualify.py`) writable,
and the host tools, libraries and fonts it binds (including `ip` and `git`).
Use Node 24.22.0 and a matching compiled Saivage checkout with installed
dependencies, including Playwright 1.66.1. Supply Chromium 161.0.8219.4 with its
support files. `--release` names that compiled **Saivage checkout**, not the
XERJ tag. Run from the Saivage repository root, using absolute input paths:

```sh
python3 tests/retrieval/native/qualify.py \
  --node /absolute/path/to/node \
  --binary /absolute/path/to/xerj \
  --model /absolute/path/to/minilm-assets \
  --release /absolute/path/to/compiled-saivage-checkout \
  --chromium /absolute/path/to/chromium \
  --public-locked-build
```

### What passed on the selected inputs

The recorded run used Playwright 1.64.1 and Chromium 156.0.8078.4. The newer
versions above are prerequisites for replay with the current launcher, not
evidence that the full journey was repeated.

The fixture distinguished a running engine from a working search. In
particular, Python body-marker searches missed on both live and restarted
views. Don't treat the other successes as proof of general recall.

The initial run stopped at restart: the owned ES listener returned 503 on the
first missing-auth probe, before a key was sent to the restarted listener. The
fixture was corrected to check startup readiness separately from socket
ownership. The full fresh run then passed with the same selected build, all
pinned model hashes matching and the expected offline model identity served.
On launch and restart it verified owner identity and missing, wrong and valid
authentication on ES, REST and gRPC.

The compiled tools returned the exact nested short-line TXT reference and
original read both initially and after a watched edit. The fixture verified
lexical-only evidence and, separately, a same-call neural row attributed to the
active embedder confirmed by the Console. It checked native no-follow at initial
indexing, live alias admission and a later outside-child edit, including
directory subscription checks. One paired, validated pass replaced the Python
and sibling selections: native body and function changes converged, and the
compiled function and sibling references led to exact original reads, without
stale public excerpts. Late empty-root bootstrap and population, clean same-data
fixture restart with offline edit catch-up, and owned cleanup also passed.

The live and restarted Python body-marker queries were **misses**. On each
closed fixture view, the declared `keyword` field rewrote `match` to whole-value
matching. The complete compound and isolated marker requests missed the row,
and one full-value control retrieved that same row. That diagnostic is not a
product hit or a general recall guarantee. The separate
[named Chromium preview check](../validation.md#observed-result-navigation)
passed with synthetic result and original-file data. Neither result qualifies
other builds, promises general indexing coverage, or changes an installation.
