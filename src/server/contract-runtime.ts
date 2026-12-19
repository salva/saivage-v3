import type { FastifyInstance, FastifyReply, FastifyRequest, RouteOptions } from 'fastify';
import type { z } from 'zod';
import type { AuthPolicy } from './auth-policy.js';
import type { EventLog } from '../observability/index.js';
import { WorkGcBusyError, WORK_GC_BUSY_ERROR } from '../contracts/index.js';
import {
  UNEXPECTED_INTERNAL_SERVER_ERROR,
  type OperatorRouteContract,
} from '../contracts/index.js';
import { PublicationOutcomeUnknownError, type ApplicationFatalPort } from '../contracts/index.js';
import { ContractFrameStream } from './contract-stream.js';
import { Readable } from 'node:stream';

function assertNever(value: never): never {
  throw new Error(`Unsupported contract authentication class: ${String(value)}`);
}

type ContractSchemaOutput<
  TContract extends OperatorRouteContract,
  TKey extends 'params' | 'query' | 'body',
> =
  TContract extends Record<TKey, infer TSchema extends z.ZodTypeAny>
    ? z.output<TSchema>
    : undefined;

type ParsedContractRequest<TContract extends OperatorRouteContract> = {
  params: ContractSchemaOutput<TContract, 'params'>;
  query: ContractSchemaOutput<TContract, 'query'>;
  body: ContractSchemaOutput<TContract, 'body'>;
};

export interface ContractRequestContext<
  TContract extends OperatorRouteContract = OperatorRouteContract,
> {
  contract: TContract;
  params: ContractSchemaOutput<TContract, 'params'>;
  query: ContractSchemaOutput<TContract, 'query'>;
  body: ContractSchemaOutput<TContract, 'body'>;
  request: FastifyRequest;
  reply: ContractPreSendReply;
}

export interface ContractPreSendReply {
  readonly raw: {
    once(event: string, listener: (...args: unknown[]) => void): unknown;
    removeListener(event: string, listener: (...args: unknown[]) => void): unknown;
  };
  header(name: string, value: string | number | string[] | undefined): void;
  createStream(): ContractFrameStream;
}

type ContractHandler<TContract extends OperatorRouteContract = OperatorRouteContract> = (
  context: ContractRequestContext<TContract>,
) => Promise<ContractHandlerResult> | ContractHandlerResult;

interface ContractHandlerResult {
  statusCode?: number;
  body?: unknown;
  stream?: unknown;
}

interface ContractRuntimeOptions {
  eventLogger: EventLog;
  authPolicy: AuthPolicy;
  fatalPort: ApplicationFatalPort;
}

type FailureCode =
  | 'auth_evaluation_failed'
  | 'request_validation_failed'
  | 'handler_failed'
  | 'response_validation_failed';

type SafeFailureIdentity = { sessionId: string } | { cardId: string } | Record<never, never>;
type ResponseDescriptor = { statusCode: number; body: unknown };

function zodIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

function validationErrorBody(
  operationId: string,
  target: string,
  error: z.ZodError,
): Record<string, unknown> {
  if (operationId === 'notices.broadcast') {
    return {
      error: 'ValidationError',
      message: 'Invalid project notice request.',
      issues: [
        {
          path: target,
          message:
            target === 'query' ? 'Query parameters are not allowed.' : 'Invalid notice body.',
        },
      ],
    };
  }
  return {
    error: 'ValidationError',
    message: `${operationId} ${target} did not match the operator API contract`,
    issues: zodIssues(error),
  };
}

export class ContractRuntime {
  private readonly eventLogger: EventLog;
  private readonly authPolicy: AuthPolicy;
  private readonly fatalPort: ApplicationFatalPort;

  constructor(options: ContractRuntimeOptions) {
    this.eventLogger = options.eventLogger;
    this.authPolicy = options.authPolicy;
    this.fatalPort = options.fatalPort;
  }

  mount<TContracts extends Record<string, OperatorRouteContract>>(
    fastify: FastifyInstance,
    contracts: TContracts,
    handlers: { [K in keyof TContracts]?: ContractHandler<TContracts[K]> },
  ): void {
    for (const operationId in contracts) {
      const contract = contracts[operationId];
      const handler = handlers[operationId];
      if (!handler) continue;
      this.mountOne(fastify, contract, handler);
    }
  }

  private mountOne<TContract extends OperatorRouteContract>(
    fastify: FastifyInstance,
    contract: TContract,
    handler: ContractHandler<TContract>,
  ): void {
    const route: RouteOptions = {
      method: contract.method,
      url: contract.path,
      ...this.admissionOptions(contract),
      handler: async (request, reply) => {
        let failureCode: FailureCode = 'request_validation_failed';
        let safeIdentity: SafeFailureIdentity = {};
        let final: ResponseDescriptor;
        let activeStream: ContractFrameStream | undefined;

        try {
          const parsed = this.parseRequest(contract, request);
          let candidate: ResponseDescriptor;
          if (!parsed.ok) {
            candidate = { statusCode: 400, body: parsed.body };
          } else {
            failureCode = 'handler_failed';
            safeIdentity = this.projectFailureIdentity(contract, parsed);
            const replyCapability: ContractPreSendReply = {
              raw: reply.raw,
              createStream: () => {
                if (contract.responseEncoding !== 'ndjson')
                  throw new Error('Route does not declare a frame stream.');
                activeStream = new ContractFrameStream(contract.response[200]!);
                return activeStream;
              },
              header: (name, value) => {
                reply.header(name, value);
              },
            };
            const result = await handler({
              request,
              reply: replyCapability,
              contract,
              params: parsed.params,
              query: parsed.query,
              body: parsed.body,
            });
            if (result.stream !== undefined) {
              if (contract.responseEncoding !== 'ndjson' || !(result.stream instanceof Readable))
                throw new Error('Route returned an undeclared stream.');
              reply.header('Content-Type', 'application/x-ndjson');
              reply.header('Cache-Control', 'no-store');
              reply.header('X-Content-Type-Options', 'nosniff');
              // Admission completed synchronously, without waiting for inventory or maintenance.
              reply.send(result.stream);
              reply.raw.flushHeaders();
              return reply;
            }
            if (contract.responseEncoding === 'ndjson' && (result.statusCode ?? 200) === 200)
              throw new Error('Streamed success requires its declared stream.');
            candidate = { statusCode: result.statusCode ?? 200, body: result.body };
          }

          failureCode = 'response_validation_failed';
          final = this.validateResponse(contract, candidate);
        } catch (error) {
          if (activeStream?.fatal) throw error;
          final = this.normalizeFailure(contract, request, error, failureCode, safeIdentity);
        }

        return this.sendResponse(contract, reply, final);
      },
    };
    fastify.route(route);
  }

  private admissionOptions(contract: OperatorRouteContract): Pick<RouteOptions, 'onRequest'> {
    switch (contract.auth) {
      case 'public':
        return {};
      case 'operator-session':
        return {
          onRequest: async (request, reply) => {
            let failureCode: FailureCode = 'auth_evaluation_failed';
            let final: ResponseDescriptor;
            try {
              if (this.authPolicy.validateHttpRequest(request).ok) return;
              failureCode = 'response_validation_failed';
              final = this.validateResponse(contract, {
                statusCode: 401,
                body: { error: 'Unauthorized', statusCode: 401 },
              });
            } catch (error) {
              final = this.normalizeFailure(contract, request, error, failureCode);
            }
            return this.sendResponse(contract, reply, final);
          },
        };
      default:
        return assertNever(contract.auth);
    }
  }

  private validateResponse(
    contract: OperatorRouteContract,
    { statusCode, body }: ResponseDescriptor,
  ): ResponseDescriptor {
    const parsed = contract.response[statusCode]?.safeParse(body);
    if (!parsed?.success) {
      this.eventLogger.appendEventPrepared(() => ({
        kind: 'runtime_actionable_error',
        actionable_error: {
          code: 'contract_response_violation',
          message: 'Operator contract response validation failed.',
          nextAction: 'Fix the route handler to return the declared contract response shape.',
          currentState: {
            operation: contract.operationId,
            statusCode,
            failureCode: 'response_validation_failed',
          },
        },
      }));
      throw new Error('Operator contract response validation failed.');
    }

    if (contract.responseEncoding === 'binary' && statusCode === 200) {
      if (!(parsed.data instanceof Uint8Array)) throw new Error('Expected binary response.');
      return {
        statusCode,
        body: Buffer.from(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength),
      };
    }
    return { statusCode, body: parsed.data };
  }

  private normalizeFailure(
    contract: OperatorRouteContract,
    request: FastifyRequest,
    error: unknown,
    failureCode: FailureCode,
    safeIdentity: SafeFailureIdentity = {},
  ): ResponseDescriptor {
    if (error instanceof PublicationOutcomeUnknownError)
      this.fatalPort.publicationOutcomeUnknown(error);
    if (
      failureCode === 'handler_failed' &&
      error instanceof WorkGcBusyError &&
      contract.response[409]
    ) {
      return { statusCode: 409, body: contract.response[409].parse(WORK_GC_BUSY_ERROR) };
    }
    request.log.error(
      { operation: contract.operationId, failureCode, ...safeIdentity },
      'Operator contract operation failed',
    );
    return { statusCode: 500, body: UNEXPECTED_INTERNAL_SERVER_ERROR };
  }

  private sendResponse(
    contract: OperatorRouteContract,
    reply: FastifyReply,
    final: ResponseDescriptor,
  ): FastifyReply {
    if (contract.responseEncoding === 'binary' && final.statusCode === 200) {
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
    } else if (contract.responseEncoding === 'binary') {
      reply.header('Content-Type', 'application/json');
    }
    return reply.status(final.statusCode).send(final.body);
  }

  private parseRequest<TContract extends OperatorRouteContract>(
    contract: TContract,
    request: FastifyRequest,
  ):
    | ({ ok: true } & ParsedContractRequest<TContract>)
    | { ok: false; body: Record<string, unknown> } {
    const paramsResult = contract.params?.safeParse(request.params ?? {});
    if (paramsResult && !paramsResult.success)
      return {
        ok: false,
        body: validationErrorBody(contract.operationId, 'params', paramsResult.error),
      };

    const queryResult = contract.query?.safeParse(request.query ?? {});
    if (queryResult && !queryResult.success)
      return {
        ok: false,
        body: validationErrorBody(contract.operationId, 'query', queryResult.error),
      };

    const bodyResult = contract.body?.safeParse(request.body ?? {});
    if (bodyResult && !bodyResult.success)
      return {
        ok: false,
        body: validationErrorBody(contract.operationId, 'body', bodyResult.error),
      };

    return {
      ok: true,
      params: paramsResult?.data,
      query: queryResult?.data,
      body: bodyResult?.data,
    } as { ok: true } & ParsedContractRequest<TContract>;
  }

  private projectFailureIdentity<TContract extends OperatorRouteContract>(
    contract: TContract,
    parsed: ParsedContractRequest<TContract>,
  ): SafeFailureIdentity {
    if (!contract.failureIdentity) return {};
    // Concrete declarations admit canonical IDs; complete request admission precedes this copy.
    const params = parsed.params as unknown as { id: string };
    if (contract.failureIdentity.kind === 'session') {
      return {
        sessionId: params[contract.failureIdentity.parameter],
      };
    }
    return { cardId: params[contract.failureIdentity.parameter] };
  }
}
