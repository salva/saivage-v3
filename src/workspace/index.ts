export { looksLikeSecretPath } from './secret-paths.js';
export {
  inventoryWorkGarbage,
  collectWorkGarbage,
  WorkGcInterruptedError,
  WorkGcReferenceScopeError,
} from './work-garbage-collector.js';
export { inspectAgentReadPath, isSelectedConfigPath, isWithinReadRoot } from './agent-read-path.js';
export { classifyCardPathAlias, isReservedCardPath } from './physical-card-path.js';
export {
  hasParentPathSegment,
  isReadBlocked,
  isRedacted,
  isReplacementTempPath,
  isWriteBlocked,
  redactOperatorErrorMessage,
  resolveContainedProjectPath,
  toContainedRelativePath,
} from './file-access-security.js';
export { parseScopedPathScheme, workUrlFromAbsolutePath } from './scoped-path-schemes.js';
export {
  displayPathForResolved,
  globToRegExp,
  isHiddenPath,
  listScopedPath,
  listVisibleDirectoryEntries,
  resolveScopedPath,
  resolveAgentReadPath,
  resolveLexicalImagePath,
  resolveWorkspaceUrlPath,
  visitScopedFiles,
  type VfsResolved,
} from './vfs.js';
