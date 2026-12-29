import { describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { copyInventoryFixture } from './doc-inventory-fixture.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import ts from 'typescript';
import {
  VALUE_CONTRACT_MANIFEST,
  formatVerificationResult,
  serializeValueContractClaim,
  verifyCardDiffPivotDocs,
  verifyClosedVocabularyDocs,
  verifyDocSourceContracts,
  verifyErrorShapeDocs,
  verifyIdentityGrammarDocs,
  verifySourceConstantDocs,
  verifyToolContractDocs,
} from '../../scripts/verify-doc-routes.js';

const SCRIPT = join(process.cwd(), 'scripts/verify-doc-routes.js');
jest.setTimeout(240_000);
const CARD_ERROR_PATHS = ['src/application/read-models/cards-read-model.ts', 'src/cards/card-service.ts', 'src/contracts/historical-version-not-found.ts', 'src/contracts/operator-api-runtime-cards.ts', 'src/persistence/card-files.ts', 'src/server/routes/operator-runtime-card-handlers.ts'];
const PROCESS_PATHS = ['src/application/external-analyst-operations.ts', 'src/application/runtime-composition.ts', 'src/mcp/mcp-manager.ts', 'src/mcp/server-runtime.ts', 'src/runtime/actors/supervisor-runtime-api.ts', 'src/runtime/managed-process-group-registry.ts', 'src/tools/process-provider.ts'];
const LEAN_SOURCE = 'src/config/system-templates/lean/template.ts';
const SHIPPED_TOOL_PATHS = ['src/config/system-templates/classic-git/template.ts', 'src/config/system-templates/classic-shared.ts', 'src/config/system-templates/classic-typed/template.ts', LEAN_SOURCE, 'src/config/system-templates/registry.ts', 'src/contracts/index.ts', 'src/contracts/oversight-tool-policy.ts', 'src/schemas/saivage-config.ts'];
const TOOL_RELATION_PATHS = [...SHIPPED_TOOL_PATHS, 'src/contracts/result-envelope.ts', 'src/schemas/index.ts', 'src/schemas/quality-operation-config.ts', 'src/tools/mcp-provider.ts', 'src/tools/quality-provider.ts', 'src/tools/tool-invocation-outbound.ts', 'web/src/utils/tool-presenters/presenters.ts'].sort();
const EXPECTED_CATALOG = {
  'constant.analyst-orientation-max-bytes': ['constants', ['src/application/read-models/analyst-orientation.ts']],
  'constant.analyst-title-preview-max-bytes': ['constants', ['src/application/read-models/analyst-orientation.ts']],
  'constant.app-cleanup-leaf-timeout-ms': ['constants', ['src/boot/app.ts']],
  'constant.compaction-refine-max-invocations': ['constants', ['src/runtime/actors/compaction/refine-accumulator.ts']],
  'constant.emit-result-summary-max-chars': ['constants', ['src/runtime/card-process/card-process-config.ts']],
  'constant.managed-process-post-kill-verification-ms': ['constants', PROCESS_PATHS],
  'constant.managed-process-term-grace-ms': ['constants', PROCESS_PATHS],
  'constant.maximum-card-depth-segments': ['constants', ['src/application/read-models/canonical-card-files-read-model.ts', 'src/cards/card-service.ts', 'src/schemas/card-id.ts']],
  'constant.node-corrective-rearm-limit': ['constants', ['src/runtime/actors/agent-executor.ts']],
  'constant.summarizer-completion-tokens': ['constants', ['src/runtime/actors/compaction/summarizer.ts']],
  'constant.summarizer-output-target-bytes': ['constants', ['src/runtime/actors/compaction/summarizer.ts']],
  'constant.sync-hub-debounce-ms': ['constants', ['src/server/sync-hub.ts']],
  'constant.tool-result-envelope-max-bytes': ['constants', ['src/contracts/builtin-tool-inputs.ts', 'src/tools/card-inspection-provider.ts', 'src/tools/card-version-provider.ts', 'src/tools/project-file-tools.ts', 'src/tools/response-packer.ts']],
  'error.analyst-turn-busy': ['errors', ['src/contracts/operator-api-chats.ts', 'src/server/routes/operator-chat-handlers.ts']],
  'error.cards-diff-404': ['errors', CARD_ERROR_PATHS],
  'error.cards-history-404': ['errors', CARD_ERROR_PATHS],
  'error.unauthorized': ['errors', ['src/contracts/operator-api-core.ts']],
  'error.unexpected-internal': ['errors', ['src/contracts/operator-api-core.ts', 'src/server/contract-runtime.ts']],
  'identity.card': ['identities', ['src/application/read-models/canonical-card-files-read-model.ts', 'src/cards/card-service.ts', 'src/schemas/card-id.ts']],
  'identity.conversation-session': ['identities', ['src/schemas/conversation-session-id.ts']],
  'pivot.cards-diff-from': ['pivots', ['src/application/read-models/cards-read-model.ts', 'src/cards/card-service.ts', 'src/contracts/operator-api-runtime-cards.ts', 'src/persistence/card-files.ts', 'src/server/routes/operator-runtime-card-handlers.ts']],
  'pivot.cards-diff-to': ['pivots', ['src/application/read-models/cards-read-model.ts', 'src/cards/card-service.ts', 'src/contracts/operator-api-runtime-cards.ts', 'src/persistence/card-files.ts', 'src/server/routes/operator-runtime-card-handlers.ts']],
  'pivot.ui-cards-diff-current-request': ['pivots', ['web/src/api/client.ts', 'web/src/stores/cards.ts']],
  'tools.exclusive-identities': ['tools', TOOL_RELATION_PATHS],
  'tools.projector-presenter-equality': ['tools', TOOL_RELATION_PATHS],
  'tools.shipped-role-inventories': ['tools', SHIPPED_TOOL_PATHS],
  'vocabulary.app-log-type': ['vocabularies', ['src/contracts/app-log.ts', 'src/persistence/app-log.ts']],
  'vocabulary.availability-component-source': ['vocabularies', ['src/contracts/operator-api-availability.ts']],
  'vocabulary.availability-state': ['vocabularies', ['src/contracts/operator-api-availability.ts']],
  'vocabulary.card-version-change-kind': ['vocabularies', ['src/schemas/card-version-change.ts']],
  'vocabulary.lifecycle-status': ['vocabularies', ['src/contracts/builtin-tool-inputs.ts', 'src/contracts/operator-api-runtime-cards.ts', 'src/schemas/lifecycle.ts', 'src/schemas/types.ts', 'src/schemas/validators.ts']],
  'vocabulary.logged-event-kind': ['vocabularies', ['src/application/event-query-service.ts', 'src/contracts/app-log.ts', 'src/contracts/builtin-tool-inputs.ts', 'src/contracts/operator-api-events.ts', 'src/schemas/event-catalog.ts', 'src/server/routes/operator-events-handlers.ts', 'src/tools/global-observation-tools.ts']],
};
const EXPECTED_MANIFEST = [
  ['card-identity', ['identities', 'constants'], 'docs/spec/system-specification.md', '### Exact card identity contract', ['identity.card', 'constant.maximum-card-depth-segments']],
  ['card-lifecycle-vocabulary', ['vocabularies'], 'docs/spec/system-specification.md', '### Exact card lifecycle vocabulary', ['vocabulary.lifecycle-status']],
  ['card-change-vocabulary', ['vocabularies'], 'docs/spec/system-specification.md', '### Exact card history vocabulary', ['vocabulary.card-version-change-kind']],
  ['session-identity', ['identities'], 'docs/spec/system-specification.md', '### Exact conversation-session identity contract', ['identity.conversation-session']],
  ['emit-result-limit', ['constants'], 'docs/spec/system-specification.md', '### Exact terminal-result limit', ['constant.emit-result-summary-max-chars']],
  ['node-corrective-rearm-limit', ['constants'], 'docs/spec/system-specification.md', '### Exact node corrective budget', ['constant.node-corrective-rearm-limit']],
  ['cleanup-limits', ['constants'], 'docs/spec/system-specification.md', '### Exact cleanup timing contract', ['constant.app-cleanup-leaf-timeout-ms', 'constant.managed-process-term-grace-ms', 'constant.managed-process-post-kill-verification-ms']],
  ['availability-contract', ['vocabularies'], 'docs/spec/system-specification.md', '### Exact availability vocabulary', ['vocabulary.availability-state', 'vocabulary.availability-component-source']],
  ['app-log-contract', ['vocabularies'], 'docs/spec/system-specification.md', '### Exact app-log vocabularies', ['vocabulary.app-log-type', 'vocabulary.logged-event-kind']],
  ['context-limits', ['constants'], 'docs/spec/system-specification.md', '### Exact context and compaction limits', ['constant.analyst-orientation-max-bytes', 'constant.analyst-title-preview-max-bytes', 'constant.tool-result-envelope-max-bytes', 'constant.summarizer-completion-tokens', 'constant.summarizer-output-target-bytes', 'constant.compaction-refine-max-invocations']],
  ['tool-identities', ['tools'], 'docs/architecture/system-architecture.md', '### Exact shipped tool identities', ['tools.shipped-role-inventories', 'tools.projector-presenter-equality', 'tools.exclusive-identities']],
  ['operator-error-contracts', ['errors'], 'docs/spec/system-specification.md', '### Exact shared operator error contracts', ['error.analyst-turn-busy', 'error.unauthorized', 'error.unexpected-internal']],
  ['backend-card-history-diff', ['errors', 'pivots'], 'docs/spec/system-specification.md', '### Exact backend card history and diff contract', ['error.cards-history-404', 'error.cards-diff-404', 'pivot.cards-diff-from', 'pivot.cards-diff-to']],
  ['sync-debounce', ['constants'], 'docs/architecture/system-architecture.md', '### Exact SyncHub debounce policy', ['constant.sync-hub-debounce-ms']],
  ['displayed-current-diff', ['pivots'], 'docs/spec/operator-ui-contracts.md', '### Exact displayed-current-diff request contract', ['pivot.ui-cards-diff-current-request']],
];
const families = [
  ['errors', verifyErrorShapeDocs, 'error.analyst-turn-busy'],
  ['vocabularies', verifyClosedVocabularyDocs, 'vocabulary.lifecycle-status'],
  ['constants', verifySourceConstantDocs, 'constant.emit-result-summary-max-chars'],
  ['tools', verifyToolContractDocs, 'tools.exclusive-identities'],
  ['identities', verifyIdentityGrammarDocs, 'identity.conversation-session'],
  ['pivots', verifyCardDiffPivotDocs, 'pivot.ui-cards-diff-current-request'],
];

function withProject(testFn) {
  const root = mkdtempSync(join(tmpdir(), 'saivage-doc-values-'));
  try {
    copyInventoryFixture(root);
    testFn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function probeInventory(root, operation, input = {}) {
  const result = spawnSync(process.execPath, [
    join(process.cwd(), 'tests/scripts/doc-inventory-probe.js'), root, operation, JSON.stringify(input),
  ], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 1024 * 1024 });
  expect({ status: result.status, signal: result.signal, error: result.error, stderr: result.stderr })
    .toEqual({ status: 0, signal: null, error: undefined, stderr: '' });
  expect(JSON.parse(result.stdout)).toMatchObject({ exactCleanup: true, sentinelPreserved: true });
}

function replaceChecked(root, path, before, after) {
  const target = join(root, path);
  const source = readFileSync(target, 'utf8');
  expect(source).toContain(before);
  writeFileSync(target, source.replace(before, after));
}

function replaceAllChecked(root, path, before, after) {
  const target = join(root, path);
  const source = readFileSync(target, 'utf8');
  expect(source).toContain(before);
  writeFileSync(target, source.replaceAll(before, after));
}

const HISTORY_CALL = 'readCommittedCardVersion(this.projectRoot, id, version, instrumentation, checkReached)';
const DIFF_CALL = 'readCommittedCardDiffSelection(this.projectRoot, id, pivots, instrumentation, checkReached)';
const TO_SELECTION = "typeof pivots.toVersion === 'number' ? pivots.toVersion : (fold.tombstone ? fold.head.version : current.card.version_seq)";
const TO_ARTIFACT = "typeof pivots.toVersion === 'number' ? (rows.find((row) => row.version === to) ?? null) : (fold.tombstone ? fold.head : null)";
const HISTORY_EXPRESSIONS = {
  history: { path: 'src/cards/card-service.ts', owner: 'readCardVersion', binding: 'catalog', expression: HISTORY_CALL },
  diff: { path: 'src/cards/card-service.ts', owner: 'diffCardVersions', binding: 'selection', expression: DIFF_CALL },
  to: { path: 'src/persistence/card-files.ts', owner: 'readCommittedCardDiffSelection', binding: 'to', expression: TO_SELECTION },
  artifact: { path: 'src/persistence/card-files.ts', owner: 'readCommittedCardDiffSelection', expression: TO_ARTIFACT },
};

function fixtureParens(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

// Resolve the exact owner and direct declaration/return before changing copied source.
function historyExpressionRange(source, spec, part) {
  const ast = ts.createSourceFile(spec.path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  expect(ast.parseDiagnostics).toEqual([]);
  const owners = [];
  const visit = (node) => {
    if ((ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name?.getText(ast) === spec.owner) owners.push(node);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  expect(owners).toHaveLength(1);
  const statements = owners[0].body.statements;
  let selected;
  if (spec.binding) {
    const declarations = statements.filter(ts.isVariableStatement).flatMap((statement) => [...statement.declarationList.declarations])
      .filter((node) => ts.isIdentifier(node.name) && node.name.text === spec.binding);
    expect(declarations).toHaveLength(1);
    selected = part === 'declaration' ? declarations[0] : declarations[0].initializer;
  } else {
    const returned = statements.at(-1);
    expect(ts.isReturnStatement(returned)).toBe(true);
    const objectProperty = (node, name) => {
      const object = fixtureParens(node);
      expect(ts.isObjectLiteralExpression(object)).toBe(true);
      const matches = object.properties.filter((property) => property.name?.getText(ast) === name);
      expect(matches).toHaveLength(1);
      expect(ts.isPropertyAssignment(matches[0])).toBe(true);
      return matches[0];
    };
    expect(objectProperty(returned.expression, 'kind').initializer.getText(ast)).toBe("'found'");
    const value = objectProperty(returned.expression, 'value').initializer;
    const property = objectProperty(value, 'toArtifact');
    selected = part === 'return' ? returned : part === 'property' ? property : property.initializer;
  }
  expect(selected).toBeDefined();
  const start = selected.getStart(ast);
  const end = selected.getEnd();
  expect(end).toBeGreaterThan(start);
  expect(source.slice(start, end)).toBe(selected.getText(ast));
  return [start, end];
}

function mutateHistoryExpression(root, key, replacement, part) {
  const spec = HISTORY_EXPRESSIONS[key];
  const target = join(root, spec.path);
  const source = readFileSync(target, 'utf8');
  const [start, end] = historyExpressionRange(source, spec, part);
  const before = source.slice(start, end);
  const after = typeof replacement === 'function' ? replacement(before) : replacement;
  expect(after).not.toBe(before);
  const changed = source.slice(0, start) + after + source.slice(end);
  expect(changed).not.toBe(source);
  writeFileSync(target, changed);
}

function expectHistoryClaims(root, claims, verify) {
  const result = verify({ projectRoot: root });
  for (const claim of claims) {
    expect(result.failures).toContainEqual(expect.objectContaining({ type: 'value-contract-source', claim }));
  }
}

const CALL_NEGATIVES = ['history', 'diff'].flatMap((key) => {
  const spec = HISTORY_EXPRESSIONS[key];
  const call = spec.expression;
  const callee = key === 'history' ? 'readCommittedCardVersion' : 'readCommittedCardDiffSelection';
  const third = key === 'history' ? 'version' : 'pivots';
  return [
    ['wrong callee', call.replace(callee, 'otherSelection')],
    ['qualified callee', `owner.${call}`],
    ['optional call', call.replace('(', '?.(')],
    ['wrong receiver', call.replace('this.projectRoot', 'other.projectRoot')],
    ['wrong root property', call.replace('this.projectRoot', 'this.otherRoot')],
    ['optional root access', call.replace('this.projectRoot', 'this?.projectRoot')],
    ...['id', third, 'instrumentation', 'checkReached'].map((arg) => [`replaced ${arg}`, call.replace(new RegExp(`\\b${arg}\\b`, 'u'), 'other')]),
    ['swapped arguments', call.replace(`id, ${third}`, `${third}, id`)],
    ['missing argument', call.replace(', checkReached', '')],
    ['extra argument', call.replace('checkReached)', 'checkReached, extra)')],
    ['spread argument', call.replace('instrumentation', '...instrumentation')],
    ['asserted initializer', `${call} as Selection`],
    ['detached initializer with call decoy', `wrongSelection; const decoy = ${call}`],
    ['wrong initializer with comment decoy', `wrongSelection /* ${call} */`],
    ['wrong initializer with string decoy', `wrongSelection; const decoy = ${JSON.stringify(call)}`],
    ['renamed result declaration', `other = ${call}`, 'declaration'],
    ['ambiguous result declaration', `${spec.binding} = ${call}; const ${spec.binding} = ${call}`, 'declaration'],
  ].map(([label, expression, part]) => [`${key}: ${label}`, key, expression, part]);
});

const PERSISTENCE_NEGATIVES = ['to', 'artifact'].flatMap((key) => {
  const expression = HISTORY_EXPRESSIONS[key].expression;
  const historical = '(rows.find((row) => row.version === to) ?? null)';
  const current = key === 'to' ? '(fold.tombstone ? fold.head.version : current.card.version_seq)' : '(fold.tombstone ? fold.head : null)';
  const numeric = key === 'to' ? 'pivots.toVersion' : historical;
  const numericBranch = `? ${numeric} :`;
  const common = [
    ['numeric comparison operator', expression.replace("=== 'number'", "!== 'number'")],
    ['numeric predicate property', expression.replace('typeof pivots.toVersion', 'typeof pivots.fromVersion')],
    ['numeric predicate literal', expression.replace("'number'", "'string'")],
    ['numeric predicate literal whitespace', expression.replace("'number'", "' num ber '")],
    ['numeric branch', expression.replace(numericBranch, '? other :')],
    ['tombstone predicate', expression.replace('fold.tombstone', 'fold.other')],
    ['tombstone true branch', expression.replace(key === 'to' ? 'fold.head.version' : 'fold.head', 'other')],
    ['tombstone false branch', expression.replace(key === 'to' ? 'current.card.version_seq' : ': null)', key === 'to' ? 'other' : ': other)')],
    ['swapped numeric/current branches', `typeof pivots.toVersion === 'number' ? ${current} : ${numeric}`],
    ['swapped tombstone/live branches', expression.replace(current, key === 'to' ? '(fold.tombstone ? current.card.version_seq : fold.head.version)' : '(fold.tombstone ? null : fold.head)')],
    ['cast expression', `${expression} as Selection`],
    ['correct comment decoy', `wrongSelection /* ${expression} */`],
  ];
  if (key === 'to') common.push(
    ['detached declaration with correct decoy', `other = ${expression}`, 'declaration'],
    ['wrong declaration with correct decoy', `wrongSelection; const decoy = ${expression}`],
    ['ambiguous declaration', `to = ${expression}; const to = ${expression}`, 'declaration'],
    ['changed grouping', "(typeof pivots.toVersion === 'number' ? pivots.toVersion : fold.tombstone) ? fold.head.version : current.card.version_seq"],
  );
  else common.push(
    ['find receiver', expression.replace('rows.find', 'other.find')],
    ['find callee', expression.replace('rows.find', 'rows.filter')],
    ['optional find', expression.replace('rows.find(', 'rows.find?.(')],
    ['find extra argument', expression.replace('=== to)', '=== to, extra)')],
    ['find spread argument', expression.replace('find((row)', 'find(...(row)')],
    ['callback parameter', expression.replace('(row) =>', '(other) =>')],
    ['callback extra parameter', expression.replace('(row) =>', '(row, extra) =>')],
    ['callback rest parameter', expression.replace('(row) =>', '(...row) =>')],
    ['callback default parameter', expression.replace('(row) =>', '(row = other) =>')],
    ['callback block', expression.replace('row.version === to)', '{ return row.version === to; })')],
    ['callback operator', expression.replace('row.version === to', 'row.version == to')],
    ['callback property', expression.replace('row.version === to', 'row.other === to')],
    ['callback target', expression.replace('row.version === to', 'row.version === from')],
    ['coalescing operator', expression.replace('??', '||')],
    ['historical fallback', expression.replace('?? null', '?? other')],
    ['changed grouping', "(typeof pivots.toVersion === 'number' ? rows.find((row) => row.version === to) : fold.tombstone) ? fold.head : null"],
    ['missing property with correct decoy', `decoy: ${expression}`, 'property'],
    ['detached property with correct decoy', `toArtifact: other, decoy: ${expression}`, 'property'],
    ['shorthand property with correct decoy', `toArtifact, decoy: ${expression}`, 'property'],
    ['duplicate property', `toArtifact: ${expression}, toArtifact: ${expression}`, 'property'],
    ['outer decoy declaration', `wrongSelection, decoy: ${expression}`],
  );
  return common.map(([label, text, part]) => [`${key}: ${label}`, key, text, part]);
});

function driftClaimRow(root, claimKey) {
  const entry = VALUE_CONTRACT_MANIFEST.find((candidate) => candidate.claims.includes(claimKey));
  replaceChecked(root, entry.file, `${claimKey} = {`, `${claimKey} = {"fixture":true,`);
}

const INVENTED_SHAPES = {
  'error.unexpected-internal': { strict: true, variants: [{ strict: true, fields: { inventedLiteral: { kind: 'literal', value: 'fixture' } } }, { strict: true, fields: { inventedSchema: { kind: 'schema', name: 'FixtureSchema' } } }, { strict: true, fields: { inventedType: { kind: 'type', name: 'boolean' } } }] },
  'vocabulary.availability-state': { members: ['fixture-z', 'fixture-a'] },
  'constant.sync-hub-debounce-ms': { unit: 'milliseconds', value: 17 },
  'tools.shipped-role-inventories': { groups: [
    { templates: ['template-z', 'template-a'], agents: [{ name: 'role-z', tools: ['second', 'first'] }, { name: 'role-a', tools: ['only'] }] },
    { templates: ['template-default'], agents: [{ name: 'role-z', tools: ['second', 'first', 'extra'] }] },
  ] },
  'tools.projector-presenter-equality': { names: ['tool-z', 'tool-a'], sources: ['source-z', 'source-a'], gates: ['gate-z', 'gate-a'] },
  'tools.exclusive-identities': { analystPresenterOnly: ['analyst-z', 'analyst-a'], plannerOnly: ['planner-z', 'planner-a'] },
  'identity.card': { alternatives: [{ kind: 'literal', value: 'root-fixture' }, { kind: 'pattern', source: '^fixture$' }], pattern: { source: '^fixture$', flags: 'u', anchored: true }, segment: { source: '^x+$', flags: 'u', anchored: true }, stem: 'fixture', separator: '.', minimumSegments: 2, maximumSegments: 7 },
  'identity.conversation-session': { inputGuard: 'string', pattern: { source: '^fixture:(.+)$', flags: 'u', anchored: true }, captures: [{ index: 4, meaning: 'fixture-agent' }, { index: 8, meaning: 'fixture-scope' }], nullTest: 'fixture !== null', agentParser: 'FixtureAgentParser', scopeAlternatives: ['fixture-global', 'FixtureScopeParser'], constructors: [{ name: 'fixtureGlobal', template: '`fixture:${agent}:global`' }, { name: 'fixtureScoped', template: '`fixture:${agent}:${scope}`' }], identityParser: 'fixtureIdentity', operators: ['&&', '||'], grouping: 'fixture && (other || final)' },
  'pivot.cards-diff-from': { field: 'from', presence: 'required', variants: [{ kind: 'canonical-positive-safe-integer' }], mapping: 'fromVersion', regex: '^fixture-from$', refinement: 'fixtureFromRefinement', transform: 'Number' },
  'pivot.cards-diff-to': { field: 'to', presence: 'optional', variants: [{ kind: 'literal', value: 'current' }, { kind: 'canonical-positive-safe-integer' }], mapping: 'toVersion', regex: '^fixture-to$', refinement: 'fixtureToRefinement', transform: 'Number', meanings: { numeric: 'historical-version', omitted: 'current-projection', current: 'current-projection' } },
  'pivot.ui-cards-diff-current-request': { key: [{ name: 'fixtureCard', type: 'FixtureCard' }, { name: 'fixtureFrom', type: 'FixtureFrom' }], selection: { construction: { cardId: 'fixtureCard', fromSeq: 'fixtureFrom', to: 'current' }, frozen: true, startArgument: 'fixtureKey' }, request: { operation: 'cards.diff', params: { id: 'fixture.id' }, query: { from: 'fixture.from', to: 'fixture.to' }, signal: 'forwarded' }, currentness: { abortPreviousOwner: true, freshOwner: ['fixture-controller', 'fixture-promise'], fences: ['fixture-success', 'fixture-rejection', 'fixture-finally'], selectionGuards: ['fixture-card-guard', 'fixture-version-guard'], acceptedSideCondition: ['fixture-card-match', 'fixture-version-match'], retainedKey: 'fixture-original-key' }, reuse: { refresh: 'fixture-refresh', retry: 'fixture-retry', invalidationGates: ['fixture-scope', 'fixture-visible'], reconnectGates: ['fixture-key', 'fixture-freshness'] } },
};

function objectFieldPaths(value, prefix = []) {
  if (Array.isArray(value)) return value.flatMap((item, index) => objectFieldPaths(item, [...prefix, index]));
  if (value === null || typeof value !== 'object') return [];
  return Object.keys(value).flatMap((key) => [[...prefix, key], ...objectFieldPaths(value[key], [...prefix, key])]);
}

function parentAt(value, path) {
  let current = value;
  for (const part of path.slice(0, -1)) current = current[part];
  return current;
}

function mutateShape(value, path, kind) {
  const copy = structuredClone(value);
  const parent = parentAt(copy, path);
  const key = path.at(-1);
  const original = parent[key];
  if (kind === 'remove') delete parent[key];
  if (kind === 'add') parent.fixtureUnexpected = 'unexpected';
  if (kind === 'rename') { delete parent[key]; parent[`${String(key)}Renamed`] = original; }
  if (kind === 'renest') parent[key] = { nested: original };
  if (kind === 'wrong-type') parent[key] = null;
  return copy;
}

function detached(fragment) {
  let index = fragment.search(/[A-Za-z_]/u);
  if (index < 0) index = fragment.search(/[0-9]/u);
  if (index < 0) throw new Error(`Cannot detach fragment ${fragment}`);
  return `${fragment.slice(0, index)}x${fragment.slice(index + 1)}`;
}

const SOURCE_MUTATIONS = [
  ['historical declaration', verifyErrorShapeDocs, 'src/contracts/historical-version-not-found.ts', "HistoricalVersionNotFoundErrorSchema = historicalVersionNotFoundSchema(\n  'card',\n  cardIdSchema,\n)"],
  ['history union', verifyErrorShapeDocs, 'src/contracts/operator-api-runtime-cards.ts', 'CardHistoryEntryNotFoundUnionSchema = z.union([\n  CardNotFoundErrorSchema,\n  HistoricalVersionNotFoundErrorSchema,\n])'],
  ['diff union', verifyErrorShapeDocs, 'src/contracts/operator-api-runtime-cards.ts', 'CardDiffNotFoundUnionSchema = z.union([\n  CardNotFoundErrorSchema,\n  HistoricalVersionNotFoundErrorSchema,\n])'],
  ['history route union reference', verifyErrorShapeDocs, 'src/contracts/operator-api-runtime-cards.ts', '404: CardHistoryEntryNotFoundUnionSchema'],
  ['diff route union reference', verifyErrorShapeDocs, 'src/contracts/operator-api-runtime-cards.ts', '404: CardDiffNotFoundUnionSchema'],
  ['history handler pass-through', verifyErrorShapeDocs, 'src/server/routes/operator-runtime-card-handlers.ts', 'getHistoryEntry(params.id, params.version)'],
  ['diff handler pass-through', verifyErrorShapeDocs, 'src/server/routes/operator-runtime-card-handlers.ts', 'diffCard(params.id, query)'],
  ['historical read-model serialization', verifyErrorShapeDocs, 'src/application/read-models/cards-read-model.ts', "body: { error: 'historical_version_not_found', resource: 'card', owner_id: id, version"],
  ['history card absence', verifyErrorShapeDocs, 'src/cards/card-service.ts', "if (catalog.kind === 'card-not-found') return catalog"],
  ['history exact sparse artifact', verifyErrorShapeDocs, 'src/cards/card-service.ts', 'const row = catalog.value'],
  ['history exact version', verifyErrorShapeDocs, 'src/cards/card-service.ts', 'row.version === version'],
  ['history version absence', verifyErrorShapeDocs, 'src/cards/card-service.ts', "{ kind: 'version-not-found', version }"],
  ['diff service from selection', verifyErrorShapeDocs, 'src/cards/card-service.ts', "if (!fromArtifact) return { kind: 'version-not-found', version: from, side: 'from' }"],
  ['diff service to selection', verifyErrorShapeDocs, 'src/cards/card-service.ts', "return { kind: 'version-not-found', version: to, side: 'to' }"],
  ['diff persistence from selection', verifyErrorShapeDocs, 'src/persistence/card-files.ts', 'fromArtifact: rows.find((row) => row.version === from) ?? null'],
  ['Analyst busy declaration', verifyErrorShapeDocs, 'src/contracts/operator-api-chats.ts', "error: z.literal('analyst_turn_busy')"],
  ['Analyst busy frozen constant', verifyErrorShapeDocs, 'src/contracts/operator-api-chats.ts', 'ANALYST_TURN_BUSY_ERROR = Object.freeze('],
  ['Analyst busy REST mapping', verifyErrorShapeDocs, 'src/server/routes/operator-chat-handlers.ts', 'statusCode: 409, body: ANALYST_TURN_BUSY_ERROR'],
  ['lifecycle domain union', verifyClosedVocabularyDocs, 'src/schemas/types.ts', 'cardStatusValues'],
  ['lifecycle schema variants', verifyClosedVocabularyDocs, 'src/schemas/lifecycle.ts', "status: z.literal('backlog')"],
  ['lifecycle validator', verifyClosedVocabularyDocs, 'src/schemas/validators.ts', 'cardStatusSchema = z.enum(cardStatusValues)'],
  ['lifecycle operator status', verifyClosedVocabularyDocs, 'src/contracts/operator-api-runtime-cards.ts', 'status: cardStatusSchema'],
  ['lifecycle operator detail', verifyClosedVocabularyDocs, 'src/contracts/operator-api-runtime-cards.ts', 'lifecycle: CardDetailLifecycleSchema'],
  ['lifecycle scalar tool filter', verifyClosedVocabularyDocs, 'src/contracts/builtin-tool-inputs.ts', 'z.union([z.enum(cardStatusValues),'],
  ['lifecycle array tool filter', verifyClosedVocabularyDocs, 'src/contracts/builtin-tool-inputs.ts', 'z.array(z.enum(cardStatusValues))'],
  ['card-change declaration', verifyClosedVocabularyDocs, 'src/schemas/card-version-change.ts', "'child_link'"],
  ['availability state declaration', verifyClosedVocabularyDocs, 'src/contracts/operator-api-availability.ts', "'available'"],
  ['availability source declaration', verifyClosedVocabularyDocs, 'src/contracts/operator-api-availability.ts', "'health-check'"],
  ['app-log lane declaration', verifyClosedVocabularyDocs, 'src/contracts/app-log.ts', "type: z.literal('event')"],
  ['app-log direct union', verifyClosedVocabularyDocs, 'src/contracts/app-log.ts', 'appLogEntrySchema = z.discriminatedUnion'],
  ['app-log strict read', verifyClosedVocabularyDocs, 'src/persistence/app-log.ts', 'consumeGrowingRows(path, bytes, appLogEntrySchema'],
  ['app-log append preparation', verifyClosedVocabularyDocs, 'src/persistence/app-log.ts', 'serializeGrowingEnvelope([candidate])'],
  ['app-log type fence', verifyClosedVocabularyDocs, 'src/persistence/app-log.ts', 'candidate.type !== entryType'],
  ['logged-event declaration list', verifyClosedVocabularyDocs, 'src/schemas/event-catalog.ts', 'eventKindValues'],
  ['logged-event variant', verifyClosedVocabularyDocs, 'src/schemas/event-catalog.ts', "kind: z.literal('runtime_diagnostic')"],
  ['logged-event app-log acceptance', verifyClosedVocabularyDocs, 'src/contracts/app-log.ts', 'data: loggedEventSchema'],
  ['logged-event tool filter', verifyClosedVocabularyDocs, 'src/contracts/builtin-tool-inputs.ts', 'kind: z.enum(eventKindValues).optional()'],
  ['logged-event REST filter', verifyClosedVocabularyDocs, 'src/contracts/operator-api-events.ts', 'kind: z.enum(eventKindValues).optional()'],
  ['logged-event REST output', verifyClosedVocabularyDocs, 'src/contracts/operator-api-events.ts', 'events: z.array(loggedEventSchema)'],
  ['logged-event persisted read', verifyClosedVocabularyDocs, 'src/application/event-query-service.ts', "readAppLogEntries(this.projectRoot, 'event')"],
  ['logged-event query comparison', verifyClosedVocabularyDocs, 'src/application/event-query-service.ts', 'event.kind === query.kind'],
  ['logged-event route pass-through', verifyClosedVocabularyDocs, 'src/server/routes/operator-events-handlers.ts', 'readModel.queryEvents(query)'],
  ['logged-event tool vocabulary', verifyClosedVocabularyDocs, 'src/tools/global-observation-tools.ts', 'eventKindValues'],
  ['logged-event tool query', verifyClosedVocabularyDocs, 'src/tools/global-observation-tools.ts', "queryEvents({\n            selection: 'newest_tail'"],
  ['lean template registry member', verifyToolContractDocs, 'src/config/system-templates/registry.ts', 'LEAN_TEMPLATE,'],
  ['typed template registry member', verifyToolContractDocs, 'src/config/system-templates/registry.ts', 'CLASSIC_TYPED_TEMPLATE'],
  ['lean template name', verifyToolContractDocs, LEAN_SOURCE, "name: 'lean'"],
  ['native template name', verifyToolContractDocs, 'src/config/system-templates/classic-git/template.ts', "name: 'classic-git'"],
  ['native provisioning', verifyToolContractDocs, 'src/config/system-templates/classic-git/template.ts', "provisioning: 'native-git'"],
  ['typed template name', verifyToolContractDocs, 'src/config/system-templates/classic-typed/template.ts', "name: 'classic-typed'"],
  ['native materialization', verifyToolContractDocs, 'src/config/system-templates/classic-git/template.ts', 'createClassicConfig(cardTypes)'],
  ['typed materialization', verifyToolContractDocs, 'src/config/system-templates/classic-typed/template.ts', 'createClassicConfig(cardTypes,'],
  ['shared factory config agents', verifyToolContractDocs, 'src/config/system-templates/classic-shared.ts', '    agents,'],
  ['shared factory config graph', verifyToolContractDocs, 'src/config/system-templates/classic-shared.ts', 'card_types: cardTypes'],
  ['shared factory final freeze', verifyToolContractDocs, 'src/config/system-templates/classic-shared.ts', 'return deepFreeze(config)'],
  ['shared factory policy grants', verifyToolContractDocs, 'src/config/system-templates/classic-shared.ts', '...OVERSIGHT_ALLOWED_TOOL_NAMES.map'],
  ['Oversight policy member', verifyToolContractDocs, 'src/contracts/oversight-tool-policy.ts', "'get_status'"],
  ['Oversight policy reexport', verifyToolContractDocs, 'src/contracts/index.ts', "export { OVERSIGHT_ALLOWED_TOOL_NAMES } from './oversight-tool-policy.js'"],
  ...['analyst', 'planner', 'reviewer', 'executor'].map((role) => [
    `shared ${role} tool set`, verifyToolContractDocs, 'src/config/system-templates/classic-shared.ts',
    role === 'reviewer'
      ? `reviewer: {
      ...(projectReviewerOnDemand ? { project_descendant_delivery: 'on_demand' as const } : {}),
      prompt: prompt('reviewer'),
      capabilities: capabilities(`
      : `${role}: {\n      prompt: prompt('${role}'),\n      capabilities: capabilities(`,
  ]),
  ['known projected tools', verifyToolContractDocs, 'src/tools/tool-invocation-outbound.ts', 'KNOWN_TOOL_INVOCATION_NAMES'],
  ['optional MCP registration identity', verifyToolContractDocs, 'src/tools/mcp-provider.ts', "name: 'mcp_server_register'"],
  ['optional quality identity', verifyToolContractDocs, 'src/schemas/quality-operation-config.ts', "'code_quality_javascript_eslint'"],
  ['optional quality binder source', verifyToolContractDocs, 'src/tools/quality-provider.ts', 'qualityToolNames.map((name) =>\n  defineToolBinder({'],
  ['optional quality public import', verifyToolContractDocs, 'src/tools/quality-provider.ts', "import { qualityToolNames, type AgentName } from '../schemas/index.js';"],
  ['optional quality public owner', verifyToolContractDocs, 'src/schemas/index.ts', "'./quality-operation-config.js'"],
  ['tool presenters', verifyToolContractDocs, 'web/src/utils/tool-presenters/presenters.ts', 'TOOL_PRESENTERS'],
  ['terminal result union member', verifyToolContractDocs, 'src/contracts/result-envelope.ts', 'TERMINAL_RESULT_TOOL_NAME'],
  ['first projector gate', verifyToolContractDocs, 'src/tools/tool-invocation-outbound.ts', 'knownToolNames.has(input.identity.toolName)', 0],
  ['second projector gate', verifyToolContractDocs, 'src/tools/tool-invocation-outbound.ts', 'knownToolNames.has(input.identity.toolName)', 1],
  ['card segment grammar', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', '/^[a-z]+$/u'],
  ['card segment minimum quantifier', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', '[a-z]+$/u'],
  ['card root alternative', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', "z.literal('project')"],
  ['card patterned alternative', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', 'nonRootCardIdSchema])'],
  ['card stem', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', '^card-[a-z]+'],
  ['card separator', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', '(?:-[a-z]+)'],
  ['card pattern terminal anchor', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', '}}$`, \'u\')'],
  ['card pattern flags', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', "MAX_CARD_DEPTH - 1}}$`, 'u')"],
  ['card constructor', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', "parentId === 'project' ? `card-${segment}` : `${parentId}-${segment}`"],
  ['card depth regex use', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', '${MAX_CARD_DEPTH - 1}'],
  ['card depth message use', verifyIdentityGrammarDocs, 'src/schemas/card-id.ts', '${MAX_CARD_DEPTH} alphabetic segments'],
  ['CardService over-limit depth use', verifyIdentityGrammarDocs, 'src/cards/card-service.ts', 'depth > MAX_CARD_DEPTH'],
  ['CardService leaf depth use', verifyIdentityGrammarDocs, 'src/cards/card-service.ts', 'depth === MAX_CARD_DEPTH'],
  ['CardService depth messages', verifyIdentityGrammarDocs, 'src/cards/card-service.ts', '${MAX_CARD_DEPTH}.'],
  ['canonical Files depth stop', verifyIdentityGrammarDocs, 'src/application/read-models/canonical-card-files-read-model.ts', 'depth === MAX_CARD_DEPTH'],
  ['session pattern', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', '/^agent:([a-z][a-z0-9-]{0,63}):(.+)$/u'],
  ['session input guard', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', "typeof value !== 'string'"],
  ['session null test', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', 'match !== null'],
  ['session agent parser', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', 'agentNameSchema.safeParse(match[1])'],
  ['session global alternative', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', "match[2] === 'global'"],
  ['session scope parser', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', 'cardIdSchema.safeParse(match[2])'],
  ['session global constructor', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', '`agent:${agentName}:global`'],
  ['session card constructor', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', '`agent:${agentName}:${cardId}`'],
  ['session identity agent capture', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', 'agentName: agentNameSchema.parse(match[1])'],
  ['session identity scope capture', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', "cardId: match[2] === 'global' ? null : cardIdSchema.parse(match[2])"],
  ['session identity parser name', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', 'function conversationSessionIdentity('],
  ['session global constructor name', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', 'function globalAgentSessionId('],
  ['session card constructor name', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', 'function cardAgentSessionId('],
  ['session validation grouping', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', "match !== null &&\n      agentNameSchema.safeParse(match[1]).success &&\n      (match[2] === 'global' || cardIdSchema.safeParse(match[2]).success)"],
  ['backend from query field', verifyCardDiffPivotDocs, 'src/contracts/operator-api-runtime-cards.ts', 'from: canonicalPositiveSafeIntegerStringSchema'],
  ['backend to query field', verifyCardDiffPivotDocs, 'src/contracts/operator-api-runtime-cards.ts', 'to: diffPivotSchema.optional()'],
  ['backend pivot ordered variants', verifyCardDiffPivotDocs, 'src/contracts/operator-api-runtime-cards.ts', "diffPivotSchema = z.union([z.literal('current'), canonicalPositiveSafeIntegerStringSchema])"],
  ['backend strict query shape', verifyCardDiffPivotDocs, 'src/contracts/operator-api-runtime-cards.ts', 'CardDiffQuerySchema = z\n  .object({ from: canonicalPositiveSafeIntegerStringSchema, to: diffPivotSchema.optional() })\n  .strict()'],
  ['backend numeric regex', verifyCardDiffPivotDocs, 'src/contracts/operator-api-runtime-cards.ts', '/^[1-9][0-9]*$/'],
  ['backend numeric refinement', verifyCardDiffPivotDocs, 'src/contracts/operator-api-runtime-cards.ts', 'positiveSafeIntegerSchema.safeParse(Number(raw)).success'],
  ['backend numeric transform', verifyCardDiffPivotDocs, 'src/contracts/operator-api-runtime-cards.ts', '.transform(Number)'],
  ['backend read-model mapping', verifyCardDiffPivotDocs, 'src/application/read-models/cards-read-model.ts', 'fromVersion: query.from,\n      toVersion: query.to'],
  ['backend persistence current owner', verifyCardDiffPivotDocs, 'src/persistence/card-files.ts', 'const current = canonicalProjection(fold)'],
  ['backend service tagged current projection', verifyCardDiffPivotDocs, 'src/cards/card-service.ts', 'head_id: current.headId'],
  ...[
    ['UI previous-owner abort', 'diffOwner?.controller.abort()'],
    ['UI accepted card key', 'cardHistoryDiffKey.value?.cardId === key.cardId'],
    ['UI accepted version key', 'cardHistoryDiffKey.value.fromSeq === key.fromSeq'],
    ['UI fresh controller', 'const controller = new AbortController()'],
    ['UI fresh owner', 'let owner!: RequestOwner'],
    ['UI owner promise', 'const promise = getCardDiff(key, controller.signal)'],
    ['UI success owner fence', 'diffOwner !== owner'],
    ['UI card selection guard', 'selectedCardId.value !== key.cardId'],
    ['UI version selection guard', 'cardHistorySelectedVersion.value !== key.fromSeq'],
    ['UI rejection owner fence', 'if (diffOwner !== owner || aborted(error)) return'],
    ['UI finalization owner fence', 'if (diffOwner === owner)'],
    ['UI owner installation', 'owner = markRaw({ controller, promise })'],
    ['UI owner retention', 'diffOwner = owner'],
    ['UI request-key retention', 'cardHistoryDiffKey.value = key'],
    ['UI frozen key construction', "Object.freeze({ cardId, fromSeq: version, to: 'current' as const })"],
    ['UI selected key start', 'startDiff(key, null)'],
    ['UI refresh reuse', 'return startDiff(cardHistoryDiffKey.value, reason)'],
    ['UI Retry delegation', "return refreshDiff('invalidated')"],
    ['UI invalidation scope', "target.scope === 'diff' && cardHistoryVisible.value && cardHistoryDiffKey.value"],
    ['UI invalidation refresh', "void refreshDiff('invalidated')"],
    ['UI reconnect freshness', "cardHistoryDiffFreshness.value.staleReason !== 'refresh-failed'"],
    ['UI reconnect refresh', "void refreshDiff('reconnect')"],
  ].map(([label, fragment]) => [label, verifyCardDiffPivotDocs, 'web/src/stores/cards.ts', fragment]),
  ['UI API operation', verifyCardDiffPivotDocs, 'web/src/api/client.ts', "operatorRequest('cards.diff'"],
  ['UI API params', verifyCardDiffPivotDocs, 'web/src/api/client.ts', 'params: { id: key.cardId }'],
  ['UI API from serialization', verifyCardDiffPivotDocs, 'web/src/api/client.ts', 'from: String(key.fromSeq)'],
  ['UI API direct current pivot', verifyCardDiffPivotDocs, 'web/src/api/client.ts', 'to: key.to'],
  ['UI API signal forwarding', verifyCardDiffPivotDocs, 'web/src/api/client.ts', 'signal,'],
];

const CONSTANT_OCCURRENCE_SPECS = [
  ['src/application/read-models/analyst-orientation.ts', 'ANALYST_ORIENTATION_MAX_BYTES'],
  ['src/application/read-models/analyst-orientation.ts', 'ANALYST_ORIENTATION_TITLE_PREVIEW_BYTES'],
  ['src/boot/app.ts', 'APP_CLEANUP_LEAF_TIMEOUT_MS'],
  ['src/runtime/card-process/card-process-config.ts', 'EMIT_RESULT_SUMMARY_MAX_CHARS'],
  ['src/runtime/managed-process-group-registry.ts', 'MANAGED_PROCESS_POST_KILL_VERIFICATION_MS'],
  ['src/runtime/managed-process-group-registry.ts', 'MANAGED_PROCESS_TERM_GRACE_MS'],
  ['src/runtime/actors/compaction/summarizer.ts', 'SUMMARY_COMPLETION_TOKENS'],
  ['src/runtime/actors/compaction/summarizer.ts', 'SUMMARY_OUTPUT_TARGET_BYTES'],
  ['src/runtime/actors/compaction/refine-accumulator.ts', 'MAX_REFINE_INVOCATIONS'],
  ['src/server/sync-hub.ts', 'SYNC_HUB_DEBOUNCE_MS'],
  ['src/contracts/builtin-tool-inputs.ts', 'DISCOVERY_RESPONSE_MAX_BYTES'],
  ['src/tools/card-inspection-provider.ts', 'DISCOVERY_RESPONSE_MAX_BYTES'],
  ['src/tools/card-version-provider.ts', 'DISCOVERY_RESPONSE_MAX_BYTES'],
  ['src/tools/project-file-tools.ts', 'DISCOVERY_RESPONSE_MAX_BYTES'],
  ['src/tools/response-packer.ts', 'DISCOVERY_RESPONSE_MAX_BYTES'],
];
const CONSTANT_OCCURRENCE_MUTATIONS = CONSTANT_OCCURRENCE_SPECS.flatMap(([path, token]) => {
  const count = readFileSync(join(process.cwd(), path), 'utf8').split(token).length - 1;
  return Array.from({ length: count }, (_, index) => [`${path} ${token} occurrence ${index + 1}`, path, token, index]);
});
const TERM_DEFAULT_CALL_MUTATIONS = [
  ['src/application/external-analyst-operations.ts', '.closeAndTerminateDirectScope({'],
  ['src/application/runtime-composition.ts', 'processRunner.closeAndTerminateDirectScope({'],
  ['src/application/runtime-composition.ts', 'processRunner.terminateScopeTree({'],
  ['src/mcp/mcp-manager.ts', 'processRunner.terminateScopeTree({'],
  ['src/runtime/actors/supervisor-runtime-api.ts', 'processRunner.terminateScopeTree({'],
  ['src/tools/process-provider.ts', 'processRunner.closeAndTerminateDirectScope({'],
].flatMap(([path, token]) => {
  const count = readFileSync(join(process.cwd(), path), 'utf8').split(token).length - 1;
  return Array.from({ length: count }, (_, index) => [`${path} call ${index + 1}`, path, token, index]);
});

function replaceOccurrence(root, path, token, occurrence) {
  const target = join(root, path);
  const source = readFileSync(target, 'utf8');
  let seen = -1;
  const changed = source.replaceAll(token, (match) => {
    seen += 1;
    return seen === occurrence ? 'FIXTURE_DETACHED' : match;
  });
  expect(seen).toBeGreaterThanOrEqual(occurrence);
  writeFileSync(target, changed);
}

describe('documentation value contracts', () => {
  it('accepts owner-bound history/diff calls and persistence selections through layout changes', () => {
    withProject((root) => {
      const originals = new Map([...new Set(Object.values(HISTORY_EXPRESSIONS).map(({ path }) => path))]
        .map((path) => [path, readFileSync(join(root, path), 'utf8')]));
      const reset = () => { for (const [path, source] of originals) writeFileSync(join(root, path), source); };
      const verify = () => {
        expect(verifyErrorShapeDocs({ projectRoot: root }).failures).toEqual([]);
        expect(verifyCardDiffPivotDocs({ projectRoot: root }).failures).toEqual([]);
      };
      const layouts = {};
      for (const key of ['history', 'diff']) {
        const callee = key === 'history' ? 'readCommittedCardVersion' : 'readCommittedCardDiffSelection';
        const third = key === 'history' ? 'version' : 'pivots';
        layouts[key] = [
          HISTORY_EXPRESSIONS[key].expression,
          `${callee}(\n  this.projectRoot,\n  id,\n  ${third},\n  instrumentation,\n  checkReached, /* trailing */\n)`,
          `${callee} /* callee */ (\n this /* receiver */\n . /* property */ projectRoot,\n /* id */ id, ${third},\n instrumentation, /* reachability */ checkReached,\n)`,
        ];
      }
      layouts.to = [
        TO_SELECTION,
        "typeof pivots.toVersion === 'number'\n ? pivots.toVersion\n : (fold.tombstone\n ? fold.head.version\n : current.card.version_seq) /* layout */",
        "((typeof (pivots /* pivot */ . toVersion)) === ('number')) ? (pivots.toVersion) : ((fold.tombstone) ? ((fold.head).version) : (current.card.version_seq))",
      ];
      layouts.artifact = [
        TO_ARTIFACT,
        "typeof pivots.toVersion === 'number'\n ? (rows.find(\n (row) => row.version === to,\n ) ?? null)\n : (fold.tombstone\n ? fold.head\n : null) /* layout */",
        "((typeof (pivots.toVersion)) === ('number')) ? (((rows /* rows */ . find)((row) => ((row.version) === (to)))) ?? (null)) : ((fold.tombstone) ? (fold.head) : (null))",
      ];
      for (const [key, expressions] of Object.entries(layouts)) for (const expression of expressions) {
        reset();
        mutateHistoryExpression(root, key, expression);
        verify();
      }
      reset();
      for (const key of Object.keys(layouts)) mutateHistoryExpression(root, key, layouts[key][2]);
      verify();
      expect(verifyDocSourceContracts({ projectRoot: root }).failures).toEqual([]);
      reset();
      expect(verifyDocSourceContracts({ projectRoot: root }).failures).toEqual([]);
    });
  });

  it('rejects every owner-bound call drift and decoy', () => {
    withProject((root) => {
      const path = join(root, HISTORY_EXPRESSIONS.history.path);
      const source = readFileSync(path, 'utf8');
      for (const [label, key, expression, part] of CALL_NEGATIVES) {
        writeFileSync(path, source);
        try {
          mutateHistoryExpression(root, key, expression, part);
          expectHistoryClaims(root, [key === 'history' ? 'error.cards-history-404' : 'error.cards-diff-404'], verifyErrorShapeDocs);
          if (key === 'diff') expectHistoryClaims(root, ['pivot.cards-diff-from', 'pivot.cards-diff-to'], verifyCardDiffPivotDocs);
        } catch (error) { throw new Error(label, { cause: error }); }
      }
    });
  });

  it('rejects every owner-bound persistence drift and decoy', () => {
    withProject((root) => {
      const path = join(root, HISTORY_EXPRESSIONS.to.path);
      const source = readFileSync(path, 'utf8');
      for (const [label, key, expression, part] of PERSISTENCE_NEGATIVES) {
        writeFileSync(path, source);
        try {
          mutateHistoryExpression(root, key, expression, part);
          expectHistoryClaims(root, ['pivot.cards-diff-from', 'pivot.cards-diff-to'], verifyCardDiffPivotDocs);
        } catch (error) { throw new Error(label, { cause: error }); }
      }
    });
  });

  it('rejects a correct artifact decoy outside the final returned selection', () => {
    withProject((root) => {
      mutateHistoryExpression(root, 'artifact', 'wrongSelection');
      mutateHistoryExpression(root, 'artifact', (returned) => `const decoy = ${TO_ARTIFACT};\n${returned}`, 'return');
      expectHistoryClaims(root, ['pivot.cards-diff-from', 'pivot.cards-diff-to'], verifyCardDiffPivotDocs);
    });
  });

  it('observes native layout changes while rejecting detached owners and changed semantics', () => {
    withProject((root) => {
      const path = join(root, 'src/config/system-templates/classic-git/template.ts');
      const source = readFileSync(path, 'utf8');
      const initializer = source.match(/const config = structuredClone\([\s\S]*?;/u)?.[0];
      expect(initializer).toBeDefined();
      const original = 'structuredClone(createClassicConfig(cardTypes))';
      for (const expression of [original,
        'structuredClone(\n createClassicConfig( /* source owner */ \n cardTypes,\n ),\n )']) {
        writeFileSync(path, source.replace(initializer, `const config = ${expression};`));
        expect(verifyToolContractDocs({ projectRoot: root }).failures).toEqual([]);
      }
      for (const expression of [
        original.replace('createClassicConfig', 'otherConfig'),
        original.replace('cardTypes', 'otherCardTypes'),
        original.replace('cardTypes', 'structuredClone(cardTypes)'),
        original.replace('cardTypes', 'cardTypes, extra'),
        'createClassicConfig(cardTypes)',
      ]) {
        writeFileSync(path, source.replace(initializer, `const config = ${expression};`));
        const result = verifyToolContractDocs({ projectRoot: root });
        expect(result.ok).toBe(false);
        expect(result.failures.length).toBeGreaterThan(0);
      }
      for (const predicate of ['(name) => nativeGlobalExcludedTools.includes(name)',
        '(name) => !nativeGlobalExcludedTools.includes("other")']) {
        expect(source).toContain('(name) => !nativeGlobalExcludedTools.includes(name)');
        writeFileSync(path, source.replace('(name) => !nativeGlobalExcludedTools.includes(name)', predicate));
        expect(verifyToolContractDocs({ projectRoot: root }).ok).toBe(false);
      }
    });
  });

  it('publishes a closed, total fifteen-block catalog', () => {
    expect(VALUE_CONTRACT_MANIFEST.map(({ key, family, file, heading, claims }) => [key, family, file, heading, claims])).toEqual(EXPECTED_MANIFEST);
    const uses = VALUE_CONTRACT_MANIFEST.flatMap((entry) => entry.claims).sort();
    expect(uses).toEqual(Object.keys(EXPECTED_CATALOG).sort());
    expect(new Set(uses).size).toBe(uses.length);
    for (const [family, verify] of families) {
      const result = verify({ projectRoot: process.cwd() });
      expect(result.failures).toEqual([]);
      expect(result.ok).toBe(true);
      const expectedClaims = Object.entries(EXPECTED_CATALOG).filter(([, [candidate]]) => candidate === family).map(([key]) => key).sort();
      const expectedPaths = [...new Set(Object.entries(EXPECTED_CATALOG).filter(([, [candidate]]) => candidate === family).flatMap(([, [, paths]]) => paths))].sort();
      const expectedBlocks = EXPECTED_MANIFEST.filter(([, blockFamilies]) => blockFamilies.includes(family)).map(([key]) => key).sort();
      expect(result.checkedClaimKeys).toEqual(expectedClaims);
      expect(result.checkedBlockKeys).toEqual(expectedBlocks);
      expect(result.selectedSourcePaths).toEqual(expectedPaths);
      for (const values of [result.checkedClaimKeys, result.checkedBlockKeys, result.selectedSourcePaths]) {
        expect(values).toEqual([...values].sort());
        expect(new Set(values).size).toBe(values.length);
      }
    }
  });

  it('accepts executable native loops and shared grant rewrites, and observes later mutations', () => {
    withProject(root => {
      const nativePath = join(root, 'src/config/system-templates/classic-git/template.ts');
      const native = readFileSync(nativePath, 'utf8');
      const start = native.indexOf('  config.agents.analyst!');
      const end = native.indexOf('  config.agents.executor!', start);
      const loop = `  const filtered = [];
  for (const capability of config.agents.analyst!.capabilities.grants) {
    const selected = [];
    for (const identity of capability.tools)
      if (!nativeGlobalExcludedTools.includes(identity)) selected.push(identity);
    if (selected.length) filtered.push({ ...capability, tools: selected });
  }
  config.agents.analyst!.capabilities.grants = filtered;
`;
      const rewritten = native.slice(0, start) + loop + native.slice(end);
      const builderStart = rewritten.indexOf('function createClassicGitConfig');
      const builderEnd = rewritten.indexOf('export const CLASSIC_GIT_TEMPLATE');
      writeFileSync(nativePath, rewritten.slice(0, builderStart)
        + rewritten.slice(builderStart, builderEnd).replace(/(?<!\.)\bconfig\b/gu, 'selection')
        + rewritten.slice(builderEnd));
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toEqual([]);
      writeFileSync(nativePath, native.slice(0, start) + native.slice(start, end)
        .replace(/\bgrant\b/gu, 'capability').replace(/\bname\b/gu, 'identity') + native.slice(end));
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toEqual([]);
      for (const tool of ['read', 'write']) {
        writeFileSync(nativePath, native.replace('  return saivageConfigSchema.parse(config);',
          `  config.agents.analyst!.capabilities.grants = config.agents.analyst!.capabilities.grants.map(g => ({ ...g, tools: g.tools.filter(t => t !== '${tool}') })).filter(g => g.tools.length);\n  return saivageConfigSchema.parse(config);`));
        expect(verifyToolContractDocs({ projectRoot: root }).failures)
          .toContainEqual(expect.objectContaining({ message: expect.stringContaining('Native analyst tool delta differs') }));
      }
      writeFileSync(nativePath, native);
      const sharedPath = join(root, 'src/config/system-templates/classic-shared.ts');
      const shared = readFileSync(sharedPath, 'utf8');
      const mapping = shared.match(/\.\.\.OVERSIGHT_ALLOWED_TOOL_NAMES\.map\(\(tool\) => \{([\s\S]*?)\n        \}\),/u);
      expect(mapping).not.toBeNull();
      const replacement = `...(() => {
          const selectedGrants = [];
          for (const observationName of OVERSIGHT_ALLOWED_TOOL_NAMES) {
            selectedGrants.push((() => {${mapping[1].replace(/\btool\b/gu, 'observationName')}})());
          }
          return selectedGrants;
        })(),`;
      writeFileSync(sharedPath, shared.replace(mapping[0], replacement).replace(/\bgrant\b/gu, 'permission')
        .replace('const config:', 'const result:').replace('deepFreeze(config)', 'deepFreeze(result)'));
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toEqual([]);
    });
  });

  it.each([
    ['added tool', "'edit_card'", "'edit_card', 'fixture_tool'", null],
    ['restored retired Analyst tool', "'create_card', 'reopen_card'", "'create_card', 'reorder_child', 'reopen_card'", null],
    ['removed tool', "'edit_card',", '', null],
    ['reordered tools', "'edit_card', 'cancel_card'", "'cancel_card', 'edit_card'", null],
    ['duplicate tool', "'edit_card'", "'create_card'", null],
    ['Oversight divergence', 'return grant([tool], allCards)',
      "return grant([tool === 'get_card' ? 'fixture_tool' : tool], allCards)",
      'Observed Oversight grants differ from public policy'],
    ['unfrozen factory', 'return deepFreeze(config)', 'return config', null],
  ])('rejects actual %s inventory drift', (_label, before, after, expectedError) => {
    withProject(root => {
      replaceChecked(root, 'src/config/system-templates/classic-shared.ts', before, after);
      const result = verifyToolContractDocs({ projectRoot: root });
      expect(result.ok).toBe(false);
      if (expectedError) expect(JSON.stringify(result.failures)).toContain(expectedError);
    });
  });

  it('rejects changed native additions and removed OFF registry membership', () => {
    withProject(root => {
      replaceChecked(root, 'src/config/system-templates/classic-git/template.ts',
        "tools: ['checkpoint_source']", "tools: ['fixture_tool']");
      expect(verifyToolContractDocs({ projectRoot: root }).ok).toBe(false);
    });
    withProject(root => {
      replaceChecked(root, 'src/config/system-templates/registry.ts', '  CLASSIC_TYPED_TEMPLATE,\n', '');
      expect(verifyToolContractDocs({ projectRoot: root }).ok).toBe(false);
    });
  });

  it.each([
    ["DEFAULT_SYSTEM_TEMPLATE = 'lean'", "DEFAULT_SYSTEM_TEMPLATE = 'classic-typed'", 'Expected default lean inventory'],
    ['  CLASSIC_GIT_TEMPLATE,\n', '', 'Unexpected shipped template count'],
    ['  LEAN_TEMPLATE,\n', '', 'Unexpected shipped template count'],
    ['  LEAN_TEMPLATE,\n  CLASSIC_TYPED_TEMPLATE,', '  CLASSIC_TYPED_TEMPLATE,\n  LEAN_TEMPLATE,', 'expected LEAN_TEMPLATE at index 0'],
  ])('rejects registry selection drift at %s', (before, after, diagnostic) => {
    withProject(root => {
      replaceChecked(root, 'src/config/system-templates/registry.ts', before, after);
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toContainEqual(expect.objectContaining({
        type: 'value-contract-source', claim: 'tools.shipped-role-inventories', message: expect.stringContaining(diagnostic),
      }));
    });
  });

  it('shares exactly one fresh compiler/observer across aggregate tool claims', () => {
    probeInventory(process.cwd(), 'aggregate');
  });

  it.each(['dependencies', 'source', 'parse', 'schema'])('fails visibly on %s without stale output or unrelated cleanup', kind => {
    withProject(root => {
      if (kind === 'dependencies') rmSync(join(root, 'node_modules'));
      if (kind === 'source') rmSync(join(root, 'src/config/system-templates/registry.ts'));
      if (kind === 'parse') {
        const path = join(root, 'src/schemas/saivage-config.ts');
        writeFileSync(path, readFileSync(path, 'utf8') + '\nconst broken = ;\n');
      }
      if (kind === 'schema') replaceChecked(root, 'src/config/system-templates/registry.ts',
        'return structuredClone(template.config);',
        "return { ...structuredClone(template.config), server: { host: '127.0.0.1', port: -1 } };");
      probeInventory(root, kind);
    });
  });

  it.each([
    ['empty', { status: 0, stdout: '' }],
    ['truncated', { status: 0, stdout: '{"templates":' }],
    ['invalid projection', { status: 0, stdout: '{}' }],
    ['failed', { status: 1, stdout: '', stderr: 'fixture child failure' }],
    ['signal', { status: null, signal: 'SIGKILL', stdout: '' }],
    ['launch', { status: null, error: { code: 'ENOENT' }, stdout: '' }],
  ])('rejects %s child results and removes only exact owned output', (_label, childResult) => {
    probeInventory(process.cwd(), 'mock', childResult);
  });

  it('never observes partial output after failed emission', () => {
    probeInventory(process.cwd(), 'partial-emission');
  });

  it('fails closed when any one of the fifteen owning blocks is missing or malformed', () => {
    withProject((root) => {
      for (const entry of VALUE_CONTRACT_MANIFEST) {
        const target = join(root, entry.file);
        const source = readFileSync(target, 'utf8');
        const start = `<!-- saivage:value-contract:${entry.key}:start -->`;
        const end = `<!-- saivage:value-contract:${entry.key}:end -->`;
        const begin = source.indexOf(start);
        const finish = source.indexOf(end) + end.length;
        expect(begin).toBeGreaterThanOrEqual(0);
        expect(finish).toBeGreaterThan(begin);
        const verify = families.find(([name]) => name === entry.family[0])[1];
        writeFileSync(target, source.slice(0, begin) + source.slice(finish));
        expect(verify({ projectRoot: root }).ok).toBe(false);
        writeFileSync(target, source.replace(start, start.replace(':start', ':malformed')));
        expect(verify({ projectRoot: root }).ok).toBe(false);
        writeFileSync(target, source);
      }
    });
  });

  it('canonicalizes invented JSON values and rejects unsupported values', () => {
    expect(serializeValueContractClaim('vocabulary.availability-state', { members: ['zebra', 'alpha'] }))
      .toBe('{"members":["alpha","zebra"]}');
    expect(() => serializeValueContractClaim('constant.emit-result-summary-max-chars', { unit: 'characters', value: 2000 })).toThrow('unit is unsupported');
    expect(serializeValueContractClaim('constant.sync-hub-debounce-ms', { unit: 'milliseconds', value: 17 }))
      .toBe('{"unit":"milliseconds","value":17}');
    expect(serializeValueContractClaim('constant.app-cleanup-leaf-timeout-ms', { unit: 'bytes', value: 17 }))
      .not.toBe(serializeValueContractClaim('constant.app-cleanup-leaf-timeout-ms', { unit: 'milliseconds', value: 17 }));
    expect(() => serializeValueContractClaim('constant.sync-hub-debounce-ms', { unit: 'milliseconds', value: Number.POSITIVE_INFINITY })).toThrow('finite safe integer');
    expect(() => serializeValueContractClaim('constant.sync-hub-debounce-ms', { unit: 'milliseconds', value: 1.5 })).toThrow('finite safe integer');
    expect(() => serializeValueContractClaim('vocabulary.availability-state', { members: [undefined] })).toThrow('string');
    expect(() => serializeValueContractClaim('vocabulary.availability-state', { members: ['two\nlines'] })).toThrow('single-line string');
    expect(() => serializeValueContractClaim('vocabulary.availability-state', { members: ['duplicate', 'duplicate'] })).toThrow('duplicates');
    expect(() => serializeValueContractClaim('tools.fixture-unknown', { analystPresenterOnly: [], plannerOnly: [] })).toThrow('Unknown value-contract claim');
  });

  it.each(Object.entries(INVENTED_SHAPES))('%s rejects every missing, extra, renamed, re-nested, and wrong-type field', (claimKey, value) => {
    expect(() => serializeValueContractClaim(claimKey, value)).not.toThrow();
    for (const path of objectFieldPaths(value)) {
      for (const mutation of ['remove', 'add', 'rename', 'renest', 'wrong-type']) {
        expect(() => serializeValueContractClaim(claimKey, mutateShape(value, path, mutation))).toThrow();
      }
    }
  });

  it('distinguishes ordered arrays from mathematical sets in invented values', () => {
    const vocabulary = { members: ['z', 'a'] };
    expect(serializeValueContractClaim('vocabulary.logged-event-kind', vocabulary))
      .toBe(serializeValueContractClaim('vocabulary.logged-event-kind', { members: [...vocabulary.members].reverse() }));
    const key = 'tools.shipped-role-inventories';
    const tools = INVENTED_SHAPES[key];
    const [base, extended] = tools.groups;
    expect(serializeValueContractClaim(key, tools))
      .toBe(serializeValueContractClaim(key, { groups: [extended, { agents: [...base.agents].reverse(), templates: [...base.templates].reverse() }] }));
    expect(serializeValueContractClaim(key, tools))
      .not.toBe(serializeValueContractClaim(key, { groups: [{ ...base, agents: [{ ...base.agents[0], tools: [...base.agents[0].tools].reverse() }, base.agents[1]] }, extended] }));
    expect(() => serializeValueContractClaim(key, { groups: [base, { ...extended, templates: [base.templates[0]] }] })).toThrow('template names contains duplicates');
    const error = INVENTED_SHAPES['error.unexpected-internal'];
    expect(serializeValueContractClaim('error.unexpected-internal', error))
      .toBe(serializeValueContractClaim('error.unexpected-internal', { ...error, variants: [...error.variants].reverse() }));
    expect(() => serializeValueContractClaim('error.unexpected-internal', { ...error, variants: [error.variants[0], error.variants[0]] })).toThrow('duplicates');
    for (const [claimKey, field] of [['identity.card', 'alternatives'], ['identity.conversation-session', 'captures'], ['pivot.cards-diff-to', 'variants'], ['pivot.ui-cards-diff-current-request', 'key']]) {
      const value = INVENTED_SHAPES[claimKey];
      expect(serializeValueContractClaim(claimKey, value)).not.toBe(serializeValueContractClaim(claimKey, { ...value, [field]: [...value[field]].reverse() }));
    }
  });

  it('detects every independently mapped source field and live edge', () => {
    withProject((root) => {
      for (const [label, verify, path, fragment, occurrence] of SOURCE_MUTATIONS) {
        const target = join(root, path);
        const source = readFileSync(target, 'utf8');
        if (typeof occurrence !== 'number') replaceAllChecked(root, path, fragment, detached(fragment));
        else {
          let seen = -1;
          writeFileSync(target, source.replaceAll(fragment, (match) => { seen += 1; return seen === occurrence ? detached(match) : match; }));
          expect(seen).toBeGreaterThanOrEqual(occurrence);
        }
        const result = verify({ projectRoot: root });
        writeFileSync(target, source);
        if (result.ok) throw new Error(`Source mutation was not detected: ${label}`);
      }
    });
  });

  it('rejects detached template-factory wiring and keeps registry admission restricted to actual templates', () => {
    for (const template of ['classic-git', 'classic-typed']) {
      const path = `src/config/system-templates/${template}/template.ts`;
      for (const [before, after] of [
        ['createClassicConfig(cardTypes', 'detachedFactory(cardTypes'],
        ['createClassicConfig(cardTypes', 'createClassicConfig(otherCardTypes'],
        ['const cardTypes: CardTypesSource = {', 'const cardTypes: CardTypesSource = detachedGraph; const unusedGraph = {'],
        ["from '../classic-shared.js'", "from '../detached-factory.js'"],
        template === 'classic-git'
          ? ['materialize: createClassicGitConfig', 'materialize: detachedConfig']
          : ['  config,', '  config: detachedConfig,'],
        ["new URL('./prompts/', import.meta.url)", "new URL('../other-prompts/', import.meta.url)"],
      ]) withProject((root) => {
        replaceChecked(root, path, before, after);
        expect(verifyToolContractDocs({ projectRoot: root }).ok).toBe(false);
      });
    }
    for (const [before, after] of [
      ["from '../classic-shared.js'", "from '../detached-factory.js'"],
      ['createClassicConfig(cardTypes,', 'createClassicConfig({ ...cardTypes },'],
      ['resolveWorkspaceUrl: true', 'resolveWorkspaceUrl: true, projectReviewerOnDemand: true'],
      ['deepFreeze({', 'Object.freeze({'],
      ['...base,', '...structuredClone(base),'],
      ["new URL('./prompts/', import.meta.url)", "new URL('../classic-typed/prompts/', import.meta.url)"],
    ]) withProject(root => {
      replaceChecked(root, LEAN_SOURCE, before, after);
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toContainEqual(expect.objectContaining({
        type: 'value-contract-source', claim: 'tools.shipped-role-inventories',
      }));
    });
    const extended = `createClassicConfig(cardTypes, {
  resolveWorkspaceUrl: true,
  projectReviewerOnDemand: true,
})`;
    for (const [before, after] of [
      ['export const CLASSIC_TYPED_TEMPLATE', 'const CLASSIC_TYPED_TEMPLATE'],
      [extended, extended.replace('cardTypes', 'otherCardTypes')],
      [extended, 'createClassicConfig(cardTypes)'],
      [extended, 'createClassicConfig(cardTypes, { resolveWorkspaceUrl: true })'],
      [extended, 'createClassicConfig(cardTypes, { projectReviewerOnDemand: true })'],
      [extended, extended.replace('resolveWorkspaceUrl: true', 'resolveWorkspaceUrl: false')],
      [extended, extended.replace('projectReviewerOnDemand: true', 'projectReviewerOnDemand: false')],
      [extended, extended.replace('projectReviewerOnDemand:', 'wrongOption:')],
      [extended, extended.replace('projectReviewerOnDemand:', 'extra: true, projectReviewerOnDemand:')],
    ]) withProject(root => {
      replaceChecked(root, 'src/config/system-templates/classic-typed/template.ts', before, after);
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toContainEqual(expect.objectContaining({
        type: 'value-contract-source', claim: 'tools.shipped-role-inventories',
      }));
    });
    withProject((root) => {
      replaceChecked(root, 'src/config/system-templates/registry.ts', "from './lean/template.js'", "from './classic-shared.js'");
      expect(verifyToolContractDocs({ projectRoot: root }).ok).toBe(false);
    });
  });

  it.each([
    ["if (name === 'manager')", "if (name === 'manager' || name === 'planner')"],
    [/,\s*'restart_child_conversation'/, ''],
    [/'edit_card',\s*'cancel_card'/, "'cancel_card', 'edit_card'"],
    ['analyst: base.agents.analyst!,\n    oversight: base.agents.oversight!,',
      'oversight: base.agents.oversight!,\n    analyst: base.agents.analyst!,'],
  ])('rejects unauthorized Lean inventory changes at %s', (before, after) => {
    withProject(root => {
      const anchor = before instanceof RegExp
        ? readFileSync(join(root, LEAN_SOURCE), 'utf8').match(before)?.[0]
        : before;
      expect(anchor).toBeDefined();
      replaceChecked(root, LEAN_SOURCE, anchor, after);
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toContainEqual(expect.objectContaining({
        type: 'value-contract-source', claim: 'tools.shipped-role-inventories',
        message: expect.stringContaining('Shipped lean role/tool inventory delta differs'),
      }));
    });
  });

  it.each([
    ['src/config/system-templates/classic-shared.ts',
      "grant(['read'], allReads),\n        ...workspaceResolution(),\n        grant(['write', 'edit'], plannerWrites),",
      "grant(['read'], allReads),\n        grant(['write', 'edit'], plannerWrites),\n        ...workspaceResolution(),",
      'Shipped classic-typed role/tool inventory delta differs'],
    ['src/config/system-templates/classic-shared.ts',
      "grant(['write', 'edit'], analystWrites),",
      "...workspaceResolution(),\n        grant(['write', 'edit'], analystWrites),",
      'Shipped classic-typed role/tool inventory delta differs'],
    ['src/config/system-templates/classic-shared.ts',
      "resolveWorkspaceUrl ? [grant(['resolve_workspace_url'], [workspace])] : []",
      "[grant(['resolve_workspace_url'], [workspace])]",
      'Native planner tool delta differs'],
    ['src/config/system-templates/classic-git/template.ts',
      "tools: ['checkpoint_source']",
      "tools: ['checkpoint_source', 'resolve_workspace_url']",
      'Native executor tool delta differs'],
  ])('rejects unauthorized materialized resolver deltas in %s', (path, before, after, diagnostic) => {
    withProject(root => {
      replaceChecked(root, path, before, after);
      expect(verifyToolContractDocs({ projectRoot: root }).failures).toContainEqual(expect.objectContaining({
        type: 'value-contract-source', claim: 'tools.shipped-role-inventories', message: expect.stringContaining(diagnostic),
      }));
    });
  });

  it('detects every named constant declaration and direct use', () => {
    withProject((root) => {
      for (const [label, path, token, occurrence] of CONSTANT_OCCURRENCE_MUTATIONS) {
        const target = join(root, path);
        const source = readFileSync(target, 'utf8');
        replaceOccurrence(root, path, token, occurrence);
        const result = verifySourceConstantDocs({ projectRoot: root });
        writeFileSync(target, source);
        if (result.ok) throw new Error(`Constant mutation was not detected: ${label}`);
      }
    });
  });

  it('rejects a same-policy TERM override at every default-consuming caller', () => {
    withProject((root) => {
      for (const [label, path, call, occurrence] of TERM_DEFAULT_CALL_MUTATIONS) {
        const target = join(root, path);
        const source = readFileSync(target, 'utf8');
        let seen = -1;
        writeFileSync(target, source.replaceAll(call, (match) => { seen += 1; return seen === occurrence ? `${match} graceMs: 5_000,` : match; }));
        expect(seen).toBeGreaterThanOrEqual(occurrence);
        const result = verifySourceConstantDocs({ projectRoot: root });
        writeFileSync(target, source);
        if (result.ok) throw new Error(`TERM override was not detected: ${label}`);
      }
    });
  });

  it('detects detachment of the unchanged MCP server default consumer', () => {
    withProject((root) => {
      replaceChecked(root, 'src/mcp/server-runtime.ts', 'closeAndTerminateDirectScope({', 'closeAndTerminateDirectScope({ graceMs: 5_000,');
      expect(verifySourceConstantDocs({ projectRoot: root }).ok).toBe(false);
    });
  });

  it.each(families)('%s verification, aggregate reporting, and direct CLI fail on a drifted row', (_family, verify, claimKey) => {
    withProject((root) => {
      driftClaimRow(root, claimKey);
      const familyResult = verify({ projectRoot: root });
      expect(familyResult.ok).toBe(false);
      expect(familyResult.failures).toContainEqual(expect.objectContaining({ type: 'value-contract-block' }));

      const aggregate = verifyDocSourceContracts({ projectRoot: root });
      expect(aggregate.ok).toBe(false);
      expect(formatVerificationResult(aggregate, root)).toContain(claimKey);

      const cli = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
      expect(cli.status).not.toBe(0);
      expect(cli.stdout).toContain(claimKey);
    });
  });

  it('allows block movement within its semantic heading and rejects cross-heading movement', () => {
    withProject((root) => {
      const file = 'docs/spec/system-specification.md';
      const source = readFileSync(join(root, file), 'utf8');
      const start = '<!-- saivage:value-contract:emit-result-limit:start -->';
      const end = '<!-- saivage:value-contract:emit-result-limit:end -->';
      const block = source.slice(source.indexOf(start), source.indexOf(end) + end.length);
      const without = source.replace(`${block}\n`, '');
      const anchor = '### Exact terminal-result limit\n';
      writeFileSync(join(root, file), without.replace(anchor, `${anchor}\nMoved within the semantic section.\n\n${block}\n`));
      expect(verifySourceConstantDocs({ projectRoot: root }).ok).toBe(true);

      replaceChecked(root, file, `${block}\n`, '');
      replaceChecked(root, file, '## Startup and Run recovery', `${block}\n\n## Startup and Run recovery`);
      expect(verifySourceConstantDocs({ projectRoot: root }).failures)
        .toContainEqual(expect.objectContaining({ type: 'value-contract-block', message: expect.stringContaining('outside') }));
    });
  });

  it('rejects a canonical block moved to a different manifest file', () => {
    withProject((root) => {
      const sourceFile = join(root, 'docs/spec/system-specification.md');
      const targetFile = join(root, 'docs/spec/operator-ui-contracts.md');
      const source = readFileSync(sourceFile, 'utf8');
      const start = '<!-- saivage:value-contract:emit-result-limit:start -->';
      const end = '<!-- saivage:value-contract:emit-result-limit:end -->';
      const block = source.slice(source.indexOf(start), source.indexOf(end) + end.length);
      writeFileSync(sourceFile, source.replace(`${block}\n`, ''));
      writeFileSync(targetFile, `${readFileSync(targetFile, 'utf8')}\n${block}\n`);
      expect(verifySourceConstantDocs({ projectRoot: root }).ok).toBe(false);
    });
  });

  it.each([
    ['errors', verifyErrorShapeDocs, 'src/contracts/operator-api-core.ts', "z.literal('Unauthorized')", "z.literal('FixtureUnauthorized')"],
    ['vocabularies', verifyClosedVocabularyDocs, 'src/schemas/types.ts', "'backlog',", "'fixture_backlog',"],
    ['constants', verifySourceConstantDocs, 'src/runtime/card-process/card-process-config.ts', 'EMIT_RESULT_SUMMARY_MAX_CHARS = 2000', 'EMIT_RESULT_SUMMARY_MAX_CHARS = 2001'],
    ['tools', verifyToolContractDocs, 'src/config/system-templates/classic-shared.ts', "grant(['read'], allReads)", "grant(['fixture_read'], allReads)"],
    ['identities', verifyIdentityGrammarDocs, 'src/schemas/conversation-session-id.ts', '^agent:', '^fixture-agent:'],
    ['pivots', verifyCardDiffPivotDocs, 'web/src/api/client.ts', 'from: String(key.fromSeq)', 'from: String(key.fromSeq + 1)'],
  ])('%s family detects a representative source mutation', (_family, verify, path, before, after) => {
    withProject((root) => {
      replaceChecked(root, path, before, after);
      expect(verify({ projectRoot: root }).ok).toBe(false);
    });
  });

  it('rejects malformed, duplicated, unknown, and cross-heading block markers', () => {
    for (const mutate of [
      (root) => replaceChecked(root, 'docs/spec/system-specification.md', '```text\nidentity.card =', '```json\nidentity.card ='),
      (root) => replaceChecked(root, 'docs/spec/system-specification.md', '<!-- saivage:value-contract:card-identity:end -->', '<!-- saivage:value-contract:card-identity:end -->\n<!-- saivage:value-contract:card-identity:end -->'),
      (root) => replaceChecked(root, 'README.md', '# Saivage — Autonomous Software Development', '# Saivage — Autonomous Software Development\n<!-- saivage:value-contract:invented:start -->'),
    ]) {
      withProject((root) => {
        mutate(root);
        expect(verifyIdentityGrammarDocs({ projectRoot: root }).ok).toBe(false);
      });
    }
  });

  it.each(['README.md', 'docs/spec/system-specification.md', 'docs/spec/operator-ui-contracts.md', 'docs/architecture/system-architecture.md'])('rejects an unknown marker in %s', (file) => {
    withProject((root) => {
      const target = join(root, file);
      writeFileSync(target, `${readFileSync(target, 'utf8')}\n<!-- saivage:value-contract:invented:start -->\n`);
      expect(verifyIdentityGrammarDocs({ projectRoot: root }).failures).toContainEqual(expect.objectContaining({ type: 'value-contract-marker' }));
    });
  });
});
