import { normalize, resolve } from 'node:path';
import { looksLikeNormalizedSecretPath } from '../redaction/index.js';

export function looksLikeSecretPath(absolutePath: string): boolean {
  if (!absolutePath) return false;
  return looksLikeNormalizedSecretPath(normalize(resolve(absolutePath)).replace(/\\/g, '/'));
}
