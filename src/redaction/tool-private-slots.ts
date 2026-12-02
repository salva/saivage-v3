import { classifyWorkspaceUrlSyntax } from '../contracts/index.js';
import { redactUrl, SECRET_REDACTION_PLACEHOLDER } from './url.js';

type ObjectFields = Record<string, unknown>;
type SlotProjector = (source: unknown, display: string) => string;
type FieldProjector = (key: string, value: unknown) => unknown;
type ObjectProjector = (source: ObjectFields, field: FieldProjector) => ObjectFields;

const displayOnly: SlotProjector = (_source, display) => display;
const copyFields: ObjectProjector = (source, field) =>
  Object.fromEntries(Object.entries(source).map(([key, value]) => [key, field(key, value)]));
const isObject = (value: unknown): value is ObjectFields =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function projectPrivateToolUrl(value: unknown, project = displayOnly): string {
  return project(
    value,
    typeof value === 'string' ? redactUrl(value) : SECRET_REDACTION_PLACEHOLDER,
  );
}

const OMITTED_WORKSPACE_URL = '[OMITTED_WORKSPACE_URL]';
export const OMITTED_WORKSPACE_URL_ARGUMENTS_JSON = JSON.stringify({ url: OMITTED_WORKSPACE_URL });

export function projectWorkspaceUrlArguments(
  value: unknown,
  project = displayOnly,
): { url: string } | undefined {
  if (!isObject(value) || Object.keys(value).length !== 1 || !Object.hasOwn(value, 'url'))
    return undefined;
  const { url } = value;
  return {
    url: project(
      url,
      typeof url === 'string' && classifyWorkspaceUrlSyntax(url).kind === 'filesystem'
        ? url
        : OMITTED_WORKSPACE_URL,
    ),
  };
}

export function projectWorkspaceUrlArgumentsForModel(encoded: string): string {
  let decoded: unknown;
  try {
    decoded = JSON.parse(encoded);
  } catch {
    return OMITTED_WORKSPACE_URL_ARGUMENTS_JSON;
  }
  const projected = projectWorkspaceUrlArguments(decoded);
  return projected === undefined || projected.url === OMITTED_WORKSPACE_URL
    ? OMITTED_WORKSPACE_URL_ARGUMENTS_JSON
    : JSON.stringify(projected);
}

// Used at the original MCP registration/replacement argument boundary, even for rejected inputs.
export function projectMcpConnectionDefinitionSlots(
  value: unknown,
  projectPrivate = displayOnly,
  projectObject = copyFields,
): unknown {
  const omit = (source: unknown) => projectPrivate(source, SECRET_REDACTION_PLACEHOLDER);
  if (!isObject(value)) return omit(value);
  return projectObject(value, (key, connection) => {
    if (key !== 'connection') return connection;
    if (!isObject(connection)) return omit(connection);
    return projectObject(connection, (field, slot) => {
      if (field === 'url') return projectPrivateToolUrl(slot, projectPrivate);
      if (field === 'env')
        return isObject(slot) ? projectObject(slot, (_name, entry) => omit(entry)) : omit(slot);
      return slot;
    });
  });
}
