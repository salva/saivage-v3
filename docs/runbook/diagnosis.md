# Diagnose without inventing outcomes

If Saivage can't tell whether it published, moved or truncated data, or
durability or release is uncertain, [stop immediately](#publication-uncertainty).
No follow-up, even to diagnose or shut down.

Otherwise note the project, release and time. What can you see?

- No ready server: [find the startup stage](#startup-does-not-reach-readiness).
  UI but no data: [check browser access](#unauthorized-ui-or-api).
- **Waiting for provider** or a Pause that won't finish: [decide whether
  to keep paying for retries](#provider-unavailable-or-overloaded).
- A refused request or a forgotten decision: [check which context failed](#compaction-and-context-capacity).
  A missing scheduled check: [look at Oversight](#oversight-is-unavailable-or-a-check-failed).
- Missing command output: [check the process](./evidence.md#process-state-and-missing-output).
  Old tool list: [check the binding](./mcp.md#stop-replace-restart-or-refresh).
  Interrupted, FAILED or BLOCKED work: [decide who can continue](./runtime-control.md#decide-who-can-continue).

## Startup does not reach readiness

Use the exact foreground error or private service journal. Don't start
again to reproduce it. The lock is acquired early, before full environment
validation. Normal failure cleanup can release it; containment failure can
leave it behind. Neither proves which project writes completed.

### Did the right service start?

1. Identify exact release/project/config/service command and actual environment
   selection; do not print provider credentials/config or whole environment.
   The [command-selection reference](../reference/configuration.md#command-specific-input-selection)
   distinguishes startup selectors from offline and control inputs.
2. Classify the lifecycle lock. Live null endpoint is only active owner/control
   unavailable; malformed/indeterminate is fail-closed, not absence. An existing
   lock is never automatically removed. Follow separately authorized
   [abandoned-lock handling](./runtime-control.md#abandoned-locks).

### Which stage failed?

1. Locate the failure in the [ordered startup chain](../architecture/system-architecture.md#startup-select-compile-admit-bind-listen).
   If the `Configuration validation failed:` message reports a missing agent
   model route, [check the selected configuration's agent route bindings](../reference/configuration.md#check-a-missing-agent-model-route).
   Structural config/tool/route compilation precedes optional initial publication;
   concrete capability/capacity binding follows that publication and canonical
   admission. Binding failure does not prove nothing was written. Check the
   [actual participant set](../spec/system-specification.md#capacity-arithmetic-and-frozen-preparation),
   including disabled Oversight. Card bindings include generated emit_result even
   with an empty operational list; Analyst does not. Correct intended inputs through
   [stopped reconciliation](./state-adoption.md#selected-configuration-and-prompts).
   Remote credentials/network are tested at actual invocation, not by binding.
2. For generated-state rejection, distinguish current damage, missing required index,
   unsupported contract and partial initial publication. No replacement empty
   Analyst/card history, head promotion, prefix salvage or degraded UI. Valid empty
   index is legitimate; absent lazy Oversight differs from broken selected references.
   [State adoption](./state-adoption.md) is the only applicable operation map.
3. Account for known startup effects: exclusion already publishes a lock;
   authorized Start `--create-runtime` can publish initial state before binding;
   init can materialize prompts/YAML/identity;
   ordinary consuming reads can truncate validated torn tails; global session corrections
   and leaf-to-root card correction can precede a later failure. Listener failure
   does not roll them back. Repeated speculative starts are not diagnosis.
4. Distinguish [two MCP failure stages](./mcp.md#saivage-tools-to-configured-mcp-servers).
   Native Git ON rejects enabled YAML peers at compilation, even without
   autostart. After global settlement and runtime startup, reconciliation
   also checks retained dynamic definitions. These never autostart but can
   still prevent the external Analyst listener and readiness. Check both
   sources privately before credentials, installation or any authorized retry.
   If reconciliation succeeded, distinguish actual listener bind errors from
   [browser reachability](./deployment.md#browser-access-across-namespaces).

Current card startup reads exact selected heads/documents and linked graph, not
all immutable predecessors. Required indexes, selected current sessions/provider
evidence/records/shared log retain their consumption scope, including stopped cards.
Healthy readiness cannot certify unconsumed history, established empty publication
parents, identity adoption or productive execution. Doctor's `issues_found` is a
bounded ordinary cards-read diagnostic, not repair or global certification.

After an authorized correction and launch, [verify the new server](./deployment.md#verify-startup-without-starting-work).

### Locate a reasoning effort failure

- **Structural rejection:** Check `models.routes.<name>.reasoning_effort` in
  the selected input. Use exactly `low`, `medium`, `high`, `xhigh` or `max`,
  or omit the key. `minimal` is a capability value only. A successful save or
  offline init does not test the candidate chain.
- **Startup binding refusal:** Use the reported agent, route, zero-based
  candidate chain index and protocol. Check account and model overrides and
  later alternatives, even those with insufficient capacity. Use an entirely
  `openai-responses` chain or omit the override. Reconcile while stopped;
  canonical admission and initial publication can precede this refusal.
- **Remote rejection:** For an unsupported-parameter HTTP 400 without stronger
  evidence, expect terminal `provider_protocol_error`, not a downgraded retry.
  Check the actual endpoint, account and model against the tools, output limit
  and requested level. If the route omits effort, check `responsesReasoning`.
  Keep diagnostics redacted. A gateway can also ignore the field on success.

## Unauthorized UI or API

First distinguish reachability from authentication. If the browser cannot reach
public `/health`, `/health/ready` or `/docs/`, check the actual namespace, bind and
[confined access path](./deployment.md#browser-access-across-namespaces), not tokens.
Public assets loading does not prove protected API access.

### The operator API returns 401

This isn't a model request. Verify the published server auth mode and that the browser is loading
trusted assets that match the server release. Check the exact origin (scheme,
host and port); a different hostname or forwarded port has separate storage.
In bearer mode, follow [private browser credential setup](./deployment.md#browser-credential-setup)
to replace a stale `saivage_api_token` with the authorized operator credential,
then reload. There is no login or sign-out screen, and the server environment
does not provision browser storage. Do not weaken server auth, use the MCP key,
or put a bearer in URLs, chat or logs.

The new assets use the stored value as-is, even if it is only whitespace; an
empty or removed value sends no bearer. For deliberately disabled auth, keep
access externally confined and remove stale local credentials: the browser
still sends a nonempty value regardless of the server's mode.

An older served or cached build could still supply a build-time bearer after
the local key is removed. If trusted current assets that match the server are
already available, reopen or reload the UI to use them. Otherwise, escalate
for separately authorized adoption or deployment of a clean build. Take this
step even if no exposure is known; do not inspect or display any embedded value.

Removing the fallback from source does not establish whether a past build
exposed a credential, recall older assets, or revoke credentials. If exposure
is independently established, credential and asset remediation require separate
authorization.

### The page loads but updates stop

If REST succeeds but observation disconnects, inspect the separate HTTP ticket and
WebSocket connection, not a second login: sockets are observation-only and old chat
frames close with code 1008. Auth rejection precedes request validation. Strict response-schema
rejection is not a 401; retain bounded safe operation/status/phase diagnostics and use
matching client/server, never raw exceptions or arbitrary fallback JSON. None of
these failures calls for state reset or proves project work stopped.

## Provider unavailable or overloaded

Open **System → Agent sessions → Conversation** for the exact participant.
**Waiting for provider** means the request was waiting to check eligibility
again. **Scheduled reevaluation** isn't a send time or recovery estimate.
**Last-known provider wait** is older evidence: even if that time has
passed or the socket reconnected, current status is unknown.

**Don't send it again.** Outage retries can continue indefinitely, incur
new charges and grow the evidence file on disk. Check whether this is a
card session or a global one (Analyst or Oversight), and whether it's
waiting for an ordinary reply or a summary of older messages.

If you can keep waiting, monitor spending, space and the session's actual
results. A fresh view without a wait proves neither success nor failure.
Short waits can go unseen. Avoid rapid polling: startup, init and each
latest-exchange read validate the full selected stream.

If you need to interrupt, Pause won't stop a request already admitted. It
can stay `pausing` indefinitely. [Project Stop](./runtime-control.md#project-stop-and-application-close)
interrupts card requests, not unrelated global work. To interrupt owned
global requests too, arrange [authorized application close](./runtime-control.md#close-the-application).

**Provider recovery exhausted** is different: that recovery attempt has
ended. Check whether the finite deadline expired or no eligible route or
retry budget remained. It isn't an outage retry limit. Check the last
failure and [what work remains](./runtime-control.md#decide-who-can-continue).

For service diagnosis, compare [model HTTP classifications](#which-model-responses-count-as-outages)
with [request timers and credential refresh](#request-deadlines-and-credential-refresh).
Use [private network observations](#network-exchange-observations) for
transport phases, not as evidence of completion.

### Read the wait and attempt counters

Compare the stated reason (retry delay, overload, other outage, rate limit
or no eligible provider) with the selected route. Ordinary requests can
use an eligible alternative; summaries have only `summarizer_candidate`.
Process-local availability starts empty after restart. It's routing advice,
not durable health or a reason to restart.

**Pending outage** describes just the candidate due first. Its count
starts at one failed model attempt. Elapsed seconds run from its first
consecutive outage failure to the moment the wait was chosen, then stay
fixed. The latest failure can change without resetting the count. Another
candidate or finite deadline can put **Scheduled reevaluation** before
this candidate's **Outage eligibility check**.

Check **Provider exchange metadata** for the latest primary attempt. A
failure can be recorded before fallback or sleep. `none` means no terminal
link, not a final outcome. Interruption can leave gaps. Neither the record
nor its absence proves remote receipt. Continuation retries don't replay
completed tools or results.

### Which model responses count as outages?

Bare model HTTP 502/503/504 responses qualify as temporary service outages,
even with Retry-After. Conflicting evidence such as an authentication challenge
can prevent that classification. Bare 500/529 and otherwise unclassified 408
use finite transient cooling. A 408 with valid retry/reset timing and no stronger evidence
uses the rate-limit policy instead. Exact direct `server_is_overloaded` or
`overloaded` code/type evidence can qualify for overload backoff if it survives
stronger auth, rate-limit, context and policy decisions.

The recorded model HTTP 401 status alone does not distinguish terminal
authentication from overload. Saivage can classify an actual non-OK model HTTP
401 as `server_overloaded` only when there is no `WWW-Authenticate` header and the
parsed direct `error` object has one of these exact sets of own keys and values:

- Only `message`, equal to `Upstream HTTP 503: Too many concurrent requests`.
- Exactly `type`, `code`, `param`, and `message`: `type` is `authentication_error`,
  both `code` and `param` are explicitly `null`, and the decoded `message` is
  exactly `authentication failed (status=503): {"error":"Too many concurrent requests"}`.

Key order and extra outer response fields do not matter. Extra keys inside
`error`, nested matches, and wording variations do not qualify. Any
`WWW-Authenticate` header, even empty, excludes the exception. Retry/reset
timing neither creates nor prevents a match. The exchange still records HTTP
401, with the same diagnostic protections. Without the original headers,
the status and message alone can't establish a match. Opened
terminals, OAuth refresh and operator/control authentication do not use this rule.

Other model 401s remain terminal authentication failures. Verify the selected
provider/account and its credential through authorized auth checks; do not
expose credentials in diagnostics. The exception does not prove upstream overload or
that a summary failed for the same reason, and waiting does not guarantee recovery.

### Outage schedule versus finite recovery

For ordinary and summary requests, confirmed overload, a rejected Codex read
(even without a native code), recognized temporary network failures, qualifying
inactivity and temporary service failures share one retry schedule per candidate:
30, 60, 120, 240, then 300 seconds repeatedly. This can continue indefinitely,
even on a false match, and repeat billable requests. Malformed delivered data
and premature clean EOF are finite parse failures, not rejected reads.
`outbound_http_terminal.error_code=network` alone is not proof of a temporary
network problem; even request construction can fail that way.

Another kind of failure on that candidate ends the streak without restoring
spent retries. Four finite failures per candidate and the original two-hour
availability deadline still apply to finite recovery. A finite wait can expire
immediately after a long outage. In **Provider recovery exhausted**, read the
settled model attempt count (not refreshes), total invocation elapsed milliseconds
and last failure kind together. It does not mean an outage hit a retry limit.
Immediate exhaustion can link the last failure to the conversation error.
Expiry during a wait adds no attempt and leaves the earlier failure unlinked.
The count measures recorder settlements, not HTTP sends: cancellation as the
recorder opens can leave an error without a send or private diagnostic capture.

An ordinary request and a summary share process-local availability.
Shared cooling alone permits only a finite availability wait. A new invocation
cannot inherit another's streak. Once established, a local outage uses its own
schedule. A content-policy pin repeats only for confirmed overload, not the
other outage classes.
If authentication is the only blocker, the summary fails without waiting.

### Request deadlines and credential refresh

Provider HTTP consumption has a 120,000 ms inactivity window and a separate
900,000 ms absolute deadline, both starting before fetch/headers. Headers do not
renew inactivity. Codex renews only on consumed dispatched SSE data events, not comments/partial
frames/event-only/unknown fields. Chat/public Responses/error bodies renew on
nonempty chunks. Continuous data cannot extend the absolute deadline; a fragmented
Codex event can expire despite incoming bytes. Neither timeout is owner
cancellation; known success cannot become late timeout during settlement.
Timers end before evidence recording and are not hard real-time/progress guarantees.
Backoff waits are outside consumption windows; refresh/model each has its own scope.

Before model headers or during an OK response, inactivity qualifies for outage
backoff; absolute expiry does not. After non-OK headers, either clock can leave
an `incomplete` HTTP `timeout` with actual status and a raw timer exchange
without status. Recovery uses the status and headers, never partial body text.
For example, a 429 with `Retry-After: 3600` can schedule a full hour from failure,
not a five-minute retry. A 401 terminates as authentication failure because no
complete wrapper was read. For transient responses, inactivity on a bare 503
qualifies as temporary service failure; absolute expiry stays finite even there.

Codex and Copilot refresh can fail before the model request is sent. HTTP 408 and
5xx are finite `server_transient` failures with the actual refresh status;
network rejection and inactivity use status `0`. HTTP 429 is instead
`rate_limit`, using positive Retry-After seconds or date timing, or a fallback
of at least 60 seconds. Non-OK refresh decisions finish at headers without
reading the body. The transient and rate-limit failures do not send a stale-token
model request, create a synthetic 401 or provider exchange, or replace credentials.
Any wait, retry or failover is governed by invocation recovery, not by refresh itself.

Other 4xx responses, malformed complete successful JSON and ordinary non-timeout
body failures retain the previous-token fallback. The subsequent real model
response determines final authentication. No reset, restart or reauthentication
is required solely for these policies.
Refresh rereads/replaces the complete canonical credential file after network
completion; concurrent refresh is last-completed-write-wins and can lose another
credential change. Address a demonstrated auth/refresh race through authorized
credential work, never disclosure or automatic history repair.

Responses encrypted reasoning replays only for the same local provider/account
identity; another identity omits whole encrypted items before admission while
keeping visible text/calls/results. Aliases, not actual remote credential equivalence,
define the boundary: changed model/credentials under one alias remains same identity;
two aliases sharing credentials differ. `invalid_encrypted_content` without stronger
evidence is terminal protocol failure, not strip-and-resend, failover repair or
guaranteed reauthentication remedy. Missing producer provenance is canonical damage,
not permission to fabricate it.

## Compaction and context capacity

When a conversation grows, Saivage can replace older material in the next
request with a summary. First determine **which request** had trouble.
Don't resend, edit history or reset the project to make a message fit.

**Local capacity refusal.** Ask the service owner for the bounded capacity
diagnostic in the private process log, not chat, System or the application
log. No primary request went out for that rejected attempt. The Analyst's
mandatory instructions can fail before the message is recorded, but a
later fit check can fail *after* a message, tool effect or result. Check
the conversation before assuming nothing happened. Compare the selected
route with [the input budget](#capacity-and-accounting); restarting won't
make it larger.

**Provider rejection.** An actual attempt can fail even after local fit.
Compare the latest primary exchange with the session result. Check for a
structured context error rather than guessing from words about tokens.
Saivage may already have tried a smaller request. Check the [recovery
limits](#refusal-and-summary-outcomes) before deciding what's still blocked.

**The summary failed.** The primary exchange doesn't show how the separate
summary request ended. Have the service owner check the fixed summarizer's
capacity and [source-session evidence](#locate-a-summary-attempt). A
configured wrapper that fits at startup might not fit real history.

**A decision seems lost.** Scroll up in the current conversation or choose
**Load older messages**. Open **Compaction** after the messages carried forward.
Compare **Accumulated summary**, **Retained instructions**, **Retained entries**, **Required model
facts** and **Source and continuation**. A declared omission can remove
days of reasoning from active context. A later summary may even omit the
warning. If earlier history can't load or the segments don't match, the gap
doesn't establish what was recorded. Use **Retry earlier history** when offered.
For an exact read, choose **Inspect source segment N** or use **Segment history**
in Cockpit. Reading back doesn't restore model context. Check the original decision
against accepted records and [re-establish consequential context](../guides/operating.md#supply-context-and-steer-while-running)
before relying on it. Prepared context isn't proof of delivery or recall.

### Locate a summary attempt

Internal summary evidence belongs to the **known canonical source session**
in its exact `provider-exchange.jsonl`, with invocation identity
`internal:compaction-summary:<source-session-sha256>` and summary UUID; no separate
internal conversation/app log or session scan. Card paths are under that card's
`conversations/<agent>/`; globals under `.saivage/agents/conversations/<agent>/`.
Use authorized exact evidence, never a directory inventory. Summary attempts
are recorded individually, without conversation links, and never appear as
the latest primary exchange. The triggering primary context failure is recorded
before authoritative compaction. It stays unlinked even if the summary fails
or no smaller request can be sent.

### Capacity and accounting

Let `C` be the candidate's context window, `O` the exact requested output
and `U` the utilization fraction. Usable input is `I = floor(U * C) - O`.
Exclude missing limits, unsupported output and nonpositive `I`; don't
clamp the output. For static estimate `S`, the message ceiling is `I - S`
and the trigger is `floor(trigger_fraction * I) - S`.

Required compaction uses utilization default 0.8, trigger 0.9, tail 0.25 and a fixed
structured Registry candidate, with enabled true. Removed absolute-budget/reserve/
merge/escalation keys do not alias current fields. `account:null` is provider implicit;
`_implicit`/`_` are different explicit aliases. Slash-bearing model IDs are ordinary
data. [Configuration](../guides/configuration.md) owns the exact constraints.

Route binding freezes the largest positive eligible
`floor(utilization * contextWindowTokens) - max_tokens` for preventive preparation.
Each primary candidate still admits its own complete serialized bytes against its
own capacity. A large candidate can fit while smaller fallback is excluded; loss
of the large candidate does not compact just to restore the smaller one. Bigger
windows can increase cost/latency. The fixed summarizer uses 2,000 output tokens
(a 120,000-token window at 0.8 gives 94,000 usable input), no tools and no self-compaction.
Startup checks empty refine wrapper; actual history/orientation is admitted at use.

Images add `2 * ceil(width/32) * ceil(height/32)` per emitted occurrence, with
complete data URLs measured and a 32 MiB wire cap. This is a local deterministic fit
heuristic, **not billing or guaranteed provider fit**. Frozen bootstrap/node/tools,
protected prompts and required facts are nonsplittable and may dominate context;
there is no eviction/truncation or universal reduction guarantee.

Preventive compaction precedes provider I/O when threshold requires, including
Analyst initial/tool/corrective continuations. Exact local admission builds each
candidate once before turn-start/I/O. Zero-attempt local capacity failure is not
provider context rejection; only a size-fixable compatible candidate permits its
one bounded local compaction. Exact structured eligible provider context exhaustion
has real attempt evidence and at most one authoritative compacted retry with
retained original membership, context-failed candidate first and viable admitted
alternatives. No third pass, second compaction of either kind or fan-out. Accepted
tool effects/results stay outside this seam and never replay.

#### How much of the original survives?

Preferred tail is `floor(I * tail_fraction)` in marker-defined rounds, including
newest open/inherited round. Whole fitting rounds remain; older straddler is wholly
kept/covered by snap. Only oversized newest round uses a recent row suffix, retaining
the crossing row then snapping backward to safe atomic boundary or zero. Zero target
desires empty suffix; atomic tool/private groups can force more retention or zero
positive endpoint. Preferred plus distinct furthest fallback are at most two
increasing endpoints through one accumulator/successor. Fallback may cover all settled
tail. Preventive selects shrinking/hard-fitting projection, preferring below trigger;
authoritative stops at first token reduction; local exact selects smallest qualifying
image-aware bytes, ties furthest. None guarantees fit or source retention.

### Refusal and summary outcomes

#### Was the provider error eligible?

Message wording, nested markers, malformed responses and output-token
exhaustion don't trigger context recovery. An eligible direct code, type
or parameter on a parsed 400 or failed terminal can. The actual opened
status remains 200 for streamed errors.
The separate supported direct invalid_prompt phrase on an opened 200 terminal is
summary prompt-flag evidence, not primary retry permission.

#### Why did the same candidate receive another request?

A content-policy pin checks only the refusing candidate; an ineligible or oversize pin
terminates without local compaction, wait, substitution or I/O. Only confirmed
overload repeats identical admitted bytes; every other pin failure, including
context/timeout, is terminal without authoritative recovery/failover/third request.
A second refusal yields typed BLOCKED. Follow its evidence locator to the fixed
notice. Raw conversation data for the original marker contains only its type, source input
ID and candidate (provider, account label or null, model). The marker retains the
parser-selected second response privately (empty under image suppression), with
no copy for display. An inherited notice after compaction is not original marker
metadata.

The first refusal that triggers a pin is recorded without a link before the
retry notice. Rejected preflight adds no attempt. Only the new same-candidate
refusal links to the marker; intervening overloads stay unlinked. A refusal
on resumed context recovery does not start a pin.

Count activations separately from provider attempts. The original refusal
and its pin belong to one invocation. Marker counts describe history, not
active holds. In authenticated operator views, compare the original markers
and exchanges with returns, outputs and checks on the same candidate between
activations. Two markers can concern different questions. The last tool
needn't be the refused operation, and earlier effects can stand.

A completed check or new finding can show progress despite another refusal.
Missing evidence proves neither repetition nor permission. A recovered route
or a notice doesn't settle an authority question. Keep unresolved operations
and their dependencies on hold without replay; a decision from the responsible
owner covers only the specified work and matching inputs. Project approval
cannot override provider restrictions. Author checks alone don't establish
independent approval or delivery.

Use provider exchanges for independent attempt evidence. Newly classified
refusals retain actual status and attribution: non-OK HTTP can show a bounded
direct `error.message`; Codex can show the terminal prefix, code and direct string
message; Responses can show its fixed prefix and direct error message. Missing
or omitted detail does not fall back to a serialized body. A later ordinarily
authorized tool/plaintext continuation is a fresh logical input with the
original ordinary chain, not another pin.

#### Did the summary get a correction?

Each compaction allows at most 16 logical summary calls, including **one correction
shared across both endpoints and all reasons**. This is not a wire-attempt limit.
Outage recovery repeats the packed bytes and summary UUID inside one call;
it neither completes a fold nor permits omission.

The corrective request explains why the same source is being summarized again:

- Empty text, tool calls or Chat `length` indicate a missing, wrong-form or
  incomplete answer. A typed provider `output_token_limit_exceeded` can also
  trigger correction, even without partial text.
- The next minimum source range did not fit alongside the previous summary.
  This is a local packing decision. Provider **input** exhaustion does not
  trigger correction.
- The resulting conversation did not shrink by the strategy's measure,
  or preventive compaction still exceeded the hard ceiling (not just the trigger).

Complete nonempty prose can be valid above the normal 12,000 or corrective 6,000
UTF-8 byte target. A correction does not guarantee fit. The first typed policy
refusal, prompt flag or content filter stops summary attempts without regenerating
refusal text. Fully completed qualifying candidates remain preferred; a partial
advance grants no coverage. Unknown or inconsistent Chat completion metadata is terminal.

#### Did Saivage omit history or stop?

Eligible exhausted construction/capacity/refusal can select declared **local omission**
at preferred then furthest safe endpoint, without provider call or fold. It may lose
all inherited summary and compactable narration—potentially days of decisions,
hypotheses/tools/next steps—while preserving selected protected instructions, newest
facts, frozen prepared context and exact continuation/suffix. The summary in the
omission successor discloses the loss. A later summary can drop that warning.
Its absence neither proves the history complete nor restores omitted material
to the active context. Segment history remains available for explicit reading,
not automatic recall. Auth/transport/protocol/cancellation/source/image/invariant/evidence failures
authorize no omission. Evidence-publication failure supersedes fallback/settlement.

Successful maintenance returns already-authorized work to ordinary admission or
the single compacted retry, not task approval; primary may still refuse. That
logical retry can itself wait through outages. Clean no_smaller_projection
publishes no successor and makes no primary retry. Failed no-candidate refusal keeps
card BLOCKED/global safe outcome; preventive/local has no primary attempt, authoritative
retains original primary evidence once. Analyst can accept a later explicit submission;
Oversight waits normal cadence, no immediate automatic check. Other terminal provider
exhaustion retains its safe unavailable error and triggering evidence exactly once.

Repeated HTTP 500 responses don't establish whether the session remains
usable. Have the service owner [reconcile the affected route or summarizer](./state-adoption.md#selected-configuration-and-prompts)
while stopped. There's no manual compaction step.

**Conversation restarted** is not a failed summary, a server restart or a
provider retry. Check the named child and agent in the parent tool exchange.
The shipped Lean Manager can select a fresh segment for that one inactive
participant. It starts no work and clears no block, restriction or uncertainty.
There may be no new messages. Open **Inspect source segment N** for old
dialogue; current records can recur but that dialogue isn't recalled.

For a direct blocked `activate_card` return of kind `content-policy-refusal`,
match the full `data.result.session_id` (`agent:<agent_name>:<card_id>`)
and `data.card_id` to the invoked child, not the re-entry node.
If compaction covers the return, only the next live Manager input gets the
substitute quote, subject to admission. The quote isn't a new event and
isn't restored after interruption. Its loss doesn't erase card history:
Lean Manager can sometimes recover the safe reference from a lifecycle diff
to the relevant blocked version. Neither a refusal nor missing evidence
calls for automatic restart, replay or investigation of private responses.

## Network exchange observations

On [publication uncertainty](#publication-uncertainty), do not inspect logs.
Otherwise keep the terminal and output private. A unit journal can contain
unrelated sensitive data; do not copy it into chat or reports.
Ordinary info-level process logger observations are independent of opt-in private
captures and settled provider evidence. Inspect an already-authorized service
journal or local capture, with exact unit/path placeholders resolved first:

```bash
SERVICE_UNIT='<actual-service-unit>'
timeout --kill-after=2s 10s journalctl --unit "$SERVICE_UNIT" --since '15 minutes ago' --no-pager --output=cat
timeout --kill-after=2s 10s jq -R 'fromjson? | select(.event == "outbound_http_terminal" and .request_id == "<request-UUID>")' '<local-process-log>'
```

### Find the last observed phase

Production (NODE_ENV absent/empty) emits structured JSON; development uses
pino-pretty if available, otherwise JSON. LOG_LEVEL absent/empty defaults info;
exact lowercase info/debug/trace show info events, warn/error/fatal/silent suppress;
invalid values fail startup. No CLI level or live reload. Process startup text can
coexist with JSON. These are not canonical JSONL, app Events, API or System data.

| Event | Interpretation |
|---|---|
| outbound_http_dispatch | Local pre-fetch intent after admission/auth/preabort; not server receipt. Sleeping retry/reused token/rejected admission emits none. |
| outbound_http_headers | Actual numeric status/elapsed, not headers/success. HTTP 200 SSE can still fail. |
| outbound_http_terminal | Response handling ended, **before** later credentials/evidence/records; not logical completion or remote-effect proof. consumed=EOF; not_consumed=header-only; cancelled_by_policy=bounded/parser policy, not user cancellation; incomplete=unfinished. |
| outbound_http_retry_wait | Scheduler chose sleep. `retry_reason` and `delay_ms` describe the scheduled check for `waiting_candidate_ref` (hashed). The candidate can change on wake. No countdown or promised send. |

Only when `overload` or `outage` owns that check does the log include
`outage_attempts`, `outage_elapsed_ms` (streak age, not request duration),
`outage_last_failure` and `outage_eligible_at` (ISO time). A finite check
instead carries `deadline_ms` (availability deadline in Unix milliseconds),
even when the session also shows a pending outage.

### Why did a Codex 200 fail?

For a Codex HTTP 200, use `error_code` on `outbound_http_terminal` to identify the
failure class and `body_disposition` to see how far consumption got. Neither
HTTP 200 nor the disposition alone establishes success or failure. Examples:

| `outcome` | `error_code` | `body_disposition` | Example |
|---|---|---|---|
| `failed` | `body_read_error` | `incomplete` | The body reader rejected a read. |
| `failed` | `protocol` | `incomplete` | Delivered data was malformed before EOF, or a native abort was not claimed by the request scope. Do not infer a rejected read from `incomplete`. |
| `failed` | `protocol` | `cancelled_by_policy` | A completion event stopped the read early, but there was no finalized tool call or completed assistant message to return. |
| `failed` | `protocol` | `consumed` | The reader reached EOF without completion, or parsing failed while finalizing at EOF. |
| `failed` | `provider_failure` | `consumed` | Finalizing at EOF dispatched a provider `error` or `response.failed` event. |

The lifecycle records the actual opened status and has no native exception code.
A settled error exchange can omit status even when the lifecycle shows 200, as
with a Codex parse error. A typed `body_read_error` carries the actual opened
status into the exchange, and its safe error message can include one allowlisted
native code even with private captures off. The code is optional; a timeout-like
native code does not mean Saivage's request timer expired. Neither a rejected
read nor a `protocol` failure assigns responsibility. An independent abort is
not a request-owned timeout or owner cancellation.

Codex needs `response.completed`. If the response includes tool calls, the
whole set must be complete and unambiguous. Conflicting identities, mixed
ordering, invalid argument types or an
unfinished later call can invalidate the whole response. A finalized first
call alone doesn't authorize execution. A parsed group can still fail local
admission, for example if it combines a terminal with another call.

### Why does an `ok` exchange link a `model_issue`?

`ok` describes the parsed attempt, not dispatch. Check `assistant_output_ids`:
for a refused turn only the issue is linked, not any calls. On primary Chat
requests, even a single call with valid arguments is refused under `length`,
`content_filter`, `stop` or an unknown explicit finish reason. `tool_calls`
without calls also conflicts. A hidden display value isn't evidence the reason
was absent. No tool from that response runs; the Analyst can add a separate
notice. Earlier effects are not undone.

With calls and `tool_calls` or missing/null finish metadata, malformed JSON
inside an argument **string** can instead produce a recorded rejection after
earlier calls ran. Check each result before considering further action.
An eligible `content_filter` finish can trigger private diagnostic capture
even on `ok`; a parsed `length` refusal alone cannot. Internal summaries
have separate correction rules.

### Match the observation to the caller

Correlate request_id/input_id, source_session/card and invocation_session. Source is
initiating agent/card, not destination MCP or saved-record card; globals omit card,
ownerless startup omits source. Agent/model refs are hashed labels, not content
hashes. Prior attempt/request may be absent in shared waits. One lifecycle per owned
fetch, not physical hop: provider/auth/MCP automatic redirects are not separately
observed; manually dispatched web redirects get new UUIDs with same source.

Coverage: Chat/Responses/Codex including custom endpoints, Codex/Copilot refresh,
HTTP MCP initialize/notification/list pages/invocation, Websearch/Webfetch including
record preparation/metadata/bounded reads. Excludes CLI-control/browser API/LiveSync,
shell/package/target traffic, stdio MCP, browser subresources and remote peer traffic.
Only fixed labels/identities/status/time/outcome are emitted, not URL/host/path/query/
redirect Location, headers/credentials/payload/images/tool arguments/results/names,
account/profile/MCP names or raw errors. Endpoint labels cannot identify custom hosts.

Service manager/operator owns rotation/retention/rate limiting/drops. Saivage adds
no file/retention policy, fsync/flush acknowledgement/retry/lossless/crash-terminal
promise. Missing terminal does not mean live; suppression does not mean no request.
Ordinary sink failure preserves transport result/policy without fallback logging.
Publication uncertainty is fatal before any next observation or operation.

## Private failed-request captures

If existing metadata can't explain a failed model request, a service owner
can arrange a private capture of **future** failures. It can't reconstruct
the earlier request. Before enabling, verify [Start inputs](./deployment.md#start-inputs)
and private storage and access. Never share raw captures; projection is not
proof that the contents are secret-free. A separately authorized
`start --failed-provider-diagnostics <fresh-UUID>` arms one finite local capture
session; no YAML/env/REST/UI toggle. If diagnosis would involve paid
requests, first [set commissioning limits](#provider-commissioning-limits).
Use a new UUID, not a recurring service argument. Exact destination is
`.saivage/diagnostics/failed-provider-requests/<activation-UUID>/<diagnostic-UUID>.json`.
Exclusive activation mkdir consumes the UUID even on later failure; reuse disables
capture without opening old content. Normal canonical startup gates still apply.

### Budget space and interpret missing captures

The current source owner `src/agents/failed-provider-request-diagnostics.ts` emits
`format_version:7` with `privacy_policy:failed-provider-request-privacy-5`.
`failure_kind` includes `body_read_error`; the native read code is not
`provider_code`. Older captures remain untouched. Primary and summary requests
share 16 publication-attempt slots within one monotonic hour; eligibility is
checked at completion, with no timer.
Known capture failures/omissions consume slots without refund or retry. Files contain at most 8 MiB of
UTF-8 JSON; oversized raw bodies are not parsed, oversized projected envelopes become
metadata only, at most 16 KiB (`raw_body_size_limit`/`stored_envelope_size_limit`). Larger
ordinary values retained by projection can push the envelope over its cap. No
prefix masquerades as full body. Allow up to 128 MiB for publications and temporaries per activation
plus tiny setup; repeated activations can accumulate without bound.

Qualifies: non-2xx, HTTP 200 terminal SSE errors, malformed/truncated responses,
Codex body-read failures, network/inactivity after model transport entry,
parsed content_filter refusals.
Not success, refresh, pretransport/admission, cancellation or successful-request
empty/length summary validation. Finish-reason refusal can still have canonical
status ok. Fixed stderr enabled/disabled/limit-reached/capture-failed notices expose
no content. Known prepublication error preserves provider outcome; publication
uncertainty exits before warning/settlement/retry/cleanup even if cancelled.

If the owner's signal is already aborted at capture time, no dump is written
even for an otherwise qualifying failure with capture slots available. That
gate does not change the failure classification or ordinary exchange recording.
A `body_read_error` can therefore retain its safe exchange message without a
private dump; the missing dump does not make it an owner-cancelled attempt.

**Authorized local inspection only.** Files omits/refuses namespace and aliases
before access; no UI/API link/export/replay. Treat these captures as sensitive
even with zero image omissions: ordinary values can retain sensitive text or
unprefixed base64, including under image-looking keys. Do not upload or paste
captures. Session `.gitignore` containing `*` protects likely accidental staging,
not forced add/root access. Diagnostic content/hashes/
dynamic errors are not public reports/log output.

### How closely does the capture match the request?

* Source is exact submitted serialized string, not reconstructed transcript.
  `source_session_id` identifies the canonical source session;
  `invocation_session_id` identifies the actual invocation session, and
  `purpose` distinguishes primary from internal-summary requests.
  input_id/final zero-based attempt_index includes retained/pinned attempts.
  Actual opened http_status differs from embedded_status; code is not inferred from
  prose (`cyber_policy` is not automatically `cyber_attack`).
* Raw hash/byte size includes omitted private/image data. Stored hash/bytes covers
   decoded `stored_body` string, not outer escaping/file; null when omitted.
   `exact` means byte identity, `reencoded` means serialization-only change,
   `redacted` means a retained privacy change, and `omitted` means no stored body.
   The `reencoded` boolean marks any retained changed representation.
* Projection keeps native visible text, order and function correlation fields.
   In new captures, structural strings containing the exact nonempty active
   credential for the attempt have those occurrences replaced or, if the
   literal remains after replacement, the whole value blanked. Affected call or
   result IDs are not reliable correlation keys; provider request bytes and actual
   IDs do not change. Unmatched structural values stay unchanged, even if an ID
   looks like a data URL. Projection omits native item IDs, annotations/citations,
   unknown extensions, root Responses/Codex replay references and the Codex root
   `prompt_cache_key`. It preserves array
   positions and uses the fixed `_diagnostic_omitted_extensions` marker rather
   than echoing extension keys. `private_replay` counts whole omitted native
   subtrees or extension/reference fields, not their descendants;
   `[OMITTED_PRIVATE_REPLAY]` marks omitted replay content. `images` counts one
   `[OMITTED_IMAGE]` per omitted native image block without inspecting descendants.
   `data_urls` separately
   counts explicit base64 data-URL substitutions in the body projection. These
   counts describe omissions, not image discovery or whether the capture is safe
   to share. Wire headers and configuration are not capture inputs.
* Owned argument strings and native settled result/metadata strings decode once.
   The original tool identity selects the MCP connection or Webfetch URL privacy
   rules only for arguments. Decoded settled result/metadata objects use
   ordinary recursive projection, not those argument rules. Unprojectable slots
   are omitted, never copied raw. Distinguish
  `tool_arguments_reencoded` and `tool_results_reencoded` from their corresponding
  `unprojectable_tool_arguments` and `unprojectable_tool_results` omissions and from
   `text_redactions`, which counts each changed structural string slot once.
   Counts describe the projected candidate even when the envelope cap removes it;
   raw-size overflow skips projection. Ordinary prose is not decoded
  or scanned for possible secrets. Exact active-value protection is not a guarantee
  that text is safe to copy into a log or report. Submission/hash proves neither
  provider receipt, replayability nor the refusal-triggering passage.

### End capture without exposing old files

Older captures remain untouched and may retain structural values that would be
redacted now. Treat all versions as sensitive and keep them out of shared output.
Reverting the source changes only future captures; it does not remove sensitive
values from existing files. No runtime reading or indexing, conversion,
reconstruction, scan, rotation, selective temporary cleanup or disposal.
Diagnostics are outside reset roots; reset preserves them. Omit flag at an authorized
later start to disable without reading/deleting old captures. An older Files release
may expose this subtree: binary rollback alone is not safe privacy handling; separately
keep it outside that exposure or remain patched, alongside matching-state obligations.

## Provider commissioning limits

If you're evaluating cache reuse, offline composition tests can't tell you
whether a provider gave a cache hit. Live checks can cost money.

Codex stable opaque owner-session affinity is in admitted prompt_cache_key/session-id,
derived from absolute project root and owner, not input UUID. Primary/summary owners
differ; moved roots change label, equal root/session across installations is not
globally unique. No setting/durable cache state to reset; not encryption/auth or hit,
retention/cost/quota guarantee. Cold/evicted/changed prefixes can reduce reuse.

Never retain obsolete context,
suppress compaction, expand budgets or expose bodies/headers for a metric. Commissioning
requires explicit deployment/provider/spending authorization, validated pin, normal
stopped safeguards, preserved accounts/budgets, finite pre-agreed time/attempt/input-
spend ceiling, operator able to stop and agreed success/stop criteria; no paid prewarm
or unrestricted resume. Distinguish cold/later same-owner/model/account, reported usage,
weighted cached/input ratio, zero-hit count, gaps/owner/activation/compaction changes.
Unknown usage is not zero or billing. Poor/unmeasurable efficacy or ceiling means
contain expenditure and report unresolved, not silently continue.

## Oversight is unavailable or a check failed

First open **System → State → Project Oversight**. Refresh **Remaining timer
wait at last observation** for a new sample. **No armed wait** means null;
**Timer wait elapsed; check not yet observed** means zero. Neither proves
dispatch or failure. Host sleep can pause the monotonic timer. Check the
actual attempt and session rather than treating an old sample as a deadline.

Oversight's selected policy, prompt, allowed read-only tools, model route and
capacity compile even when checks are disabled; disabled policy performs no
credential/network probe. An eligible service epoch waits one full interval after
runtime becomes exactly running, and another full interval after an ordinary
attempt settles. Restart restores conversation, not due time, last-attempt/success
or catch-up schedule; it does not Run. Unavailability during ineligibility
is not failed service health.

**Did the check establish current progress?** Last success records settlement,
not inspection. In the Oversight session, locate that check's user request and
trace the calls and returned results after it through its final reply, if any.
Read bounded message pages and page the separate context as needed. If the
visible window is incomplete, a missing result on one page proves nothing.

Compare the reply with what those results actually cover. A fresh read showing
unchanged work can support a scoped decision not to advise. A failed read,
no available observation tools or only historical material leaves progress
unknown unless another result fills the gap. An explanation of that limitation
can settle as `succeeded`. So can a reply relying solely on a previous check,
but that reply does not substantiate a current judgment.

Expected provider/refusal/admission failure is an ordinary failed attempt, not
authority for immediate force-check/retry. Fixed `[oversight] owner failure;
application terminating`, bounded shutdown warnings and exit 1 instead indicate
owner/protocol/required-settlement failure. Publication uncertainty bypasses that
cleanup at its fatal boundary. Neither permits transcript repair, schedule
reconstruction, reset or unauthorized deployment. Owners:
`src/application/project-oversight.ts`, `src/boot/app.ts`.

## Publication uncertainty

**Stop immediately.** `PublicationOutcomeUnknownError` on stderr means
fatal exit before cleanup. An uncertain Saivage publication, move, truncation,
durability or release overrides every procedure, even safety Stop. No further
read, inspection, logging, report, effect, retry, replay, reconciliation,
rollback, descriptor cleanup or release. Never take over locks. See the complete
[no-follow-up boundary](./state-adoption.md#stop-on-uncertainty). A separately authorized
new process may consume valid canonical state after positive exclusion/exact lock
handling; it does not inspect or replay the uncertain operation. Run remains separate.
