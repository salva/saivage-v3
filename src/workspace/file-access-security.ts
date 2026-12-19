import { existsSync, realpathSync } from 'node:fs';
import { basename, normalize, relative, resolve, sep } from 'node:path';
import { looksLikeSecretPath } from './secret-paths.js';

const NON_SECRET_READ_BLOCKED_PATHS: ReadonlySet<string> = new Set([
  '.saivage/agents/project-notices.jsonl',
  '.saivage/saivage.json',
  // Connection credentials require the MCP owner's safe observation, never raw Files reads.
  '.saivage/config/mcp-servers.json',
  '.saivage/config/observed-collections-native.json',
]);

const NON_SECRET_REDACT_PATHS: ReadonlySet<string> = new Set(['.saivage/saivage.yaml']);

function sanitizeFilePath(filePath: string): string {
  if (!filePath) return '';

  let cleaned = normalize(filePath);

  if (cleaned.startsWith('./')) {
    cleaned = cleaned.slice(2);
  }

  cleaned = cleaned.replace(/[/\\]+$/, '');

  return cleaned;
}

export function isReadBlocked(filePath: string): boolean {
  const clean = sanitizeFilePath(filePath);
  if (clean === '.saivage/diagnostics' || clean.startsWith('.saivage/diagnostics/')) return true;
  if (clean === '.saivage/locks' || clean.startsWith('.saivage/locks/')) return true;
  if (clean === '.saivage/repair-attic' || clean.startsWith('.saivage/repair-attic/')) return true;
  if (
    /^\.saivage\/agents\/conversations\/[^/]+\/images(?:\/|$)/u.test(clean) ||
    /^\.saivage\/cards\/project\/(?:children\/[a-z]+\/)*conversations\/[^/]+\/images(?:\/|$)/u.test(
      clean,
    )
  )
    return true;
  if (/^\.saivage\/agents\/conversations\/[^/]+\/index\.prev\.json$/.test(clean)) return true;
  if (
    /^\.saivage\/(?:agents|cards\/project(?:\/children\/[a-z]+)*)\/conversations\/[^/]+\/notice-cursor\.json$/u.test(
      clean,
    )
  )
    return true;
  if (NON_SECRET_READ_BLOCKED_PATHS.has(clean)) return true;
  try {
    return looksLikeSecretPath(clean);
  } catch {
    return true;
  }
}

export function isWriteBlocked(filePath: string): boolean {
  const clean = sanitizeFilePath(filePath);
  return looksLikeSecretPath(clean) || clean.startsWith('.saivage/locks/');
}

export function isRedacted(filePath: string): boolean {
  const clean = sanitizeFilePath(filePath);
  return NON_SECRET_REDACT_PATHS.has(clean);
}

export function isReplacementTempPath(path: string): boolean {
  // The suffix must end the component, not merely precede a final newline.
  return /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.saivage-tmp(?![\s\S])/su.test(
    basename(path),
  );
}

export function redactOperatorErrorMessage(message: string, projectRoot?: string): string {
  let redacted = message;
  if (projectRoot) {
    const resolvedRoot = resolve(projectRoot);
    redacted = redacted.split(resolvedRoot).join('[PROJECT_ROOT]');
  }
  return redacted.replace(/(\.saivage)?([A-Za-z]:)?(?:\/[^\s:]+)+/g, (pathLike) => {
    if (pathLike === '[PROJECT_ROOT]') {
      return pathLike;
    }
    return pathLike.startsWith('.saivage') ? pathLike : '[PATH_REDACTED]';
  });
}

type LexicalProjectPathResult = { absolutePath: string } & (
  | { safe: true; relativePath: string; reason?: never }
  | { safe: false; relativePath?: string; reason: string }
);

type SafeProjectPathResult = LexicalProjectPathResult & {
  realTargetProjectRelativePath?: string;
  realTargetAbsolutePath?: string;
};

export function hasParentPathSegment(path: string): boolean {
  return path.split('/').some((segment) => segment === '..');
}

export function resolveLexicalProjectPath(
  projectRoot: string,
  requestedPath: string,
): LexicalProjectPathResult {
  if (!requestedPath) {
    return { safe: false, absolutePath: '', reason: 'Path is required.' };
  }

  if (hasParentPathSegment(requestedPath)) {
    return {
      safe: false,
      absolutePath: '',
      reason: 'Path traversal detected. Use of ".." is not allowed.',
    };
  }

  const resolvedRoot = resolve(projectRoot);
  const normalized = requestedPath.startsWith('/')
    ? requestedPath
    : resolve(projectRoot, requestedPath);
  const resolvedPath = resolve(normalized);

  if (!resolvedPath.startsWith(resolvedRoot + sep) && resolvedPath !== resolvedRoot) {
    return {
      safe: false,
      absolutePath: '',
      reason: 'Path is outside the project root.',
    };
  }

  const rel = relative(resolvedRoot, resolvedPath).split(sep).join('/');
  return { safe: true, absolutePath: resolvedPath, relativePath: rel || '.' };
}

export function resolveContainedProjectPath(
  projectRoot: string,
  requestedPath: string,
): SafeProjectPathResult {
  const lexical = resolveLexicalProjectPath(projectRoot, requestedPath);
  if (!lexical.safe) return lexical;
  const { absolutePath: resolvedPath, relativePath } = lexical;
  const resolvedRoot = resolve(projectRoot);
  if (existsSync(resolvedPath)) {
    try {
      const realPath = realpathSync(resolvedPath);
      const realRoot = realpathSync(resolvedRoot);
      if (!realPath.startsWith(realRoot + sep) && realPath !== realRoot) {
        return {
          safe: false,
          absolutePath: resolvedPath,
          relativePath,
          reason: 'Symlink target is outside the project root.',
        };
      }
      const realTargetRel = relative(realRoot, realPath).split(sep).join('/');
      return {
        safe: true,
        absolutePath: resolvedPath,
        relativePath,
        realTargetProjectRelativePath: realTargetRel === '' ? '.' : realTargetRel,
        realTargetAbsolutePath: realPath,
      };
    } catch {
      return {
        safe: false,
        absolutePath: '',
        reason: 'Path cannot be resolved.',
      };
    }
  }

  return lexical;
}

export function toContainedRelativePath(projectRoot: string, rawPath: unknown): string | null {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return null;
  }

  const resolved = resolveContainedProjectPath(projectRoot, rawPath.trim());
  if (!resolved.safe || !resolved.relativePath) {
    return null;
  }

  return resolved.relativePath;
}
