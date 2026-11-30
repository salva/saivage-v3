import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';


import { invokeBoundObservation as invokeTestTool } from '../helpers/invoke-bound-observation.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import type { AgentName } from '../../src/schemas/index.js';

const opened: string[] = [];
const inspected: string[] = [];
const shapedMetadata = new Map<string, string>();
jest.unstable_mockModule('node:fs', () => ({
  ...fs,
  lstatSync: (path: string) => {
    inspected.push(path);
    return fs.lstatSync(path);
  },
  realpathSync: (path: string) => {
    inspected.push(path);
    return shapedMetadata.get(path) ?? fs.realpathSync(path);
  },
  readFileSync: (path: string, ...args: unknown[]) => {
    opened.push(String(path));
    return Reflect.apply(fs.readFileSync, undefined, [path, ...args]);
  },
}));
const { skillToolBinders } = await import('../../src/tools/skill-provider.js');

function surfaceFor(root: string, agentName: AgentName, selectedConfigPath = join(root, 'selected.yaml')) {
  return buildInvocationSurfaceFixture(agentName, [
    bindToolProvider('skill', skillToolBinders, { projectRoot: root, agentName, selectedConfigPath }),
  ]);
}

function temporaryProject(test: (root: string, skillsDir: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'saivage-skill-provider-'));
  const skillsDir = join(root, '.saivage', 'skills');
  mkdirSync(skillsDir, { recursive: true });
  writeFileSync(join(root, 'selected.yaml'), '');
  opened.length = 0;
  inspected.length = 0;
  return test(root, skillsDir).finally(() => {
    shapedMetadata.clear();
    rmSync(root, { recursive: true, force: true });
  });
}

function writeCatalog(skillsDir: string): void {
  writeFileSync(join(skillsDir, 'index.json'), JSON.stringify([
    { name: 'shared', file: 'shared.md', target_agents: ['executor', 'reviewer'] },
    { name: 'reviewer-skill', file: 'reviewer.md', target_agents: ['reviewer'] },
    { name: 'executor-skill', file: 'executor.md', target_agents: ['executor'] },
    { name: 'broken', file: 'missing.md', target_agents: ['executor'] },
  ]), 'utf8');
  writeFileSync(join(skillsDir, 'shared.md'), 'shared', 'utf8');
  writeFileSync(join(skillsDir, 'reviewer.md'), 'review', 'utf8');
  writeFileSync(join(skillsDir, 'executor.md'), '# Executor Skill\n', 'utf8');
}

describe('SkillProvider', () => {
  it.each(['selected-index', 'external-selection', 'protected-source'])(
    'refuses both index operations before opening the %s input',
    async (kind) => temporaryProject(async (root, skillsDir) => {
      const parent = mkdtempSync(join(tmpdir(), 'saivage-external-skill-index-'));
      try {
        const index = join(skillsDir, 'index.json');
        const outside = join(parent, 'ordinary-notes.txt');
        const auth = join(root, '.saivage', 'auth-profiles.json');
        const target = kind === 'selected-index' ? index : kind === 'external-selection' ? outside : auth;
        const selected = kind === 'protected-source' ? join(root, 'selected.yaml') : target;
        writeFileSync(target, 'INERT_NOT_JSON');
        if (target !== index) symlinkSync(target, index);
        const surface = surfaceFor(root, 'executor', selected);
        for (const args of [{}, { name: 'unavailable' }]) {
          expect(await invokeTestTool(surface, 'skill', args)).toEqual({
            success: false, error: 'Skill source is not permitted.',
          });
        }
        expect(opened).not.toContain(index);
        expect(opened).not.toContain(target);
      } finally {
        rmSync(parent, { recursive: true, force: true });
      }
    }),
  );

  it('lists without checking member targets and refuses protected sources before opening them', async () =>
    temporaryProject(async (root, skillsDir) => {
      const parent = mkdtempSync(join(tmpdir(), 'saivage-external-skill-target-'));
      try {
        const line = 'api_key=INERT_SKILL_SOURCE_µ\n';
        const selected = join(parent, 'selected.yaml');
        const shaped = join(root, '.notes.01234567-89ab-4cde-8fab-0123456789ab.saivage-tmp');
        const targets = {
          selection: selected,
          auth: join(root, '.saivage', 'auth-profiles.json'),
          card: join(root, '.saivage/cards/project/conversations/executor/versions/inert.jsonl'),
          ordinary: join(root, 'ordinary.md'),
          'shaped-alias': join(root, 'metadata-only.md'),
        };
        for (const [name, path] of Object.entries(targets)) {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, line);
          symlinkSync(path, join(skillsDir, `${name}.md`));
        }
        shapedMetadata.set(join(skillsDir, 'shaped-alias.md'), shaped);
        const names = [...Object.keys(targets), 'shaped-lexical'];
        const index = join(skillsDir, 'index.json');
        writeFileSync(index, JSON.stringify(names.map(name => ({
          name,
          file: name === 'shaped-lexical' ? basename(shaped) : `${name}.md`,
          target_agents: ['executor'],
        }))));
        const surface = surfaceFor(root, 'executor', selected);
        expect(await invokeTestTool(surface, 'skill', {})).toEqual({
          success: true, data: { skills: names.map(name => ({ name })) },
        });
        expect(opened).toEqual([index]);
        for (const name of names) {
          expect(inspected).not.toContain(join(skillsDir, name === 'shaped-lexical' ? basename(shaped) : `${name}.md`));
        }
        for (const name of names.filter(name => name !== 'ordinary')) {
          expect(await invokeTestTool(surface, 'skill', { name })).toEqual({
            success: false, error: 'Skill source is not permitted.',
          });
        }
        expect(opened).toEqual(Array(names.length).fill(index));
        const ordinary = await invokeTestTool(surface, 'skill', { name: 'ordinary' });
        expect(opened.at(-1)).toBe(targets.ordinary);
        expect(ordinary).toEqual({
          success: true, data: { skill_name: 'ordinary', skill_content: line },
        });
      } finally {
        rmSync(parent, { recursive: true, force: true });
      }
    }));

  it('loads the manually provisioned recovery procedure while preserving custom entries and role filtering', async () => temporaryProject(async (root, skillsDir) => {
    const procedure = readFileSync(new URL('../../docs/runbook/analyst-recovery.md', import.meta.url), 'utf8');
    const custom = '# Project recovery notes\n\nContact the project requirement owner.\n';
    const existing = [
      { name: 'project-notes', file: 'project.md', target_agents: ['analyst'] },
      { name: 'delivery-checks', file: 'delivery.md', target_agents: ['executor'] },
    ];
    writeFileSync(join(skillsDir, 'project.md'), custom, 'utf8');
    writeFileSync(join(skillsDir, 'delivery.md'), '# Delivery checks\n', 'utf8');
    writeFileSync(join(skillsDir, 'analyst-runtime-recovery.md'), procedure, 'utf8');
    writeFileSync(join(skillsDir, 'index.json'), JSON.stringify([
      ...existing,
      { name: 'analyst-runtime-recovery', file: 'analyst-runtime-recovery.md', target_agents: ['analyst'] },
    ]), 'utf8');
    const analyst = surfaceFor(root, 'analyst');
    const executor = surfaceFor(root, 'executor');

    expect(await invokeTestTool(analyst, 'skill', {})).toEqual({
      success: true,
      data: { skills: [{ name: 'project-notes' }, { name: 'analyst-runtime-recovery' }] },
    });
    expect(await invokeTestTool(analyst, 'skill', { name: 'analyst-runtime-recovery' })).toEqual({
      success: true,
      data: { skill_name: 'analyst-runtime-recovery', skill_content: procedure },
    });
    expect(await invokeTestTool(analyst, 'skill', { name: 'project-notes' })).toEqual({
      success: true,
      data: { skill_name: 'project-notes', skill_content: custom },
    });
    expect(await invokeTestTool(executor, 'skill', {})).toEqual({
      success: true,
      data: { skills: [{ name: 'delivery-checks' }] },
    });
    expect(await invokeTestTool(executor, 'skill', { name: 'analyst-runtime-recovery' })).toEqual({
      success: false,
      error: "Skill 'analyst-runtime-recovery' is unavailable for agent 'executor'.",
    });
  }));

  it('leaves an unprovisioned Analyst catalog empty and recovery unavailable', async () => temporaryProject(async (root) => {
    const analyst = surfaceFor(root, 'analyst');
    expect(await invokeTestTool(analyst, 'skill', {})).toEqual({ success: true, data: { skills: [] } });
    expect(await invokeTestTool(analyst, 'skill', { name: 'analyst-runtime-recovery' })).toEqual({
      success: false,
      error: "Skill 'analyst-runtime-recovery' is unavailable for agent 'analyst'.",
    });
  }));

  it('returns only ordered role-filtered name projections', async () => temporaryProject(async (root, skillsDir) => {
    writeCatalog(skillsDir);
    const surface = surfaceFor(root, 'executor');

    expect(await invokeTestTool(surface, 'skill', {})).toEqual({
      success: true,
      data: { skills: [{ name: 'shared' }, { name: 'executor-skill' }, { name: 'broken' }] },
    });
  }));

  it('returns the exact named skill projection without delimiters or metadata', async () => temporaryProject(async (root, skillsDir) => {
    writeCatalog(skillsDir);
    const surface = surfaceFor(root, 'executor');

    expect(await invokeTestTool(surface, 'skill', { name: 'executor-skill' })).toEqual({
      success: true,
      data: { skill_name: 'executor-skill', skill_content: '# Executor Skill\n' },
    });
  }));

  it('returns generic model-visible errors for missing, cross-role, and file-read failures', async () => temporaryProject(async (root, skillsDir) => {
    writeCatalog(skillsDir);
    const surface = surfaceFor(root, 'executor');

    expect(await invokeTestTool(surface, 'skill', { name: 'missing' })).toEqual({
      success: false,
      error: "Skill 'missing' is unavailable for agent 'executor'.",
    });
    expect(await invokeTestTool(surface, 'skill', { name: 'reviewer-skill' })).toEqual({
      success: false,
      error: "Skill 'reviewer-skill' is unavailable for agent 'executor'.",
    });
    expect(await invokeTestTool(surface, 'skill', { name: 'broken' })).toEqual({
      success: false,
      error: expect.stringMatching(/Failed to read skill 'broken' file at .*missing\.md: ENOENT/),
    });
  }));
});
