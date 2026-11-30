import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentName } from '../../src/schemas/index.js';

export const SKILL_EVIDENCE_TEXT = '# api_key=INERT_BOUND_SKILL_SOURCE_µ\n';
export const SKILL_EVIDENCE_NAMES = ['selection', 'auth', 'card', 'ordinary'] as const;

export function writeSkillSourceEvidence(projectRoot: string, selectedConfigPath: string, agents: AgentName[]): void {
  const skills = join(projectRoot, '.saivage/skills');
  const targets = {
    selection: selectedConfigPath,
    auth: join(projectRoot, '.saivage/auth-profiles.json'),
    card: join(projectRoot, '.saivage/cards/project/conversations/executor/versions/inert-skill-source.jsonl'),
    ordinary: join(projectRoot, 'ordinary-skill.md'),
  };
  mkdirSync(skills, { recursive: true });
  for (const [name, path] of Object.entries(targets)) {
    if (name !== 'selection') {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, SKILL_EVIDENCE_TEXT);
    }
    symlinkSync(path, join(skills, `${name}.md`));
  }
  writeFileSync(join(skills, 'index.json'), JSON.stringify(SKILL_EVIDENCE_NAMES.map(name => ({
    name, file: `${name}.md`, target_agents: agents,
  }))));
}

export function expectedSkillSourceEvidence(name: typeof SKILL_EVIDENCE_NAMES[number]) {
  return name === 'ordinary'
    ? { success: true, data: { skill_name: name, skill_content: SKILL_EVIDENCE_TEXT } }
    : { success: false, error: 'Skill source is not permitted.' };
}
