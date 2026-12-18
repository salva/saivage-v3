# MCP: connect in the correct direction

- **A client needs Analyst operations:** [select the inbound listener](#configure-the-inbound-listener),
  then [verify project and tools](#initialize-inspect-context-and-discover-tools).
  Check [receipt limits](#calls-disconnect-and-lifecycle) before acting.
- **An agent needs a peer's tools:** [check outbound eligibility](#saivage-tools-to-configured-mcp-servers)
  before [granting access](#define-a-connection-and-grant-tools),
  [starting](#start-discover-and-call), [restarting or refreshing](#stop-replace-restart-or-refresh)
  or [setting up a browser](#pinned-browser-recipe).

These are independent listeners/clients. Adding YAML `mcpServers` does not enable
external Analyst access; an Analyst MCP credential does not authenticate operator
REST or configure remote tools. Deployment/provider/browser activity needs actual
authorization. [Return to operator tasks](./index.md#choose-the-safe-next-task).

## External client to Analyst

### Configure the inbound listener

Default `saivage start` is internal-only. For an authorized new server process,
provision `SAIVAGE_ANALYST_MCP_TOKEN` privately, nonblank/unpadded and **different**
from the privately provisioned `SAIVAGE_API_TOKEN`. Verify [Start inputs](./deployment.md#start-inputs),
including both outbound definition sources. Pin the verified root and YAML.
Use only a trusted isolated network: this is plain HTTP. Confirm the principal,
free port and both exact configured, bindable Analyst grants before selecting
**one** example. Never put secrets in URLs, source or output. The Bash guards
check presence and length only. For same-namespace access:

```bash
[[ -v SAIVAGE_API_TOKEN && ${#SAIVAGE_API_TOKEN} -gt 0 &&
   -v SAIVAGE_ANALYST_MCP_TOKEN && ${#SAIVAGE_ANALYST_MCP_TOKEN} -gt 0 ]] &&
export SAIVAGE_API_TOKEN SAIVAGE_ANALYST_MCP_TOKEN &&
saivage start --project-root /work/project --config /work/project/.saivage/saivage.yaml \
  --host 127.0.0.1 --port 8080 \
  --analyst-mode external --analyst-mcp-port 8082 \
  --analyst-mcp-principal local-operator --analyst-mcp-tools get_status,get_card
```

This tool subset is valid only if both canonical names are in the configured,
bindable Analyst inventory. For an authorized mutation use, a selection such as
`get_card,create_card` is another possibility when both are configured and bindable;
listing `create_card` does not bypass its target, grant or lifecycle admission.
There is no fixed six-tool catalog. Selection must be nonempty, duplicate-free and exact, without
wildcards/aliases/space trimming. Principal is a bounded lowercase identifier;
external port is 1..65535. Modes are `internal`, `external`, `both`; internal rejects
unused external settings. There are no mode/port/principal/tool environment aliases,
YAML fields, token CLI flag or hot-reconfigure path. Changing mode or selection requires a
separately authorized server restart and adoption of the intended startup inputs.

For an existing `external` or `both` setup, check the exact launch command or
service unit as well as the YAML. `--analyst-mcp-tools` is unversioned:
`reorder_child` rejects the whole list even after capability YAML is corrected.
If it was the only name, deleting it leaves no valid list. The operator must
explicitly select a supported, nonempty subset of the corrected Analyst grants
without widening authority. There is no automatic replacement or mode switch.
See [capability input adoption](./state-adoption.md#current-agent-capability-input-cutover).
This startup rejection is distinct from a request to an already admitted
listener: an authenticated SDK call to the retired name is rejected before
execution, not recorded as a successful mutation.

For a missing tool, first distinguish the server's startup selection from a client's
cached discovery: repeat discovery in the client to refresh its view, but that cannot
change the server selection. Check the intended configured grants, binding prerequisites
and exact startup names; source defaults do not establish an installation's selection.
The context resource is independently readable and does not grant an omitted `get_status`.

If an operation is configured and bindable but unselected, it can be explicitly selected
for a separately authorized restart. A card/workflow-only operation instead belongs to
its configured card agent and workflow, not global Analyst authority: the
[caller-aware admission matrix](../spec/system-specification.md#caller-aware-operation-admission)
distinguishes, for example, Planner immediate-child operations from Analyst operations.
Neither selecting MCP tools nor switching to internal Analyst chat grants card-scoped
workflow authority. Repair, reset, migration and work GC have separately authorized
operator routes and prerequisites; start with the [runbook choices](./index.md#choose-the-safe-next-task),
not an Analyst tool or an assumed chat substitute.

Read the printed exact endpoint: `http://<authority>/mcp/analyst/<projectIdentityDigest>`.
Omitting `--analyst-mcp-host` selects loopback
(`http://127.0.0.1:8082/...`), reachable only from the same network namespace. The MCP
listener is independent of the operator `--host`: an operator wildcard bind does not
expose MCP, and an MCP address does not expose the operator API.

To accept clients at a specific address, pass that address to `--analyst-mcp-host`.
This synthetic example uses a documentation address, `192.0.2.7`; it is not a deployed
container. Verify the real address and isolation first; use this instead of the
loopback example, with the same prerequisites:

```bash
[[ -v SAIVAGE_API_TOKEN && ${#SAIVAGE_API_TOKEN} -gt 0 &&
   -v SAIVAGE_ANALYST_MCP_TOKEN && ${#SAIVAGE_ANALYST_MCP_TOKEN} -gt 0 ]] &&
export SAIVAGE_API_TOKEN SAIVAGE_ANALYST_MCP_TOKEN &&
saivage start --project-root /work/project --config /work/project/.saivage/saivage.yaml \
  --host 127.0.0.1 --port 8080 \
  --analyst-mode external --analyst-mcp-host 192.0.2.7 --analyst-mcp-port 8082 \
  --analyst-mcp-principal local-operator --analyst-mcp-tools get_status,get_card
# Startup prints: Analyst MCP: http://192.0.2.7:8082/mcp/analyst/<projectIdentityDigest>
```

In the flag, IPv6 is unbracketed (for example `--analyst-mcp-host 2001:db8::7`); the
printed URL brackets it: `http://[2001:db8::7]:8082/mcp/analyst/<projectIdentityDigest>`.

Accepted host values are one IPv4 dotted-decimal address or one native unscoped IPv6
literal. Rejected values fail startup before the endpoint is published, with no fallback
to loopback or another address: wildcards `0.0.0.0`, `::` and their expanded spellings
(a listen scope, not a client destination), IPv4-mapped IPv6, DNS names including
`localhost`, URLs, brackets in the flag, ports, zone identifiers, and padded or empty
values. The operator `--host` never feeds this value, and a `SAIVAGE_HOST` or YAML host
is not inherited.

If the configured address later becomes unavailable (for example after a container
address changes), listen fails and startup fails; Saivage does not bind elsewhere or
advertise another address. Recovery is a separately authorized restart with a corrected
flag or with the flag omitted for loopback. This page authorizes no restart, network change
or client configuration.

A successful bind proves only that Saivage listens on the configured address. It does not
prove routing, firewall or client reachability, and no live connection is claimed here.
Use the printed URL exactly, including its Host value: for port 80 the printed URL omits
`:80`, and a request that sends `:80` is rejected. Provision `SAIVAGE_ANALYST_MCP_TOKEN`
privately to the client holder; never place it in a URL, source file or output. The
endpoint is plain HTTP, so bearer authentication does not encrypt traffic. Expose it only
on a network the operator has chosen and isolated; this is not an Internet or TLS deployment.
Authentication is checked before Host or Origin. Any Origin header, including `null` or a
same-address origin, is rejected.

### Initialize, inspect context and discover tools

Use a non-browser MCP Streamable HTTP client supporting protocol **2025-11-25**.
The following SDK module is a connection/read-only example for an environment with
the project's installed `@modelcontextprotocol/sdk`. Supply the exact printed URL
as `ANALYST_MCP_URL` and the independently provisioned secret as
`SAIVAGE_ANALYST_MCP_TOKEN`; never embed the secret in a URL, source file or output:

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const client = new Client({ name: 'local-operator', version: '1' });
const transport = new StreamableHTTPClientTransport(
  new URL(process.env.ANALYST_MCP_URL),
  { requestInit: { headers: {
    Authorization: `Bearer ${process.env.SAIVAGE_ANALYST_MCP_TOKEN}`,
  } } },
);
try {
  await client.connect(transport); // initialize, then notifications/initialized
  const context = await client.readResource({ uri: 'saivage://analyst/context' });
  const tools = await client.listTools();
  // Inspect locally: initialization binding, context and exact schemas.
  // Do not log credentials or assume listed mutation tools are authorized now.
  void context;
  void tools;
} finally {
  await client.close(); // disconnect is not cancellation of admitted operations
}
```

Inspect initialize's `instructions` and `_meta.saivage` for project digest, safe
name, Analyst policy and configured principal; compare with the intended project.
Read context for mode/current runtime/card types, then discover exact tool schemas
and use selected tools for actual current state/history. No internal Analyst
conversation has been loaded into the external client; its instruction/context
retention belongs to that client. Fresh observations never carry write authority.

For a raw protocol implementation, the SDK-compatible exchange is:

1. POST one JSON-RPC `initialize` with
   `params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'local-operator',version:'1'}}`.
   Include Authorization, `Content-Type: application/json` and
   **`Accept: application/json, text/event-stream`**. Optional initialize
   `MCP-Protocol-Version` must match.
2. POST `notifications/initialized` without request ID, then `resources/list`,
   `resources/read` with `{uri:'saivage://analyst/context'}`, and `tools/list` as
   ordinary single JSON-RPC requests with IDs. Every post-initialize message requires
   `MCP-Protocol-Version: 2025-11-25` and the same auth/Content-Type/both Accept types.
3. Submit `tools/call` only after discovery, with its exact `name` and `arguments`.
   Interpret `isError` and structured result; no delivery/retry guarantee follows.

Responses are stateless JSON, yet **both Accept media types are mandatory**.
No Origin header, query string (including credentials), `Mcp-Session-Id`, batch,
task invocation or GET stream is supported. POST only; body limit is 1 MiB.
Unauthorized requests return 401; wrong Host/Origin 403; wrong project path 404;
invalid envelope/protocol/session/query 400; unacceptable Accept 406; other methods 405 after auth.
Do not weaken validation to accommodate an incompatible client. Owners:
`src/config/analyst-mode.ts`, `src/server/analyst-mcp-server.ts`; the real SDK fixture
is `tests/server/external-analyst-mcp.test.ts`.

### Calls, disconnect and lifecycle

External-only disables internal submission **before ingress/provider/actor work**,
but keeps required internal history inspectable and strict startup unchanged.
Both allows concurrent internal chat and multiple direct external calls; it is
neither shared chat nor exclusive lease. Principal attributes the credential holder,
not a verified person/model. Ordinary Analyst lifecycle/record/writer gates still apply.

Disconnect loses response delivery, not admitted work. Background commands remain
application-owned/manageable across calls and reconnections. Project Stop leaves
the listener alive; App close closes admission, joins work and contains direct
processes. Never automatically replay a dropped call. Fresh authorized reads can
establish current state, not all prior effects. Navigation results are client
intents; `restart_server` only requests separate operator-authenticated confirmation,
never an MCP-only restart. Native images return call-local PNG bytes; no invented
internal transcript snapshot or model exchange is published for an external caller.

Authenticated operator `GET /api/external-tool-calls` provides **body-free settled
receipts**, not arguments/results, start rows, complete audit or delivery receipts.
External accepted-record attribution lives in its strict author/provenance, not a
receipt body. See [evidence](./evidence.md#control-events-notifications-and-external-receipts).

## Saivage tools to configured MCP servers

**Check native Git before setup, credentials or retry.** Enabled outbound peers
require native Git OFF. Check both sources privately, not just `show_config`.

1. **Compilation:** native Git ON rejects enabled YAML `mcpServers` entries.
   `disabled` defaults to false and `autostart` to true. `autostart: false`
   still means enabled unless disabled.
2. **Startup reconciliation:** the server fixes the compiled Git policy,
   settles global sessions and starts the runtime before reconciling outbound
   peers. This includes retained `.saivage/config/mcp-servers.json` definitions:
   enabled but never autostarted. With native Git ON any enabled peer can block
   reconciliation before peer launch, the external Analyst listener and readiness.
   Earlier startup effects can remain.

Disabling one YAML entry cannot clear other definitions, name collisions or
grant restrictions. Stop on conflict and resolve [selected inputs](./state-adoption.md#scoped-mcp-input-adoption)
under separate authority. No hot bypass, live file edits or reset fix. This
restriction does not itself prohibit inbound Analyst.

### Define a connection and grant tools

For an enabled connection first establish [native Git OFF and both definition sources](#saivage-tools-to-configured-mcp-servers).

YAML `mcpServers` owns operator definitions: required per-entry `format_version:1`
and `policy:{controllerCardId,exposure:'card'|'subtree'}`, stdio
`{transport,command,args?,env?}` or Streamable HTTP `{transport,url}`, plus
`autostart`/`disabled`. Agent-created definitions are format 2 strict
`{connection,policy}` records persisted separately in
`.saivage/config/mcp-servers.json`; registration neither edits YAML nor launches.
Dynamic definitions survive normal reset/restart but **never autostart**. Preserve
them in complete backups; `show_config` is YAML-only and Files refuses raw definitions.
Name collision between sources fails; there is no merge or auth-profile lookup.

Current dynamic source shape (tool registration is the ordinary producer, not a
request to hand-edit a running installation):

```json
{"format_version":2,"type":"mcp-server-definitions","servers":{"local":{"connection":{"transport":"stdio","command":"node","args":["peer.js"]},"policy":{"controllerCardId":"project","exposure":"subtree"}}}}
```

Each named role must explicitly grant the required operations independently.
In the classic shared OFF defaults Analyst and Executor have lifecycle control,
discovery and invocation; Reviewer requires selection and Oversight has none.
`classic-git` explicitly removes `mcp_tools`, `mcp_tool_call` and
`mcp_server_control` from Analyst. Executor grants cannot override the native
Git policy. Check each custom participant.
Register/replace/unregister/list and catalog-refresh grants are separate, not
implied by connection registration or another MCP tool. See
[configuration](../guides/configuration.md) for YAML selection.

For example, a custom consumer can select only tools/call; a custom manager can
select observation/control/scope without gaining invocation. These explicit
selections do not broaden shipped defaults:

```yaml
capabilities:
  format_version: 3
  grants:
    - tools: [mcp_servers, mcp_server_control, mcp_server_set_scope]
```

Operation grants are targetless and independent; agent capabilities require format 3.
Dynamic MCP connection definitions still use format 2.
Scope membership never grants an operation. Consumers need tools/call grants and
live-anchor exposure. Managers need control/refresh/replace/unregister/set-scope
grants and controller/ancestor authority. Ancestors see only safe manageable
metadata, not remote catalogs/counts/statistics until exposed. Globals have project
reach for each selected operation but must explicitly choose a live registration
anchor; there is no Analyst exemption. External Analyst retains its selected subset.

Card registration defaults to self/subtree; explicit destinations are self or linked
live descendants. A child cannot appoint parent/sibling/project. After a child
returns terminal and releases its parent, the parent can adopt the same service:

```text
mcp_server_set_scope({serverName:"local",policy:{controllerCardId:"<parent card>",exposure:"subtree"}})
mcp_tools({serverName:"local"})
```

This one action changes policy only, preserving binding/catalog/process/session and
statistics. Replace changes only connection, preserving policy. Narrowing to a child
removes ancestor invocation but preserves its management. Queued work rechecks policy
at dispatch; revoked calls send no bytes or collateral stop. Dispatched calls retain
their actual results/effects, never retroactive invalidation or replay.

Services live until explicit cleanup or application close, not card termination,
deletion, project Pause or Stop. Deleted/unlinked anchors block invocation, including
globals. A reached live ancestor or global/operator can stop/unregister/reanchor;
reanchor to a permissible live destination before start. Definition-less retained
owners allow only observation/stop; failed containment blocks name reuse.
Reset preserves configuration and does not repair incompatible formats/anchors.
Old/mixed inputs need deliberate matching release/input adoption, with separately
authorized external offline migration where required; no default policy/converter.

### Start, discover and call

Require [native Git OFF](#saivage-tools-to-configured-mcp-servers), a permitted
live anchor and separate grants for each operation. This example is a **card
caller** registering an authorized local peer (self/subtree); a global caller
must specify an explicit live anchor. Stop at any rejection. Wait for successful
discovery and substitute observed IDs and an actually listed schema before calling:

```text
mcp_server_register({serverName:"local",connection:{transport:"stdio",command:"node",args:["peer.js"]}})
mcp_server_control({serverName:"local",action:"start"})
mcp_tools({serverName:"local"})
mcp_tool_call({serverName:"local",bindingId:"<observed binding UUID>",catalogId:"<observed catalog UUID>",toolName:"ping",args:{}})
```

For HTTP use `connection:{transport:'streamable-http',url:'https://example.com/mcp'}`.
Start has one 180-second total budget covering fetch/install/initialize, initialized
notification and **every** tools/list page; HTTP requires no preliminary HEAD.
Running means discovery complete. Identical ready Start is idempotent. An unknown
definition returns 404; a disabled, busy or changed live entry returns 409.
Start and containment failures are errors.
Agent discovery rejection is an executed failed result only after successful local
containment/join; correct it then choose a **new** explicit start. Unclassified/
containment failures remain errors; REST discovery failure is 500, not an agent result.
Autostart rejection blocks startup reconciliation/readiness.

Discover current `bindingId`, `catalogId`, tool name and exact argument schema.
Calls recheck catalog/schema at dispatch, including queued stdio calls. Stale
identities fail **before dispatch**; discover and author a new call, never replay.
Schemas without `$schema` mean 2020-12. Explicit 2020-12/draft-07 select their engines;
dialect-less draft-07 tuple schemas must declare
`http://json-schema.org/draft-07/schema` (optional `#`). No dialect guessing, rewriting,
coercion/default insertion, remote-reference loading or fallback.

### Stop, replace, restart or refresh

**Restart can launch a peer for the first time.** Never use it as a probe.
Check [eligibility](#saivage-tools-to-configured-mcp-servers), authority and the
[retained connection lifecycle](../spec/system-specification.md#discovery-and-retained-connection-lifecycle).
The distinction is whether the manager retains a runtime owner, not whether the
peer ran before. Both cases can show `stopped`/`not_started`.

- Registration alone creates no owner. With an otherwise admitted ownerless
  definition, Restart returns owner 404. Use separately authorized Start.
- Reconciliation installs the owner before deciding whether to launch.
  Even for a never-launched enabled peer, Restart joins Stop, rechecks admission,
  cancellation and owner identity, then delegates to fresh Start. This can
  install, spawn or connect. Expect new binding and catalog IDs on success;
  failure can leave the peer stopped. Never replay calls.

| Operation | Required state and effect |
|---|---|
| Stop | Retained owner; closes admission/readiness/catalog and joins starts/calls/containment. Project Stop does not do this. |
| Replace definition | Existing exclusively dynamic definition, complete connection not patch. Unstarted or successfully contained owner only; omitting args/env removes them. Publishes stopped, launches nothing. |
| Unregister | Exclusively dynamic definition. Removal publishes **before** containment; failure may leave absent definition and closed blocker. No rollback. |
| Restart | Retained owner, including successfully stopped. Stop and fresh Start are not atomic. |
| Catalog refresh | Ready unchanged definition/exact binding. Paginated tools/list only; same connection, always fresh catalog UUID even identical schemas. No restart/install/config reload. |

Lifecycle operator alternatives are authenticated
`POST /api/mcp/servers/:name/start`, `/stop`, `/restart` with strict `{}` body.
Success is `{serverName,status,toolCount}`; there is no browser lifecycle button.
System UI refresh only fetches observations, not a remote catalog refresh.

Authenticated `POST /api/mcp/servers/:name/scope` takes
`{"policy":{"controllerCardId":"project","exposure":"subtree"}}` and returns
`{serverName,policy,updated:true}`. Only dynamic definitions can change here; YAML
policy uses the ordinary configuration/restart procedure. Root/subtree displays as
“Project-wide”, not a third stored exposure. No registration/topology UI exists.

Observe status/readiness separately from containment. Closure is stopping/nonready/
pending until settlement; contained permits stopped, failure is error/failed with
name blocked. Failure reasons are safe categories, never stderr/env/URL payloads.
Readiness is last established protocol readiness, not guest health. HTTP stop owns
local requests/connection only. Stdio requires a foreground server: same-group
workers are covered, escaped/new-session workers require external supervision.
Leader exit, EOF or absent process ID never proves group absence. Stderr is drained
and discarded; protocol stdout must remain protocol-only. Cleanup failure remains
failure, not a successful stopped result. The following illustrates separately
authorized operations, not a batch. Check containment before replacement and
discovery before calls. Restart may lose shared context; HTTP reconnects locally,
not by restarting a remote service. Stop at any failure.

```text
mcp_server_control({serverName:"local",action:"stop"})
mcp_server_replace({serverName:"local",connection:{transport:"stdio",command:"node",args:["peer-b.js"]}})
mcp_server_control({serverName:"local",action:"start"})
mcp_tools({serverName:"local"})
mcp_catalog_refresh({serverName:"local",bindingId:"<observed binding UUID>"})
mcp_tools({serverName:"local"})
mcp_tool_call({serverName:"local",bindingId:"<same binding UUID>",catalogId:"<new catalog UUID>",toolName:"ping",args:{}})
mcp_server_control({serverName:"local",action:"restart"})
mcp_tools({serverName:"local"})
mcp_server_control({serverName:"local",action:"stop"})
mcp_server_unregister({serverName:"local"})
```

Restart is non-atomic, not idempotent replay: each completed request reconnects.
If owner changes during join it conflicts, not adopts the successor. Cancellation
before entry does nothing; during stop it still joins, then rejects before start.
Closed application cannot resurrect a server. Failed/disabled/missing/conflicting
definition or start may leave stopped/failed ownership; errors never imply stop
was undone. Failed containment retains the blocker and forbids replacement. Stdio
contains only its exact local scope; HTTP closes local requests/session and
reconnects, **not the remote service**. Context may be lost, not preserved/reset by
guarantee. Old queued/prepared calls cannot target the successor; completed native
responses keep their original facts. No retries, compensation or remote replay.

Refresh has one 30-second budget **including queue wait/pagination**, rejects busy,
and publishes only a complete catalog. Failure can leave the old complete catalog
as the last observation, not proof remote tools exist. Stop fences late publication.
Queued cancellation does not interrupt a prior stdio call; active stdio timeout/
cancel or uncorrelated failure closes/contains/joins; HTTP cancel is request-local.
Errors disclose known local status, never deny remote effects. Ephemeral identity
changes need no reset; recorded old arguments remain historical, not replay inputs.

### Deadlines, roots and process ownership

Invocation defaults to 900000 ms (15 minutes) from dispatch through consumption,
excluding stdio queue wait and whole agent turn. There is no public per-call timeout
override; internal test options are not operator settings. Timers are event-loop
scheduled and containment can take longer, not a hard wall-time guarantee.

Active stdio timeout/cancel closes that connection and joins retained containment/
inner work: all sessions on that server, including idle/shared browser state, may
be lost. Independent servers are not stopped. Queued cancellation does not dispatch
or stop the active call. TIMEOUT follows successful containment; failure retains
closed nonready ownership, not an ordinary tool result. HTTP abort affects only
that request, not proof remote work ended. No automatic retry/undo/recovered session.
App close joins retained work; project Stop leaves MCP services alive.

Stdio cwd and negotiated `roots/list` identify the managed project, not Saivage
source. Roots answers remain available across discovery pages/calls and while idle.
HTTP initialization advertises no roots. Stdio processId is a safe observation
association, not wait/kill authority: MCP owns launch/retirement, stdout/stderr are
`not_captured`. HTTP processId is null. Arbitrary process attachment is unsupported.

### Native results and image limits

Complete native envelope validation preserves ordered text and static PNG/JPEG/WebP
images, plus safe structured/envelope metadata; image-like nested JSON is not native
image authority. Native `isError` remains failure with effects uncertain and produces
no images. Default longest side 1600; local `max_dimension` is 1..16384 or `original`,
not forwarded upstream. Wire limit 48 MiB; source images 32 MiB individually/aggregate,
40 million pixels; selected PNG 16 MiB each; complete projected nonimage text/JSON 1 MiB
including metadata/escaping. Oversize fails without truncation after possible effects.
Normalize completely, then fence caller cancellation before LLM image publication;
external callers receive transient call-local bytes. Pixels cannot be regex-redacted.
[Image evidence](./evidence.md#current-file-versus-recorded-image) is not perception.

## Pinned browser recipe

Before installation check [both outbound gates](#saivage-tools-to-configured-mcp-servers).
This browser is **enabled** despite `autostart: false`; it needs native Git OFF,
explicit grants, a live controller and separate launch authority. Isolate the shared
context and use only nonsecret pages, never credentials or authenticated operator pages.

This retained example pins `@playwright/mcp@0.0.83`; the repository's screenshot
schema fixture records playwright-core `1.64.0-alpha-1790635538000`.
The historical integration recorded Chromium 1247/155.0.8059.12, not a current stable
engine promise. Verify the exact package/runtime in a separately authorized setup.
Create dedicated project `tmp/browser-output` and provision OS browser libraries first:

```yaml
# mcpServers excerpt, not a complete Saivage configuration.
mcpServers:
  browser:
    format_version: 1
    policy: {controllerCardId: project, exposure: subtree}
    transport: stdio
    command: npx
    args:
      - --yes
      - --package=@playwright/mcp@0.0.83
      - -c
      - 'playwright-mcp install-browser chromium >&2 && exec playwright-mcp --browser chromium --headless --isolated --image-responses allow --no-webmcp --output-dir tmp/browser-output'
    autostart: false
    disabled: false
```

Fetching/installing belongs to that configured command and the same 180-second
startup budget; no mandatory official dependency, install receipt, phase retry,
fallback browser or privileged automatic install-deps. Keep stdout JSON-RPC only;
installer diagnostics go to stderr. Disposable tests need isolated HOME/npm cache/
PLAYWRIGHT_BROWSERS_PATH and a short owned TMPDIR under workspace tmp (Unix socket
path lengths matter). No live browser is launched by this documentation.

Discover schemas, navigate/snapshot/select the intended page/tab, then use discovered
`browser_take_screenshot` with `scale:'css'` and **omit filename** for native image
output. Explicit filename yields text only, not automatic image/file authority.
The recorded pinned `browser_click` uses `target` for snapshot references, not an
assumed `ref`; current discovery remains authority. Use an admitted image-capable
Responses/Codex route with sufficient serialized-pixel capacity; Chat cannot consume
image-bearing continuations. Local normalization is not provider preprocessing.

One server is one shared isolated context across agents, not per card/role.
Stop/restart/active stdio timeout/cancel may discard tabs/cookies; prior effects
remain possible. Upstream workspace restrictions remain: no unrestricted-file-access,
persistent login/storage-state, CDP, extension attachment or experimental WebMCP.
Use only nonsecret pages, never credentials/provider configs/authenticated operator
pages. Deployment owns confidentiality and browser isolation. Inspect recorded
occurrences in Conversations, current files separately; missing snapshot never
falls back to the original source.

Source owners: `src/mcp/mcp-manager.ts`, `server-runtime.ts`, `stdio-transport.ts`,
`streamable-http-transport.ts`, `src/tools/mcp-native-result.ts`. Installed custom
guidance/tool contracts need deliberate matching input adoption; this recipe grants
no deployment/reset/migration/Run authority.
