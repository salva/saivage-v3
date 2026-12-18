import {
  invokeToolForLlm,
  syntheticToolSettlement,
  type InvocationSurface,
  type ToolSettlementInput,
} from '../../tools/tool-api.js';
import type {
  ConversationLLMActor,
  LLMActorOutcome,
  LLMToolContinuationContextHook,
  ToolSlot,
  ToolTurn,
  ToolWave,
} from './llm-actor.js';
import type { SettledToolResultFacts } from './llm-delivery-log.js';
import { isRuntimeStoppedInterruption } from './runtime-stopped-interruption.js';
import { throwIfPublicationOutcomeUnknown } from '../../contracts/index.js';

const skipped = {
  failure:
    'This call was not executed because an earlier tool call failed. Check the recorded results before requesting further work.',
  child:
    'This call was not executed because the child did not finish with outcome done. Check the child outcome before requesting further work.',
  cancelled: 'This call was not executed because the operation was cancelled before it started.',
};

type Dispatch = {
  llm: ConversationLLMActor;
  turn: ToolTurn;
  surface: InvocationSurface;
  signal: AbortSignal;
  assertCurrent(): void;
  prepare(slot: ToolSlot): { args: unknown } | { rejection: ToolSettlementInput };
  invocationFailure?(error: unknown): Error;
  published?(slot: ToolSlot, facts: SettledToolResultFacts): void;
  finishRestart?: boolean;
  hook?: LLMToolContinuationContextHook;
};

function skip(slot: ToolSlot, reason: keyof typeof skipped) {
  return {
    slot,
    settlement: syntheticToolSettlement('rejected_before_execution', skipped[reason]),
  };
}

export async function cancelToolTurn(llm: ConversationLLMActor, turn: ToolTurn): Promise<void> {
  await llm.publishToolWave(turn.slots.map((slot) => skip(slot, 'cancelled')));
}

export async function runToolBatch(dispatch: Dispatch): Promise<LLMActorOutcome | null> {
  const { llm, turn, surface, signal } = dispatch;
  const prepared = turn.slots.map((slot) => {
    const input = dispatch.prepare(slot);
    const read =
      'args' in input && surface.tools.get(slot.toolName)?.concurrentRead?.(input.args) === true;
    return { slot, input, read };
  });
  async function enter({
    slot,
    input,
    read,
  }: (typeof prepared)[number]): Promise<ToolWave[number] | { failure: unknown }> {
    let invoking = false;
    try {
      if (signal.aborted) return skip(slot, 'cancelled');
      dispatch.assertCurrent();
      if ('rejection' in input) return { slot, settlement: input.rejection };
      const context = llm.toolInvocationContext(turn, slot, read);
      invoking = true;
      const settlement = await invokeToolForLlm(
        surface,
        slot.toolName,
        input.args,
        context,
        signal,
      );
      return { slot, settlement };
    } catch (error) {
      llm.deliverToolFatal(error);
      throwIfPublicationOutcomeUnknown(error);
      return {
        failure: invoking && dispatch.invocationFailure ? dispatch.invocationFailure(error) : error,
      };
    }
  }
  function unwrap(result: ToolWave[number] | { failure: unknown }) {
    if ('failure' in result) throw result.failure;
    return result;
  }
  let stop: keyof typeof skipped | undefined;
  for (let cursor = 0; cursor < prepared.length; ) {
    const first = prepared[cursor]!;
    let wave: ToolWave;
    if (signal.aborted && isRuntimeStoppedInterruption(signal.reason)) throw signal.reason;
    if (signal.aborted || stop) {
      const reason = signal.aborted ? 'cancelled' : stop!;
      wave = turn.slots.slice(cursor).map((slot) => skip(slot, reason));
    } else if (first.read) {
      const count = prepared[cursor + 1]?.read ? 2 : 1;
      wave = await llm.joinLocalReads(turn, async () => {
        const drained = await Promise.all(prepared.slice(cursor, cursor + count).map(enter));
        return drained.map(unwrap);
      });
    } else wave = [unwrap(await enter(first))];
    if (signal.aborted && isRuntimeStoppedInterruption(signal.reason)) throw signal.reason;
    if (!signal.aborted) dispatch.assertCurrent();
    let restart = false;
    for (const { slot, settlement } of wave) {
      const action = settlement.kind === 'executed' ? settlement.execution : settlement;
      if (settlement.kind === 'executed' && settlement.execution.stopAfterChild) stop = 'child';
      else if (action.providerOutcome.kind !== 'succeeded') stop = 'failure';
      else if (dispatch.finishRestart && slot.toolName === 'restart_server') restart = true;
    }
    const published = (facts: SettledToolResultFacts[]) =>
      facts.forEach((fact, i) => dispatch.published?.(wave[i]!.slot, fact));
    cursor += wave.length;
    if (cursor === prepared.length && !signal.aborted && !restart)
      return (await llm.appendToolWave(wave, signal, dispatch.hook, published)).outcome;
    published(await llm.publishToolWave(wave));
    if (cursor === prepared.length) {
      signal.throwIfAborted();
      dispatch.assertCurrent();
      return null;
    }
  }
  throw new Error('Empty parked tool turn.');
}
