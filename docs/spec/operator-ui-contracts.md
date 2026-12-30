# Operator UI: Exact Contracts Register

This register owns exact presentation and navigation for the operator web UI.
Use the [needs register](operator-ui-needs.md#requirement-register) for stable F requirements and owner
decisions, the [system specification](system-specification.md) for backend behavior,
and the [runbook](../runbook/) for procedures. Presentation of retained evidence
never grants mutation authority or certifies current execution.

## Product model

- Inspect backend projections; request project Start/Stop/Pause/Resume through enabled
  internal Analyst chat or configured external MCP tools. Only capability-gated,
  confirmed **Restart server** is a direct lifecycle UI mutation, and it starts no work.
  **Project notice…** publishes project-wide context independently of the Analyst.
  Cards, records, queues, processes, routes and settings have no direct mutation
  affordances. Displayed permissions never reserve invocation-time admission.
- Every view, copied value, link and tool payload uses backend-owned safe projection.
  Provider exchange metadata is not raw HTTP, a prompt or a private-reasoning view.
- There is no token-entry, sign-out, provider-secret or bootstrap UI. Expected browser
  deployment is auth-disabled behind deployment-owned isolation. Backend bearer support
  remains. Unauthorized states do not ask for a token or offer an in-browser remedy.
  Manual bearer-browser provisioning is an operator deployment task, documented in
  [private browser credential setup](../runbook/deployment.md#browser-credential-setup),
  not a new UI affordance.
- Tombstones stay absent from discovery. Exact known history/version/diff, historical
  `card.json` and retained-conversation access never permits a deleted-card inventory,
  replacement search, restoration, forensic browser or orphan scan.
- No visit timestamps, unread/read models or saved reading positions survive views/
  visits. Ephemeral logical Back and mounted scroll/pause-follow stability are mechanics.

For a particular surface, start with [navigation](#identity-routes-and-navigation),
[records](#records-versions-and-diffs), [conversations](#conversation-readers),
[Files](#files-processes-and-evidence) or [System](#system-surface).
Shared JSON, shell and legibility contracts apply across them without changing wire data.

## Native source presentation

[Operator need: distinguish ownership from approval](operator-ui-needs.md#native-source-ownership).

Workflow presentation and debug graph nodes expose required `purpose`:
`product` or `git-correction`. Correction retains the real configured agent/session,
with source_ready/blocked/failed outcomes; `native:verified:<entry>` edges mean a
native-verified continuation, not product DONE or approval. A same-name authored OFF
node remains product. The provisioned classic-git profile selects native execution;
source availability does not establish deployment or release qualification.

Card detail has required `source: { mode: 'native' | 'off', facts }`, where
`facts` is the redacted current nullable card Git selection. Overview's **Source
ownership** section shows mode. Null facts under native mode mean no initialized
selection yet, not OFF. When facts are present, the section shows the private
branch and observed tip, parent selection, last completed delivery when present,
and the **Recorded source selections** disclosure. Recorded selections are not
live checkout verification or product acceptance. Stopped/queued status alone
does not prove source returned. Only when facts are present does the section
direct readers to execution evidence for held or uncertain effects and show the
**Source execution evidence** link. The link opens this card's **Executions**
facet, not an individual command, and does not itself establish any effects.
Execution evidence distinguishes bootstrap (no activation/session link), actual
sequential commands and terminated commands with unknown effects; absent logical
completion must never be presented as success.

`checkpoint_source` displays a private source checkpoint and the observed branch/tip,
explicitly not product acceptance. Refusal is not a successful checkpoint or delivery.

## Quality evidence presentation

[Operator need: interpret analysis scope and limits](operator-ui-needs.md#quality-evidence).

The three `code_quality_*` tools render as configured-source analysis with operation,
contract/invocation identity, outcome, flat counts/coverage, bounded report and named
work artifacts. Label these as analysis evidence, not acceptance; artifact references
remain mutable Files resources with ordinary privacy/availability limits. Failure
results may retain useful diagnostic evidence. No provisioning fields appear in
public effective configuration. Report omission labels/full links must remain visible.
Canonical `work:///` Markdown links in current and historical report bodies navigate
to the ordinary Files output view. The renderer validates the scoped URL and maps
it to a same-origin Files route before HTML sanitization; it does not allow custom
schemes through the sanitizer. Files still owns authentication, path admission,
source protection and availability. Invalid/noncanonical work links are not navigable.
Canonical work links in Markdown and tool presentation preserve filename identity
by decoding scoped segments once into the native `.saivage/work` path, then encoding
that path in the Files route query. Encoded filename `#`/`?` never become route
fragments or query delimiters: `work:///cards/%23.txt` targets native `#.txt`,
while `work:///cards/%2523.txt` targets the distinct native `%23.txt`.

<a id="observed-evidence-presentation" name="observed-evidence-presentation"></a>

## Observed collection Request/Result presentation

[Operator need: distinguish observations from current source](operator-ui-needs.md#observed-source-evidence).

The two named tool presenters show requested collections/query/intent/limit and
safe view statuses. Query results show ordinal rank, contributing channels,
`transformed`, `excerpt_truncated`, `location:unavailable`, attributable excerpt and collection/path
memberships linked to Files with `preview=source` and the exact project-relative
`path`, without a metadata/output root label. This **Current source preview**
uses the existing protected content API and selected-preview owner, not a third
directory browser. It reads no directory listing and leaves both listing observations
unchanged. Refresh/reconnect refresh only the current selected source (joining an
in-flight route read); navigation/unmount cancel superseded preview requests.
Metadata/Output buttons return to those existing browsers. Current source may
differ from the indexed excerpt or be missing, blocked, oversized, non-text or
unauthorized; clicking never refreshes indexing. Protected attribution omits a
whole shared candidate before membership selection; such loss can starve
results without output truncation. Admitted new excerpts have `transformed:false`;
`excerpt_truncated` separately reports clipping. Neither certifies original
source bytes. Files applies its own source admission. Generic historical path strings remain unchanged; only
observed-result memberships gain this explicit navigation. Show `exhaustive:false`,
failed/unavailable channels, candidate/output limits and filtering starvation;
never display raw native IDs, endpoints, scores, vectors or error payloads.
Do not interpret an observed reference as a definition or activated skill.
Opaque historical tool results retain ordinary safe generic rendering; no durable
conversation reinterpretation or external-receipt body expansion is introduced.

## Shared JSON data display

Dedicated JSON data displays share lossless lexical decoration: keys, strings,
numbers, booleans and null are visually distinguishable, while punctuation and
plain text retain the normal foreground. The renderer consumes the received
public string, never parses, validates, reformats, decodes embedded JSON strings,
or redacts it. Incomplete or malformed display text remains fully visible.

Shell highlighting applies only to the expanded `run_command` request's string
`command` and the public `detail.shell.script` in **Executions**. It distinguishes
common command and control words, quotes, parameters, operators, redirections
and comments. Simple here-document bodies stay literal. This is a reading aid,
not Bash validation, expansion or execution. Process observations do not identify
shell source reliably; their command text stays plain.

Both displays preserve the literal syntax even without color.
Escaped text nodes, not content-derived HTML, classes, links or event handlers,
carry the exact supplied text. Selection across token spans is continuous; existing
copy controls copy that same string, including whitespace and numeric spelling.

Use monospace type with 1.5 line height: 14–16px for JSON (14px baseline),
15px for shell in conversations and at least 14px for shell in execution detail.
Tokens and plain text require at least 4.5:1 contrast against the actual
background, including inline structured fields. Decoration is not the sole
carrier of value, type or status.
Above 1,000,000 UTF-16 code units, rendering is exact plain text without tokens;
this is a highlighting cost bound, not a transport limit or copy truncation.
Code blocks show a notice when highlighting is disabled by this limit.
Native disclosures, initial open/closed state, focus, labels, owner scrolling,
and existing copy availability remain unchanged. Noncopyable inspectors
do not gain copy controls.

JSON displays include conversation safe-original request/result envelopes and
explicitly structured semantic fields/content, compacted facts/continuation and
retained instruction metadata, provider exchange metadata, System configuration,
graph/error details, card history/snapshots and lifecycle results, and Files JSON.
Formatting and JSON classification remain producer-owned. Ordinary prose, logs,
stdout/stderr, commands, patches/diffs, text slices/partial hex, instruction and
summary bodies, Markdown/YAML and authored Markdown code examples are excluded from JSON highlighting;
JSON-looking text and JSONL/NDJSON icons do not opt a surface into JSON rendering.
This is neither an editor nor a model-wire inspector.

## Image result presentation

Each actual typed image occurrence exposes **Inspect image**, including generic
presenters and every admitted producer; missing/malformed optional producer metadata
never hides the action. Arbitrary image-looking JSON/text/URLs expose no action.
Both Analyst and card current/historical callers explicitly supply the displayed
session and segment identities. Inspection stays pinned on refresh and never
retargets to a latest segment or current source. Owner/session/version departure
closes the caller-local dialog.

The shared dialog labels conversation pixels **Image shown to model** and
**Recorded model-input snapshot; not proof of delivery or perception**, plus
one-based content position and descriptor sent dimensions. Strict `view_image`
metadata uses its admitted workspace source label; indexed native MCP normalization
facts use the literal **Native MCP capture** as presentation text, never an invented
`source_path`. Both share normalization invariants for source/orientation-adjusted/sent
dimensions, orientation, resizing, scale and maximum dimension. This optional
enrichment must match the selected descriptor's sent dimensions. Missing, invalid,
extra-field (including a foreign MCP `source_path`) or mismatched facts say
**Original dimensions not recorded**, without hiding typed image actions or changing
their exact locators. Metadata labels never authorize fetching.
No original-view toggle or automatic source loading exists.

**Fit** defaults to min(1, viewport width/image width, viewport height/image height),
recomputed on resize, never upscaled. **1:1** means one image pixel per CSS pixel
at 100% browser zoom, not physical-device pixels; its focusable viewport scrolls
both axes from a reachable origin. Previous/Next traverse only image occurrences
in the same selected result, preserving intervening content positions and disabling
boundaries. Tab/Shift-Tab stay in Dialog; native arrow/Page scrolling is not image
navigation. Escape or Close returns focus to the inspect action without jumping.
The underlying single conversation owner retains history, expanded details and
scroll/follow policy, with arrival-driven scrolling suppressed while open and no
close-time catch-up jump. The next update uses the pane's position immediately
before that update, not its position when the dialog opened. Narrow/wide layouts
keep controls onscreen.

Binary fetches use the existing bearer-header authority, never token URLs or direct
API image elements. Loading, unauthorized/forbidden, unavailable and decode failure
are explicit; replacement/error/close/departure/unmount clear pixels, abort departed
requests and revoke object URLs. Late responses cannot replace the current selection.
Refresh retries the same exact locator. No global viewer registry or visit state exists.

The combined **Inspect image** row for successful `view_image` labels **Image snapshot recorded** with sent dimensions
and safe source/upright/sent, orientation, spatial resize, scale and maximum metadata.
Source paths in call/result presentation are text, not automatic Files preview links.
Safe-original disclosure and copy include only strict descriptors and safe metadata,
never PNG/base64/data URLs or internal physical snapshot paths. REST and websocket
entries share that boundary. Failures retain ordinary failure presentation. Recording
is not a model-delivery/perception receipt; this UI is not an exact-request viewer.
Provider evidence retains bounded approved request parameters, not full materialized
requests. Image-bearing HTTP error previews are suppressed while structured failure
classification, status and safe diagnostics remain. Authenticated binary reads use
`GET /api/agents/:id/conversation/images` with exact `segment_version`, `segment_id`,
`message_id`, zero-based `content_index` and `image_id`. The selected public successful
executed result is authority, not a UUID, URL, source path or producer metadata.
Invalid locators fail 400, absent selections 404, mismatched segment UUID 409;
broken referenced state remains bounded unavailable, never source fallback.
Responses are byte-identical selected PNGs, `no-store` and `nosniff`.

Successful optional `content` is an ordered nonempty array of strict text/image
blocks, not a singular `image` field. Inside the paired Result half, each text
block has **Returned text · content N** and explicit text classification; each
image block has **Typed image descriptor · content N**, explicit
JSON classification and its own metadata disclosure. N is the one-based recorded
content position. Preserve every occurrence/order without extra timeline rows,
duplicate anchors, thumbnails or nested vertical scrollports. Both Request/Result
anchors and complete safe-original copy remain unchanged. Generic descriptor
inspection does not require `source_path` or view_image metadata and does not
promote nested `data.image`, `image_url` or JSON-looking text. It does not prove a
tool is an image producer. `view_image` selects one workspace descriptor; configured
native MCP production selects every native image in content order. MCP envelope
metadata and indexed capture dimensions/orientation/resize/scale/bound are separate
explicit JSON sections, with no required or fabricated `source_path` and no duplicate
native text/descriptors.

## Configured MCP presentation

Concise MCP lifecycle/discovery presenters show recorded
ready/stopped outcomes (including context-loss caution) and complete JSON input schemas,
not browser controls or delivery claims. Authenticated POST lifecycle routes use the
shared operator contract/auth machinery and strict empty bodies, including
`mcp.restart` (`POST /api/mcp/servers/:name/restart`, `{}`). Recorded restart input
keeps its action visible; a successful running result renders the reported ready
fact only, not present readiness, remote restart or target continuity. Failure or
missing outcome remains unreported, never inferred success. Restart is stop-first,
non-atomic and may lose context; failed containment retains the old owner and
interrupted effects can remain unknown, with no replay. No new browser controls or
default role grants are added. MCP observations show
 `status:starting|running|stopping|stopped|error`, `ready` (last established protocol readiness),
 `policy:{controllerCardId,exposure:card|subtree}`, admitted `availableActions`,
 `containment:not_started|open|pending|contained|failed`, nullable categorical
 `failureReason:startup_failed|transport_closed|process_unavailable|containment_failed`,
 `containmentBoundary:local_process_group|local_connection`,
 `definitionSource:operator|agent|null`, inspectable `bindingId`
and safe `processId` (null after retirement or for HTTP). A null source with
containment failure is a removed retained blocker, not an available definition.
Starting exposes no ready tools. Process association grants no wait/kill authority
and promises no captured protocol output. Registration and removal presenters show
only recorded definition facts, and no topology controls are added. Each reads the returned nonempty string `serverName`
and an exact boolean disposition: `registered:true` for registration or
`unregistered:true` for removal. Request arguments never supply that identity, and
truthy strings or error prose never establish it. A complete, non-uncertain
registration success with those facts shows **Definition recorded · not launched**.
A failed or uncertain envelope that reports those facts shows the narrower
**Definition recorded** beside its **Failed** or **Effects uncertain** prefix, without
the not-launched qualifier; registration never launches a server, and the label
claims no connection state. A removal with its identity and `unregistered:true`
shows **Removal recorded** whether the overall result succeeded, failed or is
uncertain. Removal is independent of settlement and containment: the presenter
does not gate it on `status`, and a returned `status` (for example `stopped`) is
shown only as a returned field. Neither fact proves successful containment, stopped
processes, remote termination or the absence of other effects. Missing, empty,
wrong-typed, absent or `false` disposition facts yield no definition-effect label;
the shared **Failed**, **Effects uncertain** or **Tool returned success** outcome
applies as relevant, and missing or non-object successful data keeps the shared
unavailable handling. Returned fields stay inspectable even when incomplete or
inconsistent. Error-only results, including grant, policy, collision and ownership
refusals and containment failures, show their error and no definition effect,
because the result alone does not establish whether earlier work occurred. Current
MCP binders report caught lifecycle errors this way; they do not emit structured
partial-removal facts, and such facts appear only when a result explicitly reports
them. Removal publishes the definition removal before awaiting containment, so a
result that explicitly reports `unregistered:true` with a containment failure shows
**Failed · Removal recorded**, with the error, and never success.
The `mcp_server_replace` presenter shows the requested server and safely projected
connection, then recorded `serverName`, `replaced` and `status`: **Definition replaced ·
not launched** is a definition-publication fact, not readiness or target termination.
Both registration and replacement suppress declared env values and project the
HTTP URL slot before live or historical presentation. An unprojectable private
slot is omitted even on rejected calls. Raw definition reads remain denied;
no topology editor is added.
Authenticated strict POST `/api/mcp/servers/:name/scope` (`mcp.scope`) accepts
`{policy}` and returns `{serverName,policy,updated:true}` through existing GC busy,
auth and publication-fatal boundaries. It edits dynamic policy only, not YAML.
The recorded `mcp_server_set_scope` presenter shows server/policy and publication
facts; **Scope updated · connection preserved** requires successful `updated:true`
with a complete recorded policy/server, not missing, failed or uncertain facts.
Historical absent policy stays absent; never fabricate project scope. Current
root/subtree is labelled **Project-wide**. Stopping/nonready/pending is not contained;
failed containment/source-null remains a retained blocked name. HTTP containment
means local connection only. System observation remains selected/manual with no
topology/lifecycle controls or polling.
The `mcp_catalog_refresh` presenter shows requested server/connection and recorded
returned server, `bindingId`, `catalogId` and tool count. **Refresh recorded** requires
a successful result with those supporting facts; failed, uncertain or missing facts
never acquire that success label. Error details and raw facts stay accessible.
This is not present readiness or target-continuity evidence. Discovery results and
call request details disclose recorded `catalogId` when present; historical absence
stays absent. System UI refresh only fetches observations: it does not send remote
`tools/list`. There is no new button or polling behavior.
Loaded current instructions show browser guidance only when actually
composed, never dynamic discovery or full historical wire. Retained ordinary MCP data stays opaque inspectable JSON,
not retrospectively complete or an attachment/delivery claim. Safe originals/copy,
paired exact anchors and one reading surface remain unchanged.

## Repair visibility and selection identity

No degraded UI, repair button or attic browser is provided. Strict startup failure keeps readiness unavailable; repair is the separately consented [offline CLI procedure](../runbook/state-adoption.md#current-format-repair). Files omits `.saivage/repair-attic` and resolved aliases from parent listings and rejects direct directory/content/preview access before attic bytes or directory contents are inspected. Similarly named ordinary siblings remain accessible. Missing owning-card current/historical `record:///` URLs show **Card not found**, distinct from existing-card record/version misses and consumed corruption.

Current card/record freshness uses exact `head_id` plus mutable revision, not numeric revision equality or old authored reviewer text. Historical selections have no current identity. Conversation incremental/sync baselines use exact segment UUID and version; rollback or re-created ordinal forces replace/refetch rather than mixing retained cursors/messages or suppressing lower-version invalidation.

Synthetic `runtime:repair` FAILED v1 is shown through ordinary canonical card and Files projections, including loss `status.md` and bootstrap placeholder requirements. No previous completion/verdict is implied. FAILED rejects direct activation while FAILED, **not** an operator-only repair hold: later explicit healthy-ancestor Run can let its active parent agent (Manager in `lean`, otherwise Planner in bundled workflows) reopen to CHANGED and execute unchanged placeholders. Guidance to replace requirements first is not enforced. Former physical children are unlinked/ignored, not recovered or listed through an attic inventory.

## Runtime observation and the global strip

The strip includes a noninteractive original Saivage mark, with accessible name
**Saivage**, at a fixed nonshrinking 32×32 CSS pixels with pixelated rendering.
It sits beside the unchanged project identity, not in place of it. The strip wraps
on narrow screens; navigation, current work, observations, notices and controls
retain their existing meaning. The operator surface remains light, independent
of OS dark preference; no brand/theme selector is introduced. The favicon is the
original SVG, not a theme-dependent variant.

Compact spacing keeps project identity and current work, navigation, observations
and controls on one line when they fit, preserving room for the card tree and
detail even with **Project notice…** present. As space narrows or extra controls
appear, the groups wrap. Long project and current-work text can break across
lines, and observation chips wrap as whole items.

The controls wrap within their group, aligned to the end of each line.
**Project notice…** comes first and **Updates** last. When offered, **Retry
runtime observation** and **Restart server…** appear between them in that order.
Keep labels fully visible and enabled
controls separately reachable by pointer and keyboard with visible focus.
Expanded **Updates** help opens below the last line of the row, within the
workspace width, without covering the controls.

Transient shell feedback notices use an opaque `--surface-1` background with
`--text` for the title and `--text-muted` for the detail and idle close glyph.
Each notice has its own expiry timer. Hovering over the notice or keeping focus
anywhere inside it suspends automatic expiry. When neither hold remains, the
full configured delay starts again, not just the time left before the hold.
The default is 4000 ms; Analyst send-failure notices use 8000 ms. A nonpositive
delay disables automatic expiry. The native **Dismiss** button works by keyboard
or pointer even while expiry is held. The stack keeps at most the three newest
notices; adding a fourth evicts the oldest even if its expiry is held.

Beside the lifecycle chip, a native **Runtime guidance** disclosure provides
keyboard-, touch- and narrow-screen-accessible ordinary help, not a problem alert.
The chip also has a concise description from the same lifecycle projection. Help
is explicitly **last observed lifecycle**, using accepted `runtime.status` even
when the independently sampled `/api/state` runtime differs or is null. Unknown,
not-loaded or unauthorized observations provide no actionable lifecycle guidance.
A failed refresh retains qualified prior guidance alongside the REST failure
attribution; socket connectivity does not establish observation freshness.

- Running already has a Run. Ordinary Analyst record edits are unavailable;
  request Pause through the enabled Analyst conversation or configured external
  runtime controls and wait for observed Paused before requesting edits.
- Pausing is requested, not settled. Autonomous execution parks at its next
  provider-admission frontier. Already-admitted provider attempts/retries, tools
  and processes may continue with no time bound. Ordinary Analyst record edits
  remain unavailable; Resume cannot skip Pausing. Do not infer a blocking operation
  or remaining time from lifecycle or independently sampled diagnostics.
- Paused permits requesting ordinary Analyst record edits, subject to current
  per-operation admission. Request **Resume** to continue the same Run, not new
  Run/Start. Parking at the provider frontier does not mean every process or
  global activity stopped. Stopped also permits requesting ordinary edits, but
  Start is a separate authorized operation, not Resume, with its own admission.
- Starting, closing and error do not permit ordinary Analyst record-edit
  intervention; Pause/Resume is not an automatic remedy. Error retains the System
  recovery-evidence direction.

Operations recheck current state and their own permissions; other holds may still
refuse them. Availability/error/current-card problem notices remain separate
alerts, including degraded availability while paused. No direct project-control
buttons or inferred admission state are introduced.

**Project notice…** opens the named **Project notice** dialog from the
global strip, independent of Restart capability, card, runtime observation
and Analyst mode. Keep it keyboard accessible and reachable at narrow widths.
Focus **Notice text** on entry and return focus to the launcher on dismissal.
The multiline field shows a live count against 1,024 UTF-16 units, a nonblank
requirement and a warning against secrets. Explain later model calls, future
sessions, possible non-delivery and no start, reopen or instruction reload.

* **Publish to all agents** requires valid text. Send only `{body}` through
  `notices.broadcast`, not a URL or chat draft. Move focus to **Close**,
  make text read-only and disable duplicate submission while pending.
  **Publishing…** explains that closing does not cancel the request.
* Announce success as **Published** with `created_at` and `notice_id`,
  explicitly not delivery. Show safe alerts for invalid text, unauthorized
  access and GC busy. Keep text editable after these rejections.
* Other failures, including transport loss or an invalid response, show
  **Publication unconfirmed** and the duplicate risk. Neither this state
  nor success offers a submit button. Clear the text on either outcome or
  dismissal. No persisted draft, raw error display or automatic resubmission.

Explicit [work GC](../runbook/work-gc.md) has no UI button or dashboard. The
API client consumes the declared strict NDJSON success stream incrementally,
resolving only after one terminal result plus EOF; JSON-200 is not supported.
Transient progress is not conversation content or a new UI widget requirement.
Its private hold uses existing `pausing`/`paused` observations or leaves stopped execution
`stopped`, not a new public runtime status or elapsed-time countdown.
New Analyst submissions, mutations and independent MCP lifecycle actions can fail
with temporary GC-busy; present the existing action error without claiming a queued
submission or completed effect. HTTP held ingress uses 409 `WorkGcBusy` with
`Work garbage collection is busy.` Read-only views and project Stop remain usable.
Start/Resume rejection never releases the hold. An ordinary Pause withdraws GC's
automatic-resume intent; Stop/close/restart cancels GC and defeats that restoration.
Stopped Start/mutation attempts are still busy; already paused/stopped never auto-resume.
No transcript, execution-evidence or historical-selection semantics change.
Canonical history remains unchanged, but explicit [work GC](../runbook/work-gc.md)
can permanently remove historical-only attachments on reached live `done` or
`cancelled` cards, including `project`. Advisory references can protect concrete
card work. Global stashes and captures are excluded from GC selection; a displayed
URL neither marks those files nor guarantees availability. Card compaction horizons can retain
additional work, but needed old-mtime files or files referenced only by excluded
shell syntax can disappear. Actions and presentation are unchanged; no new UI
control is added.

Outstanding named-agent execution includes outage backoff, not just wire
consumption. Provider availability shows advisory cooling/reason/deadline, not
whether a particular operation is sleeping. A provider wait is not the exact
tool/child/process barrier. The latest primary exchange can show a failed
attempt during backoff, before the invocation settles. Pause can
remain `pausing` while admitted work continues; Stop is containment, not evidence
that every effect was undone.

- The browser accepts the independently sampled `GET /api/state` and
  `runtime.status` results together only on paired success for the winning
  request epoch. The accepted `runtime.status` supplies the `runtime` lifecycle
  label, `currentCardId`, and `actorRuntime.cards` positions. `GET /api/state`
  supplies project identity, availability, and auxiliary process facts. There
  is no fallback between these observations; `/api/state`'s
  `runtime.current_card_id` is not a selector rule for the UI.
- After successful fresh startup settlement, accepted runtime and fresh card
  detail/tree/cockpit observations show stopped runtime, null current card,
  no executing autonomous participant, and the interrupted linked cards' actual
  stopped lifecycles before any Run. No work starts until an explicit Run. Recorded
  notices, uncertainty-only mates, and lifecycle rows remain separate evidence;
  the UI adds no synthetic status or inferred explanation. Same-process project
  Stop may instead leave durable running cards even while runtime is stopped;
  display their canonical status without rewriting it. A disconnected view retains
  only its last accepted observation, not a claim about current startup outcome.
  A startup-produced configured-global failed mate means uncertain prior effects,
  not a new submission/check, recovery notice, or active owner. Existing tool-result
  presentation applies; no new UI state or action is inferred.
- Socket connection and REST acceptance are displayed separately. An initial
  REST failure is distinct from a failed refresh with retained values. A failed
  refresh qualifies the retained observation with the time the browser accepted
  it, not a server sample time. Starting a retry does not remove that
  qualification. Elapsed time, socket disconnect or reconnect, and a pending
  refresh after success do not by themselves make the REST observation last-known.
- A validated runtime authorization denial from either GET takes precedence
  as soon as it is known for the current request epoch, even after the sibling
  read reported an ordinary failure. The unauthorized presentation persists
  through pending and failed retries until both reads succeed for an accepted
  pair. Superseded responses cannot change it.
- The strip offers **Retry runtime observation** on initial failure, failed
  refresh, or runtime denial. Retrying an ordinary initial failure clears the
  error and hides the button as REST shows **Loading**. If the button remains
  visible, it is disabled while the runtime store is loading or refreshing.
  The store reports a failed read and clears the busy state without waiting for
  the other GET to settle. Runtime retries on the strip, Cockpit, and System read only the
  runtime REST pair. They do not directly reload detail or invoke a mutation.
  A newly accepted observation can still trigger independent reads under their
  existing selection and admission rules.
- Terminal socket **Unauthorized** appears only on a validated ticket-endpoint
  401 or close code 1008; every other failure is an ordinary reconnect.
- Current-work identity comes only from the accepted runtime observation.
  The strip shows **Current work unknown** before acceptance and **Current work
  unavailable** on runtime denial, with no retained card link or lifecycle
  guidance. An authorized accepted ID links to that exact card. An accepted
  null without refresh failure shows **No current work**. On failed refresh,
  **Last observed** and the browser acceptance time precede the retained card
  link or **no current card was observed**. Selected-card inspection never
  supplies current-work identity. The strip's current-card detail read has a
  separate admission-local outcome:

  | Detail/runtime condition | Strip notice and problem attribution |
  | --- | --- |
  | B detail loading | `<B attribution> details loading.`; retained A problem is `Last-known card A: <error>` or `Last-known card A is <status>.` |
  | B detail authoritative 404 | `<B attribution> details unavailable (card not found).`; retained problem stays last-known, primary identity stays B |
  | B detail transport/server/parse failure | `<B attribution> details could not be loaded.`; retained problem stays last-known |
  | B successfully observed with matching detail | `<B attribution>: <error>` or `<B attribution> is <status>.`, when a lifecycle problem exists |
  | Accepted null or unknown runtime | Retained problems are last-known; no current-detail loading/missing claim |
  | Return to A, pending or failed new detail read | Retained A remains last-known even though IDs match |
  | Runtime or detail unauthorized | `Current card details unavailable (unauthorized).`; no retained lifecycle problem text |

  `<B attribution>` is `Current card B` without a runtime refresh failure and
  `Last-known card B` after one, including when B detail successfully loaded.
  `<status>` is failed, blocked or cancelled when there is no lifecycle error.
  Notices use fixed safe wording, never raw request errors; authorized server-filtered
  lifecycle errors use text interpolation, not HTML. Healthy retained detail creates
  no historical notice. A “Current” lifecycle problem requires matching runtime
  identity, no runtime refresh failure, and detail success for this admission.
  This does not imply atomic synchronization, continuous freshness or socket liveness.
- Restart availability comes solely from the `restart_server_available`
  boolean. The confirmation dialog explains shutdown versus project halt,
  requires exact text `RESTART SERVER`, supports Cancel, traps/restores
  focus, and disables duplicate sending. Submission is the strict JSON
  request `{confirmation:'RESTART SERVER'}` to the auth-gated
  `restart_server` operation; `restart_scheduled` acknowledges scheduled
  shutdown, not replacement readiness. The application-owned `RestartPort`
  terminal coordination shared with the Analyst restart path is unchanged.
- The **Updates** disclosure states exactly: cards, conversations, and
  records refresh through permitted WebSocket invalidation hints and
  reconnect snapshots of eligible mounted/accepted resources; hints are not
  data or guaranteed delivery; reconnect does not certify a successful REST
  observation. Files has no invalidation resource or polling: navigation and
  explicit Refresh read files, and mounted connection-open/connected-registration
  refresh attempts read the represented directory and still-selected preview.
  Attempts do not guarantee successful reads. Processes and Events have no
  invalidation resource and use explicit Refresh.

## Executions and selected output files

- **Executions** is a separate card facet, not an agent or conversation. It reads
  `GET /api/cards/:id/executions` in retained row order (default 50, maximum 100
  rows; optional exact `after` row UUID cursor), and
  `GET /api/cards/:id/executions/:invocationId` for bounded detail. Both require
  operator authentication and supported linked live-card or exact tombstone access.
  Every request strictly consumes the complete exact card-owned log; pagination
  never certifies only a prefix. A missing lazy log says **No retained execution
  evidence**, not “never ran.” An unmatched start says **no completion retained;
  effects unknown**, never “running,” “cancelled,” or “successful.” No process
  probing, completion append, replay, orphan discovery, or synthetic session occurs.
- Rows and detail discriminate `family: action` from `family: native`. Native
  detail presents step, actual activation/parent and optional node/ordinal, reported
  effects, refs/OIDs, outcome and source return, without operation/provider fields.
  Incomplete native attempts have unknown effects/return, not live status or a verdict.
- Action execution detail presents the exact qualified operation/contract/provider,
  activation, node/ordinal or postcommit hook and committed artifact selection,
  entry/finish times, safe command/cwd/argv, retained inputs/fields, disposition,
  outcome, leader exit/signal/error, timeout/interruption and group/capture facts.
  Private configuration and environment are not public fields. Ordinary received
  text is escaped, not scanned for possible credentials. Detail bounds process starts to 100 and explicitly marks
  omitted starts; it does not infer live invocation status from retained rows.
- **Command facts** shows the supplied shell script, not a reconstruction from
  argv. The cwd stays plain. Shell argv and observed leader exit and error use
  compact JSON. Group / capture facts when present, `{ input, values }`, native
  reported selections (including `null`) and each native command record use
  two-space indented JSON. Selected file previews remain plain text.
- Execution files are selected only by source-row UUID plus reference ordinal:
  `GET /api/cards/:id/executions/:invocationId/files/:fileKey` and
  `GET /api/cards/:id/executions/:invocationId/files/:fileKey/download`.
  No caller-chosen path is admitted. The existing Files owner applies containment,
  alias/attic refusal, confidentiality and bounded UTF-8 text consumption before
  either preview or download. Preview returns only `source` (`capture` or
  `current`) and `content`. **Download text** returns the same selected content
  as a UTF-8 `text/plain` attachment, not a separate raw read. Malformed UTF-8, NUL, control-dominated content
  and images are refused, including otherwise supported ordinary Files rasters;
  missing selected content is unavailable, with no replacement search. Declared
  absent artifacts have no link. Generated artifacts are labeled **mutable current workspace source (not
  historical content)**; captured output references remain actual capture sources.
  Errors omit private paths/content. Conversations continue to show real agents.

For API clients, an empty retained execution list is exactly
`{"rows":[],"next_cursor":null}`. Use the returned row UUID as `after`, not a
timestamp or inferred ordinal. List rows carry `row_id`, `invocation_id`,
`timestamp`, `kind`, `operation`, `contract_version`, `binding` and nullable
`disposition`; the detail response adds exact `provider`, `completion`, safe shell
facts, selected input/retained fields, known settlement/process observations and
file selections. Required `output_source` is nullable; `artifact_paths` lists
exact declared mutable selections; nullable `output` contains completed output
`source`, `size_bytes` and `sha256`, not the report body or a verdict. The detail
view distinguishes command-stdout from returned-text and absent output evidence.
`completion:"no completion retained; effects unknown"` is not
a process status. Example authenticated requests (substitute actual returned IDs;
never place tokens in URLs):

```bash
curl -H "Authorization: Bearer $SAIVAGE_API_TOKEN" \
  "$ORIGIN/api/cards/$CARD_ID/executions?limit=50"
curl -H "Authorization: Bearer $SAIVAGE_API_TOKEN" \
  "$ORIGIN/api/cards/$CARD_ID/executions/$INVOCATION_ID"
curl -H "Authorization: Bearer $SAIVAGE_API_TOKEN" \
  "$ORIGIN/api/cards/$CARD_ID/executions/$INVOCATION_ID/files/$FILE_KEY/download"
```

## Identity, routes, and navigation

Conversation identity uses exact `agent:<name>:<cardId|global>` grammar. Malformed
session routes show a distinct invalid-session state without mounting detail.
Malformed card routes make no detail request and share typed **Card not found**.

### Exact routes and workspace history

- The singular route table is `/` (cockpit home follows accepted runtime selection),
  `/cards` (explicit tree/selection surface),
  `/cards/:id?facet=overview|conversations|executions|records|evidence` (card cockpit),
  `/agents/:id?entry=…` (the sole exact-session address, presented by the
  shared cockpit owner), `/files`, and
  `/system?section=…&process=…`. Retired destinations
  (`/dashboard`, `/agents` list, `/debug`) are removed with ordinary
  route-not-found and no redirects or aliases.
- Cockpit home follows the accepted card ID or shows **No current work** for
  accepted null without refresh failure. Unknown, loading, first failure and
  runtime denial are not accepted absence. An ordinary runtime refresh failure
  leaves home on the retained selection (including null) without redirecting.
  The subject bar, or the empty home surface for retained null, shows the
  last-observed selection or absence with the browser acceptance time and
  **Retry runtime observation**. On an exact card or card-session route, the
  subject bar qualifies the runtime observation even when its retained ID
  matches the inspected card. The link opens inspection of the observed card,
  not a claim that it is still executing. Runtime denial hides retained
  orientation, including home selection, without replacing an independently
  admitted exact card or session.
- Evidence-link grammar `/agents/<session>?entry=<marker>` is retained.
  `entry` targeting is validated separately, located only in the addressed
  source, and reported missing without searching elsewhere.
  A rendered call or result target highlights, scrolls to, and focuses its
  exact canonical row without opening semantic details or safe original
  request/result payloads. Superseded render-delayed focus
  is cancelled. Tool-result IDs are not aliases for call IDs, and omitted or
  private rows are not promised rendered targets.
- A resolved card-session address selects Conversations in its exact owning
  card cockpit. The represented tree, selected card, compact header, participant
  rail, and five tabs persist across exact participant selection. Conversations
  points to the current exact session (including a valid `entry`); another facet
  points to its exact card and drops session/entry refinements. Returning to
  Conversations opens the unselected card facet rather than retaining visit state.
- If the first successful membership list accepted for this rail registration
  has exactly one active session, the unselected card Conversations facet
  replaces itself with that session's canonical address. A read still
  pending at disconnect or reconnect cannot trigger replacement, even before
  the new subscription is acknowledged. `workspaceRoute` owns this single-flight
  replacement and omits the synthetic empty source from browser and Analyst
  logical history; duplicate pending requests are inert. Explicit participant
  choices use ordinary push and remain in both histories. Failed replacement
  leaves the real empty facet in history and projects no uncommitted destination.
- On `/files`, only a single `root=output` selects Output; otherwise the
  effective root is Metadata. A single `preview=source` bypasses root
  correction and opens content directly without listing a directory.
  For browsing, a single nonempty `path` selects Output for `.saivage/work`
  and its slash descendants, and Metadata for `.saivage` and its other slash
  descendants (including `.saivage/workshop`).
- On direct loads and subsequent navigation, including query-only changes,
  the router corrects a conflicting effective root before committing the visit.
  The corrected query contains only `root` and the exact `path` as parsed by
  the router, without further decoding or normalization. Matching roots and
  unclassified paths (including missing, empty or repeated values) leave the
  URL unchanged.
- Correction counts as one Files visit, not an intermediate stop in either
  history. A push adds one browser entry; a replacement or initial load adds
  no extra entry. After opening `work` from Metadata at `.saivage`, one browser
  Back returns to Metadata and Forward restores Output at `.saivage/work`.
  Independently, Analyst Back (`navigate_back`) from that newly opened Output
  visit restores Metadata in one step using the workspace stack.
- Workspace navigation intents keep singular target kinds: `card` → card
  cockpit; `transcript` → exact session reader; `process`/`process_list` →
  System Processes; `agent_session_list` → **System > Agent sessions**
  (`section=participants`). Failed or malformed navigation results are inert.
  Logical Back pops without re-recording the restored destination.
- Analyst chat context is a detached `{view, entityId, refinement}` copy captured at Send, not a live route. Views are cockpit/files/system or null; entity identity is opaque and refinements are opaque string metadata (not evidence of reading a facet or entry). The strict serialized context is bounded to 2048 UTF-8 bytes; invalid input preserves the draft and reports the send error, without truncating identity or retrying. Server preparation may add only a bounded linked-card or owning-card snapshot for exact cockpit card/session identity; Files/System identity supplies no content. Displayed context is not evidence the Analyst has read it.
- A rejected capacity submission is not automatically resent. A later explicit Send is a fresh submission on retained history; earlier ingress, compaction or tool effects/results may already be present. Rejection is not a success acknowledgement or proof of no effects; existing error/draft handling is unchanged.
- Analyst form/Enter submission and System participant refresh consume action failures at their UI event boundaries. Store-owned send feedback/restored drafts and initial/refresh inventory errors remain visible; failed sends do not run success-only composer focus. Targeted global membership observations retain sibling sessions and explicit System selection.
### Shared card context and work-first Overview

- The shared card header stays compact on every cockpit facet and on the
  exact card-session reader: title, type, one lifecycle badge, exact identity,
  represented path, and one plain-language **Observed workflow step** lead.
  Both header presentations look up the position for the inspected card,
  not for a different card selected by runtime. After a runtime refresh failure,
  a matching position uses **Last-observed workflow step** and the browser
  acceptance time. The expanded position is likewise last observed, and
  configured outcomes are conditional on that observation. If no applicable
  position is available, including on runtime denial, the header says so
  without inferring idle or finished. The exact global-session reader has
  no card header. Show custom type names literally, including `constructor`,
  in the header and in the card tree's visible and accessible labels.
- The initially closed **Workflow & technical details** disclosure gives the
  exact observation (type, state, ready/entry/node/terminal identity and node
  execution ordinal as applicable), card publication facts, **Configured
  outcomes** and **Configured workflow** for the installed type. Header and
  Participants share one pending `workflows.presentation` read per exact
  admitted card detail type and reuse a matching success until the next
  WebSocket open. Without detail for the inspected card, show no map;
  an unavailable card flow retains exact identity and its warning without
  inventing hierarchy or type. System retains the richer Debug Graph bindings.
- Workflow reads can start before the socket connects. Each transition to
  `connected`, including the first open, clears prior workflow facts. Mounted
  views request the replacement even for an unchanged type; other types wait
  until next viewed. Disconnects, failed connections, hints and runtime refreshes
  alone do not trigger a workflow read.
- Show **Loading configured workflow** while the read is pending. Withhold the
  old map, outcomes, agent explanations and node marker, not the independent
  runtime observation. On failure, including a
  wrong-type response or an empty error message, show **Configured workflow
  unavailable** and offer **Retry**. A late response from before the open
  cannot restore old facts or change the replacement's loading or error state.
- In presentation order, show one **Node** heading per exact ID, even without
  entries. Give the **Agent** name or **Action** operation, contract version and
  provider kind/name, and label **Product** or **Git correction** from `purpose`.
  Group incoming lifecycle **Entries** by target and outgoing routes by source,
  preserving order within each group. End with all **Terminals**, including
  untargeted ones, then ordered **Records** names with bootstrap labels, not
  initializer bodies. Entry `BLOCKED` is distinct from terminal `BLOCKED`.
- Both the map and a matched node's **Configured outcomes** use one list item
  per edge, including generated and parallel routes. Lead with the exact outcome,
  label the route ID if different, show `default` or `pending_notifications`
  and independently any `when` field, operator and JSON literal. Highlight only
  the serialized test value as JSON, preserving literal whitespace. Follow with
  **to node** or **to terminal** and the exact destination;
  add **(same node)** only for a self-loop. These are possibilities, not execution
  order, history, predictions, liveness or runtime ownership. Mark no edge.
- Match the inspected card's accepted runtime position to the installed type
  and, for a node, its exact node ID. On mismatch retain the exact observation,
  explain the mismatch and associate no routes. A matching entry explains its
  target without marking it; a matching terminal has no outgoing outcomes.
  Ready and absent positions select no routes. Keep the map independently.
- Show one bordered **Observed node** label on the matching heading only with
  non-stale card detail and `lastKnownStatusAt === null`. Recompute on card or
  observation changes, even within one type. A runtime refresh failure removes
  the label through retry; denial withholds the position altogether. Only an
  accepted runtime success restores runtime orientation after denial. An ordinary
  pending refresh, socket state or elapsed time alone does not invalidate an
  accepted observation. Stale detail retains the map under **Card detail is
  stale** but suppresses the label until fresh detail returns, without changing
  the runtime observation's freshness.
- The named, keyboard-focusable header scrolls independently of the facet or
  transcript. Its 45% height ceiling tightens to 32% in the Cockpit center and
  21% for an exact card session. Show visible focus on the header, native
  disclosure summary and **Retry**. Wrap long text and stack destinations after
  route facts in narrow panes, without nested map scrolling or per-row tab stops.
  Observation refresh does not open the disclosure, move focus, reorder nodes
  or reset the reading position.
- Overview is work-first, in this order: **Objective**, **Activity and
  participants**, **Recorded result and records**, **Source ownership**,
  **Problems and waiting**, then **Parent and related work**. **Source
  ownership** appears whenever card detail is available, immediately after
  **Recorded result and records**, even if there is no recorded result or
  no records. A recorded non-null `correction` is the sole trigger for the
  sentence “Source correction required — the configured Executor reconstructs
  original work; this is not product acceptance.” Overview shows that sentence
  once, at the end of **Objective**, outside the record preview and any
  disclosure, even when the objective record is unavailable. It is not part
  of the authored record and is not inferred from lifecycle, liveness, source
  return, or acceptance. Detailed workflow mechanics remain available from the
  shared header rather than leading the reading order.

### Request ownership and retained observations

Departing plain resource owners cancel pending reads; superseded success/failure
cannot change the current view or clear newer loading. System and diagnostic/MCP
refreshes retain last-good values on failure; file selection/exact-session resolution
clear departed content. These are resource-owner rules, not a new universal request
abstraction or a replacement for Cards freshness and conversation leases.

Current-card orientation separately retains the last accepted detail, identified by
its own ID, and current admission outcome: `idle|loading|observed|not-found|failed|unauthorized`.
Each accepted non-null identity/admission transition starts one read and clears the
prior outcome. Returning after another identity, null or revoked admission reads
again even when the old detail ID matches. Null/unaccepted/runtime-unauthorized
observations cancel pending work and set idle without erasing detail; unchanged
identity/admission creates no refresh trigger. Only owned success replaces detail.
Owned failure classifies acquisition, not deletion; late/cancelled callbacks do
nothing. Runtime refresh-failure retention is unchanged.

## Card tree and hierarchy

- The row itself is passive. Disclosure, selection, and Retry are separate
  native buttons, when present, in that visual and Tab order. Each enabled
  button is a distinct pointer and keyboard target with visible keyboard focus.
  Only the selection button can carry `aria-current`. Activating it navigates
  to `/cards/:id` with the card's exact stable ID, not its mutable display path
  (`logical_path`). Disclosure and Retry act on their own branch without changing
  the inspected card or its route.
- Accepted hierarchy slices show children in the committed `active_child_order`
  with tombstones omitted, not by ID or by link chronology. Display ordinals
  follow that filtered sequence and are not stable identifiers. Disclosure
  reports `aria-expanded="true"` only when accepted
  children are actually shown, including retained stale children. An eligible
  `undiscovered` branch offers **Discover children of [title]**; that offer
  does not imply children exist. Disclosure is disabled during initial loading
  or when the route forces a represented ancestor open.
- After an initial branch read fails, no children are shown. Disclosure changes
  only the preference for showing children after a successful Retry; it makes
  no request and leaves the diagnostic visible. The separate, card-specific
  **Retry** button requests the read after an initial failure or a failed
  refresh. Branch diagnostics are associated with the row's buttons. Stale
  and error messages appear separately below the compact row and may wrap
  without obscuring Retry or the next row.
  No configured child types means discovery is ineligible;
  an accepted empty slice instead establishes `confirmed-leaf`. Neither has a
  disclosure button, but a failed refresh of an accepted empty slice still
  offers Retry independently.
- Activating a focused Discover or Retry button moves focus synchronously to
  that row's selection button before requesting the read. Keyboard focus is
  visible there without selecting the card. Toggles that do not start a read
  keep focus on disclosure. When a branch read settles, the tree does not
  programmatically move or reclaim focus. A refresh can still remove a focused
  control if the newly accepted slice no longer includes its card.
- From the project root (depth 0) through depth 12, each child's disclosure
  slot and title start sit one visible step farther right than its parent's.
  Rows at the same depth align regardless of path length or selection. Rows
  without a disclosure button reserve the same slot.
- The entire tree pane uses one step of 8 CSS pixels when space permits.
  A narrower pane, larger text, or a deeper displayed branch can reduce it
  to as little as 3 CSS pixels. Expanding or collapsing the deepest branch
  can therefore shift all levels together. Tree navigation requires no
  horizontal scrolling.
- The status dot precedes the single-line title, followed by the logical
  path when present and the type. Truncate the title with an ellipsis only
  when it overflows. Preserve a readable title prefix by clipping or hiding trailing
  metadata as needed, giving the path priority over the type. The selection
  button's accessible name and native hover text retain the full title,
  mutable logical path when present, and displayed type.
- Selection stays beside the disclosure slot. If Retry would crowd the title,
  only Retry moves to a second line, aligned to the right above any diagnostic.
  This changes neither the button order nor the focus behavior described above.
- Tree rows show lifecycle status by color only (owner decision 2026-09-25).
  The circular dot is 8 CSS pixels across. Its colors mean the same thing on
  selected and unselected rows: outlined white for `backlog`, vivid green for
  `running`, deep blue for `done`, gray for `cancelled`, red for `failed`,
  golden amber for `blocked`, magenta for `changed`, and purple for `stopped`.
  The selected card's flow-header badge and Overview situation and lists
  convey status in words.
- The cockpit provides no card title/state search or filter. Operator card/work
  discovery by known identity, title, or state is exclusively Analyst-mediated;
  manual tree browsing and exact card navigation remain available.
- At scale, load the root and necessary represented ancestor slices, then
  only requested immediate children. No bootstrap global inventory or
  transcript fan-out.

## Records, versions, and diffs

Workflow/debug inspection projects each selected tool's compiled `resources` with
card/record scope unions and record patterns (workspace has neither). It must not
reconstruct a separate writer policy or infer grants from role names. The operator
remains authenticated and unanchored; inspection is not a new approval/editor flow.

### Content state, authorship and installed declarations

Accepted records expose the strict `author` union, not `writer_agent`.
Records shows **Agent · name · author-card-id** for new card-agent origin,
**Agent · name** for retained factual agent origin, **External credential holder · principal**,
**Runtime · bootstrap/repair**, or
**Action output · operation · source · node · disposition** for the selected accepted
content, alongside its positive accepted document version. An external
credential-holder label is not proof of a particular person or model. The source
distinguishes `command-stdout` from `returned-text`; neither is an agent verdict
or approval. Shell `failed`, `signalled`
and `timed_out` remain factual dispositions even when a complete capture was
published; complete capture does not mean complete program work. Executions and
its capture inspection remain separate from normal retained record content.
Baseline and effective drafts have no author; a prior accepted author's label
appears only with explicitly separate prior accepted content. History preserves
each invocation's author, even when two versions have equal bytes and an empty
text diff. Record reads use `content_author` for the selected acceptance and null
for baseline/draft; historical reads never borrow today's author. All content and
metadata use the existing outbound confidentiality projection, including download.

Current record body APIs expose nullable `baseline` and draft document
`version,target_version` with content/hash/timestamps. Absence, established empty
head, baseline0, draft0/target1, positive draft and acceptance remain distinct.
Overview/Records/observations label **Baseline v0 — not authored or accepted** and
**Draft for vN**, with the same nonauthored warning on draft0. Accepted backing is
separate, never promoted over ineligible effective content. Recorded selections
use `{kind:'baseline',version:0}` or `{kind:'draft',version,target_version,accepted_backing}`;
no `unfilled` or template reconstruction exists. Safe full content stays readable.
Current head UUID/revision remain strict nonnullable fields. Historical accepted
HTTP responses omit mutation revision; VFS/tool metadata and sliced reads expose
`version:N,revision:null,head_id:null`. Current-relative diffs report the exact
current stamp; version-to-version diffs report document versions only. Selected
history labels say accepted document version, never an inferred record revision.
Immutable entry/provenance, including observed **card** mutation revision, remains
factual. Baseline/drafts have no immutable history locator or v0 history entry.
Existing Analyst open-draft conflict remains unchanged.

Compiled workflow `records[]` requires nullable `initialization:{format_version:1,template}` beside
`name` and `bootstrap`; authenticated Debug graphs expose the same selected choices
through existing privacy filtering. These describe installed compiled configuration,
not historical scaffold text, author evidence or hot-reload state. Nodes expose
ordered `initialize_records` independently of record completion requirements.
Workflow presentation and Debug Graphs also expose nullable `output_record`: the
exact compiled own-card report name, or null for unbound nodes. This is structural
configuration, not evidence that a report was published or a verdict accepted.

- Record declarations render in declaration order; descriptor reads precede
  content reads; each record is fetched independently. Exactly one record is
  the bootstrap record. Overview consumes these same selected-card CardStore
  descriptor and current-record slots; it adds no overview endpoint, cache,
  summary authority, or persistence contract. Once selected detail is admitted,
  the descriptor read and each exact current-record read retain independent
  request ownership and outcomes.
- Overview labels the configured `bootstrap:true` record as **Objective**
  regardless of its custom name and presents every other declared record in
  declaration order under that exact name. A source's `effective_content_source`
  determines baseline versus draft versus accepted content, with the labels above,
  while accepted content is **Accepted**. An accepted HTTP observation
  is not acceptance of the work. Arbitrary records are not classified as
  progress, review, constraints, or completion from their names or Markdown.
  Objective descriptor loading, initial content failure, empty effective
  content, and retained stale content remain distinct; missing required content
  is an error, not a fabricated absent objective.
- Each record shows a deterministic plain-text excerpt of at most 600 source
  characters and makes its complete content directly readable in a **Full
  content** disclosure through the existing sanitized Markdown presentation.
  **Records & History** is additional generic navigation to `facet=records`,
  with no promised record focus and no record/version query refinement.
- Record request outcomes follow the fixed table: initial required 404 is an
  initial error with no accepted value; initial optional 404 is accepted
  empty; refresh 404 after accepted content retains it visibly stale with
  exact Retry; refresh 404 after accepted-empty optional retains unchanged
  empty success with no Retry; any non-404 refresh failure retains the
  accepted state visibly stale with exact Retry. The required bootstrap record
  never accepts absent content. Unexpected strict HTTP 500 failures are opaque and never
  reinterpreted as absence. Each source owns its loading, current-observation,
  stale, error, and exact Retry presentation: failure of one optional record
  does not hide the objective, recorded result, or other usable records, and
  Retry does not reload unrelated successful records. Parent-detail 404 tears
  down card-owned reads.
### Historical selection and comparison

- Selected card/record history is a committed immutable ordinary/accepted predecessor document: a
  failed history or exact selected-version request (sparse card versions or consecutive
  accepted record document versions) is an ordinary selection-local
  error that preserves accepted current and metadata state, never a separate
  availability state.
- Records-facet record/version query refinement waits for matching card,
  successful definitions, and completion of the initial current-record load;
  a pending current refresh also delays refinement. Failed definitions remain
  an error; an undeclared requested record is explicitly unavailable, without
  a synthetic slot or dropped query. History and exact version reads are
  independent. Manual History, catalog selection, selected-version Retry and
  Retry diff are unavailable during initial current loading; pending actions
  are not queued. Once it settles, including failure, those controls are usable.
  This admission restriction never hides historical output: current failure
  remains visible alongside independent history/selection loading, local
  error/Retry, or selected content and provenance. Missing exact versions never
  substitute current content; a diff error does not hide selected content.
  Manual controls remain usable during current refresh. Current completion,
  success or failure, preserves independently changed catalogs, historical
  selections and diffs, including their loading and errors. A null selection
  stays null; a retained diff keeps its own observed target head identity,
  not a relabelled or recomputed observation of the new current head.
- Card versions expose publication facts and current-relative differences.
  Null change metadata means attribution unavailable; no author or cause is
  inferred. Overview explains that card revision counts all card mutations,
  including enqueue/removal, while each record has its own revision sequence.
  Neither counter measures work completed. **Records & History** labels the
  mutable record counter **Current record revision**; it is not the version
  number of an accepted document.
- Catalogs contain only retained ordinary card or accepted record entries; totals count entries, not maximum revisions. Current revision need not have a selectable artifact. Loaded catalogs do not veto exact card/record version requests: success or missing selection comes from the server, with selection-local errors preserving current detail. Explicit absent selectors show a local error, never a first-entry/nearest fallback. Current draft is not synthesized into history and has no immutable locator; current record URLs remain reusable, with nullable `accepted_version_url` separately linking latest acceptance.
- Card diffs tag their target as `{kind:'version',version}` or `{kind:'current',head_id,version_seq,history_version}`. Record current-side diffs tag `head_id` and mutable revision separately from immutable accepted sides. Card detail and current record metadata/content require the exact published head UUID; numeric revisions alone are not current selection identity. Accepted browser resource scopes retain that identity without inventing an immutable draft locator or a new verdict from old reviewer text. Source-owned projection precedes comparison; ordinary text is not masked. Files `card.json` projects current head identity/metadata and selected ordinary content; `card.json?v=N` projects exact immutable history. Sizes/hashes/times describe those virtual bytes, never physical heads/history/mailbox files. Previous slots have no UI/browser or ordinary read API and are never a fallback.
- Card history `card`/`final_card` uses the strict minimal outbound card shape: no card `priority`, `urgency` or `depends_on` and no nine null-only placeholders (`subtype`, `assigned_to`, `metrics`, `estimate`, `started_at`, `duration_ms`, `status_text_author_session_id`, `latest_self_report`, `metadata`). Lifecycle workflow results identify the actual agent/action executor. Files historical ordinary/tombstone wrappers use `format_version:8`; current `card-current` remains versionless. Current card presentation has no scheduling priority, urgency or dependency controls. Curated card-tool inspection does not present a declared-prerequisite field. Historical opaque tool arguments/results remain recorded facts in safe-original/raw disclosure, subject to the existing safety projection, not current card objects or inputs re-admitted under current schemas. Provider priority and notification urgency remain separate operational concepts.
- The exact accepted document reader shows the recorded author and displays **Observed card mutation revision** (`card_version_seq`) separately from the ordinary history version (`card_history_version`) and its immutable locator. Queue-only current revisions never become fabricated historical URLs. Current draft and latest accepted content remain visibly distinct. Pending-only mailbox reachability promises neither a queue audit nor physical erasure; delivered conversation text remains independently readable, and private mailbox paths/bodies never leak through Files.
- A lifecycle result is neutrally labeled **Recorded result**, with its summary
  quoted through the existing bounded one-liner and complete JSON/provenance one
  disclosure away. **No result recorded** makes no progress claim. For `done`,
  Overview says **Accepted as done; not independently verified correctness**;
  a failed completion timestamp is **Ended**, never accepted completion.
  `lifecycle.error` is reported once. When stopped, cancelled, changed, or
  running detail supplies no reason, Overview says that no reason is supplied
  by current card detail and points to records and conversations as possible
  context; it never derives a wait cause from time, graph position, session
  activity, or child lifecycle.

### Exact displayed-current-diff request contract

<!-- saivage:value-contract:displayed-current-diff:start -->
```text
pivot.ui-cards-diff-current-request = {"currentness":{"abortPreviousOwner":true,"acceptedSideCondition":["retained.cardId===key.cardId","retained.fromSeq===key.fromSeq"],"fences":["success:diffOwner===owner","rejection:diffOwner===owner","finalization:diffOwner===owner"],"freshOwner":["controller","promise"],"retainedKey":"original-request-key","selectionGuards":["selectedCardId===key.cardId","cardHistorySelectedVersion===key.fromSeq"]},"key":[{"name":"cardId","type":"string"},{"name":"fromSeq","type":"number"},{"name":"to","type":"'current'"}],"request":{"operation":"cards.diff","params":{"id":"key.cardId"},"query":{"from":"String(key.fromSeq)","to":"key.to"},"signal":"forwarded"},"reuse":{"invalidationGates":["scope=diff","visible","retained-key"],"reconnectGates":["visible","retained-key","freshness!=refresh-failed"],"refresh":"startDiff(cardHistoryDiffKey, reason)","retry":"refreshDiff(invalidated)"},"selection":{"construction":{"cardId":"cardId","fromSeq":"version","to":"current"},"frozen":true,"startArgument":"key"}}
```
<!-- saivage:value-contract:displayed-current-diff:end -->

## Conversation readers

When a provider wait appears beside old messages, the two observations answer
different questions. The [reader selection](#selection-and-cursors) determines
whether you can read back across segment boundaries or inspect one segment. The [wait](#provider-wait-and-freshness) belongs
to the selected session, not to that point in its history.

Start with [participant navigation](#participant-navigation) to find the reader,
or [following arrivals](#following-arrivals) to check why it stayed put.
To distinguish recorded evidence from later observations, compare
[activation entries](#recorded-activation-entries) and
[compaction and restart context](#compacted-context) with
[session disclosures](#latest-exchange-and-current-instructions).
For a call and its result, see [tool exchanges](#tool-exchanges-and-diagnostics).

### Recorded preparation and record observations

Prepared activation evidence uses `activation_id`, `caller`, `card`,
`parent_direction`, `role_text` and `node`. Card ingress records actual activation
and stable orientation. Globals have null activation/card/parent and a global
caller. Parent callers retain exact card/session/source-input/call/tool provenance
and rendered direction. The server selects public metadata and returns the selected
role, node and direction text without scanning it. The **privacy-filtered** label
refers to field selection and omissions, not screening of retained prose.
Non-model ingress is `not_applicable`; missing recording is `unavailable`, never
current configuration.

At the prepared boundary, **Parent activation direction** and **Caller and card
orientation** disclose complete public values with full copy. Root/global explicitly
have no parent direction. Source-ordered `record_prompt` is **Recorded workflow
instruction**, with initial/changed provenance. **Recorded record observations**
names the owning read/mutation/preparation/prompt, selection/view, accepted/draft/
absence, and metadata/slice/full_body/reference_only/excerpt exposure. Slice
coordinates are exact; excerpt is not complete body or a contiguous source interval.

Oversized prompt JSON contains a marked encoded display preview. Its notice
counts omitted display bytes, not source offsets; a versionless link reads latest
effective content, possibly a newer draft. Decode no fragments and reconstruct no
omitted history. Full APIs, pagination and immutable links retain their existing
contracts; this adds neither a new workflow nor a completeness claim.

Compacted descriptors retain original coordinates/time, not fresh timeline entries.
**Inspect immutable record evidence** selects only the recorded accepted locator,
including backing, not today's record/template or request bytes. Preparation
descriptors explicitly say full prepared text was not recorded. Public policy omits
internal hashes, templates and evidence arguments,
including protected copies/facts. Current/history/protected copy preserves the same
server-projected JSON-quoted string, not decoded/raw originals. The browser
does not decode or rescan it; canonical history remains unchanged.

### Segment selection, reading and tool exchanges

Choose the transcript first. Its source positions govern both
[activation links](#activation-index) and [paired results](#tool-exchanges-and-diagnostics),
even when the visual grouping changes. A different question, what the session
is waiting for now, needs [selected detail](#provider-wait-and-freshness).

Explicit JSON tool data and context/technical JSON use the
[shared JSON data-display contract](#shared-json-data-display); string-valued
prose and output heads remain text. Safe-original strings are not reconstructed.

#### Selection and cursors

Cockpit orientation reads **Conversation · current segment N** or **Conversation · exact
segment N**. These can show the same number without behaving alike. With no
`segment`, the reader tracks current content. With `segment=N`, it opens
**Segment history** and reads only the requested version even if N is current.
There is no prepend or following in this mode. **Current segment** returns
to the live reader. Live
hints, auto-scroll and current refresh failures do not take over an accepted
explicit selection. Loading, error and retained-stale states for current
content belong to the current reader.

Only after Cockpit accepts the current segment does it show **Refreshing
conversation…** beside the orientation label during a refresh. This status
is independent of **Loading earlier history…** at the older edge. If the
refresh fails, the status clears and a separate warning explains the failure.

Cockpit, Analyst Chat and System's Conversation pane initially show the
current segment without fetching predecessors. At the older edge, **Load
older messages** or upward scrolling near the top requests one direct source
at a time until an ordinary segment is reached. Opening a short conversation
doesn't start a chain of requests. The added history belongs only to that
mounted current reader.

**Loading earlier history…** does not delay a new current segment, its
boundary line, entry targeting or later appends. Distinguish **Earlier
history unavailable.**, **Could not load earlier history.** and **Earlier
history changed. Cannot join segments.** Keep accepted content and offer
**Retry earlier history** rather than skipping the gap or retrying automatically.
On denial clear supplemental history and show **Earlier history unauthorized.**
without retry. Late responses cannot restore a departed selection.

`/agents/:id?segment=N&entry=ID` selects ordinal N in the present catalog
and optionally its exact row. Cold load, reload and Back retain the selection;
a changed route retargets even if the content hasn't changed.

- `segment` must be a scalar decimal `[1-9][0-9]*` with a positive safe integer
  value. Otherwise show **Invalid segment selection** without a version-content
  request or current fallback.
- `entry` is any nonempty scalar router-decoded string, preserved verbatim: no
  trim, case folding, extra decoding, UUID restriction, prefix parsing or
  reconstructed ID. Missing, empty or nonscalar values give no target. Vue
  Router builds encoded query values.
- Distinguish a missing exact segment from a failed read. Only after a successful
  read can an unknown opaque ID mean an absent entry in that segment. An
  entry-only link checks **only the current segment**, including inherited notices
  inside **Compaction** or **Conversation restarted**. On replacement clear obsolete highlighting and recheck
  the target immediately. A namesake in loaded history cannot satisfy a miss.
  Loading history never replays navigation, focus or highlighting.

**Can the reader append?** The number alone cannot answer that. Catalog and
content retain immutable `entry_id`; numeric navigation is not a handle to an
old identity. Current REST responses and cursors carry `segment_id` (immutable
entry UUID) and displayed `segment_version`. Incremental queries require both
plus `since`. Segment-changed errors report requested and current IDs and
versions before cursor lookup.

Append requires the same session, segment identity and version. Even if the
ordinal and cursor survive, a new UUID requires a replacement baseline, not
an append. Refetch for changed identity, including a lower ordinal. Sync
coalesces in accepted connection order, not greatest numeric version, and
keeps existing epoch protection.
After a segment-changed 409, retry once without a cursor. Never use a cursor
from notices alone. Refresh inherited notices from the whole-segment metadata
even on a delta; retiring one does not remove its original historical occurrence.
Older reads neither advance the live cursor nor acknowledge an Analyst send.

#### Recorded activation entries

To see what was prepared, inspect the marker for that occurrence, not the
latest configuration for the same node. Retained conversation and segment
context contribute to request assembly but are not an exact model request.
The reader shows prepared role/node evidence at source boundaries without
reconstructing tool definitions, arbitrary dynamic context, protocol encoding
or private replay.

- Each prepared source activation keeps one marker at its own transcript position,
  even when the same node appears again. Its visible header wraps and shows
  **Activation entry recorded**, **Prepared instructions**, the recorded agent,
  the node ID when recorded, the exact recorded timestamp and the qualification
  “not proof of model delivery or interpretation.” Without parent direction the
  header also shows **No parent direction · &lt;caller kind&gt; caller**.
- Independent native disclosures wrap in this order: **Role instructions**,
  **Node &lt;id&gt; instructions** when recorded, **Parent activation direction**
  when present, **Caller and card orientation**, and **Recorded activation details**.
  Each open disclosure takes the full available width inline, with its content
  before the next summary; more than one can stay open. Opening evidence keeps
  the reader at the disclosure rather than jumping to the end, even when the
  pane grows and the text begins to overflow. Instruction disclosures
  retain their labeled band/border/background, not color alone, and identify
  **privacy-filtered recorded instructions**. Parent direction is advisory, not
  acceptance. Full safe text and orientation JSON wrap inline, and Copy copies
  all public text in those disclosures. Raw activation details contain only
  projected public provenance and JSON, with no separate Copy action. Admission,
  cancellation, routing failure, turn-start or successful exchange never upgrades
  preparation to Delivered.
- Prepared, recorded and retained instructions show their full public text,
  including repeats. Currently configured text likewise shows the full loaded
  render. None reproduces per-request suppression or exposes `show_once` spans.
- Explicit absence reads **Historical instructions unavailable — not recorded**;
  non-model ingress reads **No model invocation for this ingress**. Never substitute
  current templates.
- Marked user text is **Recorded workflow instruction** at its
  existing source position, with **Recorded context — delivery not established**,
  full safe text/copy, links, source anchors and time. For a `record_prompt`,
  the text and exposure describe the recorded occurrence, not an exact provider
  request. A primary request may refer to a visible write or separately supply
  current accepted data. Debug Graph details show the selected host's placeholder
  keys, not record bodies or eligibility for substitution. Marked repair retains
  **Repair instruction recorded** in its single diagnostic disclosure plus the
  workflow-origin explanation. Protected details retain provenance, coordinates
  and policy; unmarked ordinary context stays ordinary without inferred origin.
- If the first displayed source row lacks its activation start, qualify that
  once for the displayed window, not once per compaction. It does not mean
  instructions never existed. Read back for earlier markers or choose **Inspect
  source segment N** using the known `source_version`. Carried instructions
  and inherited continuations do not create new activations.

#### Activation index

The initially closed **Activation entries · N** counts public markers in
physical source order in the current or explicitly selected segment only.
Prepending earlier markers does not extend the index. Each shows **Activation entry recorded**,
configured participant, recorded time, copyable recorded identities and
**Open entry**. Links carry the observed numeric segment and full marker row
ID. Even marker-only rounds have actual escaped transcript anchors, focused
and highlighted by exact identity.

Inside the index, coverage says **Markers retained in this segment only;
earlier entries may have been compacted. Entry does not prove a provider call
or completion.** Empty accepted coverage says **No activation markers retained
in this segment**. A claimed but malformed marker produces explicit projection
failure outside the disclosure, not empty coverage.

An inherited open round starts with **Continuation context**, not a new
marker. Infer no node, time or location and do not search for omitted markers.
This index applies only to the ordinary exact reader, not the
[identity-resolved Analyst inspector](#participant-navigation).

#### Compacted context

What looks like the beginning of a conversation may be the starting context
of a later segment. Keep that context, retained instructions, current content
and explicitly selected history distinct. A summary is historical context,
not evidence of execution or acceptance.

**Conversation restarted** is a distinct, initially closed line in the
continuous reader, including System. Show it before new messages even on
an empty or notice-only page. Opening it identifies the selected segment,
explains that prior dialogue was left behind without launching the agent,
and shows retained instructions, required facts, any current inherited
notice anchors and **Inspect source segment N**. Work and restrictions
remain. Exact mode shows **Conversation restarted · from segment N** with
separate source navigation. Neither mode shows a summary, carried entries,
cutoff or continuation for restart.

Restart has zero overlap. Check session, direct source ordinal and UUID,
then include every public physical source entry, possibly none. On live
replacement show the new page immediately and fetch the exact source before
reattaching earlier history: the former current page may lack final appends.
Require the observed prefix to match. Keep coincident boundaries in segment
order. Reading back neither changes model context nor extends current targets.

In the current reader, each loaded compacted segment has one full-width,
initially closed **Compaction** line. Place it after all carried entries, not
at the end of the summarized prefix. If A was summarized and B and C carried
forward before D arrived, opening shows B, C, **Compaction**, D. Loading the
source adds A before B. Show each overlap once, using its newest loaded copy.
Keep coincident lines in segment order, including empty continuations. Neither
pending nor failed compaction produces a line.

Click, Enter or Space toggles the focused summary in place. Opening shows the
full **Accumulated summary** immediately. **Retained entries (N)** lists the
carried rows in order with inline public content, not duplicate transcript
anchors or tool actions. A refusal points to operator evidence instead of
reproducing its body. Current notices have their own **Inherited context**
targets, not new event positions. **Inspect source segment N** opens the
exact source. Boundaries expand independently, even without later messages.

Exact mode instead shows the selected genesis separately under initially
closed **Compacted context · from segment N**, with the summary initially
closed too. Both modes show instruction counts, required-fact presence and
whether the segment starts between rounds or continues an open round.
The following disclosures are independent and keyboard-operable:

- **Accumulated summary** shows full safe text without preview truncation or
  interpretation. It can be a fixed code-owned notice declaring an omission,
  not a completed LLM summary or task approval. Internal-summary refusal evidence
  is distinct from canonical primary-refusal counters. Completed-fold progress
  counts validated LLM calls only; local omission adds zero. No new API field,
  screen or counter is required.
- **Retained instructions (N)** keeps all instructions in order without preview
  truncation. Each discloses full content, protection and exact source coordinates
  and identity. Original adjacency to summarized prose is not preserved.
- **Required model facts** are retained context, not fresh occurrences or liveness.
  Current readers may show notices derived from those facts, not fresh physical events.
- **Source and continuation** explains the boundary. Continuation is not another
  activation entry.

Null context means ordinary genesis, not absence of a system prompt.
Ordinary segments return `segment_context:null`. Compacted current/history REST
reads and `read_agent_session` share `{kind,source_version,
covered_through_message_id,summary_text,protected_prompts,required_model_facts,
continuation}`. Restart shares `{kind:'restarted',source_version,
protected_prompts,required_model_facts}` with empty `latestRecordObservations`.
For both kinds only REST adds
`timeline:{source_segment_id,retained_entry_count,notice_ids}`. These identify
the direct predecessor UUID, carried public physical row count and ordered
inherited notice IDs for the whole segment, not the delta. Restart requires
`retained_entry_count:0`. Exact history has
no synthesized notices. Protected messages retain explicit outbound projection;
their projected extraction coordinates use `segment_version` and `row_index`,
required-model-fact members retain camelCase, and inherited-continuation
activation retains snake_case. No recursive key conversion occurs. There are
no compaction checksum, lineage, group-count, disposition or coverage objects.
Reading across compactions does not change model context or canonical history.

Prepared provider-private context is not exposed. Private Responses producer
identifiers and their field are excluded from public current/history/context
DTOs and copied transcript values; existing public routing/account aliases remain.

#### Reading the transcript

- One conversation-owned scroll surface contains orientation, context, disclosures and
  timeline; expanded prose, code, instructions, stdout/stderr and raw payloads grow in
  normal flow, not nested vertical scrollports. Tree and Analyst remain independent panes.
  **About this conversation** is initially closed and explains retained basis and grouping.
- At a user or assistant author boundary that opens with ordinary, unmarked prose by
  that author, the existing label sits beside the prose when both fit. Otherwise the
  label sits above the prose, leaving it the full reading width. Attribution and the
  full selectable prose stay visible without an extra disclosure or navigation step.
  Same-author continuations do not repeat the label; other openings keep their existing
  presentation.
- Only ordinary typed system-role text uses **Recorded system context**, initially
  closed at its exact source position with full safe content, role, identity and time.
  Node-looking prose is not interpreted as current compiled authority. Diagnostics,
  refusals, activation entries and tool statuses remain visible. Exact entry targeting
  reveals the needed disclosure and focuses/highlights its original anchor.

#### Following arrivals

First check which reader is mounted. A result can arrive without adding a
visible row, and a route can keep Cockpit on an earlier entry even when the
reader is at the bottom.

**Current readers**

- Untargeted Cockpit, Analyst Chat and **System → Agent sessions → Conversation** open at the bottom
  after the first accepted current segment renders. For later appends or changes
  to the last entry, follow only if the pane was at the bottom **before** rendering
  the update (`scrollHeight - clientHeight - scrollTop <= 1` CSS pixel for rounding).
  Navigation and image inspection take precedence. A hidden pane retains its last measured
  state; defer an eligible scroll until the pane has measurable layout.
- If the shell makes the pane shorter, keep a follower at the bottom only if
  the scroll offset is unchanged and the current content would still be at
  the bottom at the old pane height. If opening evidence leaves the reader
  above the bottom as the pane grows, show **Jump to latest** without counting
  an arrival. While the reader stays there, new entries increase the count
  without scrolling past the evidence.
- Cockpit reserves space for the inline refresh status even when its text
  is hidden. Showing or hiding it must not shift the transcript, even if
  earlier history arrives during the refresh.
- Scrolling away stops following. Scrolling back to the bottom or choosing
  **Jump to latest** clears the pane's count and resumes following. While not
  following, count only new physical entries within the same live segment.
  A result paired with an earlier call counts once even without a new visual row.
  Growth of the last message alone leaves Jump available without adding to the count.
  Prepends, notices, disclosure changes and optimistic contributions are not arrivals.
  There is no pause checkbox. The inspector has no Expand all or Collapse all.
- A replacement resets the count and follows only from the old bottom. Otherwise
  preserve the first visible row or boundary at its measured pane offset across
  a splice, subject to scroll limits. Keep focus and open details on surviving
  items, mapping carried copies only through verified overlaps. Anchor a
  **Compaction** or **Conversation restarted** toggle to its summary, not the bottom.
- If the position cannot be mapped on replacement, report the lost position
  at the start of the loaded conversation and keep **Jump to latest** available.
  A late prepend uses the position just before it renders, not the one at
  request time. New positioning or navigation supersedes deferred scrolling.
  No cross-visit viewing state is retained.

**Cockpit**

- In the Cockpit reader, a new untargeted current selection starts at the bottom.
  Explicit segment and invalid selections never auto-follow. A current entry target,
  even pending or missing, takes precedence over following even at the bottom.
  Only **Jump to latest** releases that target for the current selection, without
  rewriting the URL. Changing the target or selection reapplies navigation rules.
- In Cockpit only, the card and global readers place that button in the header
  above the scrolling transcript. A valid current selection shows one **Jump to latest**
  button when the reader is unpinned or has unseen entries. A positive count adds
  **· N new**. Exact and invalid selections never show the button. It remains
  available without session status or an agent title. The full title and counted
  label wrap as needed without covering transcript text.

### Present session observations

#### Provider wait and freshness

**Waiting for provider** beside a historical segment describes the selected
session now, not a wait recorded in that segment. Direct card and global
Cockpit conversations and **System > Agent sessions** → **Conversation**
use `agents.detail`, not the participant rail. The indicator names the exact
source session and card or **Global session**.

Check freshness before interpreting the reason. A connection alone is not a
status read. The Agents lease interval is the period covered by the current
acknowledged subscription.

- Only a successful detail response accepted for the selected session in that
  interval makes status current. Without accepted detail, status is unavailable.
- A disconnect or failed refresh makes retained status last-known. A retained
  wait says **Last-known provider wait**. Reconnection, expiry of the displayed
  time and obsolete responses cannot resolve it.
- A current null removes the indicator without implying dispatch, success or
  failure. A last-known null does not confirm there is no wait. Terminal and
  error evidence remain separate.

**What is scheduled?** The purpose is **Ordinary request** (`primary`) or **Compacting history**
  (`internal-summary`). The fixed reason labels are **Retry delay** (`standard`),
  **Provider overloaded** (`overload`), **Provider outage** (`outage`),
  **Provider rate limit** (`rate_limit`), and
  **No eligible provider available** (`availability`). **Scheduled reevaluation**
  shows `reevaluate_at`, not a countdown or the time of a promised send.

**Which failures count?** Show **Pending outage** only for non-null `provider_wait.outage`. It describes
  the earliest-due local candidate streak (route order breaks ties), even if
  another candidate causes an earlier scheduled reevaluation. **Consecutive failed
  attempts** is `attempts` for that streak, starting at one. **Elapsed at
  observation** shows `elapsed_ms / 1000` in seconds (`s`) since its first
  failure, frozen at sleep selection. **Latest failure** maps `server_overloaded`
  to **Provider overloaded**, `body_read_error` to **Response read failed**,
  `transient_network` to **Temporary network failure**, `inactivity` to
  **Request inactivity**, and `temporary_service` to **Service temporarily
  unavailable**. **Outage eligibility check** shows `eligible_at`. These details
  share the wait's freshness and do not indicate progress or recovery time.

**Is compaction progressing?** Compaction is separate system activity. Show
completed summary calls, logical call state and elapsed time, last-known when
detail is not current. These are not agent liveness, a heartbeat, percentage
or ETA. An internal-summary wait means a logical call is waiting for the
provider, not that a wire request is in flight. Backoff adds no completed fold.

#### Latest exchange and current instructions

Neither disclosure follows the historical segment back in time. To check a
particular activation, use **Activation entry recorded** in the transcript.
The prepared marker keeps its timestamp visible when closed; **Recorded
activation details** opens its public provenance, including identities and
time, and JSON inline.

**Technical details** starts closed in Cockpit. Opening it mounts the
session's provider exchange panel. This loads the latest recorded primary
exchange metadata, not historical-segment metadata or an exact request.
The panel's own live subscription triggers metadata reads. It also offers Refresh.
Unmounting releases the subscription and clears that selection. A late
response cannot replace a newer selection.

**Currently configured instructions** is a separate initially closed inline
disclosure in both conversation readers. `agents.currentInstructions` reads
composed static text from loaded server configuration, not latest disk bytes,
historical snapshots or in-flight inputs. Historical views explicitly say
**Current server configuration — not the instructions recorded for this
historical segment.** Recorded system text and segment context stay separate.

- Show the selected global binding once or all matching workflow nodes in
  declaration order. Never infer a node from a marker or deduplicate distinct
  bindings. Retained tombstones say retained-card orientation using current
  templates.
- Opening reads once. While open this is the last fetched observation, not live
  tracking. Only explicit Refresh reads it again; same-session transcript or
  history refresh does not refetch, reset or jump this view. Closing, leaving
  or changing session aborts the request and discards content and error. Stale
  completions are ignored locally; reopening reads afresh.
- Refresh failure leaves an error and no current content. Invalid identity makes
  no request. Loading and 401/404/503 stay inside the disclosure without replacing
  retained history.
- Copy gives the complete safe received instruction string. Existing operator
  authentication and explicit output selection apply. There is no dynamic
  context, tool definition, private replay, wire body, provider/auth configuration,
  raw original escape hatch, polling or cross-visit cache.

### Tool exchanges and diagnostics

Read a combined row as a link between two source positions. It does not
change when the result became known. Canonical entries keep physical source
order; corrections, recovery and other messages remain separate in their
original relative order. `model_recovered` uncertainty, failed uncertainty-only
mates, later activation and lifecycle corrections remain separate facts.

#### Pairing calls and results

- A matched exchange renders once at the call position, suppressing only its standalone
  result: matching requires equal session/source-input/call identity recovered from
  canonical message IDs. Provider call-ID reuse alone neither pairs nor suppresses rows;
  match only within one contributing source slice, never across segments.
  A **Compaction** line breaks visual grouping, not a valid same-slice pair.
  Visually empty rounds are omitted. `call A → call B → result A → result B`
  displays combined A then combined B; **Result recorded later** marks intervening entries.
  Details preserve both original source positions/times and intervening-entry count,
  never backdated knowledge, invented duration or author attribution. Each call
  has its own row in request order. Bounded tails and cursor pages do not expand
  to find mates. Public policy omits `batch_size`.
- A skipped call has a recorded rejection before execution, not a pending state.
  A recovery failure with `outcome_unknown:true` leaves effects unknown. Successful
  `activate_card` delivery does not turn a `failed` or `blocked` child into `done`.
- **Restart child conversation** (`restart_child_conversation`) identifies
  the child and agent. A valid success shows **Selected segment N · No launch**.
  **Recorded conversation selection** gives the card, agent, session and both
  previous and selected segment IDs and versions. Keep denial, unknown effects
  and no recorded result distinct. A malformed success shows **Presentation
  unavailable** rather than inferring selection. Current and historical copies
  use the received safe projections, including for rejected arguments.
- In Cockpit (card and global sessions, current and exact
  segments), Analyst Chat and System → Agent sessions → Conversation, the compact
  row shows the disclosure action, then the target when applicable, then the
  recorded outcome, not repeated exact tool codes, routine timestamps or stdout
  badges. **Stop project**, for example, needs no second “Project”
  label. **No target supplied** distinguishes a missing expected target.
- An unmatched call says **No result recorded**; independently evidenced live Analyst
  pending state may say **Awaiting result**. An unmatched result stays at its source
  position with **Requested context unavailable**. A mate arrival updates the call-keyed
  row inline, preserving expansion and reading location without a duplicate visual row.
- The expanded **Request** and **Result** sections, not their safe-original
  disclosures, own distinct unique exact DOM anchors. Cold/Back/refresh route
  targets and inline links reveal the owning row and correct half before owner-local
  scroll/focus. No hidden duplicate result or unconstrained ancestor scrolling exists.
  Each image action retains its exact matched result's message/content/image identity
  and the result's owning session, segment version and UUID, not the live tail's
  by default. Scope inline reveals and expansion to that occurrence too, even
  when provider call IDs or opaque entry IDs repeat in other segments.

#### What the outcome proves

Distinguish a call, a successful result, a failed result and **No result
recorded**. The last proves neither pending execution nor permission to replay.
Even a successful tool result can report an unsuccessful operation.

- The outcome leads with **Effects uncertain** in preference to **Failed**,
  retaining known effects and limitations even on failure. Prefer the returned
  section and status, selected-page counts (including zero), source bytes or
  recorded HTTP status over a generic success message. Page coverage, selection
  limits and incomplete content are independent: a complete page can cover
  only a selected tail. MCP tool calls report **Effects opaque**.
- Tool settlement is distinct from domain outcome: **Running at observation** is
  not completion; **Process failed · exit N** can accompany successful settlement;
  **Exited · exit 0** is not proof that tests passed. **Effects uncertain** proves
  neither execution nor non-execution and implies no replay.
- Errors, refusal,
  partial propagation, confirmation and uncertainty stay visible outside disclosure.
  Essential qualifiers (including delivery not reported, restart required/not contained,
  and omitted/truncated/partial coverage) are never clipped or hidden to shorten a row.
  At most one short faithful reason/observation supplements the outcome; full error,
  refusal and propagation prose belongs in expanded semantic detail, not the default.
- A draft update is not acceptance; its accepted URL may select a retained older
  version. Accepted principal effects and partial propagation are separate facts.
  Restart `confirmation_required` is not restarted.
- For `navigate_workspace` and
  `navigate_back`, **Navigation intent published · Browser receipt not reported**
  requires a successful result whose `data` passes the strict
  `workspaceNavigationIntentSchema` and whose `intent` exactly matches the tool name.
  Publication does not prove browser receipt. Failed, rejected or uncertain results
  retain their diagnostics without claiming publication in the status or **Result**.
  Analyst Chat applies only validated, successful navigation intents from the
  live reply, in invocation order. Skipped calls and history do not navigate.
- Unexpected projection shapes, including malformed or mismatched navigation data
  on success, show **Presentation unavailable**, not a green completion or a
  normalized alternate payload. **Effects uncertain** still comes first when present.

#### Request, result and safe copy

- First expansion shows **Request** then **Result**. **Request** presents the
  supplied operation, target, arguments and content in named tool-specific
  sections; an argument absent from these fields may still have been submitted.
  **Result** presents recorded observations and effects. The server does not fill
  in omitted ordinary request options with execution defaults. Presenter explanations, such as the
  default working directory when `run_command` omits `cwd`, are not submitted
  fields. Supplied edit old/new strings are not complete before/after snapshots.
- In all three readers, an expanded `run_command` **Request** shows the full
  decoded `command` string, even when empty. **Copy** uses that string, including
  line breaks and surrounding whitespace, not the shortened target or the
  JSON-escaped spelling.
  This also applies to failed calls and selected history. A missing argument
  adds no command block; a supplied non-string uses JSON. Structured request
  and result data use JSON, but output heads stay plain even if they look like
  JSON. Neither safe original decodes embedded strings for highlighting.
- Stdout and stderr disclose independently with actual output
  links and recorded head completeness/byte coverage. Slices, selected pages/tails,
  omissions and truncation remain explicit; opening Files does not fill historical
  evidence. Expansion performs no content fetch or current-data enrichment.
- When rendered, **Safe original request** and **Safe original result** copy the
  complete received public strings unchanged through the final character, not
  reserialized summaries, private durable bytes or provider wire. A public
  history row does not guarantee a disclosure: the conversation view has no
  **Safe original** fallback when the browser cannot parse the retained
  call's public arguments as a JSON object. All content and
  supported links use the same source-owned public projection for current and
  selected history.
- Ordinary recorded workspace locations in Request, safe-original JSON and full
  copy are not scanned for private text. The server explicitly projects private
  input slots such as `webfetch.url` and `resolve_workspace_url.url`, including
  on rejected calls and calls with no recorded result. **Safe original** refers
  to this public projection, not a guarantee that ordinary values are safe to
  share. Strict valid record selections and exact evidence/source identities
  remain usable.
- **Returned guidance** shows the complete public top-level `guidance` as plain
  text on each success or failure that supplies it, including a guidance-only
  success and when the named data presentation is unavailable. It is not status,
  markup, a link or an action. Keep errors and ordered result blocks distinct.
  **Safe original result** includes the guidance as received, not a shortened
  model copy or internal span metadata.

#### Workspace resolution and numbered reads

- **Resolve workspace URL** shows the projected URL under **Requested workspace URL**,
  separately from the result. On success, the chip shows **Resolution recorded**.
  **Recorded workspace resolution** presents **Kind**, **Path** and, for a file
  only, **Parent directory**. These are literal
  text, not links, Files targets or command actions. Failures retain the shared
  error presentation; unexpected success shapes show **Presentation unavailable**.
  Safe originals use the exact received public values, not a fresh path lookup.
- A numbered `read` result shows its returned path and **Lines — recorded coverage**
  (`total`, `position`, `returned`, `next`). The total counts existing lines in the
  selected interval, not the whole file. Items appear in returned order. A whole
  item shows **Line N** with its recorded text; a blank line says **Line N (empty text)**.
  **No line items recorded** describes an empty page, not an empty file. A fragment
  shows **Partial JSON hex item N (not a complete line)** with its recorded hex,
  byte interval, slice length and total item byte length. The fragment label uses
  its page item number, not an inferred source line number. Even a final fragment
  with `next:null` is not a complete line. The reader neither fetches more pages
  nor reassembles fragments into line text.

#### Session reads and diagnostic coverage

For `read_agent_session`, a last page of diagnostics can still omit earlier
failures and contain incomplete previews. Check the selection, the page
within that selection and the text within each item separately.

- `read_agent_session` has a dedicated Result projection for its four returned
  sections. Request names only the supplied `session_id`, `section`, `last_n`,
  `position`, `response_bytes` and, for exact lookup, the complete supplied
  `message_id`; an omitted section is not displayed as a fabricated default. Result
  shows the received section only: `messages` and `context` as byte-packed pages with
  the segment metadata, `diagnostics` as a whole-item page, and `message` as one
  exact entry. Unknown successful section names, or a selected collection that is not
  a page of the expected shape, show **Presentation unavailable**; no alternate
  payload is normalized. Common metadata is labelled **Recorded observation (not a
  live monitor)** and shows session, ownership, segment identity (`segment_id`,
  `segment_version`), section, `has_segment_context` and **Full visible message count**.
  A complete restarted context item is labelled **Selected context · Conversation restarted**.
- On a `messages` page, the separately displayed `content` string uses JSON
  highlighting only for `tool_call`, `tool_result`, `content_policy_refusal`
  and `activity` with structural `activation_boundary` policy. Other message
  strings and partial hex stay plain. Complete `message` and `diagnostics`
  items use whole-item JSON without decoding nested strings.
- The **Diagnostic selection scope
  (separate from page coverage)** section shows the supplied `scope`, pre-tail
  `total_diagnostic_entries`, selected and omitted counts, selected endpoints and
  scope flags verbatim; null endpoints, false flags and zero counts stay visible.
- Page **recorded coverage** (`total`, `position`, `returned`, `next`) covers only the
  selected tail transport page.
- Each diagnostic item is complete JSON; a preview
  is a UTF-8-safe prefix of the public entry whose `preview_complete` may be false. The outcome
  adds **N earlier diagnostics omitted** when the supplied omitted count is positive
  and **Incomplete previews** when a shown preview is incomplete, even when `next` is
  null. `next:null` exhausts only the selected tail, and an empty selection means zero
  selected diagnostic rows, not absence of earlier failure.
- Exact message detail shows
  `entry_origin` and `original_event_metadata` outside the entry body, including for a
  sliced entry. A carried synthesized notice is headed **Carried synthesized notice —
  not original event metadata** with `original_event_metadata: not_available`; its
  epoch, round and ordering values are placeholders, not original facts. A sliced
  entry shows the existing partial-JSON-item disclosure, not a decoded complete
  observation. Failed envelopes show no affirmative observation outcome and no page
  summary; an exact-message not-found failure shows only the supplied segment locator,
  and other failures keep the shared error rendering. Safe original request and result
  stay the complete received public strings.

#### Target identity and keyboard operation

- The request determines a paired row's target. For `get_card`, the link opens
  the requested `id`. Its label can use a nonblank recorded `card.title` only
  for a successful, non-uncertain summary whose valid `card_id` and `card.id`
  agree with that ID. Otherwise keep the request ID, including before the result
  arrives and for other sections. Invalid IDs are not links. Conflicting identities
  make the summary unavailable; the evidence remains inspectable. A result alone
  can use its own unambiguous identity under the same title rule. Detail retains
  the ID and full received title, never a title looked up from current state.
- A supported target is itself the link, not a second “Open” action. Abbreviation
  never changes the card ID or Files selection. Preserve exact `record:///`
  selections including `&v=N`, canonical `work:///` paths decoded once for
  output, and supported native locations. Whole returned `glob` paths and
  `grep` hit paths can link in detail; never infer destinations from slices,
  unsupported locators, arbitrary JSON or display labels. Image source paths
  and workspace resolution fields remain text.
- In all three readers, 15px tool summaries keep the target on one
  visual line with meaningful abbreviation and width-dependent ellipsis, not wrapping
  long commands, paths or queries into a payload-sized block. Ordinary action/target/outcome
  rows fit one line when the pane has room; narrow panes deliberately stack a small number
  of lines. Let the outcome move down before squeezing the target below 64px
  where space permits. Compound targets keep the scope or card link visible
  and clickable beside abbreviated text. Action and essential outcomes
  remain legible without overlap; critical qualifications may take extra lines and are
  never line-clamped. The combined target is bounded to 48 displayed characters and the
  optional reason/observation to 56, including ellipses; these are local display bounds,
  not API or source-data limits. The chevron and action form a native disclosure
  button with `aria-expanded` and `aria-controls`. Enter or Space toggles details;
  Enter on a sibling resource link navigates without toggling. Both have visible
  keyboard focus. The row itself is not a button.
  Full commands, paths, queries, results and errors are directly available in expanded
  Request/Result semantic sections, not only tooltips or RAW. Secondary safe-original
  disclosures preserve complete request/result strings and exact copy through the final character.

#### Transcript diagnostics

Diagnostics remain at their original source anchors. **Model issue** keeps a faithful
  error excerpt visible; **Repair instruction recorded** is neutral, not achieved repair;
  **Interrupted activation · effects uncertain** is not recovery success. Initially closed
  full safe technical bodies retain role/time/identity, are selectable/copyable and open
  on exact targeting. Refusal and uncertainty remain visible without expansion. This
  changes no runtime repair/recovery behavior.

### Participant navigation

Evidence links, card participant selection and Analyst `transcript` navigation
open the canonical `agent-detail` route (`/agents/:id`) and mount the exact
session reader in Cockpit. **System > Agent sessions** instead mounts its
reader inline, keyed by exact session ID and reader kind: **Conversation** or
**Provider exchange metadata**. Selecting either in System does not change
the route or select a historical segment.

The workspace does not mount both exact session readers at once. The
conversation readers share store selection, with owner-local request
lifetimes and teardown before a newer selection. Reading offsets and
arrival counters are discarded on leaving the inspector.

- Overview, the Conversations participant rail and Evidence's **Session segments**
  each register for membership updates afresh when shown, even on the same card.
  The visible list stays in a loading state while waiting for the connection,
  matching subscription acknowledgement and initial REST response. Only a
  successful empty list accepted for that view establishes that no sessions are
  currently published. A failed initial read, including a membership 404, shows
  **Card sessions unavailable**. A 404 also clears previously loaded rows;
  for other refresh failures Overview keeps those rows with a warning.
- If the connection drops or reopens during a membership read, the view
  ignores its eventual result, including a 404. Cancellation preserves
  previously accepted rows and any prior error. With neither rows nor an
  error, the interrupted read leaves the list loading, not empty. The next
  automatic read waits for the new subscription acknowledgement. If reconnect
  interrupts a **Retry**, the rail shows the prior error and **Retry** again.
- On each rail registration, the first successful list accepted while no
  session is selected decides automatic focus. Exactly one session with
  `status: active` opens automatically. Zero or several active sessions leave
  the choice to the operator, even if a later refresh shows only one active
  session. Reconnect neither makes nor resets this decision.
  Failed or superseded reads do not count, so a successful **Retry**
  can make that decision. A departed rail cannot select a session, and automatic
  focus never replaces an explicit selection.
- The Conversations participant rail shows the shared liveness label
  (**Active session** for `active · busy`) alongside the exact backend pair.
  The label is a session summary, not progress or provider-wait evidence.
  The session button includes **View status and conversation** and opens the
  exact `agent-detail` reader for that session. The browser does not fetch or
  join wait evidence for summary rows. The rail matches sessions to compiled
  workflow nodes by agent name to display configured node/role labels. Those
  labels are workflow facts; one agent on several nodes shows every
  association with one exact session selection. The browser does not use
  actor state, process state, or these workflow mappings to infer agent/session
  liveness, ownership, provider wait, or progress. To check a wait, open the
  session and check [provider wait and freshness](#provider-wait-and-freshness).
  Even beside old messages, the wait belongs to selected-session detail.
- The rail shares the header's workflow loading, failure and retry state.
  On each socket open, remove prior node associations. While loading or
  unavailable, neither infer assignments nor report that an agent has none:
  only a matching workflow can establish that. Offer **Retry workflow** on
  failure. Workflow loading and retry do not control session membership,
  selection or liveness.
- For a direct session entry, the exact session scope resolves first. Card scope
  then claims the existing CardStore selection/detail owner; no detached card
  context reader exists, while the transcript remains independently usable.
  Loading or initial card failure leaves Conversations active and disables the
  other four facet labels. An unavailable card flow keeps the
  exact card identity and says **Card flow unavailable**; it does not
  identify tombstone state, search for a replacement, infer hierarchy, or mount
  card membership reads. A retained admitted detail stays visibly stale on
  refresh failure; a later authoritative 404 removes card-owned subordinates but
  retains the exact reader. Global scope shows global purpose and the same exact
  reader, not a card header, selected card, participant rail, or card tabs.
- The identity-resolved, read-only Analyst-session inspection exception
  (via `GET /api/chat`) is retained; its inspector and the ordinary Analyst
  conversation consumer are never mounted together.

## Analyst panel and external-only mode

Analyst availability gates chat, not the global strip's project notice action.

- Mount the interactive desktop/mobile Analyst pane only after backend identity resolves with `internal_enabled:true`, except while its exact read-only inspector owns the transcript. Pending/error availability mounts no composer and never authorizes sending. Availability failure remains visible. Suppression removes the pane, skip link/target, mobile tab/activity indicator and focus shortcut/help entry, and gives the workspace its width back. The exact disabled Analyst inspector explains that interaction is disabled and retained history is read-only. Hiding never deletes browser drafts or server history. Internal/both retain ordinary busy, draft, navigation and focus behavior. External operations are visible through canonical records and bounded audit projections, never synthesized chat messages.

- The backend identity response is exactly `session_id`, `mode`
  (`internal|external|both`), `internal_enabled` and `external_enabled`.
  These capabilities expose no listener port, credential or allowlist. External-only
  `POST /api/chat` fails409 with `{error:'analyst_disabled',message:'Internal Analyst interaction is disabled.'}`
  before actor/provider/ingress, including direct application submission. Retained
  identity and exact read-only history routes remain available. External settled
  receipts use authenticated `GET /api/external-tool-calls` and are not conversation
  turns, provider evidence or verified model/person identities.

- At viewport widths up to 880px, an unmodified same-tab click or Enter on
  a tool resource link in the active Analyst pane reveals Workspace, even
  for the current route. Keyboard activation moves focus to the workspace
  without scrolling if focus would otherwise be lost or left in the hidden
  pane. Modified or new-tab clicks, disclosures, entry buttons and recorded
  intents do not trigger this pane switch. Desktop focus is unchanged by this rule.
- The Analyst is shared, not a private browser task. Busy denial preserves
  newer draft edits, is not queued or retried, and browser closure is not
  cancellation. Identity comes from `GET /api/chat`.
- A local UTF-8 context-limit failure or server workspace-context budget HTTP 400 keeps the unsent draft and displays the ordinary send error; neither retries nor submits a no-focus substitute. A newly accepted request by another client captures that client's own route independently.
- Readiness explanations distinguish settled paused/stopped from other
  lifecycles and never act as HTTP health, a reservation, or an
  operation-specific admission gate.
- The restart composer acknowledgement keeps the exact
  `confirmation_required`/`scheduled` discrimination and the literal
  `RESTART SERVER` message.
- Analyst notification results retain ordinary chat/tool-result presentation:
  `queued` confirms enqueue; `pending_tool_settlement` is not a completed stop,
  and `interrupted` lists completed stopped cards, not delivery or model action.
  `not_applicable` does not start a Run; Pause needs explicit Resume. No queue
  field, new control, receipt refresh, or timeline state is presented.
  **Delivery not reported** remains explicit. `suppressed` retains its reason and
  any reported stopped IDs; neither suppression nor queue success promises receipt,
  handling or re-entry. Failed queue refusal preserves the recorded reason/status.

## Files, processes, and evidence

### Text, private namespaces and current images

- Ordinary physical text previews consume complete UTF-8 files up to 1,048,576 raw bytes
  (1 MiB), without truncation. CJK, emoji and other Unicode text are supported;
  BOM, CRLF, whitespace and trailing newline are preserved in ordinary text.
  Empty text is valid. Malformed UTF-8, NUL and control-dominated
  content return 415; oversized text returns 413. This is a bounded text heuristic,
  not a promise to recognize every binary format. Canonical virtual card/record
  projections and `record:///` reads retain their separate projection and cap rules.

- The startup-selected configuration preview returns projected, redacted
  effective JSON, not physical YAML text. After admission and the metadata size
  check, Files reads the authority path once. The inclusive 1,048,576-byte
  limit applies to the actual source bytes used for YAML parsing, not the
  returned JSON. An ordinary selected request applies the same text heuristic
  and returns 415 for non-text source. An admitted publication-shaped selection
  uses normal authority UTF-8 decoding without that heuristic. Oversized source
  returns 413 for either selection.

- `.saivage/diagnostics` and descendants are private: parent listings omit them;
  direct list/content/image reads and project/work aliases or resolved symlinks
  refuse them before subtree readdir, content inspection, sniffing or decoding.
  Opt-in failed-provider diagnostics contain sensitive projected request text and
  local hashes, not public evidence. No UI inspector/export/control or API link is
  provided. Canonical exchange evidence remains metadata-only; a private explicit
  `content_filter` observation may coexist with canonical `ok`. Content-policy
  historical refusal counts are not a complete census of internal-summary refusals.
  For a physical pinned second-refusal marker, the rendered timeline still shows
  the fixed safety notice and exact evidence locator. The raw entry data behind
  current and indexed historical entries and exact-message navigation uses the
  server's public projection, including after reopen: `content` is canonical JSON with only
  `type`, `source_input_id`, and `candidate` (`provider`, `account` label or null,
  `model`). The current-segment diagnostic preview clips that public content,
  not the stored body. An inherited synthesized notice is not the original marker
  metadata and is not included in the current-segment diagnostic preview list.
  No view of the marker exposes the private response, an alternate display copy,
  or paraphrase. Operator authentication and raw Files restrictions are unchanged.

  **Provider exchange metadata** is separate attempt evidence, not replacement
  text for the marker. Newly classified refusals retain actual status and
  attribution and can show presented direct diagnostics: HTTP status and bounded
  `error.message`, Codex terminal prefix with code and direct string message when
  available, or the Responses prefix with direct message when available.
  Serialized provider responses are excluded from refusal diagnostics.

- Eligible ordinary static PNG/JPEG/WebP are recognized by content and successful
  decode, not extension. `files.content` returns strict image metadata without
  binary/base64; authenticated `GET /api/files/image?path=...` freshly admits and
  decodes current bytes and returns their unmodified detected MIME. The shared
  dialog says **Current source**, path and fetched decoded natural dimensions,
  never stale metadata dimensions. Source is bounded to 32 MiB/40M pixels;
  unsupported/animated/corrupt input has no substitute preview.
- Both Files reads preserve lexical/resolved-path and canonical-card dispatch
  admission before inspection. Physical conversations, config/auth/private paths,
  attic and aliases remain refused as raw sources; credential/config surfaces cannot
  become raw binary. There is no internal storage browser or pixel-redaction promise.
  After lexical admission, the raw image route refuses a publication-shaped
  basename before candidate I/O, even for an absent file or directory. Text
  keeps virtual/config dispatch and ordinary missing/directory outcomes; other
  selected physical files with a reserved lexical or resolved basename are
  refused before reading bytes. This is not an existence or listing filter.

- Files JSON display and copy use the exact received `content` string under
  the [shared JSON data-display contract](#shared-json-data-display), not a parsed
  and pretty-printed reconstruction. Whitespace, duplicate keys, escapes and number
  spelling/precision are preserved. This is the received text, not
  a claim to expose private original file bytes. Existing JSON content type,
  `+json` or `.json` path classification is unchanged; text logs remain text.

### Listing freshness and virtual records

- Files is the canonical virtual-file read-only browser (metadata/output
  roots, breadcrumbs, `card.json[?v=N]` format reads and typed failures).
  Physical persistence paths are never disclosed. Files
  and previews expose explicit Refresh and permitted resource-local Retry;
  a failed historical read preserves usable listing/current state.
- Metadata and Output each retain one independent listing observation and a
  30-second age advisory: **This directory listing was read at least 30 seconds
  ago. Refresh to read it again.** Only that listing's accepted successful read
  (including empty) resets its deadline. Pending/failed/superseded reads and
  preview/image reads do not reset it; the deadline performs no network read.
  Failed navigation retains the prior represented path, rows and age. Initial
  failure is not an accepted empty listing; loading and root-local errors are
  explicit. Unauthorized presentation takes priority over the age advisory.
- Mounted reconnect/connected-registration refresh joins any pending route
  resolution; otherwise it reads the represented directory (the parent for a
  deep-file selection), then the still-selected preview under route/selection
  fences. Ordinary listing failure does not suppress the independent preview
  attempt. Listing success cannot clear a typed preview failure, and preview
  success cannot clear listing error/age. Neither connection nor absence of an
  age warning certifies current file contents or live filesystem watching.
- Current and historical `record:///` preview HTTP 404 `{error:'workspace_card_not_found',path,card_id}` displays **Card not found**, retaining the requested identity. Existing-card record/content and historical-version misses keep their distinct failures; corruption is not presented as missing-card.
- Strict `redacted/sensitivity` pairs are `false/normal` for ordinary text and
  both record spellings, `false/virtual-card` for structural card JSON,
  `true/sensitive-redacted` for the selected effective config, and
  `false/ordinary-image` for images. Only the config pair shows **This effective
  configuration view masks configured secret fields.** A different protected
  default YAML is refused, not shown as raw text or substituted with the selected
  config. The flag identifies the policy, not a text scan.
- Current and exact accepted `record:///` previews show selected prose; size is
  source UTF-8 bytes without a Files preview cap. Virtual record spelling admits
  up to 1 MiB of source and reports returned UTF-8 bytes. Virtual card JSON
  admits and reports sorted serialized view bytes up to 1 MiB. Card views retain
  structural omissions rather than displaying physical bytes.
- Read-only presentation is not a promise of non-mutating backend consumption:
  exact owners may discard a current growing file's proven torn final suffix
  only after full retained-prefix validation. Older conversation segments stay
  immutable; complete corruption remains unavailable/error, and publication
  uncertainty is fatal before a response, not translated to not-found or Retry.
  No browser repair action or new control is introduced.
### Process observations and evidence navigation

- Process rows carry supplied owner/card identity, status, and canonical
  `work:///` log references. Successfully stopped scope-tree selections disappear
  after terminal settlement and retirement. Retirement does not erase a known link or
  promise retention; there is no terminate control or process-history cache.
- In **Processes**, show **Timed out: Yes** only when the current row supplies
  `timed_out: true`. Omit the label for false. The label reports the decision
  to terminate at the command deadline, not completion or confirmed containment.
- Unavailable current rows display **Evidence unavailable**, group uncertainty and
  **Leader exit observed** (actual code/signal/time or Not observed). A running row
  with leader exit displays **Awaiting group/output settlement**, not confirmed
  leader liveness. Stdout/stderr show **Stream open**, **EOF observed**,
  **Closed without observed EOF**, or **Not captured by runner**, independently of
  **Capture failed** diagnostics: EOF and failure can appear together. Unavailable
  has no completion time; later activations cannot take ownership, and service-level
  intervention requires the operator. Running rows sort first, unavailable next,
  then terminal observations; log browsing and explicit Refresh remain read-only.
- Historical process-list results remain **Recorded observation (not a live monitor)**.
  Supplied evidence is shown with safe-original disclosure; old omitted evidence
  stays unrecorded, never synthesized or refreshed. Failed command chips show their
  recorded failure text without new successful payload or history rewrite.
- The compact **Evidence** tab stays on the shared Cockpit facet row and opens
  the **Evidence index** for the selected card. Its scope cue is “This card’s
  retained sources. See Conversations and Executions for details.” It groups
  sources in this order: **Card versions**, **Accepted record versions**,
  **Session segments**, and **Retained events (card scope)**.
- The card-version catalog, record declarations, and scoped session list load
  with the facet. **Card versions** links to exact ordinary versions and shows
  publication time and available change and actor information.
  **Load accepted versions** opens the catalog for one declared record on
  demand. Each row shows `vN · accepted` and its publication time and links to
  that exact document. Author and observed card provenance appear in the exact
  reader, not the catalog. A successfully loaded empty catalog says **No accepted
  versions retained for this record.** **Load segment catalog** loads the catalog
  for one session on demand; a segment link includes `segment=N`, rather than
  merely opening the session's current content.
- The shared Events panel uses `GET /api/events` with the exact selected card as
  its filter in Evidence and no card filter in System. An unloaded scope starts with
  `selection:'newest_tail'`, limit 50, and effective offset 0. If the tail shows
  fewer rows than the matching total, **Browse from the oldest page** opens
  `selection:'oldest_page'` at offset 0. **Older page** subtracts one page size
  (clamped at 0) and is disabled at offset 0; **Newer page** adds one page size
  and is disabled when the offset plus the returned count is at least the total.
  The historical coverage label shows the accepted offset, count, total and
  scope. **Return to newest events** makes a fresh newest-tail read, even from
  the last or an empty historical page. Paging and mode switches are disabled
  during a read. **Refresh** and **Retry** reread the last accepted mode and
  offset; after an initial failure, **Retry** reads the default tail. A failed
  move leaves the last accepted view in place. Each page is a fresh, independent
  bounded read in retained physical order. Paging does not use a cursor, preserve
  a stable snapshot, or establish that history is complete and gap-free. There
  is no session/since filter, polling, WebSocket replay, or invented invalidation.
  Each source retains its own ordering and coverage. Card versions, accepted
  document versions, session segments, and retained events do not establish a
  shared chronology or complete history.

## System surface

- **State** and **Runtime diagnostics** show lifecycle and current-card selection
  from the same accepted `runtime.status` response. Only accepted null
  `currentCardId` displays **none**. Not yet loaded, loading, initial failure,
  and runtime denial are separate presentations, not observed absence.
  After refresh failure, a visible **Runtime refresh failed · Last observed**
  banner with the browser acceptance time qualifies both retained values.
  Runtime denial takes precedence, including during retry. State offers
  **Retry runtime observation** for initial failure, refresh failure, or
  denial; **Runtime diagnostics** offers **Refresh**.
- State links the observed card by exact ID and uses its hierarchy title when
  available. Only State shows PID and start time from `/api/state.runtime`;
  a null auxiliary object makes those fields **unavailable**, not evidence
  of stopped lifecycle, no selected card, or no live runtime.

- Configuration, provider exchange metadata and technical graph/error JSON use
  the [shared JSON data-display contract](#shared-json-data-display), after their
  existing safe projection and formatting. Instruction bodies remain prose;
  installed bindings remain distinct from saved configuration.

- System Events uses the [shared Events paging interaction](#process-observations-and-evidence-navigation)
  without a card filter.
- Events presents informational `operator_runtime_control` rows with their bounded
  `result`: **Pause/Resume returned runtime status: …**, **Stop returned stopped;
  execution contained (contained: true)** or **execution not newly contained
  (contained: false)**, **Restart scheduled — shutdown and replacement readiness not
  established**, or the explicit body-not-allowed/restart-unavailable rejection.
  These global rows have no synthetic card link and are excluded from
  **Control history**, **Errors**, and card-filtered Events. Errors explicitly
  includes runtime diagnostics, actionable errors and failed MCP invocations only,
  including returned native `isError:true`
  envelopes. When the invocation event has no optional error text, the existing
  message is **MCP tool &lt;tool&gt; invocation failed**, with source `mcp:<server>`
  and the catalog's informational severity. Safe native diagnostics remain in the
  failed tool result, not copied into Events/Errors. Invocation outcome is not a
  guarantee of subsequent projection or model delivery. Direct controls record known handler returns
  and explicit handler rejections; status reads, pre-handler denials, thrown failures
  and transport loss have no promised row. Missing evidence does not authorize repeating
  a command. Analyst tool evidence remains in conversations, not duplicate control events.
- The System strip, in order, is **State**, **Runtime diagnostics**,
  **Agent sessions**, **Errors**, **Events**, **Processes**, **MCP**,
  **Provider availability**, **Configuration**, **Installed workflows**,
  **Control history**, and **Doctor**. `/system` opens **State** by default.
  The section IDs remain `operator` for **Runtime diagnostics**, `participants`
  for **Agent sessions**, and `actions` for **Control history**. **Events**
  has no card filter; **Doctor** is manual.
- **State** and **Runtime diagnostics** share the accepted shell runtime
  observation; selecting either does not itself request a new runtime read.
  Their explicit **Retry runtime observation** and **Refresh** controls request
  the runtime REST pair. Other sections retain their own read triggers.
- **Runtime diagnostics** is read-only. Cockpit shows current runtime and
  activation ownership. A single inline, keyboard-operable **System > Errors**
  link targets `/system?section=errors` and is available even without a runtime
  snapshot. Opening **Runtime diagnostics** does not read Errors; its
  **Refresh** updates only the shared runtime observation. The link opens the
  separate Errors reader. Ask the Analyst to run, pause, resume, or stop the
  project; project Stop does not shut down the server or replace the distinct
  confirmed Restart Server action.
- **Errors** shows available qualifying diagnostic, actionable-error, and
  failed MCP invocation rows, not a row for every failure. Recorded
  direct-handler rejections are in **Events**, not **Errors**. Only
  `runtime_actionable_error` rows display **Recorded next action**: the literal
  projected `actionable_error.nextAction` text between the message and the
  unchanged copyable projected JSON. Diagnostics and failed MCP invocations are
  incident evidence, not guidance carriers. Recorded advice is not present
  authority to perform or repeat a control.
- Selecting or re-entering **Errors** and activating its native **Refresh**
  button use the same request owner and make one
  `GET /api/debug/errors` per trigger, with no additional runtime or hidden-section
  requests. The GET follows the existing `operator-session` policy:
  authentication is required when enabled and not required in auth-disabled mode.
  **Refresh** is disabled while pending and available after success
  or failure. **Last successful read** shows the absolute browser-local receipt
  time of the currently accepted response, including an empty result. It is not
  a server freshness indicator; each row shows its own **Event time** separately.
  Loading and failure hide previous rows, any previous empty-result verdict,
  and the prior receipt time.
- **Agent sessions** lists global and cross-card sessions. The selection uses
  the exact session ID, not the agent display name. The detail is keyed by
  that ID and the selected reader: **Conversation** or **Provider exchange metadata**.
  **Refresh** is disabled only while a full session list read is pending.
  Before the first accepted list, an ordinary failure shows a load error.
  An ordinary refresh failure shows a warning and keeps the last inventory
  visible. An authorization denial hides both the inventory and inline reader.
  Each new full-list failure replaces the previous one. An accepted full list
  clears errors and denial, even when it yields **No agent sessions**.
  Leaving the section or System cancels inventory reads and clears the list,
  pending state and feedback. On return, without a live-sync acknowledgement,
  no automatic read is guaranteed. **Refresh** is available and the unread
  list is not shown as an empty result.
- Provider states are process-local (`process_local_reset_on_restart`);
  expiry eligibility differs from recorded cooling; no durable health
  history, base URL, or inferred cost is shown. Saved effective
  configuration and installed workflow/model/tool bindings are labeled
  separately; no editor, prompt-body viewer, or hot reload exists. Oversight
  appears as an ordinary global participant conversation with epoch diagnostics
  (waiting/checking/unavailable) and no manual check, configuration editor, or
  trigger.
- **Control history** reads `/api/control-actions` on entry if not already
  loaded or loading, and offers **Refresh**. It shows retained actor, target,
  time, and result for settlements from the bounded audited Analyst mutation
  surface and valid historical Planner rows. Here and in `read_control_actions`
  results, the received `params_summary` uses inline JSON highlighting even
  for incomplete text. Outcome summaries and error text stay plain.
  Control history is not a complete mutation or
  runtime-control history. Missing evidence does not authorize repeating an operation.

### Oversight timing observations

The Global Strip keeps the compact `Oversight waiting/checking/unavailable` state chip. Its diagnostic title includes **Remaining timer wait at last observation**, the shared approximate duration, and the qualification that this is sampled server monotonic time, not a live countdown; host sleep can pause the wait and no wall-clock check deadline or catch-up is promised. The state is authoritative, never inferred from a duration.

System > State (Debug State) labels the timing row **Remaining timer wait at last observation**. Positive `remaining_wait_ms` samples round upward to a whole second and render a duration such as `About 9m 2s`, not a date. Zero renders `Timer wait elapsed; check not yet observed`; null renders `No armed wait`. Immediately with the row, visibly rather than only on hover, show:

> Sampled server monotonic time, not a live countdown. Host sleep can pause this wait; no wall-clock check deadline or catch-up is promised.

Attempt/success and service-epoch dates retain their actual-history meaning. Neither surface ticks, subtracts browser wall time, extrapolates a due date or infers overdue/failure from the sample. A retained response after sleep or ordinary refresh failure stays explicitly a last observation; successful paired acceptance can replace it. On runtime denial, the strip hides the Oversight chip and State hides the timing row, including during retries until paired success. The browser acceptance time shown after refresh failure is separate from the sampled timer wait. No polling, extra invalidation stream or manual check trigger is implied.

### Installed workflows

System > **Installed workflows** shows **Compiled Workflow Graphs** for the selected
**Card type**. The panel describes them as read-only startup artifacts; configuration
changes appear only after server restart. The adjacent **Route key** states: “These
are installed possibilities, not observed transitions. Lines show connections; the
key selects exact routes.”

Compare **Configuration** JSON (the freshly read saved route) with **Installed
workflows** JSON (the startup model for a global or card agent). Each shows
`reasoning_effort` only if declared in its own source. They can differ until
restart. Omission does not rule out a capability default. Neither view reports
what a provider honored. **Provider availability** is route-independent;
Responses exchange metadata lists `reasoning_keys`, not the effort value.

**Configuration** JSON shows `agents.<name>.project_descendant_delivery`
when the saved card agent selects `on_demand`. In **Installed workflows** JSON,
`descendant_context.delivery` appears as `on_demand` only on nodes compiled
for it. A context object without `delivery` means detailed inventory; a null
context means no descendant feed. The saved choice can differ from startup
until restart. Neither view exposes the private review snapshot or adds a control.

- The named SVG group shows directional connections. Alternatives with the same
  directed source and target share an arrow; reverse directions remain separate.
  Strokes are not selection targets. The legend distinguishes long-dashed cycle,
  short-dashed runtime-owned, and long–short pending-notification lines for
  single routes; shared connections use solid lines. Entry, node, and terminal
  controls are available directly in the diagram by pointer and keyboard.
- The **Route key** below the canvas is the only route selector. It has one native
  button per installed route in graph order, including routes that share an arrow.
  The full label wraps and identifies source → outcome → destination, with the
  route ID beside the outcome when different and runtime-owned or pending
  notification labels as applicable. Accessible descriptions add exports,
  promotion, and test predicates when present.
- The selected route button retains its full label and exposes `aria-pressed`.
  The visible **Selected** cue does not rely on color or keyboard focus; it has
  reserved space and is distinct from the focus outline. The corresponding arrow
  highlights the connection, not an individual alternative. For an entry, node,
  or terminal, the labelled SVG control itself is marked and pressed. A nearby
  status announces the selected element, including the exact route identity.
  Selection does not programmatically move focus or scroll to the details. On
  opening a diagram or changing card type, selection starts at the first node.
- The full-width canvas, key, and details stack in one column. The canvas has
  local horizontal overflow and a 630px minimum height. Below the key, **Graph
  details** retains permitted children, the notification recipient, records with
  schema and bootstrap annotations, configured initializer template disclosures,
  and per-node initialization. **Selected element details** shows the exact
  selected entry, node, route, or terminal as formatted `JsonText`, including
  the installed bindings for the selected element where present.

## Shared legibility

Presentation-only layer over the surfaces above; no request, contract, or
honesty-rule changes. Owners: `web/src/utils/legibility.ts` and
`web/src/components/ui/ExactValue.vue`.

- **Tiers**: Primary plain-language facts (state, trajectory, participants,
  problems, outcome) lead at reading size; Secondary support (titles,
  humanized times, counts, exact liveness pairs) stays visible muted or, on
  Overview, in the adjacent **Session details** disclosure;
  Tertiary exact identities (IDs, UUIDs, hashes, raw payloads) remain exact
  and copyable but never lead.
- In card Overview and the Conversations participant rail, `livenessPhrase`
  maps `active · busy` to **Active session** and `inactive · idle` to
  **Idle — no current work**. Any other pair renders as `status · activity`
  using the exact backend words. The raw pair is in Overview's
  **Session details** disclosure (closed by default) and visible on the rail.
  Overview's **Open [agent name] session status and conversation** link opens the
  exact `agent-detail` reader for that row, unlike the card-wide
  **Open Conversations…** link. The summary itself supplies no wait evidence.
- For a node, the header passes `positionGloss` a presentation only when both
  type and node ID match. It then describes the named agent's step or the
  action, contract and provider.
  Otherwise it reports unavailable node details. Ready, entry and terminal use
  neutral wording independent of that lookup; a terminal is not lifecycle
  acceptance. Exact position belongs in **Workflow & technical details**.
- The recorded-result one-liner quotes the backend-recorded `summary`
  verbatim (120-char truncation; full JSON one disclosure away); key
  listing exists only for future summary-less shapes.
- Card-tree rows are color-only (owner decision 2026-09-25); non-color
  status meaning lives on the selected surfaces (flow-header badge,
  Overview situation and lists).
- The provider-exchange surface is named **Provider exchange metadata**
  everywhere; segment-context and retained-instruction IDs render compact
  with full values in `title` and copy.
  Its existing copyable Settlement JSON retains known provider-reported token fields,
  including explicit zeros, without fabricated null/zero counters or totals. Successful
  exchanges explain that unreported values are unknown, not zero; cached input is part
  of input and reasoning output part of output. An `ok` exchange without usage shows
  **Token usage not reported**. Error and no-exchange states remain distinct. This is
  metadata for the latest primary attempt, not accounting, aggregation, or a history dashboard.
  For an error, **Terminal conversation output: none** means no link on
  this attempt. It says nothing about the turn's eventual disposition. Internal
  summary attempts do not replace the latest primary exchange.
- Record diffs carry a "Changes from previous version" label; card-version
  diffs carry explicit Before/After columns; EventsPanel coverage counts
  derive from returned data, never the request limit.
- `ExactValue` is the exact-identity carrier: mono, full value in `title`,
  copy button with accessible name and transient Copied feedback.
