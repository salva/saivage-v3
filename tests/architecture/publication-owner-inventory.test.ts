import { describe, expect, it } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const sourceRoot = join(process.cwd(), 'src');
const sourceFiles = readdirSync(sourceRoot, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
  .map((entry) => join(entry.parentPath, entry.name))
  .sort();
const relativePath = (path: string): string => relative(process.cwd(), path);
const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
const allSource = sourceFiles.map((path) => `// ${relativePath(path)}\n${readFileSync(path, 'utf8')}`).join('\n');

function occurrenceInventory(pattern: RegExp): string[] {
  return sourceFiles.flatMap((path) => {
    const text = readFileSync(path, 'utf8');
    return [...text.matchAll(pattern)].map((match) => `${relativePath(path)}:${text.slice(0, match.index).split('\n').length}:${match[0]}`);
  });
}

function fileCountInventory(pattern: RegExp): Record<string, number> {
  return Object.fromEntries(sourceFiles.flatMap((path) => {
    const count = [...readFileSync(path, 'utf8').matchAll(pattern)].length;
    return count === 0 ? [] : [[relativePath(path), count]];
  }));
}

function finallyCatchInventory(): Record<string, number> {
  return Object.fromEntries(sourceFiles.flatMap((path) => {
    const ast = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    let count = 0;
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === 'catch') {
        const receiver = node.expression.expression;
        if (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(receiver.expression)
          && receiver.expression.name.text === 'finally') count += 1;
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
    return count === 0 ? [] : [[relativePath(path), count]];
  }));
}

// Inspect direct startup statements and their one diagnostic settlement wrapper;
// this is not general control-flow analysis.
function startupAst(text: string): ts.SourceFile {
  return ts.createSourceFile('startup.ts', text, ts.ScriptTarget.Latest, true);
}
function statements(ast: ts.SourceFile, name: string): readonly ts.Statement[] {
  const fn = ast.statements.find((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === name);
  expect(fn?.body).toBeDefined();
  return fn!.body!.statements;
}
function imported(ast: ts.SourceFile, name: string, owner: string): void {
  expect(ast.statements.some(node => ts.isImportDeclaration(node)
    && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === owner
    && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)
    && node.importClause.namedBindings.elements.some(binding => binding.name.text === name
      && (binding.propertyName?.text ?? binding.name.text) === name))).toBe(true);
}
function directCall(statement: ts.Statement, awaited = false): ts.CallExpression | undefined {
  let expression: ts.Expression | undefined;
  if (ts.isExpressionStatement(statement)) expression = statement.expression;
  if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1)
    expression = statement.declarationList.declarations[0]!.initializer;
  if (!expression) return undefined;
  if (awaited) {
    if (!ts.isAwaitExpression(expression)) return undefined;
    expression = expression.expression;
  }
  return ts.isCallExpression(expression) ? expression : undefined;
}
const printer = ts.createPrinter({ removeComments: true });
function syntax(node: ts.Node): string {
  return printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile());
}
function orderedPositions(positions: number[]): void {
  for (const position of positions) expect(position).toBeGreaterThanOrEqual(0);
  for (let i = 1; i < positions.length; i++) expect(positions[i - 1]).toBeLessThan(positions[i]!);
}
function assertGlobalStartup(text: string): void {
  const ast = startupAst(text);
  imported(ast, 'globalAgentSessionId', '../../schemas/index.js');
  imported(ast, 'settleOutstandingToolSuffix', '../../runtime/runtime-api.js');
  imported(ast, 'isConversationCatalogEstablished', '../../persistence/index.js');
  imported(ast, 'throwIfPublicationOutcomeUnknown', '../../contracts/index.js');
  const body = statements(ast, 'createServerServices');
  const wrapperPosition = body.findIndex(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.length === 1
    && ts.isIdentifier(node.declarationList.declarations[0]!.name)
    && node.declarationList.declarations[0]!.name.text === 'settleStartupGlobal');
  expect(wrapperPosition).toBeGreaterThanOrEqual(0);
  const declaration = (body[wrapperPosition] as ts.VariableStatement).declarationList.declarations[0]!;
  const wrapper = declaration.initializer;
  expect(wrapper && ts.isArrowFunction(wrapper)).toBe(true);
  const arrow = wrapper as ts.ArrowFunction;
  expect(arrow.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword) ?? false).toBe(false);
  expect(arrow.parameters.map(parameter => syntax(parameter.name))).toEqual(['sessionId']);
  expect(ts.isBlock(arrow.body)).toBe(true);
  const wrapperBody = (arrow.body as ts.Block).statements;
  expect(wrapperBody).toHaveLength(1);
  expect(ts.isTryStatement(wrapperBody[0]!)).toBe(true);
  const boundary = wrapperBody[0] as ts.TryStatement;
  expect(boundary.finallyBlock).toBeUndefined();
  expect(boundary.tryBlock.statements).toHaveLength(1);
  const ownerCall = directCall(boundary.tryBlock.statements[0]!);
  expect(ownerCall && syntax(ownerCall)).toBe('settleOutstandingToolSuffix({ projectRoot }, sessionId)');
  expect(boundary.catchClause?.variableDeclaration?.name.getText(ast)).toBe('error');
  const failure = boundary.catchClause!.block.statements;
  expect(failure).toHaveLength(2);
  const fatalGuard = directCall(failure[0]!);
  expect(fatalGuard && syntax(fatalGuard)).toBe('throwIfPublicationOutcomeUnknown(error)');
  expect(ts.isThrowStatement(failure[1]!)).toBe(true);
  const diagnostic = (failure[1] as ts.ThrowStatement).expression;
  expect(ts.isNewExpression(diagnostic)).toBe(true);
  const error = diagnostic as ts.NewExpression;
  expect(syntax(error.expression)).toBe('Error');
  expect(error.arguments).toHaveLength(2);
  expect(syntax(error.arguments![1]!)).toBe('{ cause: error }');
  const identity = (name: string, agent: string): number => body.findIndex(node =>
    ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration =>
      ts.isIdentifier(declaration.name) && declaration.name.text === name
      && declaration.initializer && ts.isCallExpression(declaration.initializer)
      && syntax(declaration.initializer) === `globalAgentSessionId(workflows.${agent}.name)`));
  const settlement = (node: ts.Statement, id: string): boolean => {
    const call = directCall(node);
    return !!call && syntax(call) === `settleStartupGlobal(${id})`;
  };
  const oversight = body.findIndex(node => ts.isIfStatement(node)
    && ts.isCallExpression(node.expression)
    && syntax(node.expression) === 'isConversationCatalogEstablished(projectRoot, oversightSessionId)'
    && !node.elseStatement
    && (ts.isBlock(node.thenStatement)
      ? node.thenStatement.statements.length === 1 && settlement(node.thenStatement.statements[0]!, 'oversightSessionId')
      : settlement(node.thenStatement, 'oversightSessionId')));
  const awaited = (name: string): number => body.findIndex(node => {
    const call = directCall(node, true);
    return !!call && syntax(call) === name;
  });
  orderedPositions([
    identity('analystSessionId', 'analyst'),
    wrapperPosition,
    body.findIndex(node => settlement(node, 'analystSessionId')),
    identity('oversightSessionId', 'oversight'), oversight,
    awaited('runtimeApplication.runtimeApi.start()'), awaited('mcpManager.reconcilePersistedConfig()'),
  ]);
}
function assertServerStartup(text: string): void {
  const ast = startupAst(text);
  imported(ast, 'createServerServices', './composition/server-services.js');
  imported(ast, 'registerServerRoutes', './composition/route-composition.js');
  const position = (body: readonly ts.Statement[], callee: string, awaited: boolean): number =>
    body.findIndex(node => {
      const call = directCall(node, awaited);
      return !!call && syntax(call.expression) === callee && call.arguments.length === 1
        && (callee === 'createServer' ? syntax(call.arguments[0]!) === 'options' : ts.isObjectLiteralExpression(call.arguments[0]!));
    });
  const creation = statements(ast, 'createServer');
  orderedPositions([position(creation, 'createServerServices', true), position(creation, 'registerServerRoutes', false)]);
  const listening = statements(ast, 'startServer');
  orderedPositions([position(listening, 'createServer', true), position(listening, 'server.fastify.listen', true)]);
}

describe('source-derived publication owner inventory', () => {
  it('keeps CardProcessActor as the sole production BaseActor subclass', () => {
    const inventory = occurrenceInventory(/extends\s+BaseActor\b/gu);
    expect(inventory).toHaveLength(1);
    expect(inventory[0]).toContain('src/runtime/actors/card-process-actor.ts:');
  });

  it('closes every detached consumer/observer site under an explicit current owner decision', () => {
    // CardProcessActor pairs node and post-commit hook deliveries with success/failure
    // consumers; both raw owners reach fatal before acknowledgement on uncertainty.
    expect(fileCountInventory(/\.trackConsumer\(/gu)).toEqual({
      'src/runtime/actors/analyst-session.ts': 1,
      'src/runtime/actors/card-process-actor.ts': 4,
      'src/runtime/actors/llm-actor.ts': 1,
    });
    expect(fileCountInventory(/\bobserve\(/gu)).toEqual({
      // Call-local synchronous stderr sink, not a detached consumer or a publication
      // owner. Ordinary stderr failure disables progress, never collection.
      'src/cli-work-gc.ts': 1,
      // CE-REC-2 synchronously tracks inherited and suffix observations in
      // call-local record feeds. No detached work or publication.
      'src/runtime/actors/context/composition-projector.ts': 1,
      'src/runtime/actors/context/record-projection.ts': 2,
      'src/runtime/actors/llm-actor.ts': 9,
      // Synchronous entry/spawn/finish callbacks to the card evidence wrapper,
      // not detached tasks. Their shared owner sends publication uncertainty to
      // fatalPort before retaining a failure, cleanup or another observation.
      'src/runtime/operation-execution.ts': 3,
      // Synchronous inventory-counter observations in existing owner loops. The
      // optional reporter distinguishes ordinary sink failure from publication
      // uncertainty; the collector's existing fatal boundary remains authoritative.
      'src/workspace/work-garbage-collector.ts': 2,
    });
    const batch = source('src/runtime/actors/tool-batch.ts');
    expect(batch).toMatch(/await invokeToolForLlm\([\s\S]*?catch \(error\) \{\s*llm\.deliverToolFatal\(error\);/);
    expect(batch).toContain('await llm.joinLocalReads(');
    expect(finallyCatchInventory()).toEqual({
      'src/mcp/mcp-manager.ts': 1,
      'src/runtime/actors/contained-operations.ts': 4,
    });
    for (const owner of ['src/runtime/actors/analyst-session.ts', 'src/runtime/actors/card-process-actor.ts', 'src/runtime/actors/llm-actor.ts']) {
      expect(source(owner)).toMatch(/deliverPublicationFatal|onFatalTaskError/);
    }
  });

  it('keeps every ProcessRunner termination surface and production caller explicit', () => {
    const runner = source('src/runtime/process-runner.ts');
    const registryDelegations = [...runner.matchAll(/\.\s*(terminateGroup|terminateScopeTree|closeAndTerminateDirectScope)\s*\(/gu)].map((match) => match[1]).sort();
    expect(registryDelegations).toEqual(['closeAndTerminateDirectScope', 'terminateGroup', 'terminateScopeTree']);

    const publicCallerFiles = sourceFiles.filter((path) => ![
      'src/runtime/managed-process-group-registry.ts',
      'src/runtime/lock.ts',
      'src/runtime/process-runner.ts',
    ].includes(relativePath(path)));
    const publicCallerInventory = Object.fromEntries(publicCallerFiles.flatMap((path) => {
      const count = [...readFileSync(path, 'utf8').matchAll(/\.\s*(?:kill|terminateScopeTree|closeAndTerminateDirectScope)\s*\(/gu)].length;
      return count === 0 ? [] : [[relativePath(path), count]];
    }));
    expect(publicCallerInventory).toEqual({
      'src/application/external-analyst-operations.ts': 1,
      'src/application/runtime-composition.ts': 2,
      'src/boot/app.ts': 1,
      'src/boot/direct-mutation-composition.ts': 1,
      'src/mcp/mcp-manager.ts': 1,
      'src/mcp/server-runtime.ts': 1,
      // Source handoff settles exact node writers; nonfatal completion closes the scope.
      'src/runtime/actors/node-execution.ts': 2,
      // Operations terminate timed-out/interrupted commands and close their own scope;
      // publication uncertainty exits through the fatal port before cleanup.
      'src/runtime/operation-execution.ts': 2,
      // Native commands use the same finite kill/join and invocation-scope closure.
      'src/runtime/git-workflow.ts': 2,
      'src/runtime/actors/supervisor-runtime-api.ts': 2,
      'src/tools/process-provider.ts': 3,
    });
  });

  it('settles configured globals before runtime startup, MCP reconciliation, and listening', () => {
    assertGlobalStartup(source('src/server/composition/server-services.ts'));
    assertServerStartup(source('src/server/server.ts'));
  });

  it.each(['removed', 'unguarded', 'late', 'nested', 'empty-wrapper', 'nested-owner', 'missing-fatal', 'late-fatal', 'async-wrapper'] as const)('rejects %s startup settlement despite comment markers', (fault) => {
    const imports = `
      import { globalAgentSessionId } from '../../schemas/index.js';
      import { settleOutstandingToolSuffix } from '../../runtime/runtime-api.js';
      import { isConversationCatalogEstablished } from '../../persistence/index.js';
      import { throwIfPublicationOutcomeUnknown } from '../../contracts/index.js';`;
    const owner = 'settleOutstandingToolSuffix({ projectRoot }, sessionId);';
    const fatal = 'throwIfPublicationOutcomeUnknown(error);';
    const diagnostic = 'throw new Error("safe diagnostic", { cause: error });';
    const wrapper = (damaged: boolean): string => `const settleStartupGlobal = ${damaged && fault === 'async-wrapper' ? 'async ' : ''}(sessionId) => {
      try { ${damaged && fault === 'empty-wrapper' ? '' : damaged && fault === 'nested-owner' ? `function unusedOwner() { ${owner} }` : owner} }
      catch (error) { ${damaged && (fault === 'missing-fatal' || fault === 'late-fatal') ? '' : fatal} ${diagnostic} ${damaged && fault === 'late-fatal' ? fatal : ''} }
    };`;
    const guarded = 'if (isConversationCatalogEstablished(projectRoot, oversightSessionId)) settleStartupGlobal(oversightSessionId);';
    const settlement = fault === 'removed' ? '' : fault === 'unguarded'
      ? 'settleStartupGlobal(oversightSessionId);'
      : fault === 'nested' ? `function unused() { ${guarded} }` : guarded;
    const text = `${imports}
      async function createServerServices() {
        const analystSessionId = globalAgentSessionId(workflows.analyst.name);
        ${wrapper(true)}
        settleStartupGlobal(analystSessionId);
        const oversightSessionId = globalAgentSessionId(workflows.oversight.name);
        // ${guarded}
        ${fault === 'late' ? '' : settlement}
        await runtimeApplication.runtimeApi.start();
        ${fault === 'late' ? settlement : ''}
        const mcpReconciliation = await mcpManager.reconcilePersistedConfig();
      }`;
    assertGlobalStartup(`${imports}
      async function createServerServices() {
        const analystSessionId = globalAgentSessionId(workflows.analyst.name);
        ${wrapper(false)}
        settleStartupGlobal(analystSessionId);
        const oversightSessionId = globalAgentSessionId(workflows.oversight.name);
        ${guarded}
        await runtimeApplication.runtimeApi.start();
        const mcpReconciliation = await mcpManager.reconcilePersistedConfig();
      }`);
    expect(() => assertGlobalStartup(text)).toThrow();
  });

  it('has no obsolete publication errors or retained process writer anywhere in production', () => {
    expect(allSource).not.toMatch(/AppLogPublicationError|rethrowAppLogPublicationError|RecordAcceptanceOutcomeUnknown|createWriteStream|WriteStream|streamClose/);
  });

  it('keeps broad corrective conversation stabilization solely in Supervisor explicit Run', () => {
    const recoveryModule = 'src/runtime/actors/conversation-recovery.ts';
    const correctiveCalls = sourceFiles
      .filter((path) => relativePath(path) !== recoveryModule)
      .flatMap((path) => {
        const count = [...readFileSync(path, 'utf8').matchAll(/\bstabilizeAgentSession\s*\(/gu)].length;
        return count === 0 ? [] : [`${relativePath(path)}:${count}`];
      });

    expect(correctiveCalls).toEqual(['src/runtime/actors/supervisor-runtime-api.ts:1']);
    expect(allSource).not.toMatch(/alreadyStabilizedAgents|#stabilizedAgents|\bbeginActivation\s*\(/u);
  });
});
