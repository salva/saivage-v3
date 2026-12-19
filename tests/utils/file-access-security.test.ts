import { describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectAgentReadPath } from '../../src/workspace/agent-read-path.js';
import { replacementTempPath } from '../../src/persistence/replace-file.js';
import {
  isReadBlocked,
  isReplacementTempPath,
  isWriteBlocked,
  redactOperatorErrorMessage,
  resolveContainedProjectPath,
} from '../../src/workspace/file-access-security.js';

it('blocks notice files only in their private namespaces', () => {
  for (const path of [
    '.saivage/agents/project-notices.jsonl',
    '.saivage/agents/conversations/analyst/notice-cursor.json',
    '.saivage/cards/project/conversations/planner/notice-cursor.json',
    '.saivage/cards/project/children/aa/children/b/conversations/executor/notice-cursor.json',
  ]) {
    expect(isReadBlocked(`./${path}`)).toBe(true);
    expect(isReadBlocked(`${path}.md`)).toBe(false);
  }
  expect(isReadBlocked('docs/project-notices.jsonl')).toBe(false);
  expect(isReadBlocked('docs/notice-cursor.json')).toBe(false);
});

it('recognizes only the exact replacement basename produced for a v4 UUID', () => {
  const id = '12345678-1234-4abc-8def-123456789abc';
  const path = replacementTempPath('/inert/settings.dotted\nname.yaml', id);
  expect(isReplacementTempPath(path)).toBe(true);
  for (const ordinary of [
    '/inert/settings.saivage-tmp',
    path.replace('-4abc-', '-5abc-'),
    path.replace('-8def-', '-7def-'),
    path.replace(id, id.toUpperCase()),
    `${path}\n`,
    `${path}/child`,
    `/inert/..${id}.saivage-tmp`,
  ]) expect(isReplacementTempPath(ordinary)).toBe(false);
});

describe('resolveContainedProjectPath', () => {
  it('blocks private observed authority via ordinary agent aliases', () => {
    const root = mkdtempSync(join(tmpdir(), 'observed-agent-path-'));
    try {
      mkdirSync(join(root, '.saivage/config'), { recursive: true });
      for (const [index, path] of ['observed-collections-native.json', 'xerj.key'].entries()) {
        const privatePath = join(root, '.saivage/config', path);
        expect(inspectAgentReadPath(privatePath).blocked).toBe(true);
        writeFileSync(privatePath, 'synthetic-private-authority');
        const alias = join(root, `reference-${index}.txt`);
        symlinkSync(privatePath, alias);
        expect(inspectAgentReadPath(alias).blocked).toBe(true);
      }
      const key = join(root, 'private.key'); writeFileSync(key, 'synthetic');
      symlinkSync(key, join(root, 'ordinary.txt'));
      expect(inspectAgentReadPath(join(root, 'ordinary.txt')).blocked).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('admits adjacent dots while preserving traversal and containment boundaries', () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-contained-path-root-'));
    const outside = mkdtempSync(join(tmpdir(), 'saivage-contained-path-outside-'));
    try {
      const outsideFile = join(outside, 'outside.txt');
      writeFileSync(outsideFile, 'outside', 'utf8');
      symlinkSync(outsideFile, join(root, 'escaping-link'));

      expect(resolveContainedProjectPath(root, 'docs/v1..v2.md')).toMatchObject({
        safe: true,
        relativePath: 'docs/v1..v2.md',
      });
      for (const path of ['..', '../x', 'a/../b']) {
        expect(resolveContainedProjectPath(root, path)).toMatchObject({
          safe: false,
          reason: 'Path traversal detected. Use of ".." is not allowed.',
        });
      }
      expect(resolveContainedProjectPath(root, outsideFile)).toMatchObject({
        safe: false,
        reason: 'Path is outside the project root.',
      });
      expect(resolveContainedProjectPath(root, 'escaping-link')).toMatchObject({
        safe: false,
        reason: 'Symlink target is outside the project root.',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('isWriteBlocked', () => {
  it('preserves secret and lock descendant blocking boundaries', () => {
    expect(isWriteBlocked('.saivage/auth-profiles.json')).toBe(true);
    expect(isWriteBlocked('.saivage/locks/runtime.lock')).toBe(true);
    expect(isWriteBlocked('./.saivage/locks/runtime.lock')).toBe(true);
    expect(isWriteBlocked('.saivage/locks')).toBe(false);
    expect(isWriteBlocked('src/app.ts')).toBe(false);
  });
});

describe('redactOperatorErrorMessage strips projectRoot from error text', () => {
  it('replaces the resolved project root with [PROJECT_ROOT]', () => {
    const message = 'ENOENT: no such file or directory, open \'/work/saivage-v3/.saivage/state/runtime.json\'';
    const redacted = redactOperatorErrorMessage(message, '/work/saivage-v3');
    expect(redacted).toContain('[PROJECT_ROOT]');
    expect(redacted).not.toContain('/work/saivage-v3/');
  });

  it('redacts unrelated absolute paths to [PATH_REDACTED]', () => {
    const message = 'failed to read /etc/shadow while resolving config';
    const redacted = redactOperatorErrorMessage(message, '/work/saivage-v3');
    expect(redacted).toContain('[PATH_REDACTED]');
    expect(redacted).not.toContain('/etc/shadow');
  });

  it('keeps .saivage relative paths visible for operator diagnostics', () => {
    const message = 'Failed to read .saivage/state/runtime.json';
    const redacted = redactOperatorErrorMessage(message, '/work/saivage-v3');
    expect(redacted).toContain('.saivage/state/runtime.json');
  });
});
