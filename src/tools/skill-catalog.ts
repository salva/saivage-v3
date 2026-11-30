import { readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import { skillIndexSchema, type SkillIndexEntry, type AgentName } from '../schemas/index.js';
import {
  classifyCardPathAlias,
  isReadBlocked,
  isRedacted,
  isReplacementTempPath,
  isReservedCardPath,
  isSelectedConfigPath,
  isWithinReadRoot,
  looksLikeSecretPath,
} from '../workspace/index.js';

interface SkillCatalogItem {
  readonly name: string;
}

interface SkillCatalogContent {
  readonly name: string;
  readonly content: string;
}

export class SkillCatalog {
  private readonly skillsPath: string;
  private readonly indexPath: string;

  constructor(
    private readonly projectRoot: string,
    private readonly selectedConfigPath: string,
  ) {
    this.skillsPath = resolve(projectRoot, '.saivage', 'skills');
    this.indexPath = join(this.skillsPath, 'index.json');
  }

  list(agentName: AgentName): SkillCatalogItem[] {
    return this.loadIndex()
      .filter((entry) => entry.target_agents.includes(agentName))
      .map((entry) => ({ name: entry.name }));
  }

  read(agentName: AgentName, name: string): SkillCatalogContent {
    const entry = this.loadIndex().find(
      (candidate) => candidate.name === name && candidate.target_agents.includes(agentName),
    );
    if (!entry) throw new Error(`Skill '${name}' is unavailable for agent '${agentName}'.`);

    const filePath = resolve(this.skillsPath, entry.file);
    const relativePath = relative(this.skillsPath, filePath);
    if (
      relativePath === '..' ||
      relativePath.startsWith(`..${sep}`) ||
      resolve(this.skillsPath, relativePath) !== filePath
    ) {
      throw new Error(`Skill '${name}' file escapes the skills directory: ${entry.file}`);
    }

    try {
      return { name: entry.name, content: this.readSource(filePath) };
    } catch (error) {
      if (error instanceof SkillSourceRefusal) throw error;
      throw new Error(
        `Failed to read skill '${name}' file at ${filePath}: ${errorMessage(error)}`,
        { cause: error },
      );
    }
  }

  private loadIndex(): SkillIndexEntry[] {
    let text: string;
    try {
      text = this.readSource(this.indexPath);
    } catch (error) {
      if (error instanceof SkillSourceRefusal) throw error;
      if (isEnoent(error)) return [];
      throw new Error(`Failed to read skill index at ${this.indexPath}: ${errorMessage(error)}`, {
        cause: error,
      });
    }

    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new Error(`Failed to parse skill index at ${this.indexPath}: ${errorMessage(error)}`, {
        cause: error,
      });
    }

    const parsed = skillIndexSchema.safeParse(value);
    if (!parsed.success)
      throw new Error(`Invalid skill index at ${this.indexPath}: ${parsed.error.message}`, {
        cause: parsed.error,
      });
    return parsed.data;
  }

  private readSource(path: string): string {
    const protectedPath = (root: string, spelling: string) =>
      isReplacementTempPath(spelling) ||
      looksLikeSecretPath(spelling) ||
      isReservedCardPath(root, spelling) ||
      (isWithinReadRoot(root, spelling) &&
        (isReadBlocked(relative(root, spelling)) || isRedacted(relative(root, spelling))));
    if (path === resolve(this.selectedConfigPath) || protectedPath(this.projectRoot, path))
      throw new SkillSourceRefusal();
    if (classifyCardPathAlias(this.projectRoot, path) !== 'generic') throw new SkillSourceRefusal();

    let actual: string;
    try {
      actual = realpathSync(path);
    } catch (error) {
      if (isEnoent(error)) throw error;
      throw new SkillSourceRefusal();
    }
    let protectedSource: boolean;
    try {
      protectedSource =
        protectedPath(realpathSync(this.projectRoot), actual) ||
        isSelectedConfigPath(path, this.selectedConfigPath, actual);
    } catch {
      throw new SkillSourceRefusal();
    }
    if (protectedSource) throw new SkillSourceRefusal();
    return readFileSync(actual, 'utf8');
  }
}

class SkillSourceRefusal extends Error {
  constructor() {
    super('Skill source is not permitted.');
  }
}

function isEnoent(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function errorMessage(error: unknown): string {
  return typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
    ? error.message
    : String(error);
}
