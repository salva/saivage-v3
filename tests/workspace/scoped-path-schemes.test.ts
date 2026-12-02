import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { testRecordDefinition, testRecordDefinitions } from '../helpers/record-definitions.js';
import { resolveRecordReadTarget, resolveRecordWriteTarget, scopedPathResolvers, workUrlFromAbsolutePath, type ResolveScopedPathContext } from '../../src/workspace/scoped-path-schemes.js';
import { resolveScopedPath } from '../../src/workspace/vfs.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { saivageWorkRoot } from '../../src/persistence/layout.js';
import { classifyWorkspaceUrlSyntax, resolveWorkspaceUrlInputSchema } from '../../src/contracts/index.js';

const roots: string[] = [];
afterEach(() => { jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function fail(message: string): Error {
  const error = new Error(message);
  error.name = 'WorkspaceToolInputError';
  return error;
}

function ctx(): ResolveScopedPathContext {
  return {
    projectRoot: '/tmp/saivage-workspace-resolver-test',
    agent: { cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', agentName: 'planner' },
    fail,
    records:{readRecordCurrent:(_cardId,filename)=>({kind:'found',value:{card:{} as never,definition:testRecordDefinition(filename),projection:null}}),readRecordVersion:(_cardId,filename,version)=>({kind:'version-not-found',version})},
  };
}

async function expectWorkspaceToolInputError(action: () => unknown): Promise<void> {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe('WorkspaceToolInputError');
    return;
  }
  throw new Error('Expected resolver to throw.');
}

describe('scoped path resolvers', () => {
  it('classifies exact workspace URL syntax without path or record admission', () => {
    for (const scheme of ['project', 'system', 'work'])
      expect(classifyWorkspaceUrlSyntax(`${scheme}:///`)).toEqual({ kind: 'filesystem', scheme, segments: [] });
    expect(classifyWorkspaceUrlSyntax('tmp:///card-a/a%2523%3F')).toEqual({
      kind: 'filesystem', scheme: 'tmp', segments: ['card-a', 'a%23?'],
    });
    expect(classifyWorkspaceUrlSyntax('cardwork:///card-a/public/a%20%3F%27')).toEqual({
      kind: 'filesystem', scheme: 'cardwork',
      address: { cardId: 'card-a', area: 'public', pathSegments: ["a ?'"] },
    });
    expect(classifyWorkspaceUrlSyntax('record:///brief.md?card=project&v=1')).toEqual({ kind: 'logical', scheme: 'record' });
    expect(classifyWorkspaceUrlSyntax('card:///opaque')).toEqual({ kind: 'logical', scheme: 'card' });
    for (const raw of [
      '', 'relative.txt', '/native.txt', 'file:///ordinary', 'https://example.test/a',
      'constructor:///a', '__proto__:///a', 'Project:///path', 'project://authority/path',
      'project:////path', 'project:///a/', 'system:///?', 'work:///#', 'project:///%00',
      'project:///x\0', 'work:///%FF', 'work:///%ZZ', 'project:///\ud800', 'work:///%2E%2E',
      'system:///%2F', 'tmp:///', 'tmp:///card-a', 'cardwork:///card-a/public/%61',
      'cardwork:///card-a/public/\ud800', 'cardwork:///card-a/public/%3f',
    ]) expect(classifyWorkspaceUrlSyntax(raw)).toEqual({ kind: 'invalid' });
    expect(resolveWorkspaceUrlInputSchema.parse({ url: 'project:///' })).toEqual({ url: 'project:///' });
    for (const input of [{}, { url: 1 }, { url: { nested: 'project:///' } }, { url: 'project:///', extra: true }])
      expect(resolveWorkspaceUrlInputSchema.safeParse(input).success).toBe(false);
  });

  it('does not classify unexpected parser faults as invalid input', () => {
    const fault = new Error('decoder fault');
    jest.spyOn(globalThis, 'decodeURIComponent').mockImplementation(() => { throw fault; });
    expect(() => classifyWorkspaceUrlSyntax('project:///ordinary')).toThrow(fault);
  });

  it.each([resolveRecordReadTarget, resolveRecordWriteTarget])('preserves unexpected parser errors rather than invoking fail', (resolver) => {
    const fault = new Error('decoder fault'); const failSpy = jest.fn(fail);
    jest.spyOn(globalThis, 'decodeURIComponent').mockImplementation(() => { throw fault; });
    let caught: unknown;
    try { resolver({ ...ctx(), fail: failSpy }, 'record:///brief.md?card=project'); } catch (error) { caught = error; }
    expect(caught).toBe(fault);
    expect(failSpy).not.toHaveBeenCalled();
  });
  it('classifies unsupported write record slots through the fail callback', async () => {
    await expectWorkspaceToolInputError(() => resolveRecordWriteTarget(ctx(), 'record:///card.json?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
  });

  it('classifies malformed write record URLs through the fail callback', async () => {
    await expectWorkspaceToolInputError(() => resolveRecordWriteTarget(ctx(), 'record://brief.md'));
    await expectWorkspaceToolInputError(() => resolveRecordWriteTarget(ctx(), 'record:///brief.md?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa&expected_head=absent'));
    await expectWorkspaceToolInputError(() => resolveRecordWriteTarget(ctx(), 'record:///brief.md?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa&v=1'));
  });

  it('classifies unsupported read record slots through the fail callback', async () => {
    await expectWorkspaceToolInputError(() => resolveRecordReadTarget(ctx(), 'record:///bogus.md?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa&v=latest'));
    await expectWorkspaceToolInputError(() => resolveRecordReadTarget(ctx(), 'record:///card.json?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa&v=latest'));
    const vfsContext = {...ctx(),records:{...ctx().records!,listDeclaredRecordMetadata:()=>({kind:'found' as const,value:{card:{} as never,headId:'11111111-1111-4111-8111-111111111111',definitions:testRecordDefinitions().map((definition)=>({definition,classification:{kind:'empty' as const}}))}})}};
    await expectWorkspaceToolInputError(() => resolveScopedPath(vfsContext, 'record:///bogus.md', 'read'));
    await expectWorkspaceToolInputError(() => resolveScopedPath(vfsContext, 'record:///card.json', 'read'));
  });

  it('classifies malformed read record URLs through the fail callback', async () => {
    await expectWorkspaceToolInputError(() => resolveRecordReadTarget(ctx(), 'record://brief.md'));
  });

  it('keeps a syntactically valid record root semantically invalid', async () => {
    await expectWorkspaceToolInputError(() => resolveRecordWriteTarget(ctx(), 'record:///'));
    await expectWorkspaceToolInputError(() => resolveRecordReadTarget(ctx(), 'record:///'));
  });

  it('keeps a syntactically valid tmp root semantically invalid', async () => {
    await expectWorkspaceToolInputError(() => scopedPathResolvers.tmp(ctx(), 'tmp:///', 'read'));
  });

  it('formats the admitted exact work root and supported descendants canonically', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-work-root-format-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const workRoot = saivageWorkRoot(projectRoot);
    expect(workUrlFromAbsolutePath(projectRoot, workRoot)).toBe('work:///');
    for (const [segment, encoded] of [['space name', 'space%20name'], ['100%', '100%25'], ['café', 'caf%C3%A9'], ['space # percent% unicode-é', 'space%20%23%20percent%25%20unicode-%C3%A9'], ['#', '%23'], ['?', '%3F'], ['%23', '%2523'], ['%3F', '%253F']] as const) {
      mkdirSync(join(workRoot, segment));
      const url = workUrlFromAbsolutePath(projectRoot, join(workRoot, segment));
      expect(url).toBe(`work:///${encoded}`);
      expect(scopedPathResolvers.work({ ...ctx(), projectRoot }, url, 'read')).toMatchObject({ absolutePath: join(workRoot, segment) });
    }
    expect(() => workUrlFromAbsolutePath(projectRoot, join(projectRoot, 'outside'))).toThrow(/not under the work root/u);
  });

  it('leaves raw work query and fragment rejection at the work resolver boundary', async () => {
    await expectWorkspaceToolInputError(() => scopedPathResolvers.work(ctx(), 'work:///?query=yes', 'read'));
    await expectWorkspaceToolInputError(() => scopedPathResolvers.work(ctx(), 'work:///#fragment', 'read'));
    await expectWorkspaceToolInputError(() => scopedPathResolvers.work(ctx(), 'work:///child?query=yes', 'read'));
    await expectWorkspaceToolInputError(() => scopedPathResolvers.work(ctx(), 'work:///child#fragment', 'read'));
  });

  it('resolves adjacent-dot segments and rejects exact parent segments for filesystem schemes', () => {
    const context = ctx();
    const adjacentPaths = [
      ['project', () => scopedPathResolvers.project(context, 'project:///docs/v1..v2', 'read')],
      ['tmp', () => scopedPathResolvers.tmp(context, 'tmp:///card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/v1..v2', 'read')],
      ['work', () => scopedPathResolvers.work(context, 'work:///logs/v1..v2', 'read')],
      ['system', () => scopedPathResolvers.system(context, 'system:///opt/v1..v2')],
    ] as const;
    for (const [kind, resolvePath] of adjacentPaths) {
      expect(resolvePath()).toMatchObject({ kind });
    }

    const rejectedPaths = [
      () => scopedPathResolvers.project(context, 'project:///docs/../file', 'read'),
      () => scopedPathResolvers.project(context, 'project:///docs/%2E%2E/file', 'read'),
      () => scopedPathResolvers.tmp(context, 'tmp:///card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/../file', 'read'),
      () => scopedPathResolvers.tmp(context, 'tmp:///card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/%2E%2E/file', 'read'),
      () => scopedPathResolvers.work(context, 'work:///logs/../file', 'read'),
      () => scopedPathResolvers.work(context, 'work:///logs/%2E%2E/file', 'read'),
      () => scopedPathResolvers.system(context, 'system:///opt/../file'),
      () => scopedPathResolvers.system(context, 'system:///opt/%2E%2E/file'),
    ];
    for (const resolvePath of rejectedPaths) expect(resolvePath).toThrow();
  });

  it('resolves literal punctuation once across filesystem schemes, rejecting even empty raw components', () => {
    const context = ctx();
    const resolvers = [
      (suffix: string) => scopedPathResolvers.project(context, `project:///a${suffix}`, 'read'),
      (suffix: string) => scopedPathResolvers.tmp(context, `tmp:///card-a/a${suffix}`, 'read'),
      (suffix: string) => scopedPathResolvers.work(context, `work:///a${suffix}`, 'read'),
      (suffix: string) => scopedPathResolvers.system(context, `system:///a${suffix}`),
    ];
    for (const resolvePath of resolvers) {
      for (const suffix of ['%23', '%3F', '%2523', '%253F']) {
        const resolved = resolvePath(suffix);
        if (resolved.kind === 'record') throw new Error('Expected filesystem resolution.');
        expect(resolved.absolutePath).toContain(`a${decodeURIComponent(suffix)}`);
      }
      for (const suffix of ['?', '#', '?query=yes', '#fragment', '%2F', '%5C', '%ZZ']) expect(() => resolvePath(suffix)).toThrow();
    }
    for (const path of ['record:///brief%23.md', 'record:///brief%3F.md']) expect(() => resolveRecordReadTarget(context, path)).toThrow();
  });

  it('uses the selected card type compiled record definitions', () => {
    expect(testRecordDefinitions().map(({filename})=>filename)).toEqual(['brief.md','status.md','review.md']);
    for (const filename of ['brief.md', 'status.md', 'review.md']) expect(testRecordDefinition(filename).filename).toBe(filename);
  });

  it('keeps low-level record slot helpers as plain Error throwers', () => {
    expect(() => testRecordDefinition('bogus.md')).toThrow(Error);
    expect(() => testRecordDefinition('card.json')).toThrow(Error);
    expect(() => testRecordDefinition('nested/brief.md')).toThrow(Error);
    try {
      testRecordDefinition('bogus.md');
    } catch (error) {
      expect((error as Error).name).toBe('AuthoredRecordNotFoundError');
    }
  });

  it('translates only concrete authored-record absence into a tool-facing rejection', async () => {
    expect(resolveRecordReadTarget(ctx(),'record:///brief.md?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toMatchObject({projection:null,parsed:{version:null}});
    await expectWorkspaceToolInputError(()=>resolveRecordReadTarget(ctx(),'record:///brief.md?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa&v=1'));
    for (const suffix of ['', '&v=1']) {const hostile=new Error(`HOSTILE_STRICT_READ_${suffix}`);const failed={...ctx(),records:{...ctx().records!,readRecordCurrent:()=>{throw hostile;},readRecordVersion:()=>{throw hostile;}}};expect(()=>resolveRecordReadTarget(failed,`record:///brief.md?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa${suffix}`)).toThrow(hostile);}
    for (const selector of ['latest', 'next', 'open']) await expectWorkspaceToolInputError(() => resolveRecordReadTarget(ctx(), `record:///brief.md?card=card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa&v=${selector}`));
  });
});
