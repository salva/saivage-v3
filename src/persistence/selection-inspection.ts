import { ZodError } from 'zod';

type DocumentFailure =
  | { kind: 'invalid-head' }
  | { kind: 'malformed-body'; path: string };

export class SelectionInspectionError extends Error {
  constructor(
    readonly failure: DocumentFailure | { kind: 'missing-body' },
    cause: Error,
  ) {
    super(cause.message, { cause });
  }
}

/** Explicit single-document invariants outside the schema's own issues. */
export class InvalidDocumentError extends Error {}

export function inspectDocument<T>(failure: DocumentFailure, decode: () => T): T {
  try {
    return decode();
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      error instanceof ZodError ||
      error instanceof InvalidDocumentError ||
      (error as NodeJS.ErrnoException)?.code === 'ERR_ENCODING_INVALID_ENCODED_DATA'
    )
      throw new SelectionInspectionError(failure, error as Error);
    throw error;
  }
}

/** Keep read failures separate from decoding and both separate from reference comparisons. */
export function selectedBody<T>(
  path: string,
  inspecting: boolean,
  read: () => Buffer,
  decode: (bytes: Buffer) => T,
): T {
  if (!inspecting) return decode(read());
  let bytes: Buffer;
  try {
    bytes = read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT')
      throw new SelectionInspectionError({ kind: 'missing-body' }, error as Error);
    throw error;
  }
  return inspectDocument({ kind: 'malformed-body', path }, () => decode(bytes));
}
