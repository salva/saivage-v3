import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { replacementTempPath } from '../../src/persistence/replace-file.js';

const fs = await import('node:fs');
const realpathSync = jest.fn(fs.realpathSync);
const openSync = jest.fn(fs.openSync);
const readFileSync = jest.fn(fs.readFileSync);
const statSync = jest.fn(fs.statSync);
const existsSync = jest.fn(fs.existsSync);
const lstatSync = jest.fn(fs.lstatSync);
const readlinkSync = jest.fn(fs.readlinkSync);
const readdirSync = jest.fn(fs.readdirSync);
const createReadStream = jest.fn(fs.createReadStream);
jest.unstable_mockModule('node:fs', () => ({ ...fs, realpathSync, openSync, readFileSync, statSync, existsSync, lstatSync, readlinkSync, readdirSync, createReadStream }));
const fsPromises = await import('node:fs/promises');
const readdir = jest.fn(fsPromises.readdir);
const lstat = jest.fn(fsPromises.lstat);
jest.unstable_mockModule('node:fs/promises', () => ({ ...fsPromises, readdir, lstat }));
const { readProject, globProject, grepProject, readWorkspaceImageSource } = await import('../../src/tools/project-file-tools.js');
const { testWorkspaceAuthority } = await import('../helpers/capability-grants.js');
const { buildScopedPathUrl } = await import('../../src/contracts/scoped-path-url.js');
const systemUrl = (path: string) => buildScopedPathUrl('system', path.split('/').filter(Boolean));
const roots: string[] = [];
afterEach(() => {
  realpathSync.mockImplementation(fs.realpathSync).mockClear();
  openSync.mockClear();
  readFileSync.mockImplementation(fs.readFileSync).mockClear();
  statSync.mockImplementation(fs.statSync).mockClear();
  existsSync.mockImplementation(fs.existsSync).mockClear();
  lstatSync.mockClear();
  readlinkSync.mockClear();
  readdirSync.mockImplementation(fs.readdirSync).mockClear();
  readdir.mockImplementation(fsPromises.readdir).mockClear();
  lstat.mockImplementation(fsPromises.lstat).mockClear();
  createReadStream.mockImplementation(fs.createReadStream).mockClear();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const parent = fs.mkdtempSync(join(tmpdir(), 'agent-read-privacy-'));
  roots.push(parent);
  const projectRoot = join(parent, 'project');
  const sibling = join(parent, 'sibling');
  fs.mkdirSync(projectRoot);
  fs.mkdirSync(sibling);
  return { projectRoot, sibling, selectedConfigPath: TEST_SELECTED_CONFIG_PATH };
}

describe('agent filesystem confidentiality before content access', () => {
  it('denies punctuation-named work secret aliases and returns admitted punctuation text exactly', async () => {
    const { projectRoot } = fixture();
    const work = join(projectRoot, '.saivage/work/cards');
    fs.mkdirSync(work, { recursive: true });
    fs.writeFileSync(join(projectRoot, '.env'), 'private fixture');
    fs.symlinkSync(join(projectRoot, '.env'), join(work, 'alias #?.txt'));
    fs.writeFileSync(join(work, '#.txt'), 'needle ghp_SYNTHETIC_WORK_PUNCTUATION_SENTINEL');
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH };
    const alias = buildScopedPathUrl('work', ['cards', 'alias #?.txt']);
    await expect(readProject(ctx, { path: alias })).rejects.toThrow(/blocked for security/);
    await expect(globProject(ctx, { directory: alias, pattern: '*' })).rejects.toThrow(/blocked for security/);
    await expect(grepProject(ctx, { path: alias, pattern: '.' })).rejects.toThrow(/blocked for security/);
    const read = await readProject(ctx, { path: 'work:///cards/%23.txt' });
    const grep = await grepProject(ctx, { path: 'work:///cards', pattern: 'needle' });
    expect(read.data).toMatchObject({ content: { content: 'needle ghp_SYNTHETIC_WORK_PUNCTUATION_SENTINEL' } });
    expect(grep).toMatchObject({ matches: { total: 1, items: [{ preview: 'needle ghp_SYNTHETIC_WORK_PUNCTUATION_SENTINEL' }] } });
  });
  it('refuses lexical and resolved secrets/private namespaces equally for native and system paths', async () => {
    const { projectRoot, sibling } = fixture();
    const cases = ['.env', 'credentials', 'id_ed25519', '.ssh/config', '.git/objects/secret', '.saivage/diagnostics/error.txt', '.saivage/config/mcp-servers.json', '.saivage/locks/runtime', '.saivage/repair-attic/data', '.saivage/cards/project/card-head.prev.json', '.saivage/agents/conversations/index.json'];
    const sentinel = 'synthetic-private-source-not-for-outbound';
    for (const [index, name] of cases.entries()) {
      for (const root of [projectRoot, sibling]) {
        const target = join(root, name);
        fs.mkdirSync(join(target, '..'), { recursive: true });
        fs.writeFileSync(target, sentinel);
        const alias = join(root, `alias-${index}`);
        fs.symlinkSync(target, alias);
        for (const path of [target, alias, systemUrl(target), systemUrl(alias)]) {
          openSync.mockClear();
          readFileSync.mockClear();
          const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH };
          await expect(readProject(ctx, { path })).rejects.toThrow(/blocked for security/);
          await expect(globProject(ctx, { directory: path, pattern: '*' })).rejects.toThrow(/blocked for security/);
          await expect(grepProject(ctx, { path, pattern: '.' })).rejects.toThrow(/blocked for security/);
          expect(openSync).not.toHaveBeenCalled();
          expect(readFileSync).not.toHaveBeenCalled();
        }
      }
    }
    // Restriction names are components/predicates, not broad substring bans.
    fs.mkdirSync(join(sibling, '.saivage-other'));
    const safe = join(sibling, '.saivage-other', 'credentials-not-secret.txt');
    fs.writeFileSync(safe, 'ordinary');
    await expect(readProject({ authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH }, { path: safe })).resolves.toMatchObject({ data: { content: { content: 'ordinary' } } });
  });

  it('filters aliases from directory entries before content reads and never follows encountered directory symlinks', async () => {
    const { projectRoot, sibling } = fixture();
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH };
    fs.mkdirSync(join(sibling, '.saivage'));
    fs.writeFileSync(join(sibling, '.env'), 'synthetic private sentinel');
    fs.writeFileSync(join(sibling, 'safe.txt'), 'needle safe');
    fs.symlinkSync(join(sibling, '.env'), join(sibling, 'alias-file'));
    fs.symlinkSync(join(sibling, '.saivage'), join(sibling, 'alias-directory'));
    for (const path of [sibling, systemUrl(sibling)]) {
      await expect(readProject(ctx, { path })).resolves.toMatchObject({ data: { total_entries: 1, entries: { items: [{ name: 'safe.txt', type: 'file' }] } } });
      const result = await grepProject(ctx, { path, pattern: '.' });
      expect(JSON.stringify(result)).not.toContain('synthetic private sentinel');
      expect(result).toMatchObject({ matches: { total: 1 } });
    }
    const harmless = join(sibling, 'harmless.txt');
    fs.writeFileSync(harmless, 'ordinary');
    const lexicalSecret = join(sibling, '.env.alias');
    fs.symlinkSync(harmless, lexicalSecret);
    realpathSync.mockClear();
    await expect(readProject(ctx, { path: lexicalSecret })).rejects.toThrow(/blocked for security/);
    expect(realpathSync).not.toHaveBeenCalled();
  });

  (process.getuid!() === 0 ? it.skip : it)('propagates real OS denial from an isolated unreadable directory for native and system paths', async () => {
    const { projectRoot, sibling } = fixture();
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH };
    const deniedDirectory = join(sibling, 'denied');
    fs.mkdirSync(deniedDirectory);
    const deniedFile = join(deniedDirectory, 'ordinary.txt');
    fs.writeFileSync(deniedFile, 'synthetic fixture content');
    const originalPermissions = fs.statSync(deniedDirectory).mode & 0o777;
    // Fixture-only permission setup; production reads never modify permissions.
    fs.chmodSync(deniedDirectory, 0);
    try {
      for (const target of [deniedDirectory, deniedFile]) {
        for (const path of [target, systemUrl(target)]) {
          await expect(readProject(ctx, { path })).rejects.toMatchObject({ code: 'EACCES' });
          await expect(globProject(ctx, { directory: path, pattern: '*' })).rejects.toMatchObject({ code: 'EACCES' });
          await expect(grepProject(ctx, { path, pattern: '.' })).rejects.toMatchObject({ code: 'EACCES' });
        }
      }
    } finally {
      fs.chmodSync(deniedDirectory, originalPermissions);
    }
  });

  it('propagates injected OS permission denial, including when the runner is root', async () => {
    const { projectRoot, sibling } = fixture();
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH };
    const denied = join(sibling, 'denied.txt');
    fs.writeFileSync(denied, 'unread');
    realpathSync.mockImplementation(((path: Parameters<typeof fs.realpathSync>[0]) => {
      if (String(path) === denied) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      return fs.realpathSync(path);
    }) as typeof fs.realpathSync);
    for (const path of [denied, systemUrl(denied)]) {
      await expect(readProject(ctx, { path })).rejects.toMatchObject({ code: 'EACCES' });
      await expect(globProject(ctx, { directory: path, pattern: '*' })).rejects.toMatchObject({ code: 'EACCES' });
      await expect(grepProject(ctx, { path, pattern: '.' })).rejects.toMatchObject({ code: 'EACCES' });
    }
    expect(openSync).not.toHaveBeenCalled();
  });

  it('keeps selected config metadata and glob names but excludes file bytes, aliases, and walked hits', async () => {
    const { projectRoot } = fixture();
    const directory = join(projectRoot, 'src');
    fs.mkdirSync(directory);
    const config = join(directory, 'custom.yaml');
    const alias = join(directory, 'config-alias');
    const neighbor = join(directory, 'neighbor.txt');
    const configLine = 'apiKey: invented private-only line';
    const ordinaryLine = 'apiKey: invented ordinary line';
    fs.writeFileSync(config, configLine);
    fs.writeFileSync(neighbor, ordinaryLine);
    fs.symlinkSync(config, alias);
    fs.symlinkSync(directory, join(projectRoot, 'directory-alias'));
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: alias };
    for (const path of [config, alias]) {
      await expect(readProject(ctx, { path })).rejects.toThrow('Raw file content is unavailable.');
      await expect(grepProject(ctx, { path, pattern: 'apiKey:' })).rejects.toThrow('Raw file content is unavailable.');
      await expect(readProject(ctx, { path, metadata_only: true })).resolves.toMatchObject({ data: { size: Buffer.byteLength(configLine) } });
      await expect(globProject(ctx, { directory: path, pattern: '*' })).resolves.toMatchObject({ matches: { total: 1 } });
    }
    for (const path of [directory, join(projectRoot, 'directory-alias')]) {
      await expect(grepProject(ctx, { path, pattern: 'apiKey:' })).resolves.toMatchObject({ matches: { total: 1, items: [{ preview: ordinaryLine }] } });
      await expect(grepProject(ctx, { path, pattern: 'private-only' })).resolves.toMatchObject({ matches: { total: 0, items: [] } });
    }
    await expect(readProject(ctx, { path: neighbor })).resolves.toMatchObject({ data: { content: { content: ordinaryLine } } });
    expect(readFileSync.mock.calls.map(([path]) => String(path))).toEqual([neighbor]);
    expect(createReadStream.mock.calls.every(([path]) => basename(String(path)) === 'neighbor.txt')).toBe(true);
    expect(openSync).not.toHaveBeenCalled();
  });

  it('routes shaped read and grep by type, skips a walked file before scan, and still matches names', async () => {
    const { projectRoot, selectedConfigPath } = fixture();
    const target = replacementTempPath(join(projectRoot, 'inert.custom'), '12345678-1234-4abc-8def-123456789abc');
    const neighbor = `${target}.ordinary`;
    const missing = join(projectRoot, 'missing');
    const directory = join(projectRoot, 'ordinary-directory');
    const child = join(target, 'child.txt');
    const realChild = join(directory, 'child.txt');
    fs.mkdirSync(directory);
    fs.writeFileSync(realChild, 'ordinary child');
    fs.writeFileSync(neighbor, 'apiKey: inert neighbor');
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath };
    let which: 'absent' | 'file' | 'directory' = 'absent';
    realpathSync.mockImplementation(((path: string, ...args: unknown[]) => {
      if (path === child) return child;
      if (path === target || path === missing) {
        if (which === 'absent') throw Object.assign(new Error('Synthetic path missing'), { code: 'ENOENT' });
        return path;
      }
      return Reflect.apply(fs.realpathSync, undefined, [path, ...args]);
    }) as typeof fs.realpathSync);
    statSync.mockImplementation(((path: string, ...args: unknown[]) =>
      Reflect.apply(fs.statSync, undefined, [path === target ? which === 'directory' ? directory : neighbor : path, ...args])
    ) as typeof fs.statSync);
    for (const path of [target, missing]) {
      for (const run of [() => readProject(ctx, { path }), () => grepProject(ctx, { path, pattern: 'apiKey:' })]) {
        realpathSync.mockClear();
        statSync.mockClear();
        await expect(run()).rejects.toMatchObject({ code: 'ENOENT' });
        expect(realpathSync.mock.calls).toEqual([[path]]);
        expect(statSync).not.toHaveBeenCalled();
      }
    }
    which = 'file';
    await expect(readProject(ctx, { path: target })).rejects.toThrow('Raw file content is unavailable.');
    await expect(grepProject(ctx, { path: target, pattern: 'apiKey:' })).rejects.toThrow('Raw file content is unavailable.');
    await expect(readProject(ctx, { path: target, metadata_only: true })).resolves.toMatchObject({ data: { is_directory: false } });
    await expect(grepProject(ctx, { path: target, pattern: 'apiKey:', include: '*.md' })).resolves.toMatchObject({ matches: { total: 0 } });
    expect(openSync).not.toHaveBeenCalled();
    expect(readFileSync).not.toHaveBeenCalled();
    expect(createReadStream).not.toHaveBeenCalled();
    readdir.mockImplementation((async (path: string, ...args: unknown[]) => {
      const entries = await Reflect.apply(fsPromises.readdir, undefined, [path, ...args]) as import('node:fs').Dirent[];
      if (path !== projectRoot) return entries;
      const ordinary = entries.find(({ name }) => name === basename(neighbor))!;
      return [...entries, Object.assign(Object.create(Object.getPrototypeOf(ordinary)), ordinary, { name: basename(target) })];
    }) as typeof fsPromises.readdir);
    await expect(grepProject(ctx, { path: '.', pattern: 'apiKey:' })).resolves.toMatchObject({ matches: { total: 1, items: [{ preview: 'apiKey: inert neighbor' }] } });
    expect(createReadStream.mock.calls.map(([path]) => String(path))).toEqual([neighbor, realChild]);
    await expect(globProject(ctx, { directory: '.', pattern: `${basename(target)}*` })).resolves.toMatchObject({ matches: { total: 2, items: [basename(target), basename(neighbor)] } });
    await expect(readProject(ctx, { path: neighbor })).resolves.toMatchObject({ data: { content: { content: 'apiKey: inert neighbor' } } });

    which = 'directory';
    readdirSync.mockImplementation(((path: string, ...args: unknown[]) =>
      Reflect.apply(fs.readdirSync, undefined, [path === target ? directory : path, ...args])
    ) as typeof fs.readdirSync);
    readdir.mockImplementation(((path: string, ...args: unknown[]) =>
      Reflect.apply(fsPromises.readdir, undefined, [path === target ? directory : path, ...args])
    ) as typeof fsPromises.readdir);
    createReadStream.mockImplementation(((path: string, ...args: unknown[]) =>
      Reflect.apply(fs.createReadStream, undefined, [path === child ? realChild : path, ...args])
    ) as typeof fs.createReadStream);
    await expect(readProject(ctx, { path: target })).resolves.toMatchObject({ data: { entries: { items: [{ name: 'child.txt', type: 'file' }] } } });
    await expect(readProject(ctx, { path: target, metadata_only: true })).resolves.toMatchObject({ data: { is_directory: true, entries_count: 1 } });
    await expect(grepProject(ctx, { path: target, pattern: 'ordinary child' })).resolves.toMatchObject({ matches: { total: 1, items: [{ preview: 'ordinary child' }] } });
  });

  it('refuses decoded image spelling before candidate I/O, and a resolved shaped alias before load', () => {
    const { projectRoot, selectedConfigPath } = fixture();
    const work = join(projectRoot, '.saivage/work');
    fs.mkdirSync(work, { recursive: true });
    const target = replacementTempPath(join(work, 'image #.png'), '12345678-1234-4abc-8def-123456789abc');
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath };
    expect(() => readWorkspaceImageSource(ctx, buildScopedPathUrl('work', [basename(target)]), 1024))
      .toThrow('Raw file content is unavailable.');
    for (const mock of [existsSync, realpathSync, lstatSync, readlinkSync, statSync, openSync, readFileSync, readdirSync])
      expect(mock).not.toHaveBeenCalled();
    const alias = join(work, 'ordinary-alias.png');
    fs.writeFileSync(alias, 'inert real metadata only');
    realpathSync.mockImplementation(((path: string, ...args: unknown[]) =>
      path === alias ? target : Reflect.apply(fs.realpathSync, undefined, [path, ...args])
    ) as typeof fs.realpathSync);
    expect(() => readWorkspaceImageSource(ctx, buildScopedPathUrl('work', [basename(alias)]), 1024))
      .toThrow('Raw file content is unavailable.');
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('refuses a reachable selected cardwork source but retains its metadata and name', async () => {
    const { projectRoot } = fixture();
    const work = join(projectRoot, '.saivage/work/cards/project/public');
    fs.mkdirSync(work, { recursive: true });
    const selectedConfigPath = join(work, 'settings.yaml');
    const ordinary = join(work, 'ordinary.txt');
    fs.writeFileSync(selectedConfigPath, 'apiKey: inert-only-at-cardwork');
    fs.writeFileSync(ordinary, 'apiKey: inert ordinary');
    const shaped = replacementTempPath(join(work, 'scratch.txt'), '12345678-1234-4abc-8def-123456789abc');
    readdir.mockImplementation((async (path: string, ...args: unknown[]) => {
      const entries = await Reflect.apply(fsPromises.readdir, undefined, [path, ...args]) as Buffer[];
      return path === work ? [...entries, Buffer.from(basename(shaped))] : entries;
    }) as typeof fsPromises.readdir);
    lstat.mockImplementation(((path: string, ...args: unknown[]) =>
      Reflect.apply(fsPromises.lstat, undefined, [path === shaped ? ordinary : path, ...args])
    ) as typeof fsPromises.lstat);
    const ctx = { authority: testWorkspaceAuthority('project'), projectRoot, selectedConfigPath, cardId: 'project', agentName: 'executor' };
    const path = 'cardwork:///project/public/settings.yaml';
    await expect(readProject(ctx, { path })).rejects.toThrow('Raw file content is unavailable.');
    await expect(grepProject(ctx, { path, pattern: 'apiKey:' })).rejects.toThrow('Raw file content is unavailable.');
    await expect(readProject(ctx, { path, metadata_only: true })).resolves.toMatchObject({ data: { is_directory: false } });
    await expect(globProject(ctx, { directory: 'cardwork:///project/public', pattern: '*.yaml' })).resolves.toMatchObject({ matches: { total: 1, items: [path] } });
    await expect(grepProject(ctx, { path: 'cardwork:///project/public', pattern: 'apiKey:' })).resolves.toMatchObject({ matches: { total: 1, items: [{ preview: 'apiKey: inert ordinary' }] } });
    expect(createReadStream.mock.calls.map(([path]) => String(path))).toEqual([ordinary]);
  });
});
