import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { SAIVAGE_CARDS_RELATIVE_DIR } from '../persistence/index.js';
import { isWithinReadRoot } from './agent-read-path.js';

const MAX_CLASSIFIER_SYMLINK_EXPANSIONS = 40;

export function isReservedCardPath(projectRoot: string, absolutePath: string): boolean {
  return isWithinReadRoot(resolve(projectRoot, SAIVAGE_CARDS_RELATIVE_DIR), absolutePath);
}

export function classifyCardPathAlias(
  projectRoot: string,
  absolutePath: string,
): 'generic' | 'reserved-card' | 'indeterminate' {
  const lexicalProjectRoot = resolve(projectRoot);
  let expandedPath = resolve(absolutePath);
  if (isReservedCardPath(lexicalProjectRoot, expandedPath)) return 'reserved-card';
  let realProjectRoot: string;
  try {
    realProjectRoot = realpathSync(lexicalProjectRoot);
  } catch {
    return 'indeterminate';
  }
  const reserved = (path: string) =>
    isReservedCardPath(lexicalProjectRoot, path) || isReservedCardPath(realProjectRoot, path);
  const expandedPaths = new Set<string>([expandedPath]);
  const followedLinks = new Set<string>();
  let expansions = 0;

  for (;;) {
    if (reserved(expandedPath)) return 'reserved-card';
    const root = parse(expandedPath).root;
    const components = relative(root, expandedPath)
      .split(sep)
      .filter((component) => component.length > 0);
    let prefix = root;
    let restarted = false;

    for (let index = 0; index < components.length; index += 1) {
      const componentPath = join(prefix, components[index]!);
      let stat;
      try {
        stat = lstatSync(componentPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'generic';
        return 'indeterminate';
      }

      if (!stat.isSymbolicLink()) {
        prefix = componentPath;
        continue;
      }

      if (expansions >= MAX_CLASSIFIER_SYMLINK_EXPANSIONS || followedLinks.has(componentPath))
        return 'indeterminate';
      followedLinks.add(componentPath);
      expansions += 1;

      let linkDestination: string;
      try {
        linkDestination = readlinkSync(componentPath);
      } catch {
        return 'indeterminate';
      }
      const destination = isAbsolute(linkDestination)
        ? resolve(linkDestination)
        : resolve(dirname(componentPath), linkDestination);
      expandedPath = resolve(destination, ...components.slice(index + 1));
      if (reserved(expandedPath)) return 'reserved-card';
      if (expandedPaths.has(expandedPath)) return 'indeterminate';
      expandedPaths.add(expandedPath);
      restarted = true;
      break;
    }

    if (!restarted) return 'generic';
  }
}
