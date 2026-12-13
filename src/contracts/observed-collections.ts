import { z } from 'zod';

const MIN_COLLECTIONS = 1;
const MAX_COLLECTIONS = 8;
const MAX_QUERY_BYTES = 4096;
const DEFAULT_INTENT = 'balanced';
const MIN_HITS = 1;
const MAX_HITS = 50;
const DEFAULT_HITS = 20;

export const listObservedCollectionsInputSchema = z.object({}).strict();
export const queryObservedCollectionsInputSchema = z
  .object({
    collections: z
      .array(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/))
      .min(MIN_COLLECTIONS)
      .max(MAX_COLLECTIONS)
      .refine(
        (names) => new Set(names).size === names.length,
        'Duplicate collection names. Specify each name only once.',
      )
      .describe(
        `Select ${MIN_COLLECTIONS}–${MAX_COLLECTIONS} distinct configured collection names, inclusive.`,
      ),
    query: z
      .string()
      .min(1)
      .refine(
        (s) => Buffer.byteLength(s) <= MAX_QUERY_BYTES,
        `Query exceeds ${MAX_QUERY_BYTES} UTF-8 bytes. Shorten it to fit this limit.`,
      )
      .describe(`Provide nonempty query text of at most ${MAX_QUERY_BYTES} UTF-8 bytes.`),
    intent: z
      .enum([DEFAULT_INTENT, 'conceptual', 'identifier'])
      .default(DEFAULT_INTENT)
      .describe(`Omit to use ${DEFAULT_INTENT}.`),
    limit: z
      .number()
      .int()
      .min(MIN_HITS)
      .max(MAX_HITS)
      .default(DEFAULT_HITS)
      .describe(
        `Maximum number of hits requested: an integer from ${MIN_HITS} to ${MAX_HITS} inclusive. Defaults to ${DEFAULT_HITS}.`,
      ),
  })
  .strict();
export type ObservedQuery = z.infer<typeof queryObservedCollectionsInputSchema>;
export type ObservedChannel = 'lexical' | 'neural';
interface ObservedCollectionStatus {
  name: string;
  purpose: string;
  kind: 'documentation' | 'code';
  queryability: 'available' | 'initializing' | 'unavailable';
  coverage: 'incomplete' | 'unknown';
  limitations: string[];
}
export interface ObservedHit {
  rank: number;
  memberships: { collection: string; path: string }[];
  excerpt: string;
  excerpt_truncated: boolean;
  transformed: boolean;
  location: 'unavailable';
  channels: ObservedChannel[];
}
export interface ObservedResult {
  collections: ObservedCollectionStatus[];
  hits: ObservedHit[];
  coverage: {
    exhaustive: false;
    failed_channels: ObservedChannel[];
    unavailable_channels: ObservedChannel[];
    candidate_limit_reached: boolean;
    postfilter_removals: boolean;
    output_truncated: boolean;
    limitations: string[];
  };
}
/** The binder supplies its existing ordinary reader authority, not native credentials. */
export interface RetrievalCaller {
  readonly selectedConfigPath: string;
  resolveReadablePath(path: string): string;
}
export interface RetrievalPort {
  list(caller: RetrievalCaller, signal: AbortSignal): Promise<ObservedResult>;
  query(
    input: ObservedQuery,
    caller: RetrievalCaller,
    signal: AbortSignal,
  ): Promise<ObservedResult>;
}
