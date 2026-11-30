import { expect, it, jest } from '@jest/globals';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderQualityReport } from '../../src/quality/report.js';
import type { PathLike } from 'node:fs';

const fs = await import('node:fs');
const { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } = fs;
const readRealPath = (path: PathLike) => fs.realpathSync(path);
const readStat = (path: PathLike) => fs.statSync(path);
const realpathSync = jest.fn(readRealPath);
const statSync = jest.fn(readStat);
jest.unstable_mockModule('node:fs', () => ({ ...fs, realpathSync, statSync }));
const { selectQualityScope } = await import('../../src/quality/scope.js');
const { resolveOperationReadablePath } = await import('../../src/runtime/operation-execution.js');

it('selects only admitted exact source, accounts for exclusions and refuses resolved private aliases', () => {
  const root = mkdtempSync(join(tmpdir(), 'quality-scope-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/a.ts'), 'export const a = 1;');
    writeFileSync(join(root, 'src/skip.ts'), 'excluded');
    writeFileSync(join(root, 'src/selected.yaml'), '{}');
    mkdirSync(join(root, '.saivage/cards'), { recursive: true });
    symlinkSync(join(root, '.saivage/cards'), join(root, 'private-alias'));
    const args = { root, selectedConfigPath: join(root, 'src/skip.ts'),
      sourcePaths: ['src/a.ts', 'src/skip.ts'], exclusions: ['src/skip.ts'], language: 'typescript' as const,
      resolveReadablePath: (path: string) => resolveOperationReadablePath(root, path) };
    const scope = selectQualityScope(args);
    expect(scope.files).toEqual([join(root, 'src/a.ts')]);
    expect(scope.skipped).toEqual([{ path: 'src/skip.ts', reason: 'excluded' }]);
    expect(selectQualityScope({ ...args, selectedConfigPath: join(root, 'src/selected.yaml'),
      sourcePaths: ['src'], exclusions: ['src/skip.ts'] })).toMatchObject({ files: [join(root, 'src/a.ts')],
      skipped: [{ path: 'src/selected.yaml', reason: 'unsupported' }, { path: 'src/skip.ts', reason: 'excluded' }] });
    symlinkSync(join(root, 'src/selected.yaml'), join(root, 'source-alias.ts'));
    expect(() => selectQualityScope({ ...args, selectedConfigPath: join(root, 'src/selected.yaml'),
      sourcePaths: ['source-alias.ts'] })).toThrow(/unavailable for raw content/);
    expect(() => selectQualityScope({ ...args, sourcePaths: ['private-alias'] })).toThrow(/allowed project source/);
    expect(() => selectQualityScope({ ...args, sourcePaths: ['.saivage/cards'] })).toThrow(/private/);
    expect(selectQualityScope({ ...args, sourcePaths: ['missing.ts'] }).skipped).toEqual([{ path: 'missing.ts', reason: 'unmatched' }]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('refuses the resolved publication spelling of a supported file but not a skipped entry', () => {
  const root = mkdtempSync(join(tmpdir(), 'quality-shape-'));
  try {
    const absolute = join(root, 'source.ts');
    const shaped = join(root, '.selected.yaml.11111111-1111-4111-8111-111111111111.saivage-tmp');
    writeFileSync(absolute, 'ordinary fixture');
    realpathSync.mockImplementation((path) => path === absolute ? shaped : fs.realpathSync(path));
    statSync.mockImplementation((path) => fs.statSync(path === shaped ? absolute : path));
    const args = { root, selectedConfigPath: join(root, 'unrelated.yaml'), sourcePaths: ['source.ts'],
      exclusions: [], language: 'typescript' as const, resolveReadablePath: (path: string) => join(root, path) };
    expect(() => selectQualityScope(args)).toThrow(/unavailable for raw content/);
    expect(selectQualityScope({ ...args, exclusions: ['source.ts'] }).skipped)
      .toEqual([{ path: 'source.ts', reason: 'excluded' }]);
  } finally {
    realpathSync.mockReset().mockImplementation(readRealPath);
    statSync.mockReset().mockImplementation(readStat);
    rmSync(root, { recursive: true, force: true });
  }
});

it('bounds only the report, discloses omitted findings and keeps native/normalized links and nonverdict', () => {
  const findings = Array.from({ length: 1000 }, () => ({ file: 'a.ts', rule: 'typed/no-floating-promises',
    severity: 'error' as const, start: { line: 1, column: 1 }, end: null, message: 'A diagnostic '.repeat(30) }));
  const syntheticSecret = 'synthetic-quality-canary'.repeat(1500);
  findings[0]!.message = `Authorization: Bearer ${syntheticSecret}`;
  const content = renderQualityReport({ operation: 'code-quality.typescript.eslint', invocation: 'invocation', outcome: 'findings',
    artifactRoot: '.saivage/work/quality/invocation', files: ['a.ts'], skipped: [], result: {
      invocation: '11111111-1111-4111-8111-111111111111', outcome: 'findings', native_exit: 1, tool_versions: {},
      diagnostic: 'Authorization: Bearer synthetic-diagnostic-canary', native: [], findings, coverage: [], limitations: ['Fixture only.'],
      git: { head: null, status: null, applicability: 'unknown', diagnostic: null },
    } });
  expect(Buffer.byteLength(content)).toBeLessThan(48000);
  expect(content).toMatch(/omitted findings:[1-9]/);
  // This first finding alone exceeds the exact contiguous row budget.
  expect(content).toContain('Shown findings:0');
  expect(content).not.toContain('synthetic-quality-canary');
  expect(content).toContain('Authorization: Bearer synthetic-diagnostic-canary');
  expect(findings[0]!.message).toContain(syntheticSecret);
  expect(content).toContain('/native.json');
  expect(content).toContain('/findings.json');
  expect(content).toContain('not product acceptance');
  expect(findings).toHaveLength(1000);
});
