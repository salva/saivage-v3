// Opt-in synthetic fixture; qualify.py supplies the private Linux namespace.
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { constants, createReadStream } from 'node:fs';
import { access, copyFile, lstat, mkdir, readFile, readdir, readlink, realpath, stat, statfs, symlink, writeFile } from 'node:fs/promises';
import { connect } from 'node:http2';
import { basename, dirname, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const base = '/fixture';
const project = `${base}/project`;
const bundle = `${base}/bundle`;
const data = `${base}/native`;
const release = '/release/dist/src';
const binary = '/input/xerj';
const model = '/input/model';
const nativeRelease = 'v1.0.0-rc.105';
const nativeSource = '7ba0069e4e48a1de64e81a39801f4061e472bcfb';
const ports = [19880, 19881, 19882];
const endpoint = `http://127.0.0.1:${ports[0]}`;
const consoleOrigin = `http://localhost:${ports[0]}`;
const chromiumExecutable = process.argv[2];
const tmp = `${base}/tmp`;
const env = {
  PATH: '/usr/bin', HOME: `${tmp}/home`, TMPDIR: tmp,
  XDG_CACHE_HOME: `${tmp}/cache`, XDG_CONFIG_HOME: `${tmp}/config`,
  XDG_STATE_HOME: `${tmp}/state`, LC_ALL: 'C',
};
const definitions = [
  ['docs', 'docs', 'documentation'], ['skills', '.github/skills', 'documentation'],
  ['code', 'src', 'code'], ['concepts', 'concepts', 'documentation'], ['tiny', 'tiny', 'documentation'],
];
const original = 'docs/nested/operations.txt';
const marker = 'nectarbefore';
const semanticOriginal = 'concepts/cancellation.md';
const semanticMarker = 'amberbefore';
const tinyOriginal = 'tiny/note.md';
const tinyMarker = 'cedarplain';
const modulePath = 'src/module.py';
const siblingPath = 'src/notes.md';
const lateOriginal = '.github/skills/method/SKILL.md';
const skillsRoot = '.github/skills';
const owners = new Set();
const canaries = [];
const fixtureBytes = new Map();
let stage = 'namespace prerequisites';
let PublicationOutcomeUnknownError;
let browserSettled = true;

class Blocked extends Error {}
const check = (condition, code) => { if (!condition) throw new Blocked(code); };
const report = (label, facts) => process.stdout.write(`${label}: ${JSON.stringify(facts)}\n`);
const passed = () => report('Passed', stage);
const text = (path) => readFile(path, 'utf8');
async function put(path, value) {
  const bytes = Buffer.from(value);
  await writeFile(join(project, path), bytes);
  fixtureBytes.set(path, bytes);
}
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

async function deadline(promise, ms, code) {
  const timer = new AbortController();
  try {
    return await Promise.race([promise, sleep(ms, undefined, { signal: timer.signal }).then(() => {
      throw new Blocked(code);
    })]);
  } finally {
    timer.abort();
  }
}

async function waitFor(condition, ms, code) {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    if (await condition(until)) return;
    await sleep(100);
  }
  throw new Blocked(code);
}

// Never relay child logs. Process only the bounded line prefixes needed for
// settlement or watcher progress. An incomplete line cannot prove success.
function lines(stream, observe, limit = 8192) {
  let prefix = Buffer.alloc(0);
  let clipped = false;
  stream.on('data', (chunk) => {
    for (let offset = 0; offset < chunk.length;) {
      const newline = chunk.indexOf(10, offset);
      const end = newline < 0 ? chunk.length : newline;
      const take = Math.min(end - offset, limit - prefix.length);
      if (take > 0) prefix = Buffer.concat([prefix, chunk.subarray(offset, offset + take)]);
      clipped ||= take < end - offset;
      observe(prefix.toString('utf8'), newline >= 0 && !clipped);
      if (newline >= 0) { prefix = Buffer.alloc(0); clipped = false; }
      offset = newline < 0 ? end : end + 1;
    }
  });
}

function launch(argv, cwd, environment = env, stdin = 'ignore') {
  const child = spawn(argv[0], argv.slice(1), { cwd, env: environment, stdio: [stdin, 'pipe', 'pipe'] });
  const owner = { child, spawned: false, exited: false, fault: false, passes: 0 };
  owners.add(owner);
  owner.done = new Promise((resolve) => {
    child.once('spawn', () => { owner.spawned = true; });
    child.once('error', () => { owner.fault = true; });
    child.once('exit', () => { owner.exited = true; });
    child.once('close', (code, signal) => {
      owner.exited = true;
      resolve({ code, signal });
    });
  });
  return owner;
}

async function command(argv, cwd = base) {
  const owner = launch(argv, cwd);
  owner.child.stderr.resume();
  const chunks = [];
  let length = 0;
  owner.child.stdout.on('data', (chunk) => {
    length += chunk.length;
    if (length <= 65536) chunks.push(chunk);
  });
  const { code } = await deadline(owner.done, 10000, 'prerequisite-command-timeout');
  owners.delete(owner);
  check(!owner.fault && code === 0 && length <= 65536, 'prerequisite-command-failed');
  return Buffer.concat(chunks).toString('utf8');
}

async function stop(owner, requireGracefulExit) {
  const running = owner.spawned && !owner.exited;
  if (running) owner.child.kill('SIGTERM');
  try {
    const result = await deadline(owner.done, 12000, 'child-term-timeout');
    return running && !owner.fault && (result.code === 0 || (!requireGracefulExit && result.signal === 'SIGTERM'));
  } catch {
    if (owner.spawned && !owner.exited) owner.child.kill('SIGKILL');
    await deadline(owner.done, 5000, 'child-kill-timeout');
    return false;
  }
}

async function stopGroup(group, requireGracefulExit = false) {
  const results = await Promise.allSettled(group.map((owner) => stop(owner, requireGracefulExit)));
  for (const [i, result] of results.entries()) if (result.status === 'fulfilled') owners.delete(group[i]);
  return results.every((result) => result.status === 'fulfilled' && result.value);
}

const FIXTURE_BLOCKED = 85;
const NAMESPACE_UNKNOWN = 87;
const fatal = 'Fatal: PublicationOutcomeUnknownError; Saivage is halting because durable publication outcome is unknown.';
const prepared = 'Observed collection bundle prepared; not installed or started.';
const unknownPublication = () => process.exit(86);  // Never take the ordinary failure/teardown path.

async function prepareCommand(argv) {
  const owner = launch(argv, project);
  let success = false;
  let ordinaryError = false;
  lines(owner.child.stdout, (line, complete) => { if (complete && line === prepared) success = true; });
  lines(owner.child.stderr, (prefix, complete) => {
    if (prefix.startsWith(fatal)) unknownPublication();
    if (complete && prefix.startsWith('Fatal error: ')) ordinaryError = true;
  });
  let result;
  try {
    result = await deadline(owner.done, 15000, 'prepare-timeout');
  } catch {
    // Child may have crossed the publication boundary. Do not signal or probe it.
    unknownPublication();
  }
  if (!owner.spawned && owner.fault) {
    owners.delete(owner);
    throw new Blocked('prepare-spawn-failure');
  }
  if (result.signal || owner.fault) unknownPublication();
  if (result.code === 0 && success && !ordinaryError) {
    owners.delete(owner);
    return;
  }
  if (result.code === 1 && ordinaryError && !success) {
    owners.delete(owner);
    throw new Blocked('prepare-reported-ordinary-failure');
  }
  unknownPublication();  // Bare or conflicting termination is not settlement.
}

async function onlyProcesses(...allowed) {
  const expected = new Set(['1', String(process.pid), ...allowed.map(({ child }) => String(child.pid))]);
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/u.test(name));
  check(pids.length === expected.size && pids.every((pid) => expected.has(pid)), 'namespace-process-ownership');
}

async function inetRows(table) {
  return (await text(`/proc/net/${table}`)).trim().split('\n').slice(1).map((line) => line.trim().split(/\s+/u));
}

async function listeners() {
  check((await inetRows('udp')).length === 0 && (await inetRows('udp6')).length === 0, 'unexpected-udp-socket');
  check(!(await inetRows('unix')).some((row) => row[3] === '00010000'), 'unexpected-unix-listener');
  return (await Promise.all(['tcp', 'tcp6'].map(inetRows))).flat().filter((row) => row[3] === '0A');
}

async function verifyBoundary() {
  check(process.pid === 2 && process.version === 'v24.22.0', 'namespace-node');
  check(Object.keys(process.env).length === 1 && process.env.PWD === base, 'namespace-inherited-environment');
  await onlyProcesses();
  for (const name of ['home', 'cache', 'config', 'state']) await mkdir(join(tmp, name));
  check(typeof chromiumExecutable === 'string' && /^\/browser\/[^/]+$/u.test(chromiumExecutable),
    'chromium-executable-input');
  await access(chromiumExecutable, constants.X_OK);
  const playwright = JSON.parse(await text('/release/node_modules/playwright/package.json'));
  check(playwright.version === '1.66.1', 'playwright-version');
  const ip = async (...args) => JSON.parse(await command(['/usr/bin/ip', '-j', ...args]));
  const links = await ip('address', 'show');
  check(links.length === 1 && links[0].ifname === 'lo' && links[0].flags.includes('LOOPBACK') &&
    links[0].flags.includes('UP'), 'namespace-interface');
  const addrs = links[0].addr_info.map(({ local, prefixlen }) => `${local}/${prefixlen}`).sort().join(',');
  check(['127.0.0.1/8,::1/128', '127.0.0.1/8'].includes(addrs), 'namespace-loopback-address');
  for (const family of ['-4', '-6']) {
    const routes = await ip(family, 'route', 'show', 'table', 'all');
    check(routes.every((row) => row.dev === 'lo' && ['local', 'broadcast', 'multicast'].includes(row.type)),
      'namespace-route');
  }
  const localhost = await lookup('localhost', { all: true });
  check(localhost.length > 0 && localhost.every(({ address }) => address === '127.0.0.1'), 'namespace-localhost');
  check((await listeners()).length === 0, 'namespace-listener-before-launch');
  const fs = await statfs(data, { bigint: true });
  check(fs.type === 0x01021994n && fs.bsize * fs.blocks === 1073741824n &&
    (await readdir(data)).length === 0, 'fresh-native-storage');
}

const shortNote = (value) => `${value}\nrequest tokens\ncaller signals\nworker state\nservice lifetime\ncache owner\nqueue limits\nreturn status\n`;
const shortMarkdown = (value) => `# Fixture note\n${value} is the unique marker for this ordinary note.\n`;
const longNote = (value) => `# Request cancellation and server lifetime
${value} A request has its own cancellation signal. Canceling a request closes
only its response stream and releases resources owned by that operation. The server
continues accepting other requests, and unrelated operations keep their own signals.
Stopping the whole server is a separate administrative action that closes listeners
and waits for all owned tasks. Do not implement request cancellation by terminating
the shared service or by broadcasting a shutdown signal to every active connection.
When a caller disconnects, propagate that caller's signal through waiting database
reads and outbound requests. Preserve the original cancellation reason internally,
but return a safe bounded error without leaking connection credentials. A canceled
query may have observed only part of its source set; do not describe this as an empty
complete result. Tests should keep a second request active while canceling the first,
then verify the listener can accept another independent operation. Worker cleanup
belongs to the canceled operation, whereas shared caches and long-lived watchers
belong to deployment. This separation makes useful partial observations possible
without allowing one caller to destroy other callers' execution environment.
`;
const beforeCode = '# The birchbefore marker identifies this cancellation module.\nimport math\n';
const afterCode = '# The birchafter marker identifies this cancellation module.\nimport math\n\n' +
  'def cancel_request():\n    return "birchfunction"\n';

async function plantAliases(window, controlMarker) {
  const directory = `${base}/outside/${window}`;
  const outsideFile = join(directory, `${window}-outside-file.md`);
  const outsideDirectory = join(directory, `${window}-outside-directory`);
  const outsideChild = join(outsideDirectory, `${window}-outside-child.md`);
  const aliasFile = join(project, 'docs', `${window}-file-alias.md`);
  const aliasDirectory = join(project, 'docs', `${window}-directory-alias`);
  const control = `docs/${window}-ordinary-directory`;
  const controlPath = `${control}/control.md`;
  await mkdir(outsideDirectory, { recursive: true });
  await writeFile(outsideFile, shortMarkdown(`${window}filecanary`));
  await writeFile(outsideChild, shortMarkdown(`${window}childcanary`));
  await symlink(outsideFile, aliasFile);
  await symlink(outsideDirectory, aliasDirectory);
  await mkdir(join(project, control));
  await put(controlPath, shortMarkdown(controlMarker));
  const paths = [outsideFile, outsideChild, outsideDirectory, aliasFile, aliasDirectory,
    join(aliasDirectory, basename(outsideChild))];
  canaries.push(`${window}filecanary`, `${window}childcanary`,
    ...paths.flatMap((path) => [path, basename(path)]));
  return { outsideDirectory, aliasDirectory, controlDirectory: join(project, control), controlPath };
}

async function prepare() {
  const { XERJ_MODEL_REVISION, XERJ_MODEL_FILES, OBSERVED_DEPLOYMENT, readObservedDeployment, XERJ_KEY } =
    await import('../../../dist/src/retrieval/collection-definitions.js');
  check(XERJ_MODEL_REVISION === '1110a243fdf4706b3f48f1d95db1a4f5529b4d41', 'model-revision');
  for (const [name, expected] of Object.entries(XERJ_MODEL_FILES)) {
    const hash = createHash('sha256');
    for await (const part of createReadStream(join(model, name))) hash.update(part);
    check(hash.digest('hex') === expected, 'model-file-hash');
  }
  for (const directory of ['.saivage/config', 'docs/nested', ...definitions.map((d) => d[1])]) {
    await mkdir(join(project, directory), { recursive: true });
  }
  await command(['/usr/bin/git', 'init', '--quiet'], join(project, 'docs/nested'));
  await put(original, shortNote(marker));
  await put('docs/operations.txt', shortNote('outershortcontrol'));
  await put(tinyOriginal, `${tinyMarker}\n`);
  await put(semanticOriginal, longNote(semanticMarker));
  // Distinct long Markdown rows in the same shallow scope make this dataset
  // dominant without populating the late root. The response must prove the election.
  for (const topic of ['comet', 'forest', 'glacier', 'harbor', 'meadow', 'orchard', 'ridge', 'valley']) {
    await put(`concepts/${topic}.md`, longNote(`Background example ${topic}: unrelated worker lifecycle.`));
  }
  await put(modulePath, beforeCode);
  await put(siblingPath, 'birchsiblingbefore\n');
  const initialAliases = await plantAliases('initial', 'initialcontrol');
  await put('.saivage/config/observed-collections.json', JSON.stringify({
    format_version: 1, type: 'observed-collections',
    collections: definitions.map(([name, directory, kind]) => ({
      name, directory, kind, purpose: 'Disposable source references', include: ['**'], exclude: [],
    })),
  }));
  await prepareCommand([process.execPath, `${release}/cli.js`, 'observed-collections', 'prepare',
    '--project-root', project, '--output', bundle, '--executable', binary,
    '--native-release', nativeRelease, '--native-source', nativeSource, '--model-directory', model,
    '--data-directory', data, '--user', 'fixture', '--port', String(ports[0]),
    '--rest-port', String(ports[1]), '--grpc-port', String(ports[2])]);
  await copyFile(join(bundle, basename(OBSERVED_DEPLOYMENT)), join(project, OBSERVED_DEPLOYMENT));
  const descriptor = readObservedDeployment(project);
  check(descriptor.format_version === 2 && descriptor.endpoint === endpoint &&
    descriptor.native.source === nativeSource && descriptor.native.release === nativeRelease &&
    descriptor.native.executable === binary && descriptor.model.directory === model &&
    descriptor.model.revision === XERJ_MODEL_REVISION, 'prepared-descriptor-identity');
  const commands = JSON.parse(await text(join(bundle, 'commands.json')));
  check(commands.credential === XERJ_KEY && commands.engine_key.startsWith(`${data}/`) &&
    basename(commands.engine_key) === 'admin.key', 'prepared-key-binding');
  const key = randomBytes(32).toString('hex');
  await writeFile(join(project, commands.credential), `${key}\n`);
  await mkdir(dirname(commands.engine_key), { recursive: true });
  await symlink(join(project, commands.credential), commands.engine_key);
  return { descriptor, commands, key, initialAliases };
}

async function generatedLaunch(entry, unit, commands, directory, observer) {
  const script = directory ? `watch-${entry.prefix}.sh` : 'engine.sh';
  const unitText = await text(join(bundle, unit));
  const directive = (name) => {
    const matches = [...unitText.matchAll(new RegExp(`^${name}=(.*)$`, 'gmu'))];
    check(matches.length === 1, 'emitted-unit-directive');
    return matches[0][1];
  };
  const cwd = directive('WorkingDirectory');
  const extra = Object.fromEntries(directive('Environment').split(' ').map((s) => s.split('=')));
  check(cwd === project && isDeepStrictEqual(entry.argv, ['/bin/sh', join(bundle, script)]) &&
    directive('ExecStart') === `/bin/sh "${entry.argv[1]}"`, 'emitted-launch-command');
  check(Object.keys(extra).sort().join(',') === 'HF_HUB_OFFLINE,RAYON_NUM_THREADS,XERJ_DISABLE_FEEDBACK' &&
    extra.HF_HUB_OFFLINE === '1' && extra.XERJ_DISABLE_FEEDBACK === 'true' &&
    /^\d{1,2}$/u.test(extra.RAYON_NUM_THREADS) &&
    isDeepStrictEqual(extra, commands.environment), 'emitted-launch-environment');
  const args = entry.native_argv;
  let state;
  if (directory) {
    state = args[args.indexOf('--state-dir') + 1];
    check(args[0] === binary && args[1] === 'autoindex' && args[2] === join(project, directory) &&
      args.filter((arg) => arg === '--state-dir').length === 1 && args.includes('--watch') &&
      args.includes('--no-graph') && state === join(dirname(dirname(commands.engine_key)), 'watch', entry.prefix) &&
      !args.some((arg) => ['--dry-run', '--deep-count', '--follow-symlinks'].includes(arg)), 'emitted-watch-argv');
    await mkdir(state, { recursive: true });
    check(await observer.request('add', state) === true, 'watch-interval-registration');
  } else {
    check(isDeepStrictEqual(args, [binary, '--config', join(bundle, 'engine.toml')]), 'emitted-engine-argv');
  }
  const owner = launch(entry.argv, cwd, { ...env, ...extra });
  owner.state = state;
  for (const stream of [owner.child.stdout, owner.child.stderr]) {
    if (!directory) { stream.resume(); continue; }
    lines(stream, (line, complete) => {
      if (/^watch: pass \d+ FAILED after /u.test(line)) owner.fault = true;
      if (!complete) return;
      if (/^watch: [1-9]\d* directories watched under /u.test(line)) owner.initialSync = true;
      if (/^watch: [1-9]\d* new directories watched \([1-9]\d* total\)$/u.test(line)) {
        owner.lastDirectorySyncPass = owner.passes;
      }
      const pass = /^watch: pass (\d+) finished in .*? exit=(-?\d+)(?:\s|$)/u.exec(line);
      if (!pass) return;
      if (Number(pass[1]) !== owner.passes || Number(pass[2]) !== 0) owner.fault = true;
      owner.passes += 1;
    });
  }
  return owner;
}

async function processLink(path) {
  try { return await readlink(path); }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}

function alive(owner, code) {
  check(!owner.exited && !owner.fault, code);
}

async function engineSockets(engine) {
  alive(engine, 'engine-exited');
  if (await processLink(`/proc/${engine.child.pid}/exe`) !== binary) return false;
  await onlyProcesses(...owners);
  const dir = `/proc/${engine.child.pid}/fd`;
  const owned = new Set();
  for (const fd of await readdir(dir)) {
    const socket = /^socket:\[(\d+)\]$/u.exec(await processLink(join(dir, fd)));
    if (socket) owned.add(socket[1]);
  }
  const found = new Set();
  for (const row of await listeners()) {
    const [addr, port] = row[1].split(':');
    const number = Number.parseInt(port, 16);
    check(addr === '0100007F' && ports.includes(number) && owned.has(row[9]) && !found.has(number),
      'engine-listener-ownership');
    found.add(number);
  }
  alive(engine, 'engine-exited');
  return found.size === ports.length;
}

async function engineReady(port, until) {
  const remaining = Math.floor(until - performance.now());
  check(remaining > 0, 'engine-startup-timeout');
  const response = await fetch(`http://127.0.0.1:${port}/health/ready`, {
    redirect: 'error', signal: AbortSignal.timeout(remaining),
  });
  const type = response.headers.get('content-type');
  const ready = response.status === 200 && type === 'text/plain; charset=utf-8';
  const starting = response.status === 503 && type === 'application/json' &&
    response.headers.get('retry-after') === '1' && response.headers.get('connection') === 'close';
  if (!ready && !starting) {
    await response.body?.cancel();
    throw new Blocked('engine-readiness-unexpected-response');
  }
  check(response.body, 'engine-readiness-body-missing');
  const chunks = [];
  let bytes = 0;
  for await (const part of response.body) {
    bytes += part.length;
    check(bytes <= 1024, 'engine-readiness-body-bound');
    chunks.push(part);
  }
  const body = Buffer.concat(chunks);
  if (ready) {
    check(body.equals(Buffer.from('ready')), 'engine-readiness-not-healthy');
    return true;
  }
  let reply;
  try { reply = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { throw new Blocked('engine-readiness-startup-body-invalid'); }
  check(reply?.status === 503 && reply.error?.type === 'node_starting_exception' &&
    typeof reply.error.reason === 'string', 'engine-readiness-unexpected-503');
  return false;
}

async function boundedJson(response) {
  check(response.body, 'http-body-missing');
  const chunks = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    check(size <= 8 * 1024 * 1024, 'http-body-bound');
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function http(port, path, key, body, status = 200) {
  const headers = { 'Content-Type': 'application/json' };
  if (key !== undefined) headers.Authorization = `Bearer ${key}`;
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? 'GET' : 'POST', headers, redirect: 'error',
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  if (response.status !== status || status !== 200) {
    await response.body?.cancel();
    if (response.status !== status) report('HTTP observation', {
      interface: port === ports[0] ? 'ES' : 'REST', expected: status, actual: response.status,
    });
    check(response.status === status, 'http-expected-status');
    return;
  }
  return boundedJson(response);
}

async function grpc(key, expected) {
  const session = connect(`http://127.0.0.1:${ports[2]}`);
  try {
    await deadline(new Promise((resolve, reject) => {
      session.on('error', reject);
      const headers = { ':method': 'POST', ':path': '/xerj.v1.XerjSearch/Health',
        'content-type': 'application/grpc', te: 'trailers' };
      if (key !== undefined) headers.authorization = `Bearer ${key}`;
      const stream = session.request(headers);
      let status;
      let httpStatus;
      let size = 0;
      stream.on('response', (value) => { httpStatus = value[':status']; status = value['grpc-status']; });
      stream.on('trailers', (value) => { status = value['grpc-status']; });
      stream.on('error', reject);
      stream.on('data', (bytes) => {
        size += bytes.length;
        if (size > 65536) reject(new Blocked('grpc-response-bound'));
      });
      stream.on('end', () => {
        if (httpStatus === 200 && status === expected && (expected !== '0' || size >= 5)) resolve();
        else reject(new Blocked('grpc-status-mismatch'));
      });
      stream.end(Buffer.alloc(5)); // Empty protobuf request, uncompressed gRPC frame.
    }), 10000, 'grpc-timeout');
  } finally {
    session.destroy();
  }
}

async function authenticate(key) {
  const wrong = `${key[0] === '0' ? '1' : '0'}${key.slice(1)}`;
  for (const [port, path] of [[ports[0], '/'], [ports[1], '/v1/embedding/identity']]) {
    await http(port, path, undefined, undefined, 401);
    await http(port, path, wrong, undefined, 401);
    const answer = await http(port, path, key);
    if (port === ports[1]) {
      check(answer.data?.backend === 'neural' && answer.data.dimensions === 384 &&
        answer.data.identity_sha256 === 'c40475924188af9e851f7c38e0ed12acf92106cb2f6582bbb80ee7282c790d24',
      'offline-model-identity');
    }
  }
  await grpc(undefined, '16');
  await grpc(wrong, '16');
  await grpc(key, '0');
}

async function passObserver() {
  const owner = launch(['/usr/bin/python3', '-I', '/observe.py'], base, env, 'pipe');
  owner.child.stderr.resume();
  owner.child.stdin.on('error', () => { owner.fault = true; });
  const stream = createInterface({ input: owner.child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  const response = async () => {
    const line = await deadline(stream.next(), 5000, 'watch-interval-observer-timeout');
    check(!line.done && line.value.length <= 4096 && !owner.fault, 'watch-interval-observer-failed');
    return JSON.parse(line.value);
  };
  check(await response() === 'ready', 'watch-interval-observer-start');
  return {
    owner,
    async request(op, value = null) {
      alive(owner, 'watch-interval-observer-exited');
      owner.child.stdin.write(`${JSON.stringify([op, value])}\n`);
      return response();
    },
  };
}

async function start(commands, descriptor, key) {
  await onlyProcesses();
  check((await listeners()).length === 0, 'unexpected-listener-before-engine');
  const observer = await passObserver();
  check(commands.target.endsWith('-watchers.target'), 'emitted-watch-target');
  const instance = commands.target.slice(0, -'-watchers.target'.length);
  const engine = await generatedLaunch(commands.engine, `${instance}.service`, commands);
  // Bound listener acquisition and boot-responder handoff by the same wait.
  // Neither a bound socket nor an arbitrary 503 proves normal startup.
  const pending = new Set([ports[0], ports[1]]);
  let owned = false;
  await waitFor(async (until) => {
    if (!owned) {
      owned = await engineSockets(engine);
      if (!owned) return false;
    }
    alive(engine, 'engine-exited');
    for (const port of pending) {
      if (await engineReady(port, until)) pending.delete(port);
    }
    if (pending.size) return false;
    check(await engineSockets(engine), 'ready-listener-ownership');
    return performance.now() < until;
  }, 60000, 'engine-startup-timeout');
  await authenticate(key);
  check(await engineSockets(engine), 'auth-listener-ownership');
  passed();
  stage = 'first watch passes';
  const watchers = new Map();
  for (const entry of commands.watchers) {
    check(descriptor.roots.some(({ directory, prefix }) =>
      entry.directory === directory && entry.prefix === prefix) && !watchers.has(entry.directory),
    'watch-root-selection');
    watchers.set(entry.directory, await generatedLaunch(entry, `${instance}-${entry.prefix}.service`, commands,
      entry.directory, observer));
  }
  check(watchers.size === definitions.length && definitions.every((d) => watchers.has(d[1])), 'watcher-count');
  const session = { engine, watchers, observer, accounted: new Map([...watchers.keys()].map((root) => [root, 0])) };
  await accountPasses(session, [...watchers.keys()]);
  return session;
}

async function observedPasses(session, expected, postSync) {
  alive(session.engine, 'engine-exited');
  const intervals = await session.observer.request('drain');
  check(Array.isArray(intervals) && intervals.length === session.watchers.size, 'watch-interval-framing');
  let complete = true;
  let index = 0;
  for (const [root, watcher] of session.watchers) {
    const [pairs, open] = intervals[index++];
    alive(watcher, 'watcher-failed');
    const limit = expected.get(root);
    check(Number.isSafeInteger(pairs) && typeof open === 'boolean' && pairs + Number(open) <= limit &&
      watcher.passes <= limit, 'extra-watch-pass-or-open-interval');
    complete &&= pairs === limit && !open && watcher.passes === limit && watcher.initialSync &&
      (root !== postSync || watcher.lastDirectorySyncPass === limit);
  }
  return complete;
}

async function closedBoundary(session) {
  check(await observedPasses(session, session.accounted), 'watch-phase-not-closed');
}

async function accountPasses(session, changedRoots, postSync) {
  const expected = new Map(session.accounted);
  for (const root of changedRoots) expected.set(root, expected.get(root) + 1);
  await waitFor(() => observedPasses(session, expected, postSync), 120000, 'watch-progress-timeout');
  await onlyProcesses(...owners);
  for (const owner of [session.engine, ...session.watchers.values()]) {
    check(await processLink(`/proc/${owner.child.pid}/exe`) === binary, 'native-child-executable');
  }
  session.accounted = expected;
  await closedBoundary(session);
}

async function change(session, root, mutate, newDirectory = false) {
  await closedBoundary(session);
  await mutate();
  await accountPasses(session, [root], newDirectory ? root : undefined);
}

async function stopNative(session) {
  await closedBoundary(session);
  const { engine, watchers, observer } = session;
  const watchersClean = await stopGroup([...watchers.values()]);
  await closedBoundaryForStoppedWatchers(session);
  const engineClean = await stopGroup([engine], true);
  observer.owner.child.stdin.end();
  const retired = await deadline(observer.owner.done, 5000, 'watch-interval-observer-stop-timeout');
  owners.delete(observer.owner);
  check(watchersClean && engineClean && retired.code === 0, 'native-teardown-abnormal');
  await onlyProcesses();
  check((await listeners()).length === 0, 'native-listener-after-teardown');
}

async function closedBoundaryForStoppedWatchers(session) {
  const intervals = await session.observer.request('drain');
  check(isDeepStrictEqual(intervals, [...session.accounted.values()].map((passes) => [passes, false])),
    'watch-interval-changed-during-stop');
}

const manifestDigest = (value) => typeof value === 'string' && /^axm1-[a-f0-9]{32}$/u.test(value);
const emptyPlan = { datasets: [], files: {}, junk_files: [], duplicate_files: [], alias_paths_indexed: false };

async function journal(session, root) {
  const path = join(session.watchers.get(root).state, 'journal.ndjson');
  let meta;
  try { meta = await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  check(meta.isFile() && meta.size > 0 && meta.size <= 4 * 1024 * 1024, 'native-journal-kind-or-bound');
  const bytes = await readFile(path);
  check(bytes.length === meta.size && bytes.at(-1) === 10, 'native-journal-framing');
  return bytes;
}

function journalGroup(manifest, directory, path) {
  const rel = relative(join(project, directory), join(project, path));
  const matches = manifest.groups.filter(({ canonical, aliases }) =>
    [canonical, ...(aliases ?? [])].some((entry) => entry.rel === rel));
  check(matches.length <= 1, 'native-journal-group-ambiguous');
  return matches[0];
}

async function selectedFixtureBytes(session, directory, manifest, path) {
  const group = journalGroup(manifest, directory, path);
  const bytes = fixtureBytes.get(path);
  const local = relative(join(project, directory), join(project, path));
  check(bytes && group?.canonical.rel === local &&
    group.canonical.path_id === `unix:${Buffer.from(local).toString('hex')}` &&
    group.canonical.is_symlink === false && (group.aliases ?? []).length === 0 &&
    group.content_size === bytes.length && group.dataset_slugs.length > 0 &&
    (await readFile(join(project, path))).equals(bytes), 'native-journal-fixture-path-or-bytes');
  const digest = await session.observer.request('digest', bytes.toString('hex'));
  check(group.content_digest === digest && group.content_id === digest, 'native-journal-fixture-digest');
  return group;
}

async function attributePass(session, descriptor, selections, root, paths) {
  const prior = selections.get(root);
  const bytes = await journal(session, root);
  if (!paths.length && !prior?.bytes) {
    check(bytes === null, 'empty-root-journal-not-enoent');
    selections.set(root, { bytes: null });
    await closedBoundary(session);
    report('Native empty root', { paired: true, journalENOENT: true });
    return;
  }
  check(bytes && (!prior?.bytes || bytes.subarray(0, prior.bytes.length).equals(prior.bytes)),
    'native-journal-retained-prefix');
  const rows = bytes.subarray(prior?.bytes?.length ?? 0).toString('utf8').slice(0, -1)
    .split('\n').map((line) => JSON.parse(line));
  const rootPrefix = descriptor.roots.find((entry) => entry.directory === root).prefix;
  const header = prior?.bytes ? prior.header : rows[0];
  check(header.kind === 'run' && header.v === 1 && header.root === join(project, root) &&
    header.prefix === rootPrefix && header.url === endpoint && typeof header.run_id === 'string' &&
    header.run_id.length > 0 && (prior?.bytes ? rows[0].kind === 'resume' : true),
    'native-journal-owner');
  check(rows.every(({ kind }, i) => (!i && (kind === 'run' || kind === 'resume')) ||
    ['embedding_identity', 'sync_bootstrap', 'sync_begin', 'sync_operation_state', 'sync_validated',
      'sync_commit', 'finish'].includes(kind)) && rows.at(-1).kind === 'finish',
    'native-journal-pass-framing');
  const tx = rows.filter(({ kind }) => kind.startsWith('sync_'));
  if (!paths.length) {
    check(!tx.length, 'unchanged-restart-root-transaction');
    selections.set(root, { ...prior, bytes });
    await closedBoundary(session);
    return;
  }
  let base = prior?.manifest;
  if (!base) {
    const genesis = tx.shift();
    base = genesis?.manifest;
    check(genesis?.kind === 'sync_bootstrap' && base?.generation === 0 && manifestDigest(base.manifest_digest) &&
      isDeepStrictEqual(base.plan, emptyPlan) && isDeepStrictEqual(base.groups, []) && !base.execution,
      'native-journal-exact-empty-genesis');
  }
  const begin = tx.shift();
  const commit = tx.pop();
  const validation = tx.pop();
  const generation = base.generation + 1;
  const id = `${header.run_id}-g${generation}`;
  const digest = begin?.desired_manifest_digest;
  check(begin?.kind === 'sync_begin' && begin.tx_id === id &&
    begin.base_generation === base.generation && begin.base_manifest_digest === base.manifest_digest &&
    begin.desired?.generation === generation && manifestDigest(digest) && digest !== base.manifest_digest &&
    validation?.kind === 'sync_validated' && commit?.kind === 'sync_commit' &&
    [validation, commit].every((row) => row.tx_id === id && row.desired_manifest_digest === digest) &&
    rows.indexOf(validation) < rows.indexOf(commit), 'native-journal-transaction-linkage');
  const operations = new Map(begin.operations.map(({ operation_id }) => [operation_id, null]));
  check(operations.size === begin.operations.length, 'native-journal-ambiguous-operation');
  for (const row of tx) {
    check(row.kind === 'sync_operation_state' && row.tx_id === id && operations.has(row.operation_id) &&
      (operations.get(row.operation_id) === null ? row.state === 'started' :
        operations.get(row.operation_id) === 'started' && row.state === 'committed'),
    'native-journal-unattributed-operation');
    operations.set(row.operation_id, row.state);
  }
  check([...operations.values()].every((status) => status === 'committed'), 'native-journal-pending-operation');
  const manifest = { ...begin.desired, manifest_digest: digest };
  check(manifest.execution?.prefix === rootPrefix && manifest.execution.url === endpoint &&
    manifest.execution.follow_symlinks === false, 'native-journal-execution-selection');
  for (const path of paths) {
    const former = journalGroup(base, root, path);
    const current = await selectedFixtureBytes(session, root, manifest, path);
    check((!former || (former.group_id === current.group_id &&
      former.canonical.path_id === current.canonical.path_id &&
      former.content_digest !== current.content_digest && former.content_id !== current.content_id)) &&
      begin.operations.some((op) => op.kind === 'upsert' && op.group_id === current.group_id &&
        op.desired_content_id === current.content_id), 'native-journal-content-transition');
  }
  selections.set(root, { bytes, header, manifest, tx: id });
  await closedBoundary(session);
  report('Native journal attribution', { oneTransaction: true, genesis: base.generation === 0,
    changedPaths: paths.length, baseAndCommitLinked: true, rawFixtureBytesMatched: true });
}

function committedRows(observation, selections, root, path) {
  const selection = selections.get(root);
  const group = journalGroup(selection.manifest, root, path);
  check(group, 'native-survey-no-committed-group');
  return group.dataset_slugs.map((slug) => {
    const plans = selection.manifest.plan.datasets.filter((dataset) => dataset.slug === slug);
    const datasets = observation.datasets.filter((item) => item.root.directory === root &&
      item.row.slug === slug && item.run === selection.tx);
    check(plans.length === 1 && datasets.length === 1 && datasets[0].index === plans[0].index,
      'native-survey-journal-dataset-join');
    const [dataset] = datasets;
    const rows = observation.docs.get(dataset.index).filter(({ _source }) => _source.ax_file === group.content_id);
    check(rows.length === (group.expected_records_by_dataset?.[slug] ?? group.expected_records) &&
      rows.every(({ _source }) => _source.ax_dataset === slug && pathMatches(_source, path, root)),
      'native-survey-committed-group-readback');
    return { ...dataset, rows, group };
  });
}

// Missing/partial status is never "absent". Saturation alone is a product
// budget flag; an exact total equal to the returned count proves this page.
function searchFacts(status, payload, size, index) {
  const rows = payload?.hits?.hits;
  const total = payload?.hits?.total;
  const exact = typeof total === 'number' ? total : total?.relation === 'eq' ? total.value : undefined;
  const shards = payload?._shards;
  const framed = Array.isArray(rows) && rows.every((row) =>
    typeof row?._id === 'string' && row._id.length > 0 && row._index === index) &&
    new Set(rows.map((row) => row._id)).size === rows.length;
  const healthy = status === 200 && payload?.timed_out === false && !payload.error &&
    (payload.terminated_early === undefined || payload.terminated_early === false) &&
    Number.isSafeInteger(shards?.total) && shards.total > 0 &&
    shards.successful === shards.total && shards.failed === 0 && shards.skipped === 0 &&
    (shards.failures === undefined || (Array.isArray(shards.failures) && !shards.failures.length));
  return {
    httpStatus: status ?? null, healthy, framed,
    timedOut: typeof payload?.timed_out === 'boolean' ? payload.timed_out : null,
    failedShards: Number.isSafeInteger(shards?.failed) ? shards.failed : null,
    skippedShards: Number.isSafeInteger(shards?.skipped) ? shards.skipped : null,
    terminatedEarly: payload?.terminated_early === true,
    count: Array.isArray(rows) ? rows.length : null,
    exactTotal: Number.isSafeInteger(exact) && exact >= 0 ? exact : null,
    atBudget: Array.isArray(rows) && rows.length >= size,
    complete: healthy && framed && Number.isSafeInteger(size) && size > 0 &&
      rows.length <= size && rows.length === exact,
  };
}

const searchPath = (index) => `/${encodeURIComponent(index)}/_search`;
const mappingPath = (index) => `/${encodeURIComponent(index)}/_mapping`;
const catalog = 'autoindex-catalog';
const indexName = (name) => typeof name === 'string' && /^[a-z0-9][a-z0-9_-]*$/u.test(name);

function nativeApi(key) {
  const es = (path, body) => http(ports[0], path, key, body);
  return {
    indices: () => es('/_cat/indices?format=json&expand_wildcards=all'),
    mapping: async (index) => (await es(mappingPath(index)))[index]?.mappings?.properties,
    settings: (index) => es(`/${encodeURIComponent(index)}/_settings`),
    search: async (index, body) => {
      const payload = await es(searchPath(index), body);
      return { facts: searchFacts(200, payload, body.size, index), rows: payload?.hits?.hits };
    },
  };
}

function requirePage(page) {
  if (!page.facts.complete) report('Native response', page.facts);
  check(page.facts.complete, 'native-direct-response-incomplete');
  return page.rows;
}

async function establishTxt(api, descriptor, path, query) {
  const full = { query: { match_all: {} }, size: 1000, _source: true };
  const rows = requirePage(await api.search(catalog, full)).map((row) => row._source);
  check(rows.every(object), 'native-catalog-source-unknown');
  const root = descriptor.roots.find(({ directory }) => directory === 'docs');
  const runs = rows.filter((row) => row.doc_kind === 'run' &&
    row.root === join(project, root.directory) && row.prefix === root.prefix);
  check(runs.length > 0 && runs.every((row) => typeof row.run_id === 'string'), 'native-catalog-docs-run');
  const datasets = rows.filter((row) => row.doc_kind === 'dataset' &&
    runs.some(({ run_id }) => run_id === row.run_id));
  check(datasets.length > 0 && datasets.length <= 16 &&
    datasets.every((row) => indexName(row.index_name)), 'native-catalog-docs-datasets');
  const found = [];
  const local = path.slice('docs/'.length);
  for (const index of new Set(datasets.map((row) => row.index_name))) {
    for (const hit of requirePage(await api.search(index, full))) {
      const source = hit._source;
      check(object(source), 'native-docs-source-unknown');
      if ([source.ax_path, ...(Array.isArray(source.ax_paths) ? source.ax_paths : [])]
        .some((value) => value === local || value === path || value === join(project, path)) &&
        typeof source.text === 'string' && source.text.includes(query)) {
        found.push({ index, hit });
      }
    }
  }
  check(found.length === 1, found.length ? 'native-txt-row-ambiguous' : 'native-txt-row-absent');
  const [{ index, hit }] = found;
  const declaration = datasets.filter((row) => row.index_name === index &&
    Array.isArray(row.formats) && row.formats.includes('txt-lines'));
  check(declaration.length === 1, 'native-txt-classifier-or-run-unknown');
  const mapping = await api.mapping(index);
  check(['text', 'keyword', 'semantic_text'].includes(mapping?.text?.type) &&
    !Object.hasOwn(hit._source, 'impl') && !Object.hasOwn(hit._source, 'body'), 'native-txt-carrier-contract');
  report('Native target', { uniqueRow: true, docsRun: true, txtLines: true, textWithoutImplOrBody: true });
  return { index, hit, run: declaration[0].run_id, root };
}

async function bindProduct() {
  const { createObservedCollections } = await import('../../../dist/src/retrieval/observed-collections.js');
  const { XerjRetrieval } = await import('../../../dist/src/retrieval/xerj-retrieval.js');
  const { BoundAgentToolSet, resolveRuntimeTool } = await import('../../../dist/src/tools/runtime-tool-catalog.js');
  const { CardService } = await import('../../../dist/src/cards/store-api.js');
  const { compileProjectWorkflows } = await import('../../../dist/src/runtime/card-process/card-process-config.js');
  const { DEFAULT_SAIVAGE_CONFIG } = await import('../../../dist/src/config/system-templates/registry.js');
  const { inspectAgentReadPath } = await import('../../../dist/src/workspace/index.js');
  const names = { list: 'list_observed_collections', query: 'query_observed_collections', read: 'read' };
  const store = new CardService(project, compileProjectWorkflows(DEFAULT_SAIVAGE_CONFIG));
  const selectedConfigPath = join(base, 'disposable-selected-config.yaml');
  await writeFile(selectedConfigPath, '');
  const workspace = { agentName: 'analyst', projectRoot: project, selectedConfigPath, store };
  const retrieval = createObservedCollections(project);
  const { tools } = new BoundAgentToolSet([
    resolveRuntimeTool('global', names.list),
    resolveRuntimeTool('global', names.query),
    resolveRuntimeTool('global', names.read, [{ kind: 'workspace' }]),
  ]).bind({ scope: 'global', ...workspace, observationToolContext: workspace, retrieval });
  async function invoke(name, input) {
    const tool = tools.get(names[name]);
    const signal = AbortSignal.timeout(16000);
    const result = await deadline(tool.executor(tool.inputSchema.parse(input), signal, {
      kind: 'external', invocationId: randomUUID(), principal: 'fixture', signal,
    }), 17000, 'compiled-tool-timeout');
    return result.providerOutcome;
  }

  // The wrapper returns the original wire response and exact method results,
  // preserving request args, transport, caller, candidates and errors. The
  // bounded response clone and hooks exist only for this one bound invocation.
  async function observe(name, input) {
    const requests = [];
    const calls = { destinations: [], fields: [], search: [], project: [] };
    const restore = [];
    const originalFetch = globalThis.fetch;
    let wireObservationIncomplete = false;
    try {
      globalThis.fetch = async function (url, options) {
        if (typeof url !== 'string' || !url.startsWith(`${endpoint}/`) || requests.length >= 128) {
          wireObservationIncomplete = true;
          return Reflect.apply(originalFetch, this, arguments);
        }
        const entry = { path: url.slice(endpoint.length) };
        requests.push(entry);
        try { if (options.body !== undefined) entry.body = JSON.parse(options.body); }
        catch { wireObservationIncomplete = true; }
        const response = await Reflect.apply(originalFetch, this, arguments);
        entry.status = response.status;
        try {
          entry.copy = boundedJson(response.clone()).then((value) => { entry.payload = value; }, () => {});
        } catch {
          wireObservationIncomplete = true;
        }
        return response;
      };
      for (const method of ['destinations', 'fields', 'search']) {
        const proto = XerjRetrieval.prototype;
        const originalMethod = proto[method];
        check(typeof originalMethod === 'function', 'compiled-native-observation-host');
        restore.push(() => { proto[method] = originalMethod; });
        proto[method] = async function (...args) {
          const first = requests.length;
          const entry = { args: args.slice(0, -1) };
          calls[method].push(entry);
          try {
            entry.result = await Reflect.apply(originalMethod, this, args);
            return entry.result;
          } finally {
            entry.requests = requests.slice(first);
          }
        };
      }
      const projectMethod = retrieval.project;
      check(typeof projectMethod === 'function', 'compiled-project-observation-host');
      restore.push(() => { delete retrieval.project; });
      retrieval.project = function (candidate, selected, caller) {
        const entry = { candidate, selected, reads: [] };
        calls.project.push(entry);
        const resolve = caller.resolveReadablePath;
        caller.resolveReadablePath = function (path) {
          const read = { path };
          entry.reads.push(read);
          read.permitted = Reflect.apply(resolve, this, arguments);
          return read.permitted;
        };
        try {
          entry.result = Reflect.apply(projectMethod, this, arguments);
          return entry.result;
        } finally {
          caller.resolveReadablePath = resolve;
        }
      };
      const outcome = await invoke(name, input);
      await deadline(Promise.all(requests.map((request) => request.copy)), 8000, 'wire-observation-timeout');
      check(!wireObservationIncomplete, 'wire-observation-incomplete');
      return { calls, outcome };
    } finally {
      globalThis.fetch = originalFetch;
      for (const undo of restore.reverse()) undo();
    }
  }
  return { invoke, observe, inspectAgentReadPath };
}

function requestPage(request, index) {
  return searchFacts(request?.status, request?.payload, request?.body?.size, index);
}

function catalogSearch(calls, target) {
  const [selection] = calls.destinations;
  const [run, dataset] = selection?.requests ?? [];
  const runPage = requestPage(run, catalog);
  const datasetPage = requestPage(dataset, catalog);
  const filter = (request, kind) => request?.body?.query?.bool?.filter?.some((f) => f.term?.doc_kind === kind);
  const exact = (row) => row.run_id === target.run && row.root === join(project, target.root.directory) &&
    row.prefix === target.root.prefix;
  const runReturned = runPage.complete && run.payload.hits.hits.some(({ _source }) => object(_source) && exact(_source));
  const datasetReturned = datasetPage.complete && dataset.payload.hits.hits.some(({ _source }) =>
    _source?.run_id === target.run && _source.index_name === target.index);
  const chosen = selection?.result?.items.find((item) =>
    item.index === target.index && item.root === target.root.directory && item.run === target.run);
  report('Compiled destinations', {
    runPage, datasetPage, runReturned, datasetReturned, exactDestinationSelected: !!chosen,
    selectedCount: selection?.result?.items.length ?? null, limited: selection?.result?.limited ?? null,
  });
  check(calls.destinations.length === 1 && selection.args[0].size === 1 &&
    selection.args[0].has(target.root.directory) && run?.path === searchPath(catalog) &&
    filter(run, 'run') && run.body.query.bool.filter.some((f) =>
      isDeepStrictEqual(f.terms?.prefix, [target.root.prefix])), 'catalog-run-request');
  check(runPage.complete, 'catalog-run-response-unknown');
  check(runReturned, 'catalog-exact-run-absent');
  check(dataset?.path === searchPath(catalog) && filter(dataset, 'dataset') &&
    dataset.body.query.bool.filter.some((f) => f.terms?.run_id?.includes(target.run)), 'catalog-dataset-join-request');
  check(datasetPage.complete, 'catalog-dataset-response-unknown');
  check(datasetReturned, 'catalog-exact-dataset-absent');
  check(selection.result, 'catalog-consumer-result-unknown');
  check(chosen, selection.result.limited ? 'catalog-destination-budget' : 'catalog-destination-not-selected');
  check(!selection.result.limited, 'catalog-budget-limited');
  return chosen;
}

const projectionKeys = ['body', 'impl', 'text', 'ax_path', 'ax_paths', 'ax_file', 'ax_run', 'ax_locator'];
const projectWire = (source) => Object.fromEntries(projectionKeys.filter((key) => Object.hasOwn(source, key))
  .map((key) => [key, source[key]]));

async function lexicalMatrix(api, target, request, actual, term) {
  // Change only query form and source projection. Reuse the unmodified
  // compiled compound/projected cell. No recovery, alternate input or retry.
  if (!request.body.query.bool || !actual.facts.complete) return;
  const { index, hit } = target;
  const body = request.body;
  const single = { match: { text: term } };
  const cells = [
    ['compoundProjected', actual, false],
    ['compoundFull', await api.search(index, { ...body, _source: true }), true],
    ['singleProjected', await api.search(index, { ...body, query: single }), false],
    ['singleFull', await api.search(index, { ...body, query: single, _source: true }), true],
  ];
  const matrix = Object.fromEntries(cells.map(([label, page, full]) => {
    const row = page.facts.complete ? page.rows.find((r) => r._id === hit._id) : undefined;
    return [label, { ...page.facts, targetId: page.facts.complete ? !!row : null,
      targetSourceMatchesStableRow: row ? isDeepStrictEqual(row._source,
        full ? hit._source : projectWire(hit._source)) : null }];
  }));
  report('Lexical comparison', matrix);
}

const member = (hit, collection, path) =>
  hit.memberships.some((m) => m.collection === collection && m.path === path);

async function lexicalGate(product, api, target, requireStableWatch, term = marker) {
  const { outcome, calls } = await product.observe('query',
    { collections: ['docs'], query: term, intent: 'identifier' });
  await requireStableWatch();
  const destination = catalogSearch(calls, target);
  const fields = calls.fields.find((call) => call.args[0] === destination);
  const [mapping] = fields?.requests ?? [];
  const properties = mapping?.payload?.[target.index]?.mappings?.properties;
  report('Compiled fields', {
    mappingOk: mapping?.status === 200 && object(properties),
    textMapped: ['text', 'keyword', 'semantic_text'].includes(properties?.text?.type),
    textSelected: fields?.result?.lexical.includes('text') ?? false,
    lexicalCount: fields?.result?.lexical.length ?? null, neuralCount: fields?.result?.neural.length ?? null,
  });
  check(mapping?.path === mappingPath(target.index) && mapping.status === 200 &&
    object(properties) && !mapping.payload.error && fields.result, 'mapping-response-or-election-unknown');
  check(['text', 'keyword', 'semantic_text'].includes(properties.text?.type) &&
    fields.result.lexical.includes('text'), 'mapping-lexical-carrier-not-selected');

  const search = calls.search.find((call) => call.args[0] === destination && call.args[1] === 'lexical');
  const [request] = search?.requests ?? [];
  const clauses = fields.result.lexical.map((field) => ({ match: { [field]: term } }));
  const query = clauses.length === 1 ? clauses[0] : { bool: { should: clauses, minimum_should_match: 1 } };
  const facts = requestPage(request, target.index);
  const rows = request?.payload?.hits?.hits;
  const wire = facts.framed ? rows.find((row) => row._id === target.hit._id) : undefined;
  report('Compiled lexical search', {
    ...facts, correctDestination: request?.path === searchPath(target.index),
    targetIdSeen: facts.framed ? !!wire : null, outcomeSucceeded: outcome.kind === 'succeeded',
    sourceProjected: isDeepStrictEqual(request?.body?._source, projectionKeys),
    candidateLimited: search?.result?.limited ?? null,
  });
  check(search?.requests.length === 1 && request.path === searchPath(target.index) &&
    isDeepStrictEqual(search.args[2], fields.result.lexical) && search.args[3] === term &&
    request.body?.size === search.args[4] && request.body.size > 0 && request.body.size <= 200 &&
    isDeepStrictEqual(request.body.query, query) &&
    isDeepStrictEqual(request.body._source, projectionKeys), 'lexical-request-target-carriers-or-budget');
  check(facts.complete, 'lexical-response-unknown-or-limited');
  // Compare identity independent of projected source. Detect dropped or
  // changed projected fields, but do not repair them or manufacture a hit.
  if (!wire || !isDeepStrictEqual(wire._source, projectWire(target.hit._source))) {
    const first = !wire ? 'lexical-target-id-absent' : 'lexical-wire-source-divergence';
    report('First divergence', first);
    if (term === marker) await lexicalMatrix(api, target, request, { facts, rows }, term);
    await requireStableWatch();
    throw new Blocked(first);
  }

  const ordinal = rows.indexOf(wire) + 1;
  const candidate = search.result?.candidates.find((item) => item.ordinal === ordinal);
  check(candidate?.root === target.root.directory && candidate.channel === 'lexical' &&
    isDeepStrictEqual(candidate.source, wire._source), 'lexical-candidate-projection');
  const projection = calls.project.find((call) => call.candidate === candidate);
  check(projection, 'candidate-not-projected');
  const source = candidate.source;
  const axFile = typeof source.ax_file === 'string' &&
    /^axf2-[a-f0-9]{32}-[a-f0-9]+(?:-collision-[a-f0-9]{32})?$/u.test(source.ax_file);
  const locator = typeof source.ax_locator === 'string' && source.ax_locator.length > 0;
  const aliases = Array.isArray(source.ax_paths) && source.ax_paths.every((path) => typeof path === 'string')
    ? source.ax_paths : [source.ax_path];
  const exactAlias = aliases.includes(original.slice('docs/'.length));
  const readable = projection.reads.some(({ path, permitted }) =>
    path === join(project, original) && permitted === path && !product.inspectAgentReadPath(permitted).blocked);
  let containedRegularOriginal = false;
  if (readable) {
    const path = join(project, original);
    try {
      await access(path, constants.R_OK);
      containedRegularOriginal = await realpath(path) === path && (await stat(path)).isFile();
    } catch { /* The exact path is not established; do not search for alternatives. */ }
  }
  const logicalView = projection.selected.length === 1 &&
    projection.selected.some(({ directory, name, include, exclude }) => name === 'docs' &&
      directory === 'docs' && isDeepStrictEqual(include, ['**']) && !exclude.length);
  const projectedMember = projection.result ? member(projection.result, 'docs', original) : false;
  const excerpt = projection.result?.excerpt;
  const excerptExact = typeof excerpt === 'string' && excerpt === source.text && excerpt.includes(term) &&
    projection.result.transformed === false && projection.result.excerpt_truncated === false;
  report('Compiled projection', {
    axFile, locator, pathTyped: typeof source.ax_path === 'string', exactAlias, readable,
    containedRegularOriginal, logicalView, projectedMember,
    textCarrier: typeof source.text === 'string', excerptExact, transformed: projection.result?.transformed ?? null,
    membershipCount: projection.result?.memberships.length ?? 0,
  });
  check(axFile, 'projected-ax-file-grammar');
  check(locator && typeof source.ax_path === 'string', 'projected-locator-or-path');
  check(exactAlias, 'projected-exact-root-relative-alias');
  check(readable, 'project-caller-readability');
  check(containedRegularOriginal, 'project-original-containment-or-kind');
  check(logicalView && projectedMember, 'project-logical-membership');
  check(excerptExact && projection.result.location === 'unavailable', 'project-excerpt-or-flags');

  const result = outcome.kind === 'succeeded' ? outcome.data : undefined;
  const hit = result?.hits.find((item) => member(item, 'docs', original) && item.excerpt === excerpt &&
    item.transformed === false && item.excerpt_truncated === false &&
    isDeepStrictEqual(item.memberships, projection.result.memberships) && item.channels.includes('lexical'));
  report('Compiled output', {
    toolSucceeded: !!result, count: result?.hits.length ?? null,
    targetRank: hit?.rank ?? null, lexicalTarget: !!hit,
    candidateLimited: result?.coverage.candidate_limit_reached ?? null,
    postfiltered: result?.coverage.postfilter_removals ?? null,
    truncated: result?.coverage.output_truncated ?? null,
    lexicalFailed: result?.coverage.failed_channels.includes('lexical') ?? null,
  });
  check(result && !result.coverage.exhaustive && !result.coverage.failed_channels.includes('lexical'),
    'compiled-query-failed-or-lexical-channel-incomplete');
  check(hit && hit.rank === result.hits.indexOf(hit) + 1 && hit.location === 'unavailable',
    'compiled-target-not-in-ranked-output');
  check(!result.coverage.candidate_limit_reached && !result.coverage.output_truncated, 'compiled-query-budget');
  const selected = hit.memberships.find((item) => item.collection === 'docs' && item.path === original);
  const read = await product.invoke('read', { path: selected.path });
  check(read.kind === 'succeeded' && read.data.content?.content?.includes(term), 'compiled-original-read');
  await requireStableWatch();
}

async function snapshot(api, descriptor) {
  const catalogueAndData = { query: { match_all: {} }, size: 1000, _source: true };
  const listed = await api.indices();
  check(Array.isArray(listed) && listed.length > 0 && listed.length < 64 &&
    listed.every(({ index }) => typeof index === 'string') &&
    new Set(listed.map(({ index }) => index)).size === listed.length, 'native-index-inventory');
  // Watcher-owned prefixes and their exact catalog only. Never read Console,
  // auth, or any other system index, even though this engine is disposable.
  const relevant = listed.filter(({ index }) =>
    index === catalog || descriptor.roots.some(({ prefix }) => index.startsWith(`${prefix}-`)));
  check(relevant.some(({ index }) => index === catalog) &&
    relevant.every(({ index, health }) => indexName(index) && ['green', 'yellow'].includes(health)),
  'native-observed-index-health');
  const docs = new Map();
  for (const { index } of relevant) {
    const rows = requirePage(await api.search(index, catalogueAndData));
    check(rows.every((row) => object(row._source)), 'native-survey-source-unknown');
    docs.set(index, rows);
  }
  const rows = docs.get(catalog).map((row) => row._source);
  const runs = new Map();
  for (const row of rows.filter((r) => r.doc_kind === 'run')) {
    const root = descriptor.roots.find((entry) => row.root === join(project, entry.directory) &&
      row.prefix === entry.prefix);
    check(root && typeof row.run_id === 'string' && !runs.has(row.run_id), 'native-survey-catalog-run');
    runs.set(row.run_id, root);
  }
  const datasets = rows.filter((r) => r.doc_kind === 'dataset').map((row) => {
    const root = runs.get(row.run_id);
    check(root && indexName(row.index_name) && docs.has(row.index_name) &&
      row.index_name.startsWith(`${root.prefix}-`), 'native-survey-catalog-destination');
    return { root, run: row.run_id, index: row.index_name, row };
  });
  check(datasets.length > 0 && datasets.every(({ row }) => typeof row.slug === 'string') &&
    new Set(datasets.map(({ index }) => index)).size === datasets.length &&
    [...docs.keys()].every((index) => index === catalog || datasets.some((dataset) => dataset.index === index)),
    'native-survey-destination-coverage');
  return { docs, datasets };
}

function pathMatches(source, path, root) {
  const local = relative(join(project, root), join(project, path));
  const aliases = Array.isArray(source.ax_paths) ? source.ax_paths : [];
  return [source.ax_path, ...aliases].some((value) => value === local || value === path ||
    value === join(project, path));
}

function elected(observation, directory, path, term, field) {
  const found = observation.datasets.filter((d) => d.root.directory === directory).flatMap((dataset) =>
    observation.docs.get(dataset.index).filter(({ _source }) =>
      pathMatches(_source, path, directory) && typeof _source[field] === 'string' &&
      _source[field].includes(term)).map((hit) => ({ ...dataset, hit })));
  check(found.length === 1, found.length ? 'survey-source-ambiguous' : 'survey-source-not-observed');
  return found[0];
}

function noOccurrences(observation, terms, code) {
  let matchingRows = 0;
  for (const rows of observation.docs.values()) {
    for (const { _source } of rows) {
      const document = JSON.stringify(_source);
      if (terms.some((term) => document.includes(term))) matchingRows++;
    }
  }
  report('Outside canary comparison', { complete: true, matchingRows });
  check(!matchingRows, code);
}

function kernelDirectoryIdentity(stats) {
  // fs/notify/fdinfo.c prints raw sb->s_dev, not libc's user-space dev_t.
  const dev = stats.dev;
  const major = ((dev >> 8n) & 0xfffn) | ((dev >> 32n) & 0xfffff000n);
  const minor = (dev & 0xffn) | ((dev >> 12n) & 0xffffff00n);
  check(stats.isDirectory() && stats.ino > 0n && major < 0x1000n && minor < 0x100000n,
    'inotify-directory-identity');
  return `${(major << 20n) | minor}:${stats.ino}`;
}

async function inotifyDirectoryWitness(session, aliases, liveAfter) {
  const watch = session.watchers.get('docs');
  check(watch.initialSync && (liveAfter === undefined || watch.lastDirectorySyncPass > liveAfter),
    'inotify-synchronization-unknown');
  await closedBoundary(session);
  const owner = `/proc/${watch.child.pid}`;
  check(await readlink(`${owner}/exe`) === binary, 'inotify-watcher-owner');
  const paths = [aliases.controlDirectory, aliases.outsideDirectory];
  const identities = async () => Promise.all(paths.map(async (path) =>
    kernelDirectoryIdentity(await stat(path, { bigint: true }))));
  const [ordinary, outside] = await identities();
  check(ordinary !== outside, 'inotify-directory-identity-alias');
  const inotifyFds = async () => {
    const entries = await readdir(`${owner}/fd`);
    check(entries.length > 0 && entries.length < 128, 'inotify-fd-enumeration');
    const result = [];
    for (const fd of entries) {
      check(/^\d+$/u.test(fd), 'inotify-fd-enumeration');
      const target = await readlink(`${owner}/fd/${fd}`);
      if (target === 'anon_inode:inotify' || target === 'anon_inode:[inotify]') result.push(fd);
    }
    return result.sort();
  };
  const fds = await inotifyFds();
  check(fds.length > 0, 'inotify-descriptors-not-observed');
  const found = new Set();
  let watchEntries = 0;
  for (const fd of fds) {
    const info = await text(`${owner}/fdinfo/${fd}`);
    check(info.length < 65536 && info.endsWith('\n'), 'inotify-fdinfo-bound-or-framing');
    for (const line of info.split('\n').filter((row) => row.startsWith('inotify'))) {
      const entry = /^inotify wd:[0-9a-f]+ ino:([0-9a-f]+) sdev:([0-9a-f]+) mask:[0-9a-f]+ ignored_mask:[0-9a-f]+(?:\s.*)?$/u.exec(line);
      check(entry, 'inotify-watch-entry-framing');
      found.add(`${BigInt(`0x${entry[2]}`)}:${BigInt(`0x${entry[1]}`)}`);
      watchEntries++;
    }
  }
  check(await readlink(`${owner}/exe`) === binary && isDeepStrictEqual(await inotifyFds(), fds) &&
    isDeepStrictEqual(await identities(), [ordinary, outside]) && watchEntries > 0,
  'inotify-coverage-or-identity-unstable');
  await closedBoundary(session);
  report('Directory subscriptions', { synchronized: true, livePostSync: liveAfter !== undefined,
    ordinaryPresent: found.has(ordinary), outsidePresent: found.has(outside) });
  check(found.has(ordinary) && !found.has(outside), 'inotify-directory-admission');
}

async function confirmNoFollow(api, descriptor, session, aliases, controlMarker, liveAfter) {
  await closedBoundary(session);
  const observed = await snapshot(api, descriptor);
  elected(observed, 'docs', aliases.controlPath, controlMarker, 'body');
  noOccurrences(observed, canaries, 'outside-symlink-document-or-marker-observed');
  if (liveAfter !== null) await inotifyDirectoryWitness(session, aliases, liveAfter);
  await closedBoundary(session);
  report('Native no-follow', { controlSeen: true, directSearchComplete: true,
    realAndAliasCanariesExcluded: true, surveyedDestinations: observed.docs.size - 1 });
  return observed;
}

async function referenceAndRead(product, collection, path, term) {
  const outcome = await completeLexicalCall(product, collection, term);
  check(outcome.kind === 'succeeded' && !outcome.data.coverage.exhaustive &&
    !outcome.data.coverage.failed_channels.includes('lexical'), 'reference-query-failed');
  const hit = outcome.data.hits.find((item) => item.channels.includes('lexical') &&
    member(item, collection, path) && item.excerpt.includes(term));
  check(hit, 'reference-not-returned');
  const selected = hit.memberships.find((item) => item.collection === collection && item.path === path);
  const read = await product.invoke('read', { path: selected.path });
  check(read.kind === 'succeeded' && read.data.content?.content?.includes(term), 'reference-read-failed');
  return { result: outcome.data, hit };
}

const markerField = new Set(['body', 'impl', 'text', 'code', 'name', 'title']);
const nativeProvenance = new Set(['ax_file', 'ax_path', 'ax_paths', 'ax_locator', 'ax_run',
  'ax_dataset', 'ax_format', 'ax_line', 'ax_line_start', 'ax_line_end']);
const safeId = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);
const fusionKey = ({ candidate, result }) => JSON.stringify([candidate.root,
  candidate.source.ax_file, candidate.source.ax_locator, result.memberships, result.excerpt]);

function stringCarriers(value, term, carrier = []) {
  if (typeof value === 'string') {
    const found = [];
    for (let offset = value.indexOf(term); offset !== -1; offset = value.indexOf(term, offset + term.length)) {
      found.push({ carrier, offset });
    }
    return found;
  }
  if (Array.isArray(value)) return value.flatMap((item, i) => stringCarriers(item, term, [...carrier, i]));
  return object(value) ? Object.entries(value).flatMap(([key, item]) =>
    stringCarriers(item, term, [...carrier, key])) : [];
}

function groupPaths(group) {
  return [group.canonical.rel, ...(group.aliases ?? []).map(({ rel }) => rel)].sort();
}

function markerOccurrences(observation, mapped, selections, comparison, term, former) {
  const { root, path } = comparison;
  const found = [];
  for (const [index, rows] of observation.docs) {
    const dataset = observation.datasets.find((entry) => entry.index === index);
    for (const { _id, _source: source } of rows) {
      for (const { carrier, offset } of stringCarriers(source, term)) {
        const field = carrier[0];
        const lexical = ['body', 'impl', 'text', 'name', 'title'].includes(field) &&
          ['text', 'keyword', 'semantic_text'].includes(mapped.get(index)?.[field]?.type);
        const neural = ['body', 'impl', 'text'].includes(field) &&
          mapped.get(index)?.[field]?.type === 'semantic_text';
        let classification = 'unknown';
        let paths = [];
        if (index === catalog) {
          if (['run', 'dataset', 'file', 'correlation'].includes(source.doc_kind)) {
            classification = 'catalog-metadata';
            if (typeof source.path === 'string') paths = [source.path];
            if (typeof source.duplicate_of === 'string') paths.push(source.duplicate_of);
          }
        } else {
          const directory = dataset.root.directory;
          const selection = selections.get(directory);
          const group = selection?.manifest?.groups.find((entry) =>
            entry.content_id === source.ax_file && entry.dataset_slugs.includes(dataset.row.slug));
          const changedFile = directory === root && pathMatches(source, path, root);
          if (group && source.ax_dataset === dataset.row.slug && Array.isArray(source.ax_paths) &&
              isDeepStrictEqual([...source.ax_paths ?? []].sort(), groupPaths(group))) {
            paths = groupPaths(group);
            if (nativeProvenance.has(field)) classification = 'source-provenance';
            else if (changedFile) classification = markerField.has(field) || lexical || neural
              ? 'current-file-content' : 'unknown';
            else if (markerField.has(field) || lexical || neural) classification = 'other-current-source';
          } else if (directory === root && (changedFile || source.ax_file === former.content_id)) {
            classification = 'superseded-or-unselected-file';
            paths = [typeof source.ax_path === 'string' ? source.ax_path : ''];
          }
        }
        found.push({ classification, field, carrier, offset, paths, lexical, neural, index,
          run: dataset?.run ?? source.run_id, sourceRun: source.ax_run, sourceGroup: source.ax_file ?? source.file_key,
          id: _id });
      }
    }
  }
  return found;
}

function safeOccurrence(hit) {
  return {
    classification: hit.classification,
    field: markerField.has(hit.field) || nativeProvenance.has(hit.field) ? hit.field : safeId(hit.field),
    nested: hit.carrier.slice(1).map((part) => typeof part === 'number' ? part : safeId(part)),
    offset: hit.offset,
    paths: hit.paths.map(safeId), index: safeId(hit.index), row: safeId(hit.id),
    run: typeof hit.run === 'string' ? safeId(hit.run) : null,
    sourceRun: typeof hit.sourceRun === 'string' ? safeId(hit.sourceRun) : null,
    group: typeof hit.sourceGroup === 'string' ? safeId(hit.sourceGroup) : null,
    lexical: hit.lexical, neural: hit.neural,
  };
}

async function replacementSurvey(api, before, after, selections, comparisons) {
  const mappings = async (observed) => new Map(await Promise.all(observed.datasets.map(async ({ index }) => {
    const mapping = await api.mapping(index);
    check(object(mapping), 'replacement-survey-mapping-unknown');
    return [index, mapping];
  })));
  // Before-phase mappings are captured before the mutation, including the
  // symbol-free Python field set. Never read a baseline mapping after editing.
  const afterMapped = await mappings(after);
  const observations = comparisons.map((comparison) => {
    const { root, path, oldTerm, newTerm, oldField, newField } = comparison;
    const prior = committedRows(before.observed, before.selections, root, path);
    const current = committedRows(after, selections, root, path);
    const oldInBefore = markerOccurrences(before.observed, before.mapped, before.selections, comparison, oldTerm, prior[0].group);
    const newInBefore = markerOccurrences(before.observed, before.mapped, before.selections, comparison, newTerm, prior[0].group);
    const oldInAfter = markerOccurrences(after, afterMapped, selections, comparison, oldTerm, prior[0].group);
    const newInAfter = markerOccurrences(after, afterMapped, selections, comparison, newTerm, prior[0].group);
    const checkCurrent = (found, field, groups) => found.some((hit) =>
      hit.classification === 'current-file-content' && hit.field === field && groups.some(({ index, rows }) =>
        hit.index === index && rows.some(({ _id }) => _id === hit.id)));
    const oldContent = prior[0].group.content_id;
    const residual = after.datasets.filter((entry) => entry.root.directory === root).flatMap(({ index }) =>
      after.docs.get(index).filter(({ _source }) => _source.ax_file === oldContent ||
        (pathMatches(_source, path, root) && !current.some((selected) =>
          selected.index === index && _source.ax_file === selected.group.content_id))));
    const known = [oldInBefore, newInBefore, oldInAfter, newInAfter].flat()
      .every(({ classification }) => classification !== 'unknown');
    const beforeMatched = checkCurrent(oldInBefore, oldField, prior);
    const afterMatched = checkCurrent(newInAfter, newField, current);
    const newMarkerWasAbsentForFile = !newInBefore.some(({ classification }) => classification === 'current-file-content');
    const staleContent = oldInAfter.some(({ classification }) =>
      classification === 'current-file-content' || classification === 'superseded-or-unselected-file');
    report('Native changed-file comparison', { path, beforeMatched, afterMatched, known, staleContent,
      newMarkerWasAbsentForFile, residualGroupRows: residual.length, priorRows: prior.flatMap((entry) => entry.rows).length,
      currentRows: current.flatMap((entry) => entry.rows).length,
      occurrences: [oldInBefore, newInBefore, oldInAfter, newInAfter].map((hits) => hits.map(safeOccurrence)),
    });
    const facts = { known, beforeMatched, afterMatched, newMarkerWasAbsentForFile, staleContent, residual: residual.length };
    return { facts, current };
  });
  return observations;
}

async function captureBaseline(api, observed, selections) {
  const mapped = new Map();
  for (const { index } of observed.datasets) {
    const mapping = await api.mapping(index);
    check(object(mapping), 'replacement-baseline-mapping-unknown');
    mapped.set(index, mapping);
  }
  return { observed, mapped, selections: new Map(selections) };
}

async function publicFileEvidence(product, observed, root, collection, path, term, bodyRows = []) {
  const { calls, outcome } = await product.observe('query',
    { collections: [collection], query: term, intent: 'identifier' });
  // These rows come from the committed group survey, not from public hits.
  const bodyDestinations = new Map();
  const bodyTraces = bodyRows.map((target) => {
    if (!bodyDestinations.has(target.index)) bodyDestinations.set(target.index, catalogSearch(calls, target));
    return { target, destination: bodyDestinations.get(target.index) };
  });
  const [selection] = calls.destinations;
  const expected = observed.datasets.filter((entry) => entry.root.directory === root);
  const destinations = selection?.result?.items;
  check(expected.length > 0 && calls.destinations.length === 1 && selection.args[0].size === 1 &&
    selection.args[0].has(root) && selection.requests.length === 2 &&
    selection.requests.every((request) => requestPage(request, catalog).complete) &&
    destinations?.length === expected.length && !selection.result.limited &&
    expected.every((item) => destinations.some((d) => d.root === root && d.index === item.index && d.run === item.run)),
    'public-file-destination-coverage');
  check(calls.fields.length === destinations.length && outcome.kind === 'succeeded', 'public-file-tool-incomplete');
  const result = outcome.data;
  const coverage = result.coverage;
  if (bodyTraces.length) report('Python body call limits', {
    candidateLimited: coverage.candidate_limit_reached,
    outputTruncated: coverage.output_truncated,
    postfiltered: coverage.postfilter_removals,
    failedLexical: coverage.failed_channels.includes('lexical'),
    failedNeural: coverage.failed_channels.includes('neural'),
    hitCount: result.hits.length,
    defaultHitLimit: 20,
    outputBytes: Buffer.byteLength(JSON.stringify(result)),
    outputByteLimit: 32000,
  });
  check(!coverage.exhaustive && !coverage.failed_channels.length && !coverage.candidate_limit_reached &&
    !coverage.output_truncated && !coverage.unavailable_channels.includes('lexical'), 'public-file-coverage-incomplete');
  const sources = [];
  let called = 0;
  let remaining = 1600;
  let missingNeural = false;
  for (const destination of destinations) {
    const fields = calls.fields.filter((entry) => entry.args[0] === destination);
    const [mapping] = fields[0]?.requests ?? [];
    const properties = mapping?.payload?.[destination.index]?.mappings?.properties;
    check(fields.length === 1 && fields[0].requests.length === 1 && mapping.path === mappingPath(destination.index) &&
      mapping.status === 200 && object(properties) && !mapping.payload.error && fields[0].result,
      'public-file-mapping-coverage');
    const choices = fields[0].result;
    check(isDeepStrictEqual(choices.lexical, ['body', 'impl', 'text', 'name', 'title'].filter((field) =>
      ['text', 'keyword', 'semantic_text'].includes(properties[field]?.type))) &&
      isDeepStrictEqual(choices.neural, ['body', 'impl', 'text'].filter((field) =>
        properties[field]?.type === 'semantic_text')), 'public-file-mapping-election');
    missingNeural ||= !choices.neural.length;
    const traces = bodyTraces.filter((item) => item.destination === destination);
    for (const trace of traces) {
      const bodyType = properties.body?.type;
      trace.mapped = ['text', 'keyword', 'semantic_text'].includes(bodyType) ? bodyType
        : bodyType === undefined ? 'absent' : 'other';
      trace.elected = choices.lexical.includes('body');
      trace.mapping = mapping.payload[destination.index].mappings;
    }
    for (const channel of ['lexical', 'neural']) {
      const electedFields = choices[channel];
      if (!electedFields.length) continue;
      called++;
      const searches = calls.search.filter(({ args }) => args[0] === destination && args[1] === channel);
      const search = searches[0];
      const budget = Math.min(200, remaining);
      check(searches.length === 1 && isDeepStrictEqual(search.args[2], electedFields) && search.args[3] === term &&
        budget > 0 && search.args[4] === budget && search.result && !search.result.limited &&
        search.requests.length === (channel === 'lexical' ? 1 : electedFields.length), 'public-file-search-coverage');
      const pages = search.requests.map((request) => requestPage(request, destination.index));
      check(pages.every((page) => page.complete && !page.atBudget), 'public-file-search-page-incomplete');
      const returned = pages.reduce((sum, page) => sum + page.count, 0);
      check(returned <= budget && returned === search.result.candidates.length, 'public-file-search-candidate-count');
      remaining -= returned;
      for (const [fieldOrder, request] of search.requests.entries()) {
        const expectedClauses = electedFields.map((field) => ({ match: { [field]: term } }));
        const query = channel === 'neural'
          ? { semantic: { field: electedFields[fieldOrder], query: term, k: request.body?.size } }
          : expectedClauses.length === 1 ? expectedClauses[0]
            : { bool: { should: expectedClauses, minimum_should_match: 1 } };
        const page = pages[fieldOrder];
        if (channel === 'lexical') {
          for (const trace of traces) {
            trace.request = request;
            trace.page = page;
            trace.budgetRemaining = remaining;
          }
          if (traces.length) report('Python body lexical page', {
            ...page, index: safeId(destination.index), mapped: traces[0].mapped,
            elected: traces[0].elected, budgetRemaining: remaining,
            requestedCommittedIndex: request.path === searchPath(destination.index),
          });
        }
        check(request.path === searchPath(destination.index) &&
          (channel !== 'lexical' || request.body.size === budget) &&
          isDeepStrictEqual(request.body.query, query) && isDeepStrictEqual(request.body._source, projectionKeys),
          'public-file-search-response-or-request-unknown');
        for (const [rowOrder, row] of request.payload.hits.hits.entries()) {
          const full = observed.docs.get(destination.index).find(({ _id }) => _id === row._id);
          const candidate = search.result.candidates.find(({ ordinal }) =>
            ordinal === rowOrder * search.requests.length + fieldOrder + 1);
          const trace = channel === 'lexical' ? traces.find(({ target }) => target.hit._id === row._id) : undefined;
          if (trace) {
            trace.nativeRank = rowOrder + 1;
            trace.wireMatches = isDeepStrictEqual(projectWire(trace.target.hit._source), row._source);
            if (!trace.wireMatches) continue; // Keep the divergent row for the bounded projection comparison.
            trace.candidate = candidate;
          }
          check(full && isDeepStrictEqual(projectWire(full._source), row._source) &&
            candidate?.channel === channel && candidate.root === root && isDeepStrictEqual(candidate.source, row._source),
            'public-file-wire-row-attribution');
          const projections = calls.project.filter((entry) => entry.candidate === candidate);
          check(projections.length === 1, 'public-file-caller-projection-unknown');
          const projection = projections[0];
          const projected = projection.result;
          const field = ['impl', 'body', 'text'].find((key) => typeof row._source[key] === 'string');
          if (trace) {
            trace.projection = projection;
            trace.field = field;
          }
          if (projected && member(projected, collection, path)) {
            check(field && projection.reads.some(({ permitted }) => permitted === join(project, path)),
              'public-file-projection-carrier-or-caller-unknown');
            const groups = new Map();
            for (const other of calls.project) {
              if (!other.result || other.result.excerpt !== projected.excerpt ||
                  !isDeepStrictEqual(other.result.memberships, projected.memberships)) continue;
              const key = fusionKey(other);
              if (!groups.has(key)) groups.set(key, new Set());
              groups.get(key).add(other.candidate.channel);
            }
            const matchingKeys = (hit) => [...groups].filter(([, channels]) =>
              channels.size === hit.channels.length && hit.channels.every((value) => channels.has(value)));
            const publicMatches = result.hits.filter((hit) => hit.excerpt === projected.excerpt &&
              isDeepStrictEqual(hit.memberships, projected.memberships) &&
              matchingKeys(hit).some(([key]) => key === fusionKey(projection)));
            check(publicMatches.length <= 1 && publicMatches.every((hit) => matchingKeys(hit).length === 1),
              'public-file-fusion-identity-ambiguous');
            const [fused] = publicMatches;
            if (fused) {
              check(fused.rank === result.hits.indexOf(fused) + 1 && fused.channels.includes(channel),
                'public-file-channel-or-rank-unknown');
            }
            if (trace) trace.hit = fused;
            sources.push({ channel, field, electedCarrierQueried: electedFields.includes(field),
              hit: fused, marker: projected.excerpt.includes(term),
              fieldContainsMarker: row._source[field].includes(term), index: destination.index,
              row: row._id, run: destination.run });
          }
        }
      }
    }
  }
  check(called === calls.search.length && called > 0 &&
    coverage.unavailable_channels.includes('neural') === missingNeural,
    'public-file-channel-coverage');
  const hits = result.hits.filter((hit) => member(hit, collection, path));
  const wireDivergence = bodyTraces.some(({ wireMatches }) => wireMatches === false);
  check(wireDivergence || hits.every((hit) => hit.channels.every((channel) =>
    sources.some((source) => source.hit === hit && source.channel === channel))), 'public-file-hit-unattributed');
  const positives = sources.filter((source) => source.hit && source.channel === 'lexical' &&
    source.electedCarrierQueried && source.marker && source.fieldContainsMarker);
  const staleExcerpt = hits.some((hit) => hit.excerpt.includes(term));
  report('Compiled file evidence', { path, complete: true, selectedDestinations: destinations.length, memberHits: hits.length,
    positiveLexical: positives.length > 0, markerInMemberExcerpt: staleExcerpt,
    sources: sources.map(({ hit, index, row, run, ...source }) =>
      ({ ...source, index: safeId(index), row: safeId(row), run: safeId(run), publicRank: hit?.rank ?? null })) });
  return { positive: positives[0]?.hit, positives, staleExcerpt, bodyTraces };
}

// The public rc.105 server routes the concrete ES search into Index::search.
// check_buildable_query rewrites short-form Match to keyword Term (also under
// Bool); the exact columnar, postings and typed-scan paths agree for this shape.
// Accept only the explicit autoindex mapping/settings and ordinary ASCII scalar
// for which these comparisons apply. Do not infer postings from a refresh.
function keywordEligibility(trace, settingsReply, term) {
  const { target, mapping, request } = trace;
  const properties = mapping.properties;
  const source = target.hit._source;
  const scalar = source.body;
  const settings = settingsReply?.[target.index]?.settings?.index;
  const settingsKnown = object(settings) && Object.keys(settingsReply).length === 1 &&
    settings.provided_name === target.index &&
    !Object.keys(settings).some((k) => /^(?:index\.)?(?:mapping|analysis|(?:default|final)_pipeline)(?:\.|$)/u.test(k) && k !== 'analysis');
  const analysis = settings?.analysis;
  const defaultType = analysis?.analyzer?.default?.type;
  const plainAnalysis = analysis === undefined ||
    (['standard', 'code'].includes(defaultType) &&
      isDeepStrictEqual(analysis, { analyzer: { default: { type: defaultType } } }));
  // dataset_mapping_body declares no copy_to (including to a missing source
  // field), synthetic source or per-field value transformations.
  const anyCopyTo = (value) => object(value) &&
    (Object.hasOwn(value, 'copy_to') || Object.values(value).some(anyCopyTo));
  const mappingKnown = isDeepStrictEqual(properties.body, { type: 'keyword' }) &&
    mapping._source === undefined && !anyCopyTo(properties);
  const ordinaryScalar = typeof scalar === 'string' && scalar.length <= 4096 &&
    /^[\t\n\r\x20-\x7e]+$/u.test(scalar) && !scalar.includes('/') &&
    /[a-zA-Z]/u.test(scalar) && /^[a-z]+$/u.test(term) &&
    scalar.includes(term) && scalar !== term;
  // extract/code.rs:extract decodes the whole fixture file as UTF-8;
  // emit_code_doc copies that text into the file document's body, not the
  // symbol document's impl. The journal already bound these fixture bytes
  // to the selected group. Check the returned scalar, including its final LF.
  const fixture = fixtureBytes.get(modulePath);
  const exactFileBody = ordinaryScalar && target.root.directory === 'src' &&
    source.ax_locator === 'code' && source.language === 'python' &&
    source.ax_file === target.group.content_id && pathMatches(source, modulePath, 'src') &&
    !!fixture && Buffer.from(scalar, 'utf8').equals(fixture);
  const alternatives = request.body.query.bool.should
    .map(({ match }) => Object.keys(match)[0]).filter((name) => name !== 'body');
  const otherClauses = alternatives.map((name) => {
    const property = properties[name];
    const type = property?.type;
    const value = source[name];
    const plain = ['keyword', 'text', 'semantic_text'].includes(type) &&
      isDeepStrictEqual(property, { type });
    // No dotted fields or aliases. For built-in standard/code, tokenization
    // and delimiter splitting only select substrings before lowercasing; the
    // stored-scan phrase tokens cannot introduce this ASCII marker either.
    const reason = !plain ? null : !Object.hasOwn(source, name) ? 'absent'
      : typeof value !== 'string' || !/^[\t\n\r\x20-\x7e]+$/u.test(value) ? null
      : type === 'keyword' && value !== term ? 'whole-value-differs'
      : type === 'text' && !value.toLowerCase().includes(term) ? 'no-token-substring'
      : null;
    return { field: name, reason };
  });
  return { mappingKnown, settingsKnown, plainAnalysis, ordinaryScalar, exactFileBody, otherClauses,
    eligible: mappingKnown && settingsKnown && plainAnalysis && exactFileBody &&
      otherClauses.every(({ reason }) => reason !== null) };
}

async function explainBodyProbe(api, product, traces, collection, path, term) {
  // At most one comparison per implicated actual request. Never substitute it
  // for the compiled response or widen both query and projection.
  const diagnostics = new Map();
  const missingBodyTargets = [];
  const outcomes = [];
  for (const trace of traces) {
    const { target, request, page, projection, candidate, hit, field } = trace;
    const source = candidate?.source;
    const lexicalClause = request?.body?.query?.bool?.should?.find((clause) => clause.match?.body === term);
    let diagnostic = null;
    let isolatedRequest;
    if (trace.wireMatches === false ||
        (page?.complete && !page.atBudget && !trace.nativeRank && trace.elected && lexicalClause)) {
      if (!diagnostics.has(request)) {
        // If another target on this page already has a wire divergence, that
        // actual returned ID is the more specific discriminator.
        const differentProjection = traces.some((item) => item.request === request && item.wireMatches === false);
        const body = differentProjection ? { ...request.body, _source: true } : { ...request.body, query: lexicalClause };
        diagnostics.set(request, {
          kind: differentProjection ? 'same-query-full-source' : 'body-clause-same-projection',
          body,
          page: await api.search(target.index, body),
        });
      }
      const comparison = diagnostics.get(request);
      const alternate = comparison.page.facts.complete
        ? comparison.page.rows.find(({ _id }) => _id === target.hit._id)
        : undefined;
      diagnostic = {
        kind: comparison.kind, ...comparison.page.facts,
        targetId: comparison.page.facts.complete ? !!alternate : null,
        stableSource: alternate ? isDeepStrictEqual(alternate._source,
          comparison.kind === 'same-query-full-source' ? target.hit._source : projectWire(target.hit._source)) : null,
      };
      if (!trace.nativeRank && page.complete && !page.atBudget &&
          comparison.kind === 'body-clause-same-projection' && diagnostic.complete &&
          !diagnostic.atBudget && diagnostic.targetId === false) {
        isolatedRequest = comparison.body;
      }
    }
    const axFile = typeof source?.ax_file === 'string' && source.ax_file === target.group.content_id &&
      /^axf2-[a-f0-9]{32}-[a-f0-9]+(?:-collision-[a-f0-9]{32})?$/u.test(source.ax_file);
    const locator = typeof source?.ax_locator === 'string' && source.ax_locator.length > 0;
    const alias = source && pathMatches(source, path, target.root.directory);
    const readable = projection?.reads.some(({ path: requested, permitted }) =>
      requested === join(project, path) && permitted === requested && !product.inspectAgentReadPath(permitted).blocked);
    let containedOriginal = false;
    if (readable) {
      const absolute = join(project, path);
      try {
        await access(absolute, constants.R_OK);
        containedOriginal = await realpath(absolute) === absolute && (await stat(absolute)).isFile();
      } catch { /* Unknown exact original; no alternate discovery. */ }
    }
    const logicalView = projection?.selected.length === 1 && projection.selected.some((view) =>
      view.name === collection && view.directory === target.root.directory &&
      isDeepStrictEqual(view.include, ['**']) && !view.exclude.length);
    const projectedMember = !!projection?.result && member(projection.result, collection, path);
    const markerInCarrier = typeof source?.[field] === 'string' && source[field].includes(term);
    const excerptExact = typeof source?.[field] === 'string' &&
      projection?.result?.excerpt === source[field] &&
      projection.result.transformed === false && projection.result.excerpt_truncated === false;
    const attributable = axFile && locator && alias && containedOriginal && logicalView && projectedMember &&
      excerptExact && !!hit && hit.excerpt === source[field] &&
      hit.transformed === false && hit.excerpt_truncated === false && hit.channels.includes('lexical');
    const markerInExcerpt = hit?.excerpt.includes(term) ?? false;
    let decision = 'unknown';
    let boundary = null;
    if (!trace.elected) boundary = 'body-field-not-elected';
    else if (!page?.complete || page.atBudget) boundary = 'lexical-response-incomplete-or-capped';
    else if (!trace.nativeRank) {
      boundary = diagnostic?.targetId && diagnostic.kind === 'body-clause-same-projection'
        ? 'unsaturated-compound-omits-isolated-clause-id' : 'lexical-target-id-absent';
    } else if (!trace.wireMatches) boundary = 'lexical-wire-source-divergence';
    else if (!projectedMember) boundary = 'candidate-not-projected-to-exact-member';
    else if (!hit) boundary = 'projected-member-not-in-ranked-output';
    else if (attributable && markerInCarrier && markerInExcerpt) decision = 'positive';
    else if (attributable && field === 'impl' && !markerInCarrier && !markerInExcerpt &&
        source.body.includes(term)) decision = 'miss-impl-excerpt-precedes-body';
    else boundary = 'projected-excerpt-omission-unaccounted';
    const facts = {
      index: safeId(target.index), row: safeId(target.hit._id), group: safeId(target.group.content_id),
      mapped: trace.mapped, elected: trace.elected, actualIndex: !!request && request.path === searchPath(target.index),
      bodyClause: !!lexicalClause || request?.body?.query?.match?.body === term,
      sourceProjected: isDeepStrictEqual(request?.body?._source, projectionKeys),
      budgetRemaining: trace.budgetRemaining ?? null, page: page ?? null,
      nativeRank: trace.nativeRank ?? null, wireMatches: trace.wireMatches ?? null,
      axFile, locator, exactAlias: !!alias, readable: !!readable, containedOriginal, logicalView: !!logicalView,
      projectedMember,
      field: field ?? null, markerInCarrier, excerptExact, markerInExcerpt,
      transformed: projection?.result?.transformed ?? null, clipped: projection?.result?.excerpt_truncated ?? null,
      fusion: projection?.result ? safeId(fusionKey(projection)) : null,
      ordinal: candidate?.ordinal ?? null, lexicalWeight: candidate ? 2 : null, publicRank: hit?.rank ?? null,
      diagnostic, wholeValue: null, boundary, decision,
    };
    if (isolatedRequest) missingBodyTargets.push({ trace, facts, isolatedRequest });
    outcomes.push({ facts, hit: decision === 'positive' ? hit : undefined });
  }
  // Decide after classifying every row: this observation has one control
  // budget, not one per row or concrete index. Do not pick among ambiguous rows.
  if (missingBodyTargets.length > 1) {
    for (const { facts } of missingBodyTargets) {
      facts.boundary = 'multiple-missing-body-targets-require-separate-controls';
    }
  } else if (missingBodyTargets.length === 1) {
    const [{ trace, facts, isolatedRequest }] = missingBodyTargets;
    const { target } = trace;
    const eligibility = keywordEligibility(trace, await api.settings(target.index), term);
    facts.wholeValue = { eligibility, control: null, explained: false };
    if (eligibility.eligible) {
      // Only substitute the isolated Match text, using actual row data.
      const control = await api.search(target.index, {
        ...isolatedRequest, query: { match: { body: target.hit._source.body } },
      });
      const row = control.facts.complete
        ? control.rows.find(({ _id }) => _id === target.hit._id) : undefined;
      const stableSource = !!row && isDeepStrictEqual(row._source, projectWire(target.hit._source));
      const explained = control.facts.complete && !control.facts.atBudget && stableSource;
      facts.wholeValue.control = { ...control.facts, targetId: control.facts.complete ? !!row : null, stableSource };
      facts.wholeValue.explained = explained;
      if (explained) {
        facts.boundary = null;
        facts.decision = 'miss-keyword-requires-whole-value';
      }
    }
  }
  return outcomes;
}

async function probeReplacement(api, product, observed, comparison, surveyed) {
  const { root, collection, path, oldTerm, newTerm, target } = comparison;
  const bodyRows = comparison === pythonReplacement ? surveyed.flatMap(({ rows, ...dataset }) =>
    rows.filter(({ _source }) => typeof _source.body === 'string' && _source.body.includes(newTerm))
      .map((hit) => ({ ...dataset, hit }))) : [];
  const current = await publicFileEvidence(product, observed, root, collection, path, newTerm, bodyRows);
  const old = await publicFileEvidence(product, observed, root, collection, path, oldTerm);
  const body = bodyRows.length ? await explainBodyProbe(api, product, current.bodyTraces, collection, path, newTerm) : [];
  const positive = comparison === pythonReplacement ? body.find(({ hit }) => hit)?.hit
    : target ? current.positives.find(({ index, row }) => index === target.index && row === target.hit._id)?.hit
      : current.positive;
  const memberPath = positive?.memberships.find((m) => m.collection === collection && m.path === path)?.path;
  const read = memberPath ? await product.invoke('read', { path: memberPath }) : null;
  const originalRead = read?.kind === 'succeeded' &&
    read.data.content?.content === fixtureBytes.get(path).toString('utf8');
  return { current: !!positive, stalePublic: old.staleExcerpt, originalRead: !!originalRead,
    body: body.map(({ facts }) => facts) };
}

async function concludeReplacements(session, api, product, before, after, selections, comparisons) {
  const surveyed = await replacementSurvey(api, before, after, selections, comparisons);
  const native = surveyed.map(({ facts }) => facts);
  const publicEvidence = [];
  try {
    for (const [i, comparison] of comparisons.entries()) {
      publicEvidence.push(await probeReplacement(api, product, after, comparison, surveyed[i].current));
    }
  } catch (error) {
    if (error instanceof Blocked) await closedBoundary(session);
    throw error;
  }
  await closedBoundary(session);
  report('Replacement outcome', { native, public: publicEvidence });
  check(native.every(({ known, beforeMatched, newMarkerWasAbsentForFile }) =>
    known && beforeMatched && newMarkerWasAbsentForFile), 'native-replacement-attribution-unknown');
  check(native.every(({ afterMatched, staleContent, residual }) => afterMatched && !staleContent && !residual),
    'native-changed-file-selection-did-not-converge');
  for (const [i, { current, stalePublic, originalRead, body }] of publicEvidence.entries()) {
    check(!stalePublic, 'compiled-stale-file-excerpt');
    if (comparisons[i] === pythonReplacement) {
      check(body.length && body.every(({ decision }) => decision !== 'unknown'),
        'compiled-python-body-invocation-unexplained');
      check(!current || originalRead, 'compiled-python-body-original-read');
    } else {
      check(current && originalRead, 'compiled-current-file-reference-or-read');
    }
  }
}

async function completeLexicalCall(product, collection, term) {
  const { calls, outcome } = await product.observe('query',
    { collections: [collection], query: term, intent: 'identifier' });
  const [catalogue] = calls.destinations;
  check(calls.destinations.length === 1 && catalogue.result && !catalogue.result.limited &&
    catalogue.requests.length === 2 && catalogue.requests.every((request) => requestPage(request, catalog).complete),
  'lexical-call-catalogue-incomplete');
  const lexical = calls.search.filter((call) => call.args[1] === 'lexical');
  check(lexical.length > 0 && lexical.every(({ args: [destination], result, requests }) =>
    result && !result.limited && requests.length === 1 &&
    requestPage(requests[0], destination.index).complete), 'lexical-call-native-response-incomplete');
  return outcome;
}

async function lexicalOnly(api, observed, product) {
  const selected = elected(observed, 'tiny', tinyOriginal, tinyMarker, 'body');
  const mapping = await api.mapping(selected.index);
  const rows = observed.docs.get(selected.index).filter(({ _source }) => pathMatches(_source, tinyOriginal, 'tiny'));
  check(object(mapping) && ['text', 'keyword'].includes(mapping.body?.type) &&
    Object.values(mapping).every((field) => !['semantic_text', 'dense_vector'].includes(field.type)) &&
    observed.datasets.filter((item) => item.root.directory === 'tiny').length === 1 &&
    rows.length > 0 && rows.every(({ _source }) => !Object.keys(_source).some((key) => key.endsWith('_vector'))),
  'lexical-only-native-mapping-or-rows');
  const { result, hit } = await referenceAndRead(product, 'tiny', tinyOriginal, tinyMarker);
  check(isDeepStrictEqual(hit.channels, ['lexical']) && result.coverage.unavailable_channels.includes('neural') &&
    result.collections.find(({ name }) => name === 'tiny')?.limitations.includes('semantic_fields_absent'),
  'lexical-only-compiled-attribution');
}

const consoleBase = '/_xerj-console';
const knowledgePath = `${consoleBase}/api/v1/knowledge`;

async function withConsole(commands, engine, callback) {
  check(await engineSockets(engine), 'console-engine-listener-ownership');
  const claim = join(dirname(commands.engine_key), 'owner-claim.txt');
  const meta = await stat(claim);
  check(meta.isFile() && meta.size > 0 && meta.size <= 4096 &&
    Date.now() - meta.mtimeMs >= 0 && Date.now() - meta.mtimeMs < 25 * 60 * 1000,
  'console-private-claim-unavailable');
  const claims = (await text(claim)).split('\n').filter((line) => line.startsWith('http'));
  check(claims.length === 1, 'console-private-claim-framing');
  const url = new URL(claims[0]);
  const setup = `${consoleBase}/setup`;
  check(url.href === claims[0] && url.origin === consoleOrigin && url.pathname === setup &&
    !url.username && !url.password && !url.search && /^#token=[A-Za-z0-9_-]{43}$/u.test(url.hash),
  'console-claim-origin-path-or-fragment');

  const { chromium } = await import('playwright');
  browserSettled = false;
  let browser;
  try {
    // The browser has no outside interface or inherited authority. With nested
    // userns disabled, bwrap is the isolation boundary, not Chromium's sandbox.
    browser = await chromium.launch({
      executablePath: chromiumExecutable, env, headless: true, chromiumSandbox: false, timeout: 30000,
      args: ['--disable-breakpad', '--disable-crash-reporter'],
    });
    check(browser.version() === '161.0.8219.4', 'chromium-version');
    const browserCall = (promise) => deadline(promise, 12000, 'console-browser-operation-timeout');
    const context = await browserCall(browser.newContext({ serviceWorkers: 'block' }));
    const redeem = `${consoleBase}/api/v1/auth/magic/redeem`;
    const begin = `${consoleBase}/api/v1/auth/passkey/begin`;
    const finish = `${consoleBase}/api/v1/auth/passkey/finish`;
    // Allow the served setup and its actual same-origin enrollment only.
    // Prevent outside fonts and the post-enrollment SPA making its own GET.
    await browserCall(context.route('**/*', (route) => {
      const request = route.request();
      const address = new URL(request.url());
      const permitted = address.origin === consoleOrigin &&
        ((request.method() === 'GET' && (address.pathname === setup ||
          address.pathname.startsWith(`${consoleBase}/assets/`) ||
          address.pathname === `${consoleBase}/src/xerj-console-auth.js`)) ||
          (request.method() === 'POST' && [redeem, begin, finish].includes(address.pathname)));
      return permitted ? route.continue() : route.abort();
    }));
    const page = await browserCall(context.newPage());
    page.setDefaultTimeout(12000);
    const cdp = await browserCall(context.newCDPSession(page));
    await browserCall(cdp.send('WebAuthn.enable'));
    const { authenticatorId } = await browserCall(cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
        hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    }));
    check(typeof authenticatorId === 'string' && authenticatorId.length > 0, 'console-virtual-authenticator');
    const responseFrom = (path) => page.waitForResponse((response) =>
      response.url() === `${consoleOrigin}${path}` && response.request().method() === 'POST');
    const [redeemed, served] = await Promise.all([
      responseFrom(redeem),
      page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 12000 }),
    ]);
    check(served?.status() === 200 && redeemed.status() === 200, 'console-setup-or-magic-redemption');
    await page.waitForURL(`${consoleOrigin}${setup}`);
    await page.locator('#email').fill('owner@example.test');
    await page.locator('#display').fill('Fixture Owner');
    const [began, finished] = await Promise.all([
      responseFrom(begin), responseFrom(finish), page.locator('#btn-enrol').click(),
    ]);
    check(began.status() === 200 && finished.status() === 200, 'console-passkey-enrollment');
    await page.locator('#step-done').waitFor({ state: 'visible' });
    // The public server's passkey creation options discourage resident keys.
    // Keep its options unchanged: the CTAP2 device supports them but we do not
    // assert that this particular credential is discoverable.
    const cookies = (await browserCall(context.cookies(`${consoleOrigin}${knowledgePath}`))).filter(({ name }) =>
      name === 'xerj_session');
    check(cookies.length === 1 && cookies[0].domain === 'localhost' &&
      cookies[0].path === consoleBase && cookies[0].httpOnly && cookies[0].value.length > 0,
    'console-enrolled-session-cookie');
    report('Console enrollment', { originMatched: true, servedSetup: true,
      ctap2WithResidentKeySupport: true, sessionCookie: true });
    return await callback(async () => {
      // This BrowserContext's request client shares its browser cookies; no
      // engine key, seeded session, trace, or Console application-side fanout.
      const response = await context.request.get(`${consoleOrigin}${knowledgePath}`, {
        timeout: 15000, maxRedirects: 0, maxRetries: 0,
      });
      check(response.status() === 200 && response.url() === `${consoleOrigin}${knowledgePath}`,
        'console-knowledge-response');
      const bytes = await browserCall(response.body());
      check(bytes.length > 0 && bytes.length <= 2 * 1024 * 1024, 'console-knowledge-body-bound');
      return JSON.parse(bytes.toString('utf8')).data;
    });
  } finally {
    if (browser) {
      await deadline(browser.close(), 12000, 'browser-close-timeout');
      browserSettled = true;
    }
  }
}

function consoleElection(information, destination, field, mapping, catalogue) {
  const datasets = information?.datasets;
  check(information?.catalog === true && Array.isArray(datasets) && datasets.length > 0 &&
    datasets.every((row) => indexName(row?.index) && Number.isSafeInteger(row.records) && row.records >= 0 &&
      (row.semantic_field === null || typeof row.semantic_field === 'string')) &&
    information.totals?.datasets === datasets.length && datasets.length === catalogue.length,
  'console-knowledge-dataset-framing');
  const sameCatalog = datasets.every((entry) => catalogue.some(({ index, run, row }) =>
    entry.index === index && entry.run_id === run &&
    entry.records === row.record_count &&
    entry.semantic_field === (row.semantic_field || null))) &&
    new Set(datasets.map(({ index, run_id }) => JSON.stringify([index, run_id]))).size === datasets.length;
  const ordered = datasets.every((row, i) => !i || datasets[i - 1].records > row.records ||
    (datasets[i - 1].records === row.records && datasets[i - 1].index <= row.index));
  // Match knowledge.rs's first nonempty field, even if later datasets would match.
  const elected = datasets.find((row) => row.semantic_field !== null && row.semantic_field !== '');
  const matchingPair = elected?.index === destination.index && elected.semantic_field === field;
  const semantic = Array.isArray(information.capabilities)
    ? information.capabilities.filter(({ id }) => id === 'semantic') : [];
  const declared = mapping[field];
  const companion = declared.target_field ?? `${field}_vector`;
  const effectiveDim = declared.dimensions ?? declared.dims ?? 384;
  const similarity = declared.similarity ?? 'cosine';
  // GET _mapping deliberately hides an engine-generated companion. Its exact
  // target comes from mapping's semantic contract (explicit or <field>_vector).
  const blurb = semantic.length === 1 ? semantic[0].blurb : null;
  const active = typeof blurb === 'string' && blurb ===
    `Semantic and hybrid over \`${field}\` → \`${companion}\`: 384-D · ${similarity}` +
    ' · neural BERT (built-in, candle) — one vector per embedded document, embedded by that same backend at ingest.';
  report('Console semantic capability', { datasetCount: datasets.length, sameCatalog, ordered, matchingPair,
    mappedCompanionAndActiveBuiltin384: effectiveDim === 384 && active });
  check(sameCatalog && ordered && matchingPair, 'console-first-elected-semantic-pair');
  check(effectiveDim === 384 && active, 'console-active-resolved-built-in-embedder');
}

const rowIdentity = (observation) => new Map([...observation.docs].map(([index, rows]) =>
  [index, new Map(rows.map((row) => [row._id, row._source]))]));

async function semanticWitness(api, descriptor, session, commands, product) {
  const stable = () => closedBoundary(session);
  const before = await snapshot(api, descriptor);
  const target = elected(before, 'concepts', semanticOriginal, semanticMarker, 'body');
  const mapping = await api.mapping(target.index);
  const field = target.row.semantic_field;
  check(typeof field === 'string' && mapping?.[field]?.type === 'semantic_text' &&
    typeof target.hit._source[field] === 'string' && target.hit._source[field].includes(semanticMarker),
  'inferred-semantic-source-carrier');
  await withConsole(commands, session.engine, async (knowledge) => {
    await stable();
    stage = 'actual compiled semantic row attribution';
    const term = 'abort solitary transaction daemon persists';
    const { calls, outcome } = await product.observe('query', { collections: ['concepts'], query: term, intent: 'conceptual' });
    const destination = catalogSearch(calls, target);
    const fields = calls.fields.find((call) => call.args[0] === destination);
    const [mappingRequest] = fields?.requests ?? [];
    check(mappingRequest?.path === mappingPath(target.index) && mappingRequest.status === 200 &&
      isDeepStrictEqual(mappingRequest.payload?.[target.index]?.mappings?.properties, mapping) &&
      fields.result?.neural.includes(field), 'compiled-semantic-mapping-selection');
    const search = calls.search.find((call) => call.args[0] === destination && call.args[1] === 'neural');
    const requests = search?.requests.filter(({ body }) => body?.query?.semantic?.field === field);
    check(requests?.length === 1 && isDeepStrictEqual(search.args[2], fields.result.neural) &&
      search.args[3] === term, 'compiled-semantic-field-request');
    const [request] = requests;
    const facts = requestPage(request, target.index);
    const wire = facts.framed ? request.payload.hits.hits.find((row) => row._id === target.hit._id) : undefined;
    report('Compiled semantic wire', { ...facts, expectedTarget: request.path === searchPath(target.index),
      mappedFieldSelected: true, targetIdSeen: facts.framed ? !!wire : null });
    check(request.path === searchPath(target.index) && Object.keys(request.body.query).length === 1 &&
      isDeepStrictEqual(request.body.query.semantic, { field, query: term, k: request.body.size }) &&
      isDeepStrictEqual(request.body._source, projectionKeys), 'compiled-semantic-target-or-request-shape');
    check(facts.complete && wire && isDeepStrictEqual(wire._source, projectWire(target.hit._source)),
      'compiled-semantic-target-absent-or-response-unknown');
    const rowNo = request.payload.hits.hits.indexOf(wire);
    const fieldNo = search.requests.indexOf(request);
    const ordinal = rowNo * search.requests.length + fieldNo + 1;
    const candidate = search.result?.candidates.find((item) => item.ordinal === ordinal);
    check(candidate?.channel === 'neural' && candidate.root === 'concepts' &&
      isDeepStrictEqual(candidate.source, wire._source), 'compiled-semantic-candidate');
    const projected = calls.project.find((item) => item.candidate === candidate)?.result;
    check(projected && member(projected, 'concepts', semanticOriginal) &&
      projected.excerpt.includes(semanticMarker), 'compiled-semantic-file-projection');
    check(calls.project.filter(({ candidate: item, result }) => item.channel === 'neural' && result &&
      isDeepStrictEqual(result.memberships, projected.memberships) && result.excerpt === projected.excerpt).length === 1,
    'compiled-semantic-file-projection-ambiguous');
    const result = outcome.kind === 'succeeded' ? outcome.data : undefined;
    const hits = result?.hits.filter((hit) => hit.channels.includes('neural') &&
      isDeepStrictEqual(hit.memberships, projected.memberships) && hit.excerpt === projected.excerpt);
    report('Compiled semantic output', { projectedExactOriginal: true,
      matchingNeuralHits: hits?.length ?? null, neuralFailed: result?.coverage.failed_channels.includes('neural') ?? null });
    check(hits?.length === 1 && !result.coverage.failed_channels.includes('neural') &&
      !result.coverage.candidate_limit_reached, 'compiled-semantic-channel-or-membership');
    await stable();
    passed();
    stage = 'same authenticated Console response and active paired embedder';
    consoleElection(await knowledge(), destination, field, mapping, before.datasets);
    check(isDeepStrictEqual(await api.mapping(target.index), mapping) &&
      isDeepStrictEqual(rowIdentity(await snapshot(api, descriptor)), rowIdentity(before)),
    'semantic-catalog-mapping-or-corpus-not-stable');
    await stable();
  });
  await stable();
}

const txtReplacement = { root: 'docs', collection: 'docs', path: original,
  oldTerm: marker, newTerm: 'nectarafter', oldField: 'text', newField: 'text' };
const pythonReplacement = { root: 'src', collection: 'code', path: modulePath,
  oldTerm: 'birchbefore', newTerm: 'birchafter', oldField: 'body', newField: 'body' };
const siblingReplacement = { root: 'src', collection: 'code', path: siblingPath,
  oldTerm: 'birchsiblingbefore', newTerm: 'birchsiblingafter', oldField: 'body', newField: 'body' };
const semanticReplacement = { root: 'concepts', collection: 'concepts', path: semanticOriginal,
  oldTerm: semanticMarker, newTerm: 'amberoffline', oldField: 'body', newField: 'body' };

async function pythonAndSiblingWitness(session, api, product, baseline, observed, selections) {
  const oldCode = elected(baseline.observed, 'src', modulePath, 'birchbefore', 'body');
  const oldSibling = elected(baseline.observed, 'src', siblingPath, 'birchsiblingbefore', 'body');
  const added = elected(observed, 'src', modulePath, 'birchfunction', 'impl');
  const sibling = elected(observed, 'src', siblingPath, 'birchsiblingafter', 'body');
  const mapped = await api.mapping(added.index);
  check(added.index === oldCode.index && sibling.index === oldSibling.index &&
    ['text', 'keyword'].includes(mapped?.code?.type) &&
    ['text', 'keyword', 'semantic_text'].includes(mapped?.impl?.type) &&
    typeof added.hit._source.code === 'string' && added.hit._source.code.includes('def cancel_request():'),
  'incremental-scalar-impl-body-or-sibling');
  check(committedRows(observed, selections, 'src', modulePath).some(({ index, rows }) =>
    index === added.index && rows.some(({ _id }) => _id === added.hit._id) &&
    rows.some(({ _source }) => typeof _source.body === 'string' && _source.body.includes('birchafter'))),
  'python-function-and-body-committed-destination');
  const fnEvidence = await publicFileEvidence(product, observed, 'src', 'code', modulePath, 'birchfunction');
  const fn = fnEvidence.positives.find(({ index, row, field }) =>
    index === added.index && row === added.hit._id && field === 'impl')?.hit;
  check(fn?.excerpt.trimStart().startsWith('def cancel_request():'), 'incremental-compiled-impl-reference');
  const fnRead = await product.invoke('read', {
    path: fn.memberships.find((item) => item.collection === 'code' && item.path === modulePath).path,
  });
  const originalCode = fnRead.kind === 'succeeded' ? fnRead.data.content?.content : null;
  check(originalCode === afterCode, 'incremental-compiled-function-and-body-original-read');
  await concludeReplacements(session, api, product, baseline, observed, selections,
    [pythonReplacement, { ...siblingReplacement, target: sibling }]);
}

async function remainingJourney({ api, descriptor, commands, key, session, initialAliases, target, product, selections }) {
  stage = 'initial symlink indexing exclusion and directory subscriptions';
  let observed = await confirmNoFollow(api, descriptor, session, initialAliases, 'initialcontrol', undefined);
  committedRows(observed, selections, 'docs', initialAliases.controlPath);
  await closedBoundary(session);
  passed();

  stage = 'initially empty skills root';
  const empty = await product.invoke('list', {});
  const skills = empty.kind === 'succeeded' ? empty.data.collections.find(({ name }) => name === 'skills') : null;
  check(skills?.queryability === 'initializing' && skills.coverage === 'unknown' &&
    !observed.datasets.some(({ root }) => root.directory === skillsRoot) &&
    selections.get(skillsRoot).bytes === null, 'initial-skills-root-not-empty');
  await closedBoundary(session);
  passed();

  stage = 'lexical-only native and compiled evidence';
  await lexicalOnly(api, observed, product);
  await closedBoundary(session);
  passed();

  stage = 'watched nested TXT replacement and exact compiled read';
  const txtBaseline = await captureBaseline(api, observed, selections);
  await change(session, 'docs', () => put(original, shortNote(txtReplacement.newTerm)));
  await attributePass(session, descriptor, selections, 'docs', [original]);
  const edited = await establishTxt(api, descriptor, original, txtReplacement.newTerm);
  check(edited.index === target.index, 'watched-txt-destination-changed');
  observed = await snapshot(api, descriptor);
  await concludeReplacements(session, api, product, txtBaseline, observed, selections, [{ ...txtReplacement, target: edited }]);
  passed();

  stage = 'inferred semantic mapping and fresh Console session';
  await semanticWitness(api, descriptor, session, commands, product);
  await onlyProcesses(...owners);
  await closedBoundary(session);
  passed();

  stage = 'new live symlinks and positive post-sync directory subscription';
  let live;
  const beforeLive = session.accounted.get('docs');
  await change(session, 'docs', async () => {
    live = await plantAliases('live', 'livecontrol');
  }, true);
  await attributePass(session, descriptor, selections, 'docs', [live.controlPath]);
  observed = await confirmNoFollow(api, descriptor, session, live, 'livecontrol', beforeLive);
  committedRows(observed, selections, 'docs', live.controlPath);
  const liveBaseline = await captureBaseline(api, observed, selections);
  const liveReplacement = { root: 'docs', collection: 'docs', path: live.controlPath,
    oldTerm: 'livecontrol', newTerm: 'livethirdcontrol', oldField: 'body', newField: 'body' };
  await closedBoundary(session);
  passed();

  stage = 'new outside child behind the live directory alias';
  await change(session, 'docs', async () => {
    const child = 'live-later-outside-child.md';
    await writeFile(join(live.outsideDirectory, child), shortMarkdown('livethirdcanary'));
    canaries.push(child, join(live.outsideDirectory, child), join(live.aliasDirectory, child), 'livethirdcanary');
    await put(live.controlPath, shortMarkdown('livethirdcontrol'));
  });
  await attributePass(session, descriptor, selections, 'docs', [live.controlPath]);
  observed = await confirmNoFollow(api, descriptor, session, live, 'livethirdcontrol', null);
  await concludeReplacements(session, api, product, liveBaseline, observed, selections, [liveReplacement]);
  passed();

  stage = 'first Python function and overlapping sibling edit';
  const oldCode = elected(observed, 'src', modulePath, 'birchbefore', 'body');
  const oldSibling = elected(observed, 'src', siblingPath, 'birchsiblingbefore', 'body');
  const oldMapping = await api.mapping(oldCode.index);
  const codeBaseline = await captureBaseline(api, observed, selections);
  check(object(oldMapping) && oldCode.index === oldSibling.index && !Object.hasOwn(oldMapping, 'code') &&
    observed.docs.get(oldCode.index).filter(({ _source }) => pathMatches(_source, modulePath, 'src'))
      .every(({ _source }) => !Object.hasOwn(_source, 'code') && !Object.hasOwn(_source, 'impl')),
  'incremental-symbol-free-same-destination-baseline');
  await change(session, 'src', () => Promise.all([
    put(modulePath, afterCode), put(siblingPath, 'birchsiblingafter\n'),
  ]));
  await attributePass(session, descriptor, selections, 'src', [modulePath, siblingPath]);
  observed = await snapshot(api, descriptor);
  await pythonAndSiblingWitness(session, api, product, codeBaseline, observed, selections);
  report('Incremental result', { sameDestination: true, newScalarAndBody: true,
    siblingConverged: true, sameValidatedCommit: true, exactSchedulingClaimed: false });
  passed();

  stage = 'late population of the initially empty skills root';
  await change(session, skillsRoot, async () => {
    await mkdir(join(project, dirname(lateOriginal)));
    await put(lateOriginal, '# Cedar helper\nlatepopulation cancels only one active operation.\n');
  });
  await attributePass(session, descriptor, selections, skillsRoot, [lateOriginal]);
  observed = await snapshot(api, descriptor);
  const late = elected(observed, skillsRoot, lateOriginal, 'latepopulation', 'body');
  check(committedRows(observed, selections, skillsRoot, lateOriginal).some(({ index, rows }) =>
    index === late.index && rows.some(({ _id }) => _id === late.hit._id)), 'late-row-committed-selection');
  const lateEvidence = await publicFileEvidence(product, observed, skillsRoot, 'skills', lateOriginal, 'latepopulation');
  const lateHit = lateEvidence.positives.find(({ index, row }) =>
    index === late.index && row === late.hit._id)?.hit;
  check(lateHit, 'late-compiled-reference');
  const lateRead = await product.invoke('read', {
    path: lateHit.memberships.find((item) => item.collection === 'skills' && item.path === lateOriginal).path,
  });
  check(lateRead.kind === 'succeeded' && lateRead.data.content?.content?.includes('latepopulation'), 'late-original-read');
  await closedBoundary(session);
  passed();

  stage = 'owned clean stop and offline edit';
  const priorSemantic = elected(observed, 'concepts', semanticOriginal, semanticMarker, 'body');
  const semanticBaseline = await captureBaseline(api, observed, selections);
  await stopNative(session);
  const offline = await product.invoke('list', {});
  check(offline.kind === 'succeeded' && !offline.data.coverage.exhaustive &&
    offline.data.collections.length === definitions.length && offline.data.hits.length === 0 &&
    offline.data.collections.every((c) => c.queryability === 'unavailable' && c.coverage === 'unknown' &&
      c.limitations.includes('native_unavailable')) &&
    (await product.invoke('query', { collections: ['concepts'], query: semanticMarker })).kind === 'failed',
  'offline-compiled-limits');
  await put(semanticOriginal, longNote('amberoffline'));
  passed();

  stage = 'restart ownership, three auth interfaces and served model identity';
  const restarted = await start(commands, descriptor, key);
  for (const [root] of restarted.watchers) {
    await attributePass(restarted, descriptor, selections, root, root === 'concepts' ? [semanticOriginal] : []);
  }
  passed();
  stage = 'offline edit catch-up on the same fresh fixture data';
  observed = await snapshot(api, descriptor);
  const caughtUp = elected(observed, 'concepts', semanticOriginal, 'amberoffline', 'body');
  const beforeField = priorSemantic.row.semantic_field;
  const afterMapping = await api.mapping(caughtUp.index);
  check(caughtUp.index === priorSemantic.index && caughtUp.row.semantic_field === beforeField &&
    afterMapping?.[beforeField]?.type === 'semantic_text' &&
    typeof caughtUp.hit._source[beforeField] === 'string' && caughtUp.hit._source[beforeField].includes('amberoffline'),
    'restart-semantic-destination-or-carrier');
  await concludeReplacements(restarted, api, product, semanticBaseline, observed, selections,
    [{ ...semanticReplacement, target: caughtUp }]);
  await concludeReplacements(restarted, api, product, txtBaseline, observed, selections, [txtReplacement]);
  await concludeReplacements(restarted, api, product, liveBaseline, observed, selections, [liveReplacement]);
  stage = 'restart independent Python function, body invocation and sibling evidence';
  await pythonAndSiblingWitness(restarted, api, product, codeBaseline, observed, selections);
  noOccurrences(observed, canaries, 'restart-outside-symlink-document-or-marker-observed');
  await inotifyDirectoryWitness(restarted, initialAliases, undefined);
  await inotifyDirectoryWitness(restarted, live, undefined);
  await closedBoundary(restarted);
  passed();
  return restarted;
}

async function main() {
  let code = FIXTURE_BLOCKED;
  try {
    await verifyBoundary();
    // Playwright itself uses os.homedir/tmpdir; set only fixture-local values
    // after checking that bubblewrap supplied no inherited host environment.
    Object.assign(process.env, env);
    PublicationOutcomeUnknownError =
      (await import('../../../dist/src/contracts/publication-outcome.js')).PublicationOutcomeUnknownError;
    passed();
    report('Operator-confirmed source and build receipt (not executable attestation)', {
      release: nativeRelease, source: nativeSource,
      publicArchiveSha256Informational: '8cb5a097e4e3ad3c38d7a5c86850c5d4cb2f85e985fdb9aa1c2779cbff043741',
      toolchain: 'Rust/Cargo 1.100.1', workspace: 'engine (full public tree with sibling xerj-ux)',
      build: 'cargo build --offline --locked --release --target x86_64-unknown-linux-gnu -p xerj-server --bin xerj -j 8',
      features: 'default, including local neural', fixtureExecutable: binary,
    });
    stage = 'compiled prepare and offline assets';
    const { descriptor, commands, key, initialAliases } = await prepare();
    passed();
    stage = 'owned listeners, three auth interfaces and served model identity';
    const session = await start(commands, descriptor, key);
    passed();
    const requireStableWatch = () => closedBoundary(session);
    const selections = new Map();
    stage = 'paired first empty skills pass and exact journal absence';
    await attributePass(session, descriptor, selections, skillsRoot, []);
    passed();
    const api = nativeApi(key);
    const product = await bindProduct();
    stage = 'ordinary initial TXT row and mapping';
    const target = await establishTxt(api, descriptor, original, marker);
    await closedBoundary(session);
    passed();
    stage = 'compiled Analyst collection list';
    const listing = await product.invoke('list', {});
    check(listing.kind === 'succeeded' && !listing.data.coverage.exhaustive &&
      listing.data.collections.some((item) => item.name === 'docs' &&
        item.queryability === 'available' && item.coverage === 'incomplete'),
    'compiled-docs-list-unavailable');
    await closedBoundary(session);
    passed();
    stage = 'compiled Analyst lexical reference and exact original read';
    await lexicalGate(product, api, target, requireStableWatch);
    passed();
    report('Initial gate', 'Older compiled lexical symptom not reproduced on these inputs.');

    stage = 'initial nonempty watch journal selections';
    for (const [root] of session.watchers) {
      if (root === skillsRoot) continue;
      await attributePass(session, descriptor, selections, root,
        [...fixtureBytes.keys()].filter((path) => path.startsWith(`${root}/`)));
    }
    await closedBoundary(session);
    passed();
    // This call is reachable only after the same journey's actual initial
    // bound lexical evidence and original read pass, not a direct search.
    const restarted = await remainingJourney({ api, descriptor, commands, key, session, initialAliases, target, product, selections });
    stage = 'owned native teardown';
    await stopNative(restarted);
    passed();
    code = 0;
  } catch (error) {
    if (PublicationOutcomeUnknownError && error instanceof PublicationOutcomeUnknownError) unknownPublication();
    const frame = typeof error?.stack === 'string' &&
      /^\s*at (?:[^\n]*\()?file:\/\/\/release\/tests\/retrieval\/native\/qualify\.mjs:(\d+):\d+\)?$/mu.exec(error.stack);
    report('Blocked', { stage, reason: error instanceof Blocked ? error.message : 'operation-error',
      fixtureLine: frame ? Number(frame[1]) : null });
    const clean = await stopGroup([...owners].reverse());
    try {
      check(!owners.size && browserSettled, 'child-settlement-unknown');
      await onlyProcesses();
      check((await listeners()).length === 0, 'listener-settlement-unknown');
      report('Direct children', clean ? 'settled' : 'settled, abnormal or forced exit');
    } catch {
      report('Direct children', 'settlement not established; namespace teardown required');
      code = NAMESPACE_UNKNOWN;
    }
  }
  process.exitCode = code;
}

await main();
