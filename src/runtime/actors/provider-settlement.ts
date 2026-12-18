import {
  candidatesEqual,
  ProviderTurnFailure,
  type Candidate,
  type ProviderExchangeAttempt,
  type ProviderTurnCompletion,
} from '../../contracts/index.js';

export function checkProviderAttempt(
  inputId: string,
  nextIndex: number,
  attempt: ProviderExchangeAttempt,
  status: ProviderExchangeAttempt['status'],
  candidate?: Candidate | null,
): asserts attempt is ProviderExchangeAttempt & { attempt_index: number } {
  if (
    attempt.source_input_id !== inputId ||
    attempt.attempt_index !== nextIndex ||
    !Number.isSafeInteger(nextIndex + 1) ||
    attempt.status !== status ||
    (status === 'error' && attempt.terminal_tool_fired !== null) ||
    (candidate && !candidatesEqual({ ...attempt, account: attempt.account ?? null }, candidate))
  )
    throw new Error(`Contradictory provider-exchange metadata for '${inputId}'.`);
}

export function currentProviderAttempt(
  inputId: string,
  nextIndex: number,
  outcome: ProviderTurnCompletion | ProviderTurnFailure,
  candidate?: Candidate,
): (ProviderExchangeAttempt & { attempt_index: number }) | undefined {
  const failure = outcome instanceof ProviderTurnFailure;
  const [attempt] = outcome.provider_exchanges;
  if (!outcome.provider_exchanges.length) {
    if (failure && outcome.failure_phase === 'provider_attempt' && nextIndex === 0)
      throw new Error(
        `Provider attempt for '${inputId}' failed without provider_exchange envelope.`,
      );
    return undefined;
  }
  if (
    !attempt ||
    outcome.provider_exchanges.length !== 1 ||
    (failure && outcome.failure_phase !== 'provider_attempt')
  )
    throw new Error(`Contradictory provider settlement for '${inputId}'.`);
  checkProviderAttempt(
    inputId,
    nextIndex,
    attempt,
    failure ? 'error' : 'ok',
    candidate ?? (failure ? outcome.candidate : null),
  );
  return attempt;
}
