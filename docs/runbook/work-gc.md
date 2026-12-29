# Explicit work garbage collection

Short of space? Preview how much card work Saivage could remove before you
decide whether the loss is worth it. If the large files are global Webfetch
stashes or non-card captures, this command won't help. There's no wider mode.

Only regular files under `.saivage/work/cards/<card-id>/` on a live card
reached through current membership and now `done` or `cancelled` can qualify.
`project` counts too. A cancelled child can qualify under a running parent;
pausing or stopping execution doesn't change eligibility. Even a qualifying
card can [keep every file](#a-completed-preview-that-selects-nothing).

## Preview first, delete separately

On [publication, deletion-durability or release uncertainty](./state-adoption.md#stop-on-uncertainty),
stop immediately without follow-up, including readback, logging, cleanup,
hold or lock release or resume. Otherwise identify the project root and
matching release. Preview needs no backup, but it can hold up live work.
Check the [lifecycle lock](./runtime-control.md#five-ownership-outcomes)
to find out which procedure applies.

- **Verified live owner:** use only its published endpoint and auth mode,
  never a URL token. Running work must park; paused must be fully paused,
  stopped genuinely stopped. Wait for accepted Analyst, external and Oversight
  work to settle. Keep unrelated writers quiescent; Pause is not a filesystem
  freeze. Unresolved native source ownership blocks. No concurrent GC.
  [Observe online progress](#observe-an-online-collection) separately.
- **Missing lock only:** follow [offline exclusion and input checks](#without-a-server-owner).
  Stop the service, prevent restart and exclude all writers throughout. Confirm
  `GC OFFLINE QUIESCENT <canonical-project-root>` interactively only when true.
  Even preview acquires and releases the bound lock. Mistaken exclusion risks
  irreversible loss. Offline GC uses the selected root's `.saivage/saivage.yaml`
  and the CLI process's interpolation environment, not [Start's selectors](../reference/configuration.md#command-specific-input-selection).
  Before relying on preview, privately compare effective workflows and operational
  dependencies with the intended service. Offline GC cannot detect that mismatch.
  For names use a [private offline list](#list-selected-files-offline).
- **Other lock outcome or unavailable endpoint:** stop. No takeover or offline
  fallback after delegation failure.

### Choose the question

From the identified project root, preview with a per-file minimum of
400000000 logical bytes and no optional cutoff or remaining-byte target:

```bash
saivage gc-work --dry-run --min-file-bytes 400000000
```

Or preview a strict mtime cutoff, inclusive minimum and best-effort target
for accounted logical bytes **remaining**, not bytes freed:

```bash
saivage gc-work --dry-run --before 2026-10-01T00:00:00Z --min-file-bytes 400000000 --target-bytes 1073741824
```

### Decide from the result

Wait for the final JSON. Online, the initiating POST must receive a valid
terminal frame **and EOF**. Offline, the CLI reports after successful lock
release. Silence, stderr progress and idle status aren't results. There's
no elapsed deadline. While waiting, [check online progress separately](#observe-an-online-collection).
If the response is missing or malformed, stop; don't replay the request.

Read `disposition` and `restoration` before the byte counts:

- `refused` with `result:null` gives **no accounting**, not a zero selection.
  Check the [failure reason](#when-the-collection-stops-early).
- `interrupted` gives incomplete accounting. Stop here. If this was a
  delete, known deletions stand even after cancellation.
- `completed` in `dry_run` mode lets you compare `would_delete_count` and
  `would_delete_logical_bytes` with the amount you need. Check `retained`
  for files left out and `accounted_target_shortfall` for excess remaining
  above the target. Without a target the shortfall is null.

Only `resumed` reports that GC restored the same Run it paused. Don't
infer a Resume or issue a Run from `not_acquired` or `not_resumed`.
Check [what happened to execution](#did-work-resume) independently.

### A completed preview that selects nothing

Suppose the second preview runs offline. The only observed file is
1,200,000,000 bytes on a `done` card, older than the cutoff. It's well
above the 400,000,000-byte minimum. But one of the card's configured
sessions hasn't compacted yet. There's no common time boundary for
deleting old files, so the entire card area stays.

```json
{
  "mode": "dry_run",
  "disposition": "completed",
  "reason": "completed",
  "restoration": "not_resumed",
  "failure": null,
  "result": {
    "mode": "dry_run",
    "observed_count": 1,
    "observed_logical_bytes": 1200000000,
    "opaque_entries": 0,
    "whole_work_size_known": false,
    "first_global_protection": null,
    "retained": {
      "protected": 1,
      "recent": 0,
      "stale": 0,
      "opaque": 0,
      "target": 0,
      "below_min_file_bytes": 0
    },
    "would_delete_count": 0,
    "would_delete_logical_bytes": 0,
    "deleted_count": 0,
    "deleted_logical_bytes": 0,
    "expected_accounted_logical_bytes_remaining": 1200000000,
    "accounted_target_shortfall": 126258176
  }
}
```

Here `first_global_protection:null` means GC established no [whole-work
mark](#interpret-whole-work-protection). It doesn't mean all files were
eligible. `protected:1` accounts for the
file before size is tested. Lowering the minimum won't help. Here we know
about the session; **the counts alone don't identify the cause**. With
nothing selected, the excess is 1,200,000,000 − 1,073,741,824 =
126,258,176 logical bytes. Even zero shortfall wouldn't certify free space.

### Decide whether to delete

If preview can't help, stop there. Otherwise check [why files may be
missed](#selection-risks-and-filters) and [how to name a dependency](#record-a-concrete-dependency).
A new file with an old mtime, Git metadata or a file mentioned only in
history, a script or a broken receipt can be lost. Preserve irreplaceable
files separately and consider a preserved backup. The collector keeps
directories, publication temporaries, attic, backups and canonical history,
not necessarily the files that history points to.

**Deletion is irreversible.** Code rollback can't restore the bytes.
Get separate authorization for that loss after reviewing a matching preview.
Re-establish the [live or offline gates](#preview-first-delete-separately).
Offline, [compare effective inputs again](#without-a-server-owner); if
incomplete or unresolved, don't delete. Selection starts over, so even
the same filters can choose different files. This command corresponds
only to the second preview:

```bash
saivage gc-work --delete --before 2026-10-01T00:00:00Z --min-file-bytes 400000000 --target-bytes 1073741824
```

Read the [final response](#decide-from-the-result), this time in `delete`
mode. Check `deleted_count`, `deleted_logical_bytes`, shortfall and
restoration. Known partial deletions stand. Never replay a lost response.
[Return to operator tasks](./index.md#choose-the-safe-next-task).

## What protects work

First check the card's **horizon**. Take the earliest current compacted
genesis time across its distinct configured card-session agents. If there
are none, or even one session is empty or has ordinary or restarted
genesis, there's no horizon. All that card's work stays. Otherwise the file's
mtime must be strictly earlier. Missing required indexes are failures,
not empty sessions.

A conversation restart deletes no files and gives that session no horizon
until real compaction. GC still considers its retained instructions and
later semantic messages, but there's no summary. A reference left only in
earlier dialogue no longer protects even another card's files. Before a
restart, preserve needed outputs and their concrete references in current
authorized records. History alone won't prevent irreversible loss in a
separately authorized collection.

Next consider references across the whole project. Even a running card
whose files can't be collected can protect another card's work.

Retention follows current semantic use, not the union of historical references.
After separately authorized deletion, historical-only attachments on qualifying cards may be
irretrievably unavailable even though canonical card, record, conversation and
execution histories remain unchanged. Current content can protect concrete files
or directory subtrees in a specific card's work area, even if they are old.
Mentions of the work root, its ancestors, `cards`, a card root or its reserved
`tmp`/`processes` roots do not protect all files below them.
For example, `.saivage/work/cards/card-n/tmp/` does not preserve its contents,
but `.saivage/work/cards/card-n/tmp/foo` and `.saivage/work/cards/card-n/foo`
can protect that file or subtree. A specific capture directory under a card's
`processes` can also qualify. The rule applies to prose, structured paths and
locators, including bounded alias interpretations. Even a current exact Webfetch
`content_url` to global `tmp/stash`, or a running process's URL to a global
capture, gives those bytes no advisory mark. GC excludes them regardless of
marks; a displayed URL does not guarantee availability. Operational dependencies, unfinished execution
selections and process owners independently protect their selected scopes,
including applicable global files and roots. Commissioned
Git source roots are filters, not blanket work protection: a commissioned `.`
does not override the `.saivage` source exclusion. No reclamation or historical
availability is promised. External command directories aren't inventoried;
their task owner handles any separate cleanup.

### Record a concrete dependency

In current content that GC uses, give the full locator of the needed file or
concrete directory, for example
`{"path":"work:///cards/card-n/tmp/foo/report.md"}`. In prose, delimit the
complete locator with backticks, or use a complete slash-bearing native path
such as `./logs/report.md`. In card content, GC tries that relative path under
the originating card's work root and its `tmp`, and nowhere else implicitly.
A filename such as `report.md` or a naked wildcard such as `*.md` is not a prose
reference, even in quotes.
A structured whole path field can carry a basename. An ordinary relative exact
path uses `cwd` when supplied, regardless of `directory`, and does not fall
back to the implicit bases if that `cwd` yields no bounded in-card target.
Scope metadata alone does not select a subtree. Use a complete locator when
the relative base is unclear. Global content has no implicit base, not even the
`project` card. From either card or global content, an explicit native path
like `./.saivage/work/cards/card-e/tmp/report.md` names that card using the project
root. A supported exact locator, an absolute path or a bounded alias can also
name a specific card other than the originating one.

#### What does a receipt protect?

For `resolve_workspace_url`, GC considers the call's `url` once as an advisory
locator only if its spelling passes the resolver's filesystem syntax
(`project:///`, `work:///`, `system:///`, `tmp:///` or `cardwork:///`).
From a successful result recorded as executed, GC considers the returned `path`
once as literal native data. It ignores the derived `directory` of a file
result, so that field does not protect siblings. The tool name alone supplies
no execution evidence; neither slot is a required receipt or extends protection
to global work. Independent content and failed-result handling are unchanged.

Even an executed, successful save is only a suggestion for GC. For `write`,
GC considers `data.target`. For a `webfetch` save to `workspace_file`, it
considers `data.saved_as` and `data.write.data.target` separately. For example,
if `data.saved_as` is missing or has a bad percent escape, a valid cardwork
target in `data.write.data.target` can still protect its file, and vice versa.
If both name different eligible paths, both can receive protection. GC skips
non-text values and never tries a bad `cardwork_url` as a native path, prose,
part of a path or a pattern. If alias lookup fails, GC can still protect the
literal path it can bound, but not an unknown alias target.

#### Literal names versus patterns

A whole canonical `cardwork:///card-n/public/case%3F.ts` names `case?.ts`,
not its neighbors. In the same directory, `case%2A.ts` names `case*.ts` and
`case%253F.ts` names `case%3F.ts`. In structured content or a filesystem `glob`
call, a whole cardwork `pattern` is an exact suggestion independent of the match
scope. A logical `record:///` glob call contributes no work matcher or exact mark
from its pattern. Delimit a locator at the end of a sentence:
a trailing period in bare cardwork prose can be part of the filename. If a
cardwork locator appears inside a URL query value, encode the inner `%` again:
the inner `%3F` travels as `%253F` in that query.

For a relative structured matcher, GC uses `directory` first, then `cwd` if
`directory` is absent, then the implicit bases only if neither is supplied.
An explicit scope that cannot yield a bounded in-card match scope does not
fall back to the implicit bases. For example, pair `directory: "cardwork:///card-n/public"` with
`pattern: "case?.ts"` in structured content. In card content, `directory: "logs"`
with `pattern: "*.log"` searches the `logs` directories under the card work root
and card `tmp`; prose `reports/*.md` likewise has card-local bases. Neither
relative example has a base in global content. An explicit pattern such as
`./.saivage/work/cards/card-e/tmp/*.log` can work from either source.
`.saivage/work/cards/*/tmp/foo` and `work:///cards/**/foo` contribute nothing:
the fixed prefix must reach a specific card before the first wildcard.
GC resolves bounded lexical and alias spellings of an explicit scope with that
fixed prefix; it does not substitute a card-local default for an unresolved
directory. For example, an absolute alias to `cards/card-e/tmp/nested` paired
with `../*.log` can match logs directly under that card's `tmp`.

#### Why a broader match can protect less

`*` and `?` stay within a segment; a whole `**` segment crosses levels. Matching
uses inventory names relative to the effective scope. GC starts counting if a
candidate file matches directly or through an ancestor, is not already marked
by the resolver, and is strictly older than `--before` if supplied. Neither card
status nor horizon filters this check or the count: even a file on a running
card can open the count. GC counts distinct
matches, including recent and already protected entries.
Entries outside the scope and the scope itself do not count. Administrative
children can count without protecting anything. For example, `*` scoped to a
card root with 49 concrete children plus `tmp` counts 50: the concrete children
are marked, but an unmatched file under `tmp` does not gain protection. With
50 concrete children plus `tmp`, the count reaches 51 and the matcher marks
nothing. Zero matches also add nothing. At 1–50 matches a marked concrete
directory protects its subtree; an independent exact reference is unaffected
by the matcher cutoff.

#### Search calls versus their results

Tool calls and their results can contribute separately under these advisory
rules. They do not change project-relative tool execution. A concrete explicit
in-card `grep.path` can protect a subtree even with a filename filter or empty
results. An omitted `grep.path` adds no subtree mark. `glob.directory`
supplies search scope, not subtree protection, though an explicit file there
can itself be protected. GC's ability to bound an advisory directory does not
mean the tool accepts it. Complete search-result paths are separate suggestions
as received; the 50/51 cutoff on the call's matcher is not a count of returned
items. A complete display can already have changed through normalization,
packing or redaction. GC neither reconstructs original bytes nor treats byte
slices as paths.

## Selection risks and filters

To explain a retained file, follow the checks in order. Each processed
file counts once. GC works oldest mtime first, breaking ties by relative
path. It doesn't select from a partial view of required protections.

1. Whole-work protection counts as `protected`. Otherwise if all files
   are at or after `--before`, marking can be skipped and all count as `recent`.
2. In a normal pass, global files are `protected`. Unreached or tombstoned
   owners count as `opaque`. For a reached card, any status except `done`
   or `cancelled`, a matching protection, no [horizon](#what-protects-work)
   or mtime at or after it counts as `protected`.
3. Files at or after the optional cutoff are `recent`. Files that fail
   the fresh identity check (including ctime) are `stale`.
4. Test size (`below_min_file_bytes`) before checking whether the target
   is already met (`target`). Only the remainder can be selected.

### Checkouts and old paths

Card `run_command` lazily creates `public` and `repos` under
`.saivage/work/cards/<card-id>/`. `SAIVAGE_CARD_PUBLIC_ROOT` and
`SAIVAGE_CARD_SHELL_ROOT` both name `public`. The two areas are ordinary concrete work.
Their existence does not protect files, though the card's compaction horizon and
other existing protections may. On qualifying cards, old unprotected checkout
files, including Git metadata, can be reclaimed. A clone is not a backup. Prefer exact references to
needed artifacts or purpose-named subtrees rather than the whole area. GC keeps
directories; completion, re-entry and startup perform no automatic cleanup.
Task-owned explicit cleanup remains permitted; separately consented generated-state
reset includes the whole work root.

After [external pathname adoption](./state-adoption.md#card-workspace-pathname-adoption),
GC does not inventory the legacy `shell` symlink as another subtree. A recognized
exact old path such as `work:///cards/project/shell/install-check/result.ts` can
protect its resolved target. An exact scope `work:///cards/project/shell` paired
with the relative pattern `install-check/result.ts` resolves to the new directory,
subject to the usual matching rules. But `shell*/install-check/result.ts` under
`work:///cards/project` matches physical names, not aliases: it can stop protecting
the file now under `public`. A working legacy lookup is not proof of retention.
Assess reliance using only bounded, already-established evidence; do not scan
for unseen dependencies. If required work is known to rely solely on an old-name
glob for protection, block cutover unless a separately authorized normal current
reference protecting that work is established under the linked adoption procedure.

### Choose age, minimum and target

The [preview examples](#preview-first-delete-separately) are not universal thresholds. Omit `--before`
to remove the optional cutoff; card status and horizon still apply. Otherwise it must be
RFC3339 with an explicit zone and regular-file **mtime must be strictly earlier**.
Equality/newer files remain.

`--min-file-bytes` tests each otherwise eligible regular file's inventoried
**logical length**, not allocated disk blocks or free space. A file exactly at the
minimum qualifies on size, unlike a file whose mtime equals the cutoff. Zero
allows empty files to qualify; omission leaves selection unfiltered by size.
Existing age, protection and fresh identity checks still apply.

`--target-bytes` is a best-effort target for **accounted logical bytes remaining**,
not a per-file minimum or desired bytes freed. Omit it to select all eligible
files. Oldest mtime comes first, with relative-path tie-break. Both byte options
take nonnegative safe integers.

The clock is mtime, not access time or ctime. Preserving an old mtime can
make a newly introduced, still-needed file eligible.

### Which shell references can be missed?

GC does not infer references from `run_command`'s `command`, `shell.run`'s
`config.script` (including literal wrappers in node actions and the
`afterActivationCommit` hook), execution scripts or launcher argv. It considers
`run_command`'s `cwd`, action cwd, artifacts, environment literals and literal
`inputs.args`, as well as configured MCP stdio program and argument values, under
their respective content or operational protection rules.
Explicitly shell-labelled Markdown fences (`sh`, `bash`, `shell`, `zsh`,
case-insensitive first info token) are masked using matching delimiters; an
unclosed fence masks the remaining body. Surrounding prose, unlabelled blocks,
inline backticks and non-shell text still receive ordinary inference, including
complete slash-bearing paths, supported locators and nested structured references.
Unlabelled snippets are not classified as shell; their lexical references can still
protect work. Otherwise eligible card files referenced only by excluded shell
syntax can be deleted.

### Why preview and deletion can differ

Omitting both effect flags is exactly `--dry-run`. Combining `--dry-run` and
`--delete` fails before a runtime request. An offline preview can also
[list the selected files](#list-selected-files-offline); `--list-files` cannot
be combined with `--delete`. Unknown options, invalid values and duplicate options
fail. There is no saved selection, preview replay or confirmation token. A later
delete starts with a new inventory and uses fresh card statuses, horizons,
references and identity checks. Reopening a `done` card to `changed` excludes
its files even if the preview selected them. A new qualifying reference can
also protect a formerly eligible file. Conversely, if the only reference
breaks after preview, a fresh delete can permanently remove the file even
while the current conversation still contains the save receipt.

Neither preview nor an age cutoff proves selected files are unneeded. Prose
inference can miss a space-containing path in programming-language quote syntax
or a filename with line breaks. Decoded CR/LF quotations are inspected for nested
references rather than taken as one filename. Use a structured whole path or
an exact locator instead. If losing a file would be unacceptable, preserve it
separately before authorizing deletion. A delete can permanently remove needed
card work missed by inference, discarded at the match cutoff or shown only in
lossy output. There is no estimated
error rate or rollback. [Return to the deletion decision](#decide-whether-to-delete).

### How the CLI selects the owner

Without `--list-files`, the CLI delegates only through the verified live lifecycle
lock's published endpoint/auth mode. Listing refuses a verified live owner before
any HTTP request, even if project execution is stopped. Dead/malformed/indeterminate
ownership or, for delegation, an unavailable control endpoint refuses.
Only a missing lock selects the [offline procedure](#without-a-server-owner);
there is no fallback after delegation failure, endpoint rediscovery, lock
takeover, automatic start or Run. Bearer mode uses the existing private
`SAIVAGE_API_TOKEN` contract, never a URL token. See
[ownership outcomes](./runtime-control.md#five-ownership-outcomes).
Online collection requires an actually paused frontier or genuinely stopped project.
A running entry first requests pause; starting, closing, already-pausing or unresolved
ownership transitions refuse. Stopped entry creates no gate waiter, activation or Run.
Online shell background invocation is sufficient if desired; redirect output outside
work. There is no job-control API, agent tool or UI button, and a second
concurrent GC receives busy rejection.

## Observe an online collection

If output goes quiet, use a separate HTTP request to make one
`GET /api/runtime/gc-work/status` against the verified online control endpoint.
Check the installed release and the verified live owner's published endpoint
and auth mode; do not guess an address or follow redirects. Use the existing
operator bearer credential through your client's private `Authorization` header
handling. Keep it out of URLs, command arguments, shell history, traces and logs.
The diagnostic requires enabled bearer authentication; a server with authentication
disabled returns 403. Do not weaken or change authentication to make the request.
A bounded wait on this GET limits only the observation, not the collection.

In a 200 response, `active` describes the last checkpoint of the currently
observed task, even if the initiating POST drops progress or no stream is attached.
Within one admission, rising `counters.reference_visits` shows measured reference
work in 256-visit batches even when `counters.inspected_records` is flat. Those
visits are not completed records or matches. The GET has no admission identity:
samples alone cannot prove they came from the same invocation.
`elapsed_ms - last_checkpoint_elapsed_ms` is the age of the last checkpoint in
that snapshot. Only when the samples are known to be from the same admission,
compare `last_checkpoint_elapsed_ms` directly: a higher offset shows a newer
checkpoint, even if its age has grown. Checkpoint age does not tell you whether
GC has stalled or whether the named substep is still running. A `/health`
200 means only that HTTP answered. Synchronous work can delay HTTP observations.
See the [status contract](../spec/system-specification.md#online-work-gc-status).

If HTTP cannot answer, the fallback is a bounded, external, read-only process
observation. In the correct service namespace, verify the exact service unit
and its positive `MainPID` (for example, with
`systemctl show --property=Id,MainPID -- <verified-unit>`). If ownership is
unambiguous, take at most two `ps -p <pid> -o pid=,stat=,time=` samples a few
seconds apart and verify the same unit and process owner afterward. Do not read
argv, environment or logs, attach, profile or send signals. Process presence or
CPU movement does not establish GC advancement. Absence, changed or unknown
ownership, or a failed GET does not establish the prior outcome. Do not start
another collector, cancel, restart or inspect artifacts to settle that outcome.

`{"active":null}` means no task is currently observed, not that a particular
attempt finished or had no effects. Ordinary settlement clears status before
terminal delivery, so the initiating POST may still be draining. Only that POST's
valid terminal frame plus EOF establishes its reported outcome.

## Without a server owner

Require a missing lifecycle lock. Stop the exact service, exclude automatic restarts and establish that no managed or
unrelated writer can affect this project throughout the command. Unknown writer
state must refuse. Both preview and delete require a terminal and the exact phrase
`GC OFFLINE QUIESCENT <canonical-project-root>` displayed by the CLI. Mistaken
exclusion can destroy needed data. There is no unattended confirmation flag.

**Check which inputs protect files.** `gc-work` selects the nearest ancestor
of the working directory (including itself) containing `.saivage/saivage.yaml`
and canonicalizes that root. Offline it uses that YAML with the invoking CLI
process's interpolation environment. Start's `--project-root`, `--config`,
`SAIVAGE_PROJECT_ROOT` and `SAIVAGE_CONFIG` do not select offline GC inputs.
See the [command-selection matrix](../reference/configuration.md#command-specific-input-selection).

Before relying on a preview or file list, and again before authorizing deletion,
privately compare the effective workflows and operational dependencies with
those of the intended service. Online GC checks fresh inputs against the running
configuration and workflows; offline GC has no running instance to compare.
For example, an MCP stdio script named only in an alternate service YAML can
appear in an offline preview and be deleted if otherwise eligible. Even identical
YAML can resolve differently under another environment. If the comparison is
incomplete or differences remain unresolved, stop short of deletion. Do not
copy service configuration over the canonical file.

After confirmation, the CLI exclusively acquires the existing **bound** lifecycle
lock with null endpoint; identity must already exist. It loads the canonical YAML,
workflows and prompt closure and uses the same collector, without server/provider/MCP,
Git commissioning, init or recovery. Valid running cards, current unmatched calls
and unfinished native attempts stay unchanged and protect current selections. A missing
lock is not proof of process containment; safety depends on maintained operator
quiescence. Competing acquisition refuses, never reroutes. Preview also publishes
and releases this lock, but performs no collector file effects. Offline GC has no
status service. Its stderr progress is lossy; external process sampling cannot
recover a checkpoint. The normal final response is one stdout JSON line after
successful lock release; [listing mode](#list-selected-files-offline) uses different streams.
Command death while holding the lock may leave an abandoned lock requiring the
separate manual procedure; never remove it automatically. Successful GC does not
certify whole-project startup compatibility or authorize start/Run.

### List selected files offline

Require a missing lock and [offline exclusion, confirmation and input checks](#without-a-server-owner).
A live owner blocks listing even with execution stopped. Keep paths private,
even escaped. For capture, verify a private directory outside the managed project
and open a fresh destination exclusively, failing on any collision. If that cannot
be established, do not capture. Route only stdout there; leave stdin on the
terminal and stderr visible or drained privately. Never use shared logs.

To see which files an offline preview selected, run `saivage gc-work --list-files`
from the identified project root using the matching release. Dry-run is the
default; explicit `--dry-run` and any combination of `--before`, `--min-file-bytes`
and `--target-bytes` also work. Listing uses the same fresh selection as
any preview: only eligible files on reached `done` or `cancelled` cards appear.

Check the command's exit status, not whether the destination exists or looks complete.

Stdout contains only the files selected for hypothetical removal, in selection
order, one path relative to `.saivage/work` per LF-terminated line. Zero selected
files means empty stdout. Ordinary characters and spaces stay as they are;
literal backslashes are doubled. C0 and C1 controls (including DEL), Unicode
format controls, and line and paragraph separators use visible `\u{hex}` escapes
with lowercase hex digits (for example, `\u{a}` for a newline in a name).
These are path strings, not file contents or shell arguments.

The CLI starts the list only after completed selection, successful lock release
and prompt/signal cleanup. It checks stdout one line at a time. Disclosures, the
prompt and lossy progress stay on stderr. The CLI attempts to write the unchanged
final response JSON to stderr. For a completed preview, it does so only after
all stdout writes have succeeded. A noncompleted collection exits unsuccessfully
and emits no names.
If stdout delivery fails or is interrupted, the command exits unsuccessfully
without completion JSON; already written bytes can remain as an incomplete
prefix, even ending mid-line. Do not use such a prefix as a complete list.

Exit zero establishes completed selection, successful lock release and successful
writes to stdout. It does not prove stderr receipt, downstream consumption or
durable capture. An unread stderr pipe can delay exit even after lock release
and the last stdout line; handling a broken stderr pipe does not make stderr
nonblocking or give delivery a time limit. Progress counts are transient
observations, and the completed names describe only this preview. The list is
not a delete input: a separately authorized delete makes a fresh selection, which
may differ.

## What happens during either mode

1. Inventory covers approved work project-wide, including global work and cards
   of every status. It yields between synchronous ordinary-work reads; online execution may
   continue during inventory. Candidate contents are not read; inventory is not deletion authority.
   Unknown categories, symlinks and ambiguous filesystem boundaries remain opaque.
2. Online, one private Supervisor hold rejects new Analyst submissions, independent
   mutations/MCP lifecycle calls and **all** Start/Resume sources. Accepted Analyst
   and external work finishes naturally; GC does not cancel their provider/tool
   work. Actual project parking (or genuinely stopped execution), complete owner settlement and the cancelled
   Oversight check precede marking. Already active independent HTTP MCP lifecycle
   calls/reconciliation refuse this attempt before pause, rather than being joined
   or automatically retried. Read-only views and project Stop remain available.
3. Under the settled hold or offline exclusion, fresh GC-only projections read
   current linked membership and selections, not predecessors, old segments or a
   complete history/native audit. GC pairs each reached live card's current
   lifecycle status with its horizon. Even if only global or excluded-card files
   are old, marking and required checks still apply. Global content and cards
   that cannot lose files can still protect files on another card. Marking uses
   current card content and pending message bodies; selected record baseline, open
   draft and latest accepted content; current conversation effective summary,
   retained protected instruction contents and semantic source-row payloads; and
   unfinished execution artifact/capture/private-index selections. Existing retained
   process captures and operational dependencies also protect their existing scopes.
   For each current tool result, GC considers the full top-level `guidance`
   once as advisory text, including on failures and process results. A repeat
   hidden from a model request still counts. Malformed guidance blocks collection;
   visibility metadata grants no retention or deletion authority.
   Content file/directory and known alias references follow the
   [concrete-artifact rule](#what-protects-work).
   Historical content, internal observations and producer provenance
   alone do not. Required JSON, selections, framing, classifications and unfinished
   associations must decode; invalid required data refuses without truncation.
   Unrelated malformed fields in valid JSON need not refuse. Ordinary readers remain strict.
   Unresolved native source continuations refuse; GC performs no Git inspection,
   checkpoint or return to force settlement. Corrupt/missing required selections or torn tails refuse without repair.
   Unknown surviving process/service write footprints retain all potentially
   affected work or refuse collection; Pause is not an OS filesystem freeze.
   Unrelated human/program writers must be quiescent in the affected domain. Empty or
   entirely recent inventory or genuine whole-work protection can skip remaining
   projections; completion does not certify canonical integrity.
4. Only at final selection does GC test the status of the card whose work area
   physically contains the file. It checks protections, age, fresh identity
   (including mtime/ctime), size, target and cancellation before removal. Changed,
   replaced, disappeared or newly created files are not substituted or recrawled.
   Preview records hypothetical removals only; delete unlinks eligible regular
   files and accounts only known successes. Reserved `.saivage-tmp` entries are
   skipped before inspection/accounting, never collected.

Only confirmed deletion can add project notice rows. GC writes no manifest
or durable operation report. The feed, session cursors and prepared notices
do not protect files. Preview performs no collector file effects. Accepted operations can still finish
during settling and ordinary execution can resume afterward: preview does not make
the entire live application read-only. Offline collection instead uses the bound
lock and [operator exclusion](#without-a-server-owner). There is no GC elapsed maintenance/header/body/
total-request deadline or duration setting; connection establishment remains finite.
Nested extraction and candidate loops yield cooperatively, but individual synchronous
reads, JSON parsing and regex operations are indivisible. No cancellation latency
or throughput is promised. An unbounded content suggestion contributes no
protection and does not refuse GC. For example, a malformed `tmp:///project/bad%ZZ`
scope in a call or its diagnostic echo adds no fallback matches. GC does not guess
from `${base}/report.md` or follow an unresolvable alias to an assumed target.
It keeps independent bounded marks. Long or decoded multiline quotations do not
grant blanket protection; a complete, bounded reference found inside them can
still protect its own target.

## Results, cancellation and restoration

For the first decision, [read the preview](#decide-from-the-result).
The details below distinguish progress from a complete response.

### Did the affected cards get a notice?

Check `result.deletion_notices` whenever `deleted_count` is positive,
even on interruption or when all deleted files were empty. Otherwise the
field is absent. Use matching server, CLI and browser versions.

* `published` means one batch covers the confirmed removals, not that GC
  completed or that anyone saw it. Only agents on each file's physical
  owner card can receive that card's summary on later ordinary model calls.
  No card is reopened; a cancelled card may never use it.
* `failed` means GC was interrupted and publication failed. **The reported
  removals still stand.** A notice failure alone gives `collection_failed`;
  an earlier failure or cancellation can still determine the reason. Don't
  repeat deletion to obtain notices. Code rollback cannot restore the files.

Each summary counts files and logical bytes and gives up to five complete
paths relative to that card's work root, each at most 128 UTF-8 bytes.
Protected, ambiguous, control-bearing and oversized names are omitted, not
shortened. `omitted_count` includes every file not shown. Examples are
untrusted names, not contents, commands or proof of current absence. The
terminal response doesn't list owners or examples.

### Read progress without treating it as completion

Progress goes to **stderr**, as concise newline-delimited text. Except in
[`--list-files` mode](#list-selected-files-offline), final **stdout** is exactly
one JSON response line after successful settlement (offline: after lock release).
Offline disclosure and the exact confirmation prompt also use stderr. For example,
redirect stdout to a result file outside work while watching stderr.
Observations are transient, lossy and throttled: phase changes emit immediately,
count updates at most once per second in existing work loops. There are no timers,
heartbeats, percentages, ETA or known total-work denominators. Slow/broken stderr
can drop observations. Dropping progress does not itself cancel collection or
suppress the final response.

POST progress frames and CLI stderr use `inventory`, online-only `settling`,
`retention_marking`, and `selection`. Inventory is not a settled hold; settling
describes an attempt to park/join owners, not completed exclusion. Offline initial configuration loading
still precedes inventory. Elapsed milliseconds use an operation-local monotonic
clock. Optional cumulative counts/logical bytes describe work already observed:
inventory's accounted files/opaque entries; completed necessary card, record and
session projections; classified candidates; hypothetical preview removals or
known-success deletions. Omitted means not yet observed/applicable; zero means
observed zero. They contain no paths, identities or content, and do not change
selection or certify completion. An indivisible synchronous read can be silent;
the last phase can include later settlement/release silence.
`inspected_cards` counts completed reached active cards, not tombstones;
`inspected_records` counts completed selected-record projections, not absent lazy
records; `inspected_sessions` counts completed necessary session projections. These
are not validation certificates. Inventory skips reserved temporary entries without counting them.

### Interpret whole-work protection

Every POST progress snapshot, active GET status and non-null final/partial result
includes `first_global_protection`: null or exactly `{reason,source}`. The first sufficient
global protection is retained for this attempt; it is neither the sole cause nor a
ranked cause, and encounter ordering need not be stable between attempts:

* `process_owner_uncertain`: process ownership has an unresolved footprint.
  Its source is `process_owner`.
* `operational_root`: an operational dependency selects work or an ancestor.
  Its source is `process_capture`, `unfinished_execution`, `workflow_input` or
  `operational_input`.

These fixed labels disclose no path,
card/session/record identity, token, content, object key, config value or exception.
CLI stderr renders, for example,
`first_global_protection=reason:process_owner_uncertain,source:process_owner`;
final JSON uses `"first_global_protection":{"reason":"process_owner_uncertain","source":"process_owner"}`.
Null is `first_global_protection=null` on stderr and JSON null in the response.
In progress or active status it means no global mark observed yet. Only a completed
result's null means none was established in the collection. Excluding global work
or a card by status does not set this field. Individual protections can still
cover every candidate with null. A non-null mark does not prove each file is
individually needed or exclude additional causes. Progress can be throttled/dropped;
a partial result is not completion, and `result:null` refusals do not fabricate a
mark even if earlier progress observed one. Attribution changes no retention,
validation, cancellation or fatal-publication boundary.

### Verify the online response

POST HTTP 200 is one `application/x-ndjson` stream with `Cache-Control: no-store` and
`X-Content-Type-Options: nosniff`: zero or more
`{type:'progress', progress: ...}` frames, exactly one last
`{type:'result', response: ...}` frame, newline terminated, then EOF. Each encoded
frame is bounded to 16 KiB including newline. Clients require strict schemas,
ordering, MIME and complete terminal-plus-EOF; no JSON-200 fallback exists.
Authentication/input/busy errors before stream admission remain JSON 401/400/409;
ordinary pre-stream internal failure is safe JSON 500. A post-header failure can
leave an incomplete stream instead. Ship matching server and clients together.
Slow clients drop optional progress; terminal drainage happens only after GC and
its hold release, never holding maintenance open for delivery.

The terminal response carries `mode`, `disposition` (`completed`,
`interrupted`, `refused`), `reason`, `restoration`, nullable `failure` and nullable `result`.
`completed` does not mean every file was eligible or the target was reached.

### When the collection stops early

A missing, malformed or unknown lifecycle status encountered on a reached live
card stops collection before selection, even on a card with no old files.
The response is `refused` with `reason: collection_failed` and `result: null`
unless cancellation takes precedence.

If GC cannot bound a recognized operational dependency, such as an alias for
a compiled action's `cwd`, it stops before selection or deletion. Without
cancellation, the response is `disposition: refused`,
`reason: reference_scope_unresolved` and `result: null`. Cancellation takes
precedence: if it wins, the response instead has `reason: cancelled` and
`failure: null`. A cancelled response does not rule out an unresolved reference.
Broken receipt addresses do not cause this refusal. GC still stops if it
cannot decode required conversation rows or tool results.
Required resolution does not grant any additional
marking authority. A missing suffix below a known ancestor
is not itself unresolved. Unlike completed whole-work protection, this refusal
has no accounting result. In both the refusal and cancellation outcomes,
`restoration` reports what actually happened to execution. Failed calls and
untagged displays cannot require this refusal
just by quoting a path.

`failure` is null for completion and cancellation. Other ordinary failures expose
only `{code, syscall}`: code is one of `EACCES`, `EPERM`, `ENOENT`, `ENOTDIR`,
`EISDIR`, `ENAMETOOLONG`, `ELOOP`, `EMFILE`, `ENFILE`, `ENOSPC`, `EROFS`, `EIO`,
or `unknown`; syscall is one of `scandir`, `readdir`, `lstat`, `stat`, `realpath`,
`open`, `read`, `close`, or null. These are independently allowlisted original
metadata, never inferred from error text. No message, stack, path, identity or
nested cause is returned. `reason` gives the coarse stage; `unknown`/null means
safe metadata was unavailable, not that the failure is harmless. Semantic validation
errors can remain `unknown`.

For separately scoped diagnosis, permission codes (`EACCES`/`EPERM`) point toward
access checks; `ENOENT`/`ENOTDIR`/`EISDIR` toward missing or wrong-type required
data; `ENAMETOOLONG`/`ELOOP` toward path length or resolution loops;
`EMFILE`/`ENFILE` toward descriptor limits; and `ENOSPC`/`EROFS`/`EIO` toward
storage capacity, read-only storage or I/O. These labels do not identify the failed
file or prove a root cause. Do not automatically retry deletion, change permissions,
bypass protections, modify history or launch another live sweep to obtain details.

### Reconcile the byte counts

* `observed_count` / `observed_logical_bytes` describe the phase-1 accounted
  regular files, not a coherent current snapshot. `opaque_entries` does not count
  descendants or measure excluded bytes; `whole_work_size_known` is always false.
* `retained` counts files by the [first applicable filter](#selection-risks-and-filters).
  Whenever a minimum was requested, every non-null result
  (including a known partial result) includes `below_min_file_bytes`, even if zero. Without
  a minimum, the count is omitted.
* Preview reports `would_delete_count` / `would_delete_logical_bytes`, with actual
  deleted fields zero. Delete reports `deleted_count` / `deleted_logical_bytes`,
  with hypothetical fields zero. A known partial result is not a rollback; failure
  attribution does not reconstruct or enlarge those known effect counts.
* `expected_accounted_logical_bytes_remaining` subtracts hypothetical or known
  removals from observed bytes. `accounted_target_shortfall` is null without a
  target, otherwise the remaining accounted excess. Observed bytes of global,
  excluded-card and undersized files still count
  toward remaining bytes and can leave a shortfall even after all eligible files
  have been selected. Zero shortfall does **not** certify whole-work size,
  physical blocks or free space. Opaque/new/changed files
  leave actual totals unknown; conservative protection may yield no reclamation.

### Did work resume?

On success or known failure/cancellation, only GC may restore the pause it initiated
on the same Run (`restoration: resumed`). Already-paused stays paused; stopped and
offline stay stopped (`not_resumed` after exclusion). Any ordinary
Pause withdraws auto-resume intent; Stop/server close/restart or natural Run
settlement defeats it. Public Start/Resume cannot release the hold. `not_resumed`
and `not_acquired` are not instructions to start a new Run: inspect current state.

### Cancellation and lost responses

Requester disconnect or Stop cancels online GC; CLI SIGINT/SIGTERM forwards
cancellation online and cancels offline collection cooperatively. During offline
list delivery, after release, SIGINT/SIGTERM instead interrupts the process.
Cancellation stops waiting for accepted Analyst work, not that work itself; collection
must actually settle before release. First failure or cancellation stops
deletion, without retry, compensation or repeat unlink. While still excluded,
ordinary interruption and completion both publish notices for confirmed
removals only (unlink, parent directory fsync and close all succeeded).
Only this publication reads the feed during collection; it rejects a torn
tail without truncation. Process loss before publication can leave no notice.
Publication/deletion-durability uncertainty is fatal **before** any further
notice, readback, logging/report updates, cleanup, hold/lock release or resume.
Lifecycle release uncertainty is also fatal before output or further cleanup. A lost
response, malformed stream or missing terminal/EOF is not proof that nothing was
deleted. Transport failure prints no manufactured final stdout response; never replay it as a saved request
or infer lossless recovery. Follow [uncertainty handling](./state-adoption.md#stop-on-uncertainty).

The [operator API reference](../architecture/system-architecture.md#operator-routes)
and [configuration reference](../reference/configuration.md#explicit-work-gc-inputs)
describe collection and status. If the attempt completed, [return to the
result](#decide-from-the-result) rather than inferring success from a quiet terminal.
