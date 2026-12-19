# Isolated native quality qualification

For product tests, follow [native setup and build](../../../docs/validation.md#isolated-native-quality-prerequisites)
to provision the tools and export the paths in the consuming shell. The manual
trace harnesses here qualify the tools themselves. Only the implementation
manager runs them, after the license gate passes. This restriction does not
apply to contributor or CI provisioning for product tests. Neither path automatically
installs tools at runtime or grants them by default. See the
[evidence status](../../../docs/reference/quality-tool-qualification.md#evidence-status)
for the measured cases, failed attempts, reruns and limits.

Before provisioning, review the [pins](../../../docs/reference/quality-tool-qualification.md#pins-and-isolated-provisioning)
and [license obligations](../../../docs/reference/quality-tool-qualification.md#bounded-license-qualification).
Use Node 24.22.0/npm 11.19.1, Python 3 with venv/ensurepip, Linux x86_64/glibc>=2.17
and curl. Use [finite deadlines and fresh traces](../../../docs/reference/quality-tool-qualification.md#repeat-native-qualification)
for the commands below (GNU timeout on the project host). Stop on failure.

From the checkout root, substitute an **absolute target outside this repository**
that does not yet exist under an existing parent:

```bash
quality_root='/absolute/scratch/quality-native' &&
  bash tests/tools/quality-native/provision.sh "$quality_root" &&
  cd "$quality_root"
```

Provision afresh after a pin or lock change. The isolated npm lock selects
ESLint 10.17.0, typescript-eslint 8.76.0 and TypeScript 6.0.3, including
`cross-spawn` 7.1.2 under ESLint. A root `npm ci` does not update this tree.
Provisioning downloads the locked packages and the hash-pinned Ruff 0.17.8
wheel; it does not execute analyzers. It never installs into the source checkout.
Fixture `.fixture` suffixes keep deliberately invalid TS out of repository tsc.

**Implementation manager only, after license approval:** run the manual
harnesses from that fresh scratch tree:

```bash
NODE_DISABLE_COMPILE_CACHE=1 node qualify-eslint.mjs
python3 qualify-ruff.py
NODE_DISABLE_COMPILE_CACHE=1 node qualify-extra.mjs
```

Qualification writes only scratch results. Keep first-run/failure traces; later
runs are not permission to erase evidence. To repeat, provision a fresh directory.
Use syscall tracing for observed network/filesystem behavior, not a sandbox claim.

Provisioning retains complete upstream package contents, including LICENSE,
NOTICE, README grants and source headers; do not strip these after installation.
The component reference summarizes applicable terms but does not replace notices.

The standalone traces remain manual. The same isolated tools already support
product tests in `backend-jest-build` (Jest and compiled quality programs) and
`browser-smoke` (preview quality evidence). No skipped or unavailable native
check counts as a pass.
