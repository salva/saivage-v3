import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { replacementTempPath } from '../../src/persistence/replace-file.js';

const fs = await import('node:fs');
const realpathNative = jest.fn(fs.realpathSync.native);
const realpathSync = Object.assign(jest.fn(fs.realpathSync), { native: realpathNative });
const openSync = jest.fn(fs.openSync);
const read = jest.fn<(fd: number, buffer: NodeJS.ArrayBufferView, offset: number, length: number, position: number | null, callback: (error: NodeJS.ErrnoException | null, bytes: number, buffer: NodeJS.ArrayBufferView) => void) => void>(fs.read);
const closeSync = jest.fn(fs.closeSync);
const readFileSync = jest.fn(fs.readFileSync);
const statSync = jest.fn(fs.statSync);
const existsSync = jest.fn(fs.existsSync);
const lstatSync = jest.fn(fs.lstatSync);
const readlinkSync = jest.fn(fs.readlinkSync);
const readdirSync = jest.fn(fs.readdirSync);
const createReadStream = jest.fn(fs.createReadStream);
jest.unstable_mockModule('node:fs', () => ({ ...fs, realpathSync, openSync, read, closeSync, readFileSync, statSync, existsSync, lstatSync, readlinkSync, readdirSync, createReadStream }));
const fsPromises = await import('node:fs/promises');
const readdir = jest.fn(fsPromises.readdir);
const lstat = jest.fn(fsPromises.lstat);
jest.unstable_mockModule('node:fs/promises', () => ({ ...fsPromises, readdir, lstat }));
const { readProject, globProject, grepProject, readWorkspaceImageSource, resolveWorkspaceUrl, MAX_READ_FILE_BYTES } = await import('../../src/tools/project-file-tools.js');
const { testWorkspaceAuthority } = await import('../helpers/capability-grants.js');
const { buildScopedPathUrl } = await import('../../src/contracts/scoped-path-url.js');
const systemUrl = (path: string) => buildScopedPathUrl('system', path.split('/').filter(Boolean));
const roots: string[] = [];
const position = { kind: 'lines', start_line: 1, end_line: 2 } as const;
afterEach(() => {
  realpathSync.mockImplementation(fs.realpathSync).mockClear();
  realpathNative.mockImplementation(fs.realpathSync.native).mockClear();
  openSync.mockImplementation(fs.openSync).mockClear();
  read.mockImplementation(fs.read).mockClear();
  closeSync.mockImplementation(fs.closeSync).mockClear();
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

function resolverContext(projectRoot: string, selectedConfigPath = TEST_SELECTED_CONFIG_PATH) {
  const authority = testWorkspaceAuthority('card-a');
  const image = authority.tools.find(({ name }) => name === 'view_image')!;
  return {
    projectRoot, selectedConfigPath, cardId: 'card-a', agentName: 'executor' as const,
    authority: { ...authority, tools: [{ ...image, name: 'resolve_workspace_url' }] },
  };
}

describe('workspace URL resolution before content access', () => {
  it('returns only exact native strings for admitted roots, files and aliases without reading or listing', () => {
    const { projectRoot, sibling } = fixture();
    const ctx = resolverContext(projectRoot);
    const work = join(projectRoot, '.saivage/work');
    const tmp = join(work, 'cards/card-b/tmp');
    const publicRoot = join(work, 'cards/card-b/public');
    const repos = join(work, 'cards/card-b/repos');
    const checkout = join(repos, 'sample');
    for (const dir of [tmp, publicRoot, checkout]) fs.mkdirSync(dir, { recursive: true });
    const name = "space '$#?%é.txt";
    const encoded = 'space%20%27%24%23%3F%25%C3%A9.txt';
    for (const dir of [projectRoot, sibling, work, tmp, publicRoot, checkout])
      fs.writeFileSync(join(dir, name), 'not part of result');
    fs.symlinkSync(join(projectRoot, name), join(projectRoot, 'alias'));
    for (const [url, path] of [
      ['project:///', projectRoot], ['work:///', work], ['system:///', '/'],
      [systemUrl(sibling), sibling], ['cardwork:///card-b/public', publicRoot],
      ['cardwork:///card-b/repos', repos], ['cardwork:///card-b/repos/sample', checkout],
    ]) expect(resolveWorkspaceUrl(ctx, { url })).toEqual({ kind: 'directory', path });
    for (const [url, directory] of [
      [`project:///${encoded}`, projectRoot], ['project:///alias', projectRoot],
      [systemUrl(join(sibling, name)), sibling], [`work:///${encoded}`, work],
      [`tmp:///card-b/${encoded}`, tmp], [`cardwork:///card-b/public/${encoded}`, publicRoot],
      [`cardwork:///card-b/repos/sample/${encoded}`, checkout],
    ]) expect(resolveWorkspaceUrl(ctx, { url })).toEqual({ kind: 'file', path: join(directory, name), directory });
    expect(realpathNative).toHaveBeenCalledWith(join(projectRoot, 'alias'), { encoding: 'buffer' });
    expect(statSync).not.toHaveBeenCalledWith(join(projectRoot, 'alias'));
    for (const spy of [openSync, read, readFileSync, readdirSync, readdir, createReadStream])
      expect(spy).not.toHaveBeenCalled();
  });

  it('rejects logical and malformed input before metadata and never reads the store', () => {
    const { projectRoot } = fixture();
    const readStore = jest.fn(() => { throw new Error('unexpected record read'); });
    const ctx = { ...resolverContext(projectRoot), store: {
      readRecordCurrent: readStore, readRecordVersion: readStore, listDeclaredRecordMetadata: readStore,
    } as unknown as NonNullable<Parameters<typeof resolveWorkspaceUrl>[0]['store']> };
    for (const url of ['record:///card-a', 'record:///brief.md?card=card-a', 'record:///brief.md?card=card-a&v=1', 'card:///opaque'])
      expect(() => resolveWorkspaceUrl(ctx, { url })).toThrow(/logical address with no workspace filesystem path/);
    for (const url of ['', '/native', 'file:///native', 'https://example.test/?synthetic-query', 'constructor:///a', 'project:///%00', 'tmp:///card-b'])
      expect(() => resolveWorkspaceUrl(ctx, { url })).toThrow(/^Expected a valid workspace filesystem URL\.$/);
    for (const spy of [readStore, realpathSync, realpathNative, lstatSync, statSync, existsSync])
      expect(spy).not.toHaveBeenCalled();
  });

  it('rejects decoded publication components before any metadata and refuses protected real identities', () => {
    const { projectRoot } = fixture();
    const work = join(projectRoot, '.saivage/work');
    const publicRoot = join(work, 'cards/card-b/public');
    const config = join(publicRoot, 'arbitrary-settings.yaml');
    const configAlias = join(projectRoot, 'config-alias');
    const hidden = join(publicRoot, '.env');
    const temp = replacementTempPath(join(publicRoot, 'ordinary'), '12345678-1234-4abc-8def-123456789abc');
    fs.mkdirSync(publicRoot, { recursive: true });
    for (const path of [config, hidden]) fs.writeFileSync(path, 'synthetic protected bytes');
    fs.mkdirSync(temp);
    fs.writeFileSync(join(temp, 'descendant'), 'synthetic reserved bytes');
    fs.symlinkSync(config, configAlias);
    fs.symlinkSync(hidden, join(projectRoot, 'secret-alias'));
    fs.symlinkSync(temp, join(projectRoot, 'reserved-alias'));
    fs.symlinkSync(publicRoot, join(projectRoot, 'private-alias'));
    const ctx = resolverContext(projectRoot, configAlias);
    const reserved = `%2E${basename(temp).slice(1)}`;
    for (const url of [
      `cardwork:///card-b/public/${basename(temp)}/descendant`,
      `work:///cards/card-b/public/${reserved}/descendant`,
      systemUrl(join(temp, 'descendant')).replace(basename(temp), reserved),
    ]) expect(() => resolveWorkspaceUrl(ctx, { url })).toThrow(/blocked/);
    for (const spy of [realpathSync, realpathNative, lstatSync, statSync, existsSync])
      expect(spy).not.toHaveBeenCalled();
    for (const url of [
      'cardwork:///card-b/public/arbitrary-settings.yaml', 'project:///config-alias',
      'project:///secret-alias', 'project:///reserved-alias/descendant', 'project:///private-alias',
      systemUrl(join(projectRoot, 'private-alias')), 'cardwork:///card-b/public/.env',
    ]) expect(() => resolveWorkspaceUrl(ctx, { url })).toThrow(/^Access to this (cardwork|workspace) path is blocked\.$/);
    expect(statSync).not.toHaveBeenCalled();
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('bounds path failures without creating lazy areas or trimming an oversize result', () => {
    const { projectRoot } = fixture();
    const ctx = resolverContext(projectRoot);
    fs.symlinkSync('absent', join(projectRoot, 'dangling'));
    fs.symlinkSync('loop', join(projectRoot, 'loop'));
    const fifo = join(projectRoot, 'named-pipe');
    execFileSync('mkfifo', [fifo]);
    for (const url of ['project:///missing', 'project:///dangling', 'cardwork:///card-b/public', 'work:///'])
      expect(() => resolveWorkspaceUrl(ctx, { url })).toThrow(/^Workspace path does not exist\.$/);
    expect(fs.existsSync(join(projectRoot, '.saivage'))).toBe(false);
    for (const url of ['project:///loop', `project:///${'x'.repeat(256)}`])
      expect(() => resolveWorkspaceUrl(ctx, { url })).toThrow(/^Workspace path cannot be resolved\.$/);
    expect(() => resolveWorkspaceUrl(ctx, { url: 'project:///named-pipe' })).toThrow(/ordinary file or directory/);

    // Both native strings fit the OS path limit individually, but JSON escaping
    // of control bytes makes the complete file-result envelope exceed its cap.
    const segments = Array<string>(14).fill('\x01'.repeat(200));
    const deep = join(projectRoot, ...segments);
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(join(deep, 'file'), 'not part of result');
    expect(() => resolveWorkspaceUrl(ctx, { url: buildScopedPathUrl('project', [...segments, 'file']) }))
      .toThrow(/^Workspace resolution exceeds the response byte limit\.$/);
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('bounds native permission failures but propagates unexpected faults', () => {
    const { projectRoot } = fixture();
    const ctx = resolverContext(projectRoot);
    realpathNative.mockImplementationOnce(() => {
      throw Object.assign(new Error('synthetic private OS detail'), { code: 'EACCES' });
    });
    expect(() => resolveWorkspaceUrl(ctx, { url: 'project:///ordinary' }))
      .toThrow(/^Workspace path is inaccessible\.$/);
    const fault = new Error('injected unexpected fault');
    realpathNative.mockImplementationOnce(() => { throw fault; });
    expect(() => resolveWorkspaceUrl(ctx, { url: 'project:///ordinary' })).toThrow(fault);
  });
});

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
    await expect(readProject(ctx, { path: alias, position })).rejects.toThrow(/blocked for security/);
    expect(openSync).not.toHaveBeenCalled();
    await expect(globProject(ctx, { directory: alias, pattern: '*' })).rejects.toThrow(/blocked for security/);
    await expect(grepProject(ctx, { path: alias, pattern: '.' })).rejects.toThrow(/blocked for security/);
    const read = await readProject(ctx, { path: 'work:///cards/%23.txt' });
    const grep = await grepProject(ctx, { path: 'work:///cards', pattern: 'needle' });
    expect(read.data).toMatchObject({ content: { content: 'needle ghp_SYNTHETIC_WORK_PUNCTUATION_SENTINEL' } });
    await expect(readProject(ctx, { path: 'work:///cards/%23.txt', position })).resolves.toMatchObject({
      data: { path: 'work:///cards/%23.txt', lines: { items: [{ line: 1, text: 'needle ghp_SYNTHETIC_WORK_PUNCTUATION_SENTINEL' }] } },
      record_observations: [],
    });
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
          await expect(readProject(ctx, { path, position })).rejects.toThrow(/blocked for security/);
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
      await expect(readProject(ctx, { path, position })).rejects.toThrow('Raw file content is unavailable.');
      await expect(grepProject(ctx, { path, pattern: 'apiKey:' })).rejects.toThrow('Raw file content is unavailable.');
      await expect(readProject(ctx, { path, metadata_only: true })).resolves.toMatchObject({ data: { size: Buffer.byteLength(configLine) } });
      await expect(globProject(ctx, { directory: path, pattern: '*' })).resolves.toMatchObject({ matches: { total: 1 } });
    }
    for (const path of [directory, join(projectRoot, 'directory-alias')]) {
      await expect(grepProject(ctx, { path, pattern: 'apiKey:' })).resolves.toMatchObject({ matches: { total: 1, items: [{ preview: ordinaryLine }] } });
      await expect(grepProject(ctx, { path, pattern: 'private-only' })).resolves.toMatchObject({ matches: { total: 0, items: [] } });
    }
    await expect(readProject(ctx, { path: neighbor })).resolves.toMatchObject({ data: { content: { content: ordinaryLine } } });
    expect(openSync.mock.calls.map(([path]) => String(path))).toEqual([neighbor]);
    expect(createReadStream.mock.calls.every(([path]) => basename(String(path)) === 'neighbor.txt')).toBe(true);
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('routes shaped read and grep by type, skips a walked file before scan, and still matches names', async () => {
    const { projectRoot, selectedConfigPath } = fixture();
    const target = replacementTempPath(join(projectRoot, 'inert.custom'), '12345678-1234-4abc-8def-123456789abc');
    const neighbor = `${target}.ordinary`;
    const alias = join(projectRoot, 'publication-alias.txt');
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
      if (path === alias) return target;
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
    await expect(readProject(ctx, { path: target, position })).rejects.toThrow('Raw file content is unavailable.');
    fs.writeFileSync(alias, 'synthetic alias metadata');
    await expect(readProject(ctx, { path: alias, position })).rejects.toThrow('Raw file content is unavailable.');
    fs.unlinkSync(alias);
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

  it('refuses peer selected cardwork bytes but retains metadata and names', async () => {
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
    const ctx = { authority: testWorkspaceAuthority('card-b'), projectRoot, selectedConfigPath, cardId: 'card-b', agentName: 'executor' };
    const path = 'cardwork:///project/public/settings.yaml';
    await expect(readProject(ctx, { path })).rejects.toThrow('Raw file content is unavailable.');
    await expect(readProject(ctx, { path, position })).rejects.toThrow('Raw file content is unavailable.');
    expect(openSync).not.toHaveBeenCalled();
    await expect(grepProject(ctx, { path, pattern: 'apiKey:' })).rejects.toThrow('Raw file content is unavailable.');
    await expect(readProject(ctx, { path, metadata_only: true })).resolves.toMatchObject({ data: { is_directory: false } });
    await expect(globProject(ctx, { directory: 'cardwork:///project/public', pattern: '*.yaml' })).resolves.toMatchObject({ matches: { total: 1, items: [path] } });
    await expect(grepProject(ctx, { path: 'cardwork:///project/public', pattern: 'apiKey:' })).resolves.toMatchObject({ matches: { total: 1, items: [{ preview: 'apiKey: inert ordinary' }] } });
    expect(createReadStream.mock.calls.map(([path]) => String(path))).toEqual([ordinary]);
  });

  it('reads through positive short reads with one descriptor and stops at the oversize sentinel after growth', async () => {
    const { projectRoot, selectedConfigPath } = fixture();
    const file = join(projectRoot, 'growing.txt');
    const ctx = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath };
    const args = { path: 'growing.txt', position, response_bytes: 512 };
    fs.writeFileSync(file, 'first\r\n🚀next');
    read.mockImplementation((fd, buffer, offset, length, location, callback) =>
      fs.read(fd, buffer, offset, Math.min(length, 2), location, callback));
    await expect(readProject(ctx, args)).resolves.toMatchObject({
      data: { lines: { total: 2, next: null, items: [{ line: 1, text: 'first' }, { line: 2, text: '🚀next' }] } },
    });
    expect(read.mock.calls.length).toBeGreaterThan(2);
    expect(openSync).toHaveBeenCalledTimes(1);
    expect(closeSync).toHaveBeenCalledTimes(1);
    expect(readFileSync).not.toHaveBeenCalled();

    openSync.mockClear().mockImplementationOnce((...input) => {
      fs.appendFileSync(file, Buffer.alloc(MAX_READ_FILE_BYTES + 1, 'x'));
      return fs.openSync(...input);
    });
    closeSync.mockClear();
    let bytesRead = 0;
    read.mockClear().mockImplementation((fd, buffer, offset, length, location, callback) => {
      fs.read(fd, buffer, offset, Math.min(length, 4093), location, (error, count, data) => {
        bytesRead += count;
        callback(error, count, data);
      });
    });
    const { data } = await readProject(ctx, args);
    expect(data).toMatchObject({ path: args.path, too_large: true, content: null, max_bytes: MAX_READ_FILE_BYTES });
    expect(data).not.toHaveProperty('total_bytes');
    expect(data).not.toHaveProperty('lines');
    expect(bytesRead).toBe(MAX_READ_FILE_BYTES + 1);
    expect(openSync).toHaveBeenCalledTimes(1);
    const fd = openSync.mock.results[0]!.value;
    expect(read.mock.calls.every(([observed]) => observed === fd)).toBe(true);
    expect(closeSync.mock.calls).toEqual([[fd]]);
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('does not turn open, interrupted acquisition or close failures into partial line successes', async () => {
    const { projectRoot, selectedConfigPath } = fixture();
    fs.writeFileSync(join(projectRoot, 'source.txt'), 'first\nsecond');
    const run = () => readProject({ authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath }, { path: 'source.txt', position });
    const fault = Object.assign(new Error('Synthetic I/O fault'), { code: 'EIO' });
    openSync.mockImplementationOnce(() => { throw fault; });
    await expect(run()).rejects.toBe(fault);
    expect(closeSync).not.toHaveBeenCalled();
    read.mockImplementationOnce((fd, buffer, offset, length, location, callback) =>
      fs.read(fd, buffer, offset, Math.min(length, 6), location, callback));
    read.mockImplementationOnce(() => { throw fault; });
    await expect(run()).rejects.toBe(fault);
    expect(closeSync).toHaveBeenCalledTimes(1);
    closeSync.mockImplementationOnce((fd) => { fs.closeSync(fd); throw fault; });
    await expect(run()).rejects.toBe(fault);
    expect(closeSync).toHaveBeenCalledTimes(2);
  });
});
