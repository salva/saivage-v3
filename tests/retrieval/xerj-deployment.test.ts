import { afterEach, describe, expect, it, jest } from '@jest/globals';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XERJ_MODEL_FILES } from '../../src/retrieval/collection-definitions.js';

const { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = fs;
// Only model digests are synthetic; prefix hashing stays real.
const digests = new Map(Object.entries(XERJ_MODEL_FILES).map(([name, digest]) => [`fixture-${name}`, digest]));
jest.unstable_mockModule('node:crypto', () => ({ ...crypto, createHash: (algorithm: string) => {
  const real = crypto.createHash(algorithm); let synthetic: string | undefined;
  return { update(value: string | Buffer) { synthetic = digests.get(value.toString()); real.update(value); return this; },
    digest(encoding: 'hex') { return synthetic ?? real.digest(encoding); } };
} }));
const readDuringPrepare = jest.fn(readFileSync);
jest.unstable_mockModule('node:fs', () => ({ ...fs, readFileSync: readDuringPrepare }));
const { prepareObservedCollections } = await import('../../src/retrieval/xerj-deployment.js');
const roots: string[] = [];
afterEach(() => {
  readDuringPrepare.mockClear();
  for (const p of roots.splice(0)) rmSync(p, { recursive: true, force: true });
});

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'xerj-prepare-')); roots.push(base);
  const project = join(base, 'project'); const model = join(base, 'model'); const data = join(base, 'data');
  for (const path of [join(project, '.saivage/config'), join(project, 'docs'), join(project, '.github/skills'), model, data]) mkdirSync(path, { recursive: true });
  const executable = join(base, "xerj ' % $");
  writeFileSync(executable, 'not an executable image');
  chmodSync(executable, 0o700);
  for (const name of Object.keys(XERJ_MODEL_FILES)) writeFileSync(join(model, name), `fixture-${name}`);
  const definitions = (directories: string[]) => writeFileSync(join(project, '.saivage/config/observed-collections.json'), JSON.stringify({
    format_version: 1, type: 'observed-collections', collections: directories.map((directory, i) => ({
      name: `view-${i}`, purpose: 'Useful sources', kind: 'documentation', directory, include: ['**/*.md'], exclude: [],
    })),
  }));
  definitions(['docs', 'docs', '.github/skills']);
  return { definitions, project, base, input: { projectRoot: project, output: join(base, "bundle ' % $"), executable,
    nativeRelease: 'v1.0.0-rc.105', nativeSource: 'a'.repeat(40),
    modelDirectory: model, dataDirectory: data, user: 'fixture', port: 19880, restPort: 19881, grpcPort: 19882 } };
}

const readDescriptor = (output: string) =>
  JSON.parse(readFileSync(join(output, 'observed-collections-native.json'), 'utf8'));

describe('native deployment preparation', () => {
  it('coalesces roots, emits exact native argv without index guessing, and never reads a token', () => {
    const f = fixture(); const result = prepareObservedCollections(f.input);
    expect(result.roots).toBe(2);
    expect(result.target).toMatch(/^saivage-xerj-v2-[a-f0-9]{16}-watchers\.target$/);
    const instance = result.target.replace('-watchers.target', '');
    const commands = JSON.parse(readFileSync(join(result.output, 'commands.json'), 'utf8'));
    expect(commands.credential).toBe('.saivage/config/xerj.key');
    expect(commands.engine_key).toBe(join(f.input.dataDirectory, instance, 'engine/admin.key'));
    expect(commands.engine.native_argv).toEqual([f.input.executable, '--config', join(result.output, 'engine.toml')]);
    const engineScript = readFileSync(join(result.output, 'engine.sh'), 'utf8');
    expect(engineScript).toContain(`exec '${join(f.base, 'xerj ')}'\\'' % $'`);
    expect(engineScript).toContain('cmp -s');
    expect(readFileSync(join(result.output, `${instance}.service`), 'utf8')).toContain(`Before=${result.target}`);
    expect(commands.watchers).toHaveLength(2);
    for (const watcher of commands.watchers) {
      expect(watcher.argv[0]).toBe('/bin/sh');
      expect(watcher.native_argv[0]).toBe(f.input.executable);
      expect(watcher.prefix).toMatch(/^sv-v2-[a-f0-9]{32}$/);
      expect(watcher.native_argv).toEqual(expect.arrayContaining(['--watch', '--no-graph', '--no-default-ignores', '--code-analyzer', 'code']));
      expect(watcher.native_argv[watcher.native_argv.indexOf('--state-dir') + 1]).toBe(join(f.input.dataDirectory, instance, 'watch', watcher.prefix));
      expect(watcher.native_argv).not.toEqual(expect.arrayContaining(['--dry-run', '--no-ignore']));
      const unit = readFileSync(join(result.output, `${instance}-${watcher.prefix}.service`), 'utf8');
      expect(unit).toContain('BindsTo='); expect(unit).toContain('Restart=on-failure');
      expect(unit).toContain('%% $$');
    }
    const descriptor = readDescriptor(result.output);
    expect(descriptor).toMatchObject({ format_version: 2, type: 'xerj-observed-deployment', native: {
      executable: f.input.executable, release: f.input.nativeRelease, source: f.input.nativeSource,
    } });
    expect(descriptor).not.toHaveProperty('destinations');
    expect(readDuringPrepare.mock.calls.map(([path]) => path)).not.toContain(join(f.project, commands.credential));
    expect(readDuringPrepare.mock.calls.map(([path]) => path)).not.toContain(commands.engine_key);
    expect(() => prepareObservedCollections(f.input)).toThrow();
    expect(readDescriptor(result.output)).toEqual(descriptor);
    expect(existsSync(join(f.input.dataDirectory, instance))).toBe(false);
  });

  it('keeps root prefixes stable across logical changes and rejects overlapping or private alias roots', () => {
    const f = fixture(); const original = prepareObservedCollections(f.input);
    const first = readDescriptor(f.input.output);
    f.definitions(['docs']); const next = { ...f.input, output: join(f.base, 'second') };
    expect(prepareObservedCollections(next).target).toBe(original.target);
    const second = readDescriptor(next.output);
    expect(second.roots[0]).toEqual(first.roots.find((r: { directory: string }) => r.directory === 'docs'));
    const commands = (output: string) => JSON.parse(readFileSync(join(output, 'commands.json'), 'utf8'));
    expect(commands(next.output).engine_key).toBe(commands(original.output).engine_key);
    expect(commands(next.output).watchers[0].native_argv).toEqual(
      commands(original.output).watchers.find((watcher: { directory: string }) => watcher.directory === 'docs').native_argv,
    );
    const invalid = { ...next, output: join(f.base, 'third') };
    f.definitions(['.', 'docs']); expect(() => prepareObservedCollections(invalid)).toThrow('overlap');
    symlinkSync(join(f.project, '.saivage'), join(f.project, 'ordinary-alias'));
    f.definitions(['ordinary-alias']); expect(() => prepareObservedCollections(invalid)).toThrow('Forbidden');
    expect(existsSync(invalid.output)).toBe(false);
  });

  it('uses canonical executable path and provenance, not executable contents, as selection identity', () => {
    const f = fixture();
    const first = prepareObservedCollections(f.input);
    const marker = join(f.base, 'invoked');
    writeFileSync(f.input.executable, `#!/bin/sh\nprintf invoked > '${marker}'\n`);
    const alias = join(f.base, 'xerj-alias');
    symlinkSync(f.input.executable, alias);
    const dataDirectory = join(f.base, 'fresh-data');
    mkdirSync(dataDirectory);
    const next = prepareObservedCollections({ ...f.input, output: join(f.base, 'rebuilt'), executable: alias, dataDirectory });
    expect(next.target).toBe(first.target);
    expect(readDescriptor(next.output)).toEqual(readDescriptor(first.output));
    const commands = JSON.parse(readFileSync(join(next.output, 'commands.json'), 'utf8'));
    const storage = join(dataDirectory, next.target.replace('-watchers.target', ''));
    const handoff = readFileSync(join(next.output, 'ADOPT.txt'), 'utf8');
    expect(handoff.split('Keep this bundle')[0]).toBe(
      'Prepared only; no native process or index was created.\n' +
      'Successful offline preparation verifies the model files, but does not functionally qualify the native build. The recorded executable path and provenance describe the selection; they do not verify the executable bytes. Before adopting this bundle, functionally qualify the selected build in a separate test environment.\n\n' +
      'Before adopting a different native build, prepare a new bundle and supply a fresh native data base directory that has not been used for engine or watch state, even if the executable path and recorded provenance are unchanged. Changing only the bundle output does not rotate engine or watch storage under the supplied native data base.\n',
    );
    expect(handoff.endsWith('\n')).toBe(true);
    expect(handoff).toContain(`Create native engine/watch directories under ${storage}, owned by ${f.input.user}.\n`);
    expect(commands.engine.native_argv[0]).toBe(f.input.executable);
    expect(commands.engine_key).toBe(join(storage, 'engine/admin.key'));
    for (const watcher of commands.watchers) {
      expect(watcher.native_argv[watcher.native_argv.indexOf('--state-dir') + 1])
        .toBe(join(storage, 'watch', watcher.prefix));
    }
    expect(existsSync(marker)).toBe(false);
    const reads = readDuringPrepare.mock.calls.map(([path]) => path);
    expect(reads).not.toContain(f.input.executable);
    expect(reads).not.toContain(alias);

    const alternate = join(f.base, 'xerj-other');
    writeFileSync(alternate, 'not an executable image');
    chmodSync(alternate, 0o700);
    const changes = [
      { nativeRelease: null },
      { nativeSource: 'b'.repeat(40) },
      { nativeSource: null },
      { executable: alternate },
    ];
    const targets = new Set([first.target]);
    const prefixes = new Set([readDescriptor(first.output).roots[0].prefix]);
    for (const [index, change] of changes.entries()) {
      const inputs = { ...f.input, ...change, output: join(f.base, `selection-${index}`), dataDirectory };
      const result = prepareObservedCollections(inputs);
      const descriptor = readDescriptor(result.output);
      expect(descriptor.native).toEqual({ executable: inputs.executable, release: inputs.nativeRelease, source: inputs.nativeSource });
      targets.add(result.target);
      prefixes.add(descriptor.roots[0].prefix);
    }
    expect(targets.size).toBe(changes.length + 1);
    expect(prefixes.size).toBe(changes.length + 1);
  });

  it('rejects invalid direct input before claiming output or creating native state', () => {
    const f = fixture();
    for (const change of [
      { nativeRelease: null, nativeSource: null },
      { nativeRelease: undefined },
      { nativeSource: undefined },
      { nativeRelease: 'release/other' },
      { nativeSource: 'A'.repeat(40) },
      { executable: './xerj' },
      { executable: f.base },
      { user: 'bad user' },
      { port: f.input.restPort },
      { grpcPort: 1023 },
      { output: join(f.project, 'bundle') },
      { dataDirectory: f.project },
    ]) {
      const input = { ...f.input, ...change } as Parameters<typeof prepareObservedCollections>[0];
      expect(() => prepareObservedCollections(input)).toThrow();
      expect(existsSync(input.output)).toBe(false);
    }
    chmodSync(f.input.executable, 0o600);
    expect(() => prepareObservedCollections(f.input)).toThrow(/EACCES/);
    expect(existsSync(f.input.output)).toBe(false);
    chmodSync(f.input.executable, 0o700);
    writeFileSync(join(f.input.modelDirectory, 'config.json'), 'wrong model bytes');
    expect(() => prepareObservedCollections(f.input)).toThrow('Native model does not match the selected assets.');
    expect(existsSync(f.input.output)).toBe(false);
  });
});
