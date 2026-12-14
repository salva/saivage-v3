import type { LocationQuery } from 'vue-router';

export type FileRoot = 'meta' | 'output';

export function effectiveFileRoot(query: LocationQuery): FileRoot {
  return query.root === 'output' ? 'output' : 'meta';
}

export function isSourcePreview(query: LocationQuery): boolean {
  return query.preview === 'source';
}

export function rootForPath(path: string): FileRoot | null {
  if (path === '.saivage/work' || path.startsWith('.saivage/work/')) return 'output';
  if (path === '.saivage' || path.startsWith('.saivage/')) return 'meta';
  return null;
}
