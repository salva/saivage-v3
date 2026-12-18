import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();

function functionBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const openingBrace = source.indexOf('{', start);
  let depth = 0;
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(openingBrace + 1, index);
  }
  throw new Error(`Unclosed source body for '${signature}'.`);
}

describe('card activation admission call graph', () => {
  it('uses one plain activation-owner map with no callback or readiness authority outside the supervisor', () => {
    const supervisor = readFileSync(join(root, 'src/runtime/actors/supervisor-runtime-api.ts'), 'utf8');
    const owner = readFileSync(join(root, 'src/runtime/actors/card-activation-owner.ts'), 'utf8');
    const provider = readFileSync(join(root, 'src/tools/planner-control-provider.ts'), 'utf8');
    const composition = readFileSync(join(root, 'src/application/runtime-composition.ts'), 'utf8');
    expect(supervisor).toContain('activationOwners = new Map<string, CardActivationOwner>()');
    expect(supervisor).not.toMatch(/cardActors|liveCardActors/);
    expect(owner).not.toContain('BaseActor');
    expect(provider).not.toMatch(/beginStructuralWait|endStructuralWait|children\.get/);
    expect(provider).toContain('parentControl.activateChild'); expect(provider).toContain('parentControl.cancelChild');
    const obsoleteBinding = ['Runtime', 'Intervention', 'Binding'].join('');
    const obsoleteSynchronization = new RegExp(['markNot', 'markPaused', 'markStopped'].map((prefix) => `${prefix}Ready`).join('|'));
    expect(supervisor).not.toMatch(/private\s+started\b/);
    expect(supervisor).not.toContain(obsoleteBinding);
    expect(supervisor).not.toMatch(obsoleteSynchronization);
    expect(composition).not.toContain(obsoleteBinding);
    expect(composition).not.toMatch(obsoleteSynchronization);
    // runtime-composition-current.test.ts checks Supervisor identity at both Analyst bindings.
    expect(composition.match(/interventionReadiness: runtimeSupervisor/g)).toHaveLength(1);
  });

  it('keeps one required actor-built LLM invocation context contract', () => {
    const invocation = readFileSync(join(root, 'src/tools/invocation.ts'), 'utf8');
    const snapshot = readFileSync(join(root, 'src/runtime/actors/executing-llm-snapshot.ts'), 'utf8');
    const llm = readFileSync(join(root, 'src/runtime/actors/llm-actor.ts'), 'utf8');
    const autonomous = readFileSync(join(root, 'src/runtime/actors/agent-executor.ts'), 'utf8');
    const analyst = readFileSync(join(root, 'src/runtime/actors/analyst-session.ts'), 'utf8');

    expect(invocation).toMatch(/invokeToolForLlm\(\s*surface: InvocationSurface,\s*name: string,\s*args: unknown,\s*context: LlmToolInvocationContext,\s*signal\?: AbortSignal,?\s*\)/);
    expect(invocation).not.toMatch(/invokeToolForLlm\([^)]*context\?: LlmToolInvocationContext/);
    expect(snapshot).toMatch(/readonly childInvocation: ChildInvocationReservation/);
    expect(snapshot).not.toMatch(/waitChild|waitCallbacks/);
    expect(llm).toMatch(/toolInvocationContext\(\s*outcome/);
    expect(llm).not.toContain('waitCallbacks');
    const oversight = readFileSync(join(root, 'src/runtime/actors/oversight-session.ts'), 'utf8');
    const batch = readFileSync(join(root, 'src/runtime/actors/tool-batch.ts'), 'utf8');
    for (const owner of [autonomous, analyst, oversight]) {
      expect(owner).toContain('await runToolBatch(');
      expect(owner).not.toContain('invokeToolForLlm(');
    }
    expect(batch).toContain('const context = llm.toolInvocationContext(turn, slot, read)');
    expect(batch).toMatch(/invokeToolForLlm\(\s*surface,\s*slot\.toolName,\s*input\.args,\s*context,\s*signal,?\s*\)/);
    expect(analyst).not.toMatch(/childInvocation\s*:/);
  });

  it('selects only the exact child initially and again after native checkpoint publication', () => {
    const serviceSource = readFileSync(join(root, 'src/cards/card-service.ts'), 'utf8');
    const supervisor = readFileSync(join(root, 'src/runtime/actors/supervisor-runtime-api.ts'), 'utf8');
    const admission = functionBody(supervisor, 'private activateChild(');
    expect(admission.match(/actorStore\.read\([^)]*\)/g)).toEqual([
      'actorStore.read(childCardId)', 'actorStore.read(childCardId)',
    ]);
    expect(admission).toMatch(/publishSource\(parent,[\s\S]*const freshChild = this\.behavior\.actorStore\.read\(childCardId\)/);
    expect(admission).not.toMatch(/actorStore\.(?:list|listChildren|readCurrentSubtree)\(/);
    expect(functionBody(serviceSource, 'read(id: string)')).toContain('readCard(this.projectRoot, id)');
  });
});
