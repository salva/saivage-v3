import { afterEach, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
it('real MCP failed startup cleanup uncertainty exits at ingress before HTTP error or response', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-gc-fatal-')); roots.push(root);
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'tests/fixtures/mcp-gc-fatal.ts', root],
    { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' }, timeout: 20_000, killSignal: 'SIGKILL' });
  expect(child.error).toBeUndefined(); expect(child.signal).toBeNull(); expect(child.status).toBe(1);
  expect(child.stdout).toBe(''); expect(child.stderr).toContain('Fatal: PublicationOutcomeUnknownError');
  expect(child.stderr).toContain('MCP cleanup uncertain');
  expect(readFileSync(join(root, 'marker'), 'utf8')).toBe('request\ncontainment\n');
}, 25_000);
it.each([
  ['unlink', 'GC unlink uncertain', 'unlink\n'],
  ['fsync', 'GC directory fsync uncertain', 'unlink\nfsync\n'],
  ['close', 'GC directory close uncertain', 'unlink\nfsync\ndescriptor-close\n'],
  ['notice', 'PublicationOutcomeUnknownError', 'unlink\nfsync\ndescriptor-close\nnotice\n'],
])('real HTTP GC %s uncertainty exits before terminal result, descriptor cleanup or admission release', (mode, cause, trace) => {
  const root = mkdtempSync(join(tmpdir(), 'work-gc-fatal-')); roots.push(root);
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'tests/fixtures/work-gc-fatal.ts', root, mode],
    { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' }, timeout: 20_000, killSignal: 'SIGKILL' });
  expect(child.error).toBeUndefined(); expect(child.signal).toBeNull(); expect(child.status).toBe(1);
  expect(child.stdout).toBe('');
  expect(child.stderr).toContain('Fatal: PublicationOutcomeUnknownError');
  expect(child.stderr).toContain(cause);
  expect(child.stderr).not.toContain('synthetic private rename fault');
  expect(readFileSync(join(root, 'marker'), 'utf8')).toBe(`request\nheaders\nconfirmed\n${trace}`);
}, 25_000);
