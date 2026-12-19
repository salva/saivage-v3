import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import {
  integerSchema,
  utf16String,
  utcTimestampSchema,
  ConversationSessionIdSchema,
  sha256Hex,
} from '../schemas/index.js';
import {
  throwIfPublicationOutcomeUnknown,
  type ProviderAttemptDiagnosticContext,
  type LlmTransportFailure,
} from '../contracts/index.js';
import { publishFreshFile } from '../persistence/index.js';
import {
  diagnosticProjectionCounts,
  projectDiagnosticText,
  projectFailedProviderRequest,
} from './failed-provider-request-projection.js';

const MAX_BYTES = 8 * 1024 * 1024;
const SCALAR_LIMIT = 512;
const presentationSchema = z
  .object({
    value: utf16String({ maxLength: SCALAR_LIMIT }),
    redacted: z.boolean(),
    truncated: z.boolean(),
  })
  .strict();
const countsSchema = z
  .object({
    structured_private: integerSchema.nonnegative(),
    images: integerSchema.nonnegative(),
    private_replay: integerSchema.nonnegative(),
    data_urls: integerSchema.nonnegative(),
    tool_arguments_reencoded: integerSchema.nonnegative(),
    unprojectable_tool_arguments: integerSchema.nonnegative(),
    tool_results_reencoded: integerSchema.nonnegative(),
    unprojectable_tool_results: integerSchema.nonnegative(),
    text_redactions: integerSchema.nonnegative(),
  })
  .strict();
// This family is private advisory output, not canonical provider evidence.
const diagnosticSchema = z
  .object({
    format_version: z.literal(7),
    kind: z.literal('failed-provider-request-diagnostic'),
    diagnostic_id: z.guid(),
    activation_id: z.guid(),
    source_session_id: ConversationSessionIdSchema.nullable(),
    invocation_session_id: z.union([
      ConversationSessionIdSchema,
      z.string().regex(/^internal:compaction-summary:[a-f0-9]{64}$/u),
    ]),
    input_id: z.guid(),
    attempt_index: integerSchema.nonnegative(),
    purpose: z.enum(['primary', 'internal-summary']),
    contract_id: presentationSchema,
    protocol: presentationSchema,
    provider: presentationSchema,
    model: presentationSchema,
    submitted_at: utcTimestampSchema,
    completed_at: utcTimestampSchema,
    observation: z.enum(['transport_failure', 'provider_refusal_finish_reason']),
    failure_kind: z.enum([
      'auth_permanent',
      'rate_limit',
      'server_transient',
      'server_overloaded',
      'timeout',
      'provider_protocol_error',
      'capability_mismatch',
      'input_context_exhausted',
      'content_policy',
      'output_token_limit_exceeded',
      'parse_error',
      'body_read_error',
      'cancelled',
      'local_setup_error',
      'unknown',
      'content_filter',
    ]),
    provider_code: presentationSchema.nullable(),
    finish_reason: presentationSchema.nullable(),
    http_status: integerSchema.nullable(),
    embedded_status: integerSchema.nullable(),
    raw_request_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    raw_request_utf8_bytes: integerSchema.nonnegative(),
    body_disposition: z.enum(['exact', 'reencoded', 'redacted', 'omitted']),
    stored_body: z.string().nullable(),
    stored_body_sha256: z.string().nullable(),
    stored_body_utf8_bytes: integerSchema.nonnegative().nullable(),
    counts: countsSchema,
    reencoded: z.boolean(),
    privacy_policy: z.literal('failed-provider-request-privacy-5'),
    size_reason: z.enum(['raw_body_size_limit', 'stored_envelope_size_limit']).nullable(),
  })
  .strict();

interface Observation {
  context: ProviderAttemptDiagnosticContext;
  serializedBody: string;
  contractId: string;
  protocol: string;
  provider: string;
  model: string;
  submittedAt: string;
  completedAt: string;
  observation: 'transport_failure' | 'provider_refusal_finish_reason';
  failureKind: LlmTransportFailure['kind'] | 'content_filter';
  providerCode: string | null;
  providerCodeTruncated: boolean;
  finishReason: string | null;
  httpStatus: number | null;
  embeddedStatus: number | null;
}

function presentation(raw: string, credential: string | undefined, upstreamTruncated = false) {
  const safe = projectDiagnosticText(raw, credential, true).value ?? '';
  return {
    value: safe.slice(0, SCALAR_LIMIT),
    redacted: safe !== raw,
    truncated: upstreamTruncated || safe.length > SCALAR_LIMIT,
  };
}

function projectObservation(
  activationId: string,
  diagnosticId: string,
  observation: Observation,
  credential: string | undefined,
) {
  const counts = diagnosticProjectionCounts();
  const rawBytes = Buffer.byteLength(observation.serializedBody, 'utf8');
  let stored: string | null = null;
  if (rawBytes <= MAX_BYTES) {
    stored = projectFailedProviderRequest(
      observation.serializedBody,
      observation.protocol,
      credential,
      counts,
    );
  }
  const present = (value: string) => presentation(value, credential);
  const bodyChanged = stored !== null && stored !== observation.serializedBody;
  const privacyChanged =
    counts.structured_private +
      counts.images +
      counts.private_replay +
      counts.data_urls +
      counts.unprojectable_tool_arguments +
      counts.unprojectable_tool_results +
      counts.text_redactions >
    0;
  const document = diagnosticSchema.parse({
    format_version: 7,
    kind: 'failed-provider-request-diagnostic',
    diagnostic_id: diagnosticId,
    activation_id: activationId,
    source_session_id: observation.context.sourceSessionId,
    invocation_session_id: observation.context.invocationSessionId,
    input_id: observation.context.inputId,
    attempt_index: observation.context.attemptIndex,
    purpose: observation.context.purpose,
    contract_id: present(observation.contractId),
    protocol: present(observation.protocol),
    provider: present(observation.provider),
    model: present(observation.model),
    submitted_at: observation.submittedAt,
    completed_at: observation.completedAt,
    observation: observation.observation,
    failure_kind: observation.failureKind,
    provider_code:
      observation.providerCode === null
        ? null
        : presentation(observation.providerCode, credential, observation.providerCodeTruncated),
    finish_reason: observation.finishReason === null ? null : present(observation.finishReason),
    http_status: observation.httpStatus,
    embedded_status: observation.embeddedStatus,
    raw_request_sha256: sha256Hex(observation.serializedBody),
    raw_request_utf8_bytes: rawBytes,
    body_disposition:
      stored === null
        ? 'omitted'
        : !bodyChanged
          ? 'exact'
          : privacyChanged
            ? 'redacted'
            : 'reencoded',
    stored_body: stored,
    stored_body_sha256: stored === null ? null : sha256Hex(stored),
    stored_body_utf8_bytes: stored === null ? null : Buffer.byteLength(stored, 'utf8'),
    counts,
    reencoded: bodyChanged,
    privacy_policy: 'failed-provider-request-privacy-5',
    size_reason: rawBytes > MAX_BYTES ? 'raw_body_size_limit' : null,
  });
  let bytes = Buffer.from(JSON.stringify(document) + '\n');
  if (bytes.length > MAX_BYTES) {
    document.body_disposition = 'omitted';
    document.stored_body = null;
    document.stored_body_sha256 = null;
    document.stored_body_utf8_bytes = null;
    document.reencoded = false;
    document.size_reason = 'stored_envelope_size_limit';
    bytes = Buffer.from(JSON.stringify(diagnosticSchema.parse(document)) + '\n');
  }
  if (document.stored_body === null && bytes.length > 16 * 1024)
    throw new Error('Diagnostic metadata exceeds its bound.');
  return { id: document.diagnostic_id, bytes };
}

export class FailedProviderRequestDiagnostics {
  private readonly directory: string;
  private readonly deadline = performance.now() + 60 * 60 * 1000;
  private remaining = 16;
  private enabled = false;
  private limitNoticed = false;

  constructor(
    projectRoot: string,
    private readonly activationId: string,
  ) {
    this.directory = join(
      projectRoot,
      '.saivage',
      'diagnostics',
      'failed-provider-requests',
      activationId,
    );
    try {
      for (const path of [
        join(projectRoot, '.saivage', 'diagnostics'),
        join(projectRoot, '.saivage', 'diagnostics', 'failed-provider-requests'),
      ]) {
        try {
          mkdirSync(path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      mkdirSync(this.directory);
      publishFreshFile(join(this.directory, '.gitignore'), Buffer.from('*\n'));
      this.enabled = true;
      console.error('Failed provider diagnostics enabled (finite private local capture).');
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      console.error('Failed provider diagnostics disabled (activation unavailable).');
    }
  }

  capture(observation: Observation, credential: string | undefined): void {
    if (!this.enabled) return;
    if (this.remaining === 0 || performance.now() >= this.deadline) {
      if (!this.limitNoticed) {
        this.limitNoticed = true;
        console.error('Failed provider diagnostics limit reached.');
      }
      return;
    }
    this.remaining--;
    try {
      const projected = projectObservation(
        this.activationId,
        randomUUID(),
        observation,
        credential,
      );
      publishFreshFile(join(this.directory, `${projected.id}.json`), projected.bytes);
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      console.error('Failed provider diagnostic capture failed.');
    }
  }
}
