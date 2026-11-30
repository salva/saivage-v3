import { randomUUID } from 'node:crypto';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { invokeTool, type InvocationSurface } from '../../src/tools/invocation.js';

export async function invokeBoundObservation(surface: InvocationSurface, name: string, args: unknown) {
  const signal = new AbortController().signal;
  const settled = await invokeTool(surface, name, args, {
    kind: 'external', invocationId: randomUUID(), principal: 'fixture', signal,
  });
  if (settled.kind !== 'executed') throw new Error(`Expected ${name} execution: ${settled.kind}`);
  return settleToolActionOutcome(settled.execution.providerOutcome).providerResult;
}
