import { COPILOT_CLIENT_IDENTITY } from './copilot-client-identity.js';
import {
  LlmRequestError,
  localSetupFailure,
  type Candidate,
  type LlmCredentialRequirement,
  type LlmTransportConfig,
  type OutboundHttpObservation,
  throwIfPublicationOutcomeUnknown,
} from '../contracts/index.js';
import type { ProviderRegistry } from './provider.js';
import { CredentialSourceResolver } from './credential-source-resolver.js';
import { parseRetryAfterMs } from './llm-failure-classifiers.js';
import { consumeProviderRequest, readBodyTextBestEffort } from './llm-request-inactivity.js';
import {
  isProfileExpired,
  readAuthProfiles,
  replaceAuthProfiles,
  type AuthProfile,
} from '../auth/index.js';

const OPENAI_CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token';
const OPENAI_CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';

export async function resolveLlmTransportConfig(
  projectRoot: string,
  registry: ProviderRegistry,
  candidate: Candidate,
  credentialRequirement: LlmCredentialRequirement,
  abortSignal?: AbortSignal,
  observation?: OutboundHttpObservation,
): Promise<LlmTransportConfig> {
  const provider = registry.get(candidate.provider);
  if (!provider) {
    throw localSetupFailure({
      provider: candidate.provider,
      model: candidate.model,
      account: candidate.account,
      reason: 'missing_provider',
      message: `Provider '${candidate.provider}' not found in registry.`,
    });
  }
  const account =
    candidate.account != null
      ? provider.getAllAccounts().find((a) => a.name === candidate.account)
      : provider.implicitAccount;
  if (!account)
    throw localSetupFailure({
      provider: candidate.provider,
      model: candidate.model,
      account: candidate.account,
      reason: 'missing_account',
      message: `Account '${candidate.account}' not found for provider '${candidate.provider}'.`,
    });
  if (credentialRequirement === 'openai_responses_api_key') {
    if (account.authProfile || provider.authProfile) {
      throw localSetupFailure({
        provider: candidate.provider,
        model: candidate.model,
        account: candidate.account,
        reason: 'invalid_account',
        message: `Provider '${candidate.provider}' account '${candidate.account ?? '_implicit'}' uses openai-responses and must use an OpenAI API key, not an authProfile.`,
      });
    }
    const apiKey = account.apiKey ?? provider.apiKey;
    if (!apiKey) {
      throw localSetupFailure({
        provider: candidate.provider,
        model: candidate.model,
        account: candidate.account,
        reason: 'missing_required_credential',
        message: `Provider '${candidate.provider}' account '${candidate.account ?? '_implicit'}' uses openai-responses and requires an OpenAI API key.`,
      });
    }
    const baseUrl = account.baseUrl ?? provider.baseUrl ?? 'https://api.openai.com';
    return { baseUrl, apiKey };
  }

  const resolver = new CredentialSourceResolver({
    loadAuthProfiles: async () => readAuthProfiles(projectRoot),
    usableProfileAccessToken: (profileName, profile, ownerSignal) =>
      usableProfileAccessToken(projectRoot, profileName, profile, ownerSignal, observation),
  });
  const resolved = await resolver.resolve(provider, account, abortSignal);

  return {
    baseUrl: resolved.baseUrl,
    apiKey: resolved.apiKey,
    openAICodexAccountId: resolved.openAICodexAccountId,
  };
}

async function usableProfileAccessToken(
  projectRoot: string,
  profileName: string,
  profile: AuthProfile,
  abortSignal?: AbortSignal,
  observation?: OutboundHttpObservation,
): Promise<string | undefined> {
  if (profile.provider === 'openai-codex' && isProfileExpired(profile) && profile.refreshToken) {
    const refreshed = await refreshOpenAICodexProfile(
      projectRoot,
      profileName,
      profile,
      abortSignal,
      observation,
    );
    return refreshed?.accessToken ?? profile.accessToken;
  }
  if (profile.provider === 'github-copilot' && isProfileExpired(profile) && profile.refreshToken) {
    const refreshed = await refreshGitHubCopilotProfile(
      projectRoot,
      profileName,
      profile,
      abortSignal,
      observation,
    );
    return refreshed?.accessToken ?? profile.accessToken;
  }
  return profile.accessToken;
}

async function refreshOpenAICodexProfile(
  projectRoot: string,
  profileName: string,
  profile: AuthProfile,
  abortSignal?: AbortSignal,
  observation?: OutboundHttpObservation,
): Promise<AuthProfile | null> {
  if (!profile.refreshToken) return null;
  const data = await consumeRefreshRequest(
    'openai-codex',
    OPENAI_CODEX_TOKEN_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        Connection: 'close',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: profile.refreshToken,
        client_id: OPENAI_CODEX_CLIENT_ID,
      }).toString(),
    },
    abortSignal,
    observation,
  );
  abortSignal?.throwIfAborted();
  if (typeof data?.access_token !== 'string') return null;
  const refreshed: AuthProfile = {
    ...profile,
    accessToken: data.access_token,
    refreshToken:
      typeof data.refresh_token === 'string' ? data.refresh_token : profile.refreshToken,
    expiresAt:
      typeof data.expires_in === 'number' ? Date.now() + data.expires_in * 1000 : profile.expiresAt,
  };
  commitRefreshedAuthProfile(projectRoot, profileName, refreshed, abortSignal);
  return refreshed;
}

async function refreshGitHubCopilotProfile(
  projectRoot: string,
  profileName: string,
  profile: AuthProfile,
  abortSignal?: AbortSignal,
  observation?: OutboundHttpObservation,
): Promise<AuthProfile | null> {
  if (!profile.refreshToken) return null;
  const data = await consumeRefreshRequest(
    'github-copilot',
    'https://api.github.com/copilot_internal/v2/token',
    {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${profile.refreshToken}`,
        ...COPILOT_CLIENT_IDENTITY,
        Connection: 'close',
      },
    },
    abortSignal,
    observation,
  );
  abortSignal?.throwIfAborted();
  if (typeof data?.token !== 'string') return null;
  const refreshed: AuthProfile = {
    ...profile,
    accessToken: data.token,
    expiresAt:
      typeof data.expires_at === 'number'
        ? data.expires_at * 1000 - 5 * 60 * 1000
        : profile.expiresAt,
  };
  commitRefreshedAuthProfile(projectRoot, profileName, refreshed, abortSignal);
  return refreshed;
}

async function consumeRefreshRequest(
  provider: 'openai-codex' | 'github-copilot',
  url: string,
  init: Omit<RequestInit, 'signal'>,
  ownerSignal?: AbortSignal,
  observation?: OutboundHttpObservation,
): Promise<Record<string, unknown> | null> {
  return consumeProviderRequest(
    url,
    init,
    ownerSignal,
    async (response, context) => {
      ownerSignal?.throwIfAborted();
      if (response.status === 408 || (response.status >= 500 && response.status <= 599))
        throw refreshServerTransient(provider, response.status);
      if (response.status === 429) throw refreshRateLimit(provider, response);
      if (!response.ok) return null;
      const text = await readBodyTextBestEffort(context, response);
      try {
        return JSON.parse(text) as Record<string, unknown> | null;
      } catch {
        return null;
      }
    },
    observation
      ? {
          ...observation,
          context: {
            ...observation.context,
            service: 'auth',
            purpose: 'auth-refresh',
            endpoint: provider === 'openai-codex' ? 'auth.codex-token' : 'auth.copilot-token',
            method: provider === 'openai-codex' ? 'POST' : 'GET',
          },
        }
      : undefined,
  ).catch((error: unknown) => {
    throwIfPublicationOutcomeUnknown(error);
    if (ownerSignal?.aborted && error === ownerSignal.reason) throw error;
    if (error instanceof LlmRequestError) throw error;
    throw refreshServerTransient(provider, 0);
  });
}

function refreshServerTransient(
  provider: 'openai-codex' | 'github-copilot',
  status: number,
): LlmRequestError {
  return new LlmRequestError({
    kind: 'server_transient',
    provider,
    status,
    message: `OAuth credential refresh for provider '${provider}' failed before provider request.`,
  });
}

function refreshRateLimit(
  provider: 'openai-codex' | 'github-copilot',
  response: Response,
): LlmRequestError {
  const retryAfterMs = parseRetryAfterMs(response.headers);
  return new LlmRequestError({
    kind: 'rate_limit',
    provider,
    status: response.status,
    message: `OAuth credential refresh for provider '${provider}' was rate limited before provider request.`,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  });
}

function commitRefreshedAuthProfile(
  projectRoot: string,
  profileName: string,
  refreshed: AuthProfile,
  abortSignal?: AbortSignal,
): void {
  abortSignal?.throwIfAborted();
  const file = readAuthProfiles(projectRoot);
  if (!file?.profiles[profileName])
    throw new Error(`Auth profile '${profileName}' no longer exists.`);
  file.profiles[profileName] = refreshed;
  replaceAuthProfiles(projectRoot, file);
}
