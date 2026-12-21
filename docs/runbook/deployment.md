# Deploy and start Saivage

Your goal is a browser connected to the right project, with the server
ready and project execution **stopped**. For a first disposable project,
start with the [specification and development guidelines](../guides/getting-started.md). For an existing
installation skip init. Check [compatibility](./state-adoption.md#choose-the-operation)
before changing releases or inputs.

Taking a service down instead? [Close the application](./runtime-control.md#project-stop-and-application-close)
before [excluding writers](#offline-exclusion-and-complete-backups).
An [uncertain publication](./diagnosis.md#publication-uncertainty) overrides
even shutdown: stop immediately without any follow-up.

## Identify the deployment boundary

Find the foreground terminal or the exact service unit that will own this
project. Check its command, Node executable and user inside the intended
container. Trace writable mounts back to the host. Which directory contains
the release? Which is the project it can modify? Which YAML will it load?
Don't rely on an old address or let two releases run against one project.

Saivage expects externally isolated deployment, normally an LXC guest. It neither
creates nor verifies that isolation. In-container agents are trusted and may run as
root; tool constraints do not contain a rogue root-capable agent. Preserve external
authentication and outbound confidentiality regardless of that trust. Do not expose
an auth-disabled listener on general networking. A local browser trial needs
deployment-owned network confinement, not merely a reassuring hostname.

## Build and install

Work in the release checkout, never the managed target. Check
[native image prerequisites](#native-image-dependencies) before installing.
Use the selected coherent source and supported Node `>=24 <25`, npm `>=10 <12`;
prefer the latest supported Node 24 LTS patch. Install backend and web dependencies
with their lockfiles, then build the full release:

```bash
npm ci &&
npm --prefix web ci &&
npm run build
```

Stop on failure. Keep the [validated release](../validation.md) together:
compiled ESM, runtime dependencies, packaged prompts, web assets and built docs.
The build doesn't give you a global command. Throughout this chapter,
`saivage` means the installed executable you've traced to that release.
Otherwise substitute `node /absolute/matching-release/bin/saivage.js` with
the real release path. Its wrapper loads `dist/src/cli.js` relative to itself,
so you can invoke it from the project directory.

If existing card work used `shell`, settle [pathname continuity](./state-adoption.md#card-workspace-pathname-adoption)
before startup. Fresh layouts use `public` and `repos`; the release looks
for `public` directly. Matching format numbers won't redirect an old path.

### Native image dependencies

Sharp is a backend runtime dependency, including its native optional packages.
Do not install with `--omit=optional`. Sharp requires Node-API v9/Node >=20.9;
Linux x64 prebuilds require glibc >=2.28 or musl >=1.2.5 and SSE4.2. npm
multi-platform lockfiles have native optional-package caveats: validate a clean
install/import and PNG/JPEG conversion on the intended platform. There is no
ImageMagick, Python, browser or alternate-platform decode fallback.

## Initialize only a fresh target

From the exact target root, check that `.saivage/cards`, `.saivage/agents`,
`.saivage/logs` and `.saivage/work` are all absent before authorizing first
publication. If only some exist, stay stopped. Neither selective deletion
nor `--create-runtime` can merge a partial layout. [Choose the applicable
state procedure](./state-adoption.md#choose-the-operation).

Choose the [fresh profile](../guides/configuration.md#choose-a-fresh-profile)
before writing. For `classic-git`, follow
[native Git commissioning](../guides/configuration.md#commission-native-git)
instead of ordinary init. Existing YAML preserves configuration, prompts
and template marker; init isn't an upgrade. Failure can leave inputs, an
identity and some generated state behind. Stop rather than repeating it.

For the default with native Git off, run `saivage init`. Expect exit 0,
`Project layout initialized at` the intended root and `Configuration
materialized from template lean`. Check `.saivage/config/template.json` for
`template: lean` and the matching `saivage_version`. An existing-layout or preserved
configuration message means this wasn't the fresh setup you expected.

Explicit `saivage init --profile lean` selects the same bundle. For staged
work use `saivage init --profile classic-typed` instead and expect that name
in the output and marker. Omit native Git options for both. In Lean check the effective
graph and selected prompts together: Manager, not Planner, controls children.
Five routes serve seven identities; sharing a route does not merge sessions.

Before first start, tailor the selected target's
[project guidance hooks](../architecture/prompts.md#project-specific-guidance-hooks)
to the reviewed development rules within your authority. Check the actual
role bindings and preserve customizations. The [worked example](../guides/getting-started.md#target-guidance)
assumes a fresh default. Now [configure providers, routes and the summarizer](../guides/configuration.md).

## Start inputs

First decide where the browser will run. For guest loopback, use a browser
in the guest or an [authorized private forward](#browser-access-across-namespaces).
Check network confinement before the listener can start, including after
reboot. Verify the trusted browser profile and exact origin (scheme, host
and port). A port change gives you a different origin.

Choose [operator authentication](#authentication-and-public-docs). An unset
`SAIVAGE_API_TOKEN` disables it; only do that deliberately in a confined
environment with trusted users and origins. Blank or padded values fail.
For bearer mode provision a nonempty value privately for the service and
plan [separate browser setup](#browser-credential-setup) once the trusted
assets are available. Keep provider credentials private and separate.

Provider OAuth refresh can replace the project's `.saivage/auth-profiles.json`.
A private mode on the original file is not enough: Saivage creates a fresh file
in the same directory and renames it over the original without inheriting its
mode. Protect newly created credential files through the service account's
ordinary file-creation defaults, including its umask, and by restricting access
to the containing directory and its mounts, including access from the host to
bind mounts.

Before an authorized start, verify the release, matching state, listener isolation
and [both outbound MCP checks](./mcp.md#saivage-tools-to-configured-mcp-servers).
Native Git ON rejects enabled YAML peers during compilation; retained dynamic
peers can independently block reconciliation after runtime startup effects.
Resolve conflicts before installing peers or provisioning peer credentials.

Ready? [Launch and verify the stopped runtime](#verify-startup-without-starting-work).
If your service supplies its own flags, compare them below first.

### Select command options

The [command-selection reference](../reference/configuration.md#command-specific-input-selection)
owns precedence and the different offline/control roots. Cwd alone does not pin
Start's root or YAML against inherited selectors. Intentional alternate service
YAML does not become the input to init, repair or reset; resolve their
[offline effective-input gate](./state-adoption.md#offline-command-inputs) first.

An invalid selected value fails, not falls through to another source. CLI/env port
accepts 0..65535; 0 requests an ephemeral OS port. Read the actual announcement.
IPv6 is bracketed; wildcard binds are explicitly qualified. Connect using a reachable
host with the actual port, not a wildcard URL. Binding does not prove reachability
or dual-stack coverage; the published lock control endpoint is separate authority.

`start` additionally accepts `--failed-provider-diagnostics <UUID>` and the
[Analyst MCP startup flags](./mcp.md#configure-the-inbound-listener).
`init` accepts `--profile` and the four [native Git provisioning options](../guides/configuration.md#commission-native-git).
For fresh native Git initialization, use all four with `--profile classic-git`.
`repair` has its own exact target options.
`status`, `pause`, `resume`, `stop`, `restart_server`, `reset`, `help` accept no
options. Unknown/inapplicable options, positionals, missing values and repeated
singletons (even equal or mixed `--x=y`/`--x y`) fail before lock/write effects.
Exact command authority is `src/cli.ts`; startup selection is
`src/config/environment.ts`.

`NODE_ENV`, `LOG_LEVEL`, `SAIVAGE_API_TOKEN` are independent environment-only
inputs. Unset API token intentionally disables auth; set-but-blank or padded token
fails startup. In [expandable YAML values](../reference/configuration.md#owners-and-selected-input),
an unset `${ENV_VAR}` expands to an empty string. If configuration loading
succeeds, `Configuration warning: ` diagnostics name the missing variable
without printing environment values. Validation can still reject the resulting
configuration. Correct the actual service environment; warnings neither test
credentials nor reload config.

### Child command environment

Ordinary children inherit only PATH, HOME, USER, LANG, TERM, `LC_*`,
GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME and GIT_COMMITTER_EMAIL.
Saivage provides no Git identity defaults or startup identity probe; Git validates
at use. Provider/bearer tokens and unknown names, including GIT_CONFIG/GIT_SSH/
GIT_SSH_COMMAND, are not inherited. Stdio MCP's configured `env` takes precedence
over inherited values. For compiled `shell.run` actions, the runner sets
`PROJECT_ROOT` and `SAIVAGE_ROOT` to the project root before applying the configured
`env`. The overlay can replace inherited values but cannot supply either exact
root name. Ordinary `run_command` has no caller-supplied environment overlay.
Explicit overlays do not change the inherited allowlist or private service
credential provisioning. Do not use scripts, argv or workflow config to deliver
secrets. See `src/runtime/command-policy.ts` for the exact inherited list.

Ordinary file tools and commands use native paths/cwd rules; relative paths default
to managed project context. A deployment mount is not a filesystem sandbox.

## Browser access across namespaces

Choose the access path before starting the listener. `127.0.0.1` belongs to the
network namespace of the calling process: a host browser cannot reach guest
loopback by using host loopback or changing the URL to the guest IP. A browser
inside the guest namespace can use `http://127.0.0.1:8080/` directly.

Where guest SSH is **already available and authorized**, run this in the
**operator host shell**, substituting the verified guest/user:

```bash
timeout -k 5s 3600s ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:18080:127.0.0.1:8080 user@verified-guest
```

Keep that foreground session open and browse `http://127.0.0.1:18080/` on the host;
the destination loopback is evaluated in the SSH guest. Ctrl+C closes the forward;
the example also expires after one hour. It does not stop Saivage. A changed host
port is a different browser origin. The forward does not replace deployment-owned
isolation or trusted-origin requirements, especially for disabled authentication.
If SSH is unavailable, stop at this prerequisite or use an already authorized
confined access arrangement. Do not automatically install SSH, change firewall
rules or expose a wildcard listener.

## Authentication and public docs

`/health` and `/health/ready` are public registry-owned health contracts. Use
`GET /health/ready` to check component states in `serverAvailability.components`:
HTTP 200 and `status: 'ready'` do not mean every component is available.
Readiness reports failed status reads with fixed summaries, even if you send
an `Authorization` header.

For diagnostic detail, check `serverAvailability` in a successful
`GET /api/runtime/status` response. This is a fresh observation, not a lookup
of the earlier readiness failure. The endpoint reads runtime status again
after checking availability; if that second read fails, the endpoint can
return HTTP 500 instead of availability. In that case, try `GET /api/state`
and check `serverAvailability` if it succeeds. Both routes require operator
admission.

All operator `/api/*` resources—including redacted config, Doctor, events and processes—use
the published auth mode: bearer sends `Authorization: Bearer …`; deliberately disabled
mode sends no Authorization. Never put tokens in URLs. Authentication precedes request
validation/handler work. WebSocket is observation-only with its separate ticket flow;
submit internal Analyst turns via REST `POST /api/chat`, not old socket messages.

The SPA/static assets/docs are public, not evidence that protected API access works.
There is **no token login, token-entry, sign-out or provider-secret console in the UI**.
Use [private browser credential setup](#browser-credential-setup) for bearer mode; for failures use
[diagnosis](./diagnosis.md#unauthorized-ui-or-api), not storage reset or weakened auth.
Inbound Analyst MCP has an independent bearer
and its own listener, on loopback by default or on the explicitly configured
`--analyst-mcp-host` address; the operator credential does not grant MCP access or vice versa.

`/docs` redirects to `/docs/`; the server serves installed `docs/.vitepress/dist`.
Full `npm run build` includes docs; `npm run docs:build` rebuilds docs alone from
matching source. Missing output returns 404; a missing page is a build/path problem,
not a reason to patch generated HTML or reset project state. Source/Pages hosting
can use another docs prefix, independent of runtime `/docs/` serving.

### Browser credential setup

1. Verify the trusted matching application assets and exact browser origin
   (scheme, host and port), over appropriate transport or the authorized tunnel.
   Use the already authorized **operator REST** credential, not a provider or MCP key.
2. Privately use the browser developer-tools storage editor for that origin to set
   local-storage key `saivage_api_token` to that credential. This is manual browser
   configuration, not a Saivage login UI. Never print/read it into logs, put it in
   a URL, chat, screenshot or commit, or paste a literal secret into console history.
3. Reload to recreate HTTP observations and the WebSocket ticket connection. Local
   storage is readable by same-origin scripts, not a secure credential vault.

Current browser assets read `saivage_api_token` from that origin's local storage
each time they need a bearer. They use any nonempty value exactly as stored,
including whitespace, and send no bearer if the value is empty or the key is
absent. There is no build-time fallback. Setting the server's
`SAIVAGE_API_TOKEN` does not provision the browser.

If the browser previously relied only on a bearer embedded in an older build,
it cannot access protected REST resources or obtain a WebSocket ticket after
switching to the new assets until you provision the credential privately for
that browser profile and origin, then reload.

For deliberately disabled auth, keep access externally confined and remove any
stale local credential. The browser does not infer the server's auth mode: it
still sends a nonempty stored value. For mismatched or older assets, see
[diagnosis](./diagnosis.md#unauthorized-ui-or-api).

## Verify startup without starting work

Before launching, finish [Start inputs](#start-inputs), including confinement,
credentials and both MCP checks. Use `--create-runtime` only for authorized
initial publication with all four generated roots absent, never to fix startup.

Start acquires the lifecycle lock **before** full environment validation.
It normally holds it for the server lifetime. Ordinary startup failure can
release it during shutdown; failed process containment can leave it in place.
Don't infer ownership from exit alone. Initial writes, permitted torn-tail
truncations and corrections to interrupted sessions or running cards can
survive later failure. See the [startup sequence](../architecture/system-architecture.md#startup-select-compile-admit-bind-listen).

For a managed installation, use the authorized unit and follow its output.
For a foreground **bearer** launch in private Bash without tracing, substitute
your verified executable and paths. Keep the guard attached: if it fails,
stop rather than starting with authentication disabled.

```bash
[[ -v SAIVAGE_API_TOKEN && ${#SAIVAGE_API_TOKEN} -gt 0 ]] &&
export SAIVAGE_API_TOKEN &&
saivage start --project-root /work/project --config /work/project/.saivage/saivage.yaml --host 127.0.0.1 --port 8080
```

1. Match `Saivage server listening on` to the intended listener. Use the
   announced port, not a guessed one. Check the actual process, user and
   paths against the planned launch.
2. Read `/health` then `/health/ready`. Even at `ready`, inspect
   `serverAvailability.components`: expect `api` and `runtime` available;
   distinguish idle MCP from failure. [Investigate a failed component](#authentication-and-public-docs).
3. [Set up the browser](#browser-credential-setup) and verify protected
   runtime and configuration against the intended release and project.
   Expect **stopped**. If anything differs, [diagnose startup](./diagnosis.md#startup-does-not-reach-readiness)
   without looping starts or bypassing locks.

That's a running server, not a Run or a check of remote model credentials.
Even a trial request can cost money. Check the loaded guidance. For a new
assignment, [have the Analyst read both inputs](../guides/getting-started.md#change-only-the-assignment)
when authorized. Compare the current accepted brief with the specification
and development guidelines before separately requesting autonomous work.

For [confirmed replacement](./runtime-control.md#confirmed-server-restart), map server exit 75 to the deployment's
restart policy deliberately. Delegating `saivage restart_server` returns an acknowledgement;
the **live server** exits 75 after acknowledged cleanup. Neither proves replacement
startup/readiness. Reverify network confinement after an actual authorized restart,
including boot ordering/firewall dependency before first listener. Saivage does not
install that confinement or certify an existing unit's policy.

## Offline exclusion and complete backups

Before changing installed inputs, repairing, resetting or migrating, have
the deployment owner [close the application](./runtime-control.md#project-stop-and-application-close),
prevent automatic restart and positively establish no server/project-owning
process or relevant descendant remains. Service inactivity alone is insufficient.
Use the [five-way lock classification](./runtime-control.md#five-ownership-outcomes);
live, malformed, indeterminate or ambiguous ownership blocks. Exact abandoned-lock
handling needs separate proof/authorization; no stale PID/PGID kill recipe.

Successfully complete a **full stopped target-project backup** under
`/home/salva/g/ml/tmp/` before generated inspection/transformation for migration or
input corrections/reset. Preserve it unchanged and maintain exclusion; reconfirm
before later steps if continuous exclusion is not established. Do not inspect
generated descendants to select a partial archive. Include selected image bytes,
established empty directories and outside inputs/credentials as part of the complete
target; keep sensitive archives private. Record path and successful completion,
not secrets/transcripts. File existence alone is not backup verification.

Backup is evidence, not mutable candidate, merge workspace, correctness guarantee,
small-loss bound or permission to restore. Repair has additional exact path/report
rules; [state adoption](./state-adoption.md) owns all consent/effect/cutover steps.

## Project discovery and exclusions

Optional deployment-owned [observed collections](./observed-collections.md)
require separate functional qualification and offline preparation (binary
provenance and pinned model checks). Authorized adoption starts automatic
watchers without manual indexing; ordinary deployment does not authorize it.

Optional root `.saivage-search-ignore` prunes literal project-root-relative directory
roots from recursive project `glob`/`grep` and `project:///` discovery. Example:

```text
# Keep required fixtures searchable; exclude narrow disposable outputs only.
artifacts/generated
artifacts/prior-runs
reports/scratch
```

Review source/tests/generators/manifests/evidence before excluding. Tracked and
untracked required fixtures must remain outside; never exclude a mixed `artifacts`
parent or conceal a failed check. Absent/empty policy means normal discovery;
invalid syntax/UTF-8/BOM or nonabsence read errors fail searches until corrected.
Exact reads, explicit-file searches, Files, shell/MCP/system/external native searches
and tests/generators are unchanged. This is not secrecy, deletion or provenance.
To diagnose exclusions, read the exact `.saivage-search-ignore` path or a known
excluded file only if ordinary read access allows it. Search applies ordinary
native read admission to both the policy path and its resolved target before
reading the policy. An admitted alias can point outside the project. If search
refuses the policy source, use an ordinary readable policy at the project-root
`.saivage-search-ignore` path rather than bypassing the refusal. Reset preserves
this policy and target outputs; target cleanup requires a separate decision.
