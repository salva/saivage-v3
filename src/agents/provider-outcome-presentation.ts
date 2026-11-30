import type { ProviderOutcomePresentation } from '../contracts/index.js';

const REPLACEMENT = '[REDACTED]';
const OMITTED_RESPONSE = '[OMITTED_PROVIDER_RESPONSE]';

export function providerOutcomePresentation(credential?: string): ProviderOutcomePresentation {
  const matches = (value: unknown): boolean =>
    Boolean(credential && typeof value === 'string' && value.includes(credential));
  const omitIfMatched = (value: string): string => (matches(value) ? '' : value);
  const text = (value: string): string =>
    matches(value) ? omitIfMatched(value.replaceAll(credential!, () => REPLACEMENT)) : value;
  const argumentsMatch = (value: string): boolean => {
    if (!credential || typeof value !== 'string') return false;
    if (matches(value)) return true;
    for (const { decoded } of jsonStringTokens(value)) {
      if (matches(decoded)) return true;
    }
    return false;
  };
  const json = (source: string): string => {
    const omitted = omitIfMatched(OMITTED_RESPONSE);
    if (!validJson(source)) return omitted;
    if (!credential) return source;
    let projected = '';
    let previousEnd = 0;
    for (const { start, end, decoded } of jsonStringTokens(source)) {
      const raw = source.slice(start, end);
      if (!matches(decoded) && !matches(raw)) continue;
      const replacement = matches(decoded)
        ? JSON.stringify(text(decoded!))
        : raw.replaceAll(credential, () => REPLACEMENT);
      const rendered = decodeToken(replacement);
      if (rendered === undefined || matches(rendered)) return omitted;
      projected += source.slice(previousEnd, start) + replacement;
      previousEnd = end;
    }
    projected += source.slice(previousEnd);
    return matches(projected) ? omitted : projected;
  };
  return { matches, omitIfMatched, text, json, argumentsMatch };
}

function validJson(source: string): boolean {
  try {
    JSON.parse(source);
    return true;
  } catch {
    return false;
  }
}

function decodeToken(raw: string): string | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

// Match quoted tokens independently of the surrounding document grammar. Even an
// invalid escape cannot turn its following quote into the start of another token.
function* jsonStringTokens(source: string) {
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== '"') continue;
    const start = i++;
    for (; i < source.length; i++) {
      if (source[i] === '\\') {
        i++;
      } else if (source[i] === '"') {
        const end = i + 1;
        yield { start, end, decoded: decodeToken(source.slice(start, end)) };
        break;
      }
    }
  }
}

export function providerCodePresentation(
  code: string,
  presentation: ProviderOutcomePresentation,
): { providerCode: string; providerCodeTruncated: boolean } {
  const safe = presentation.text(code);
  const providerCodeTruncated = safe.length > 512;
  return {
    providerCode: providerCodeTruncated
      ? presentation.omitIfMatched('[OMITTED_OVERSIZE_PROVIDER_CODE]')
      : safe,
    providerCodeTruncated,
  };
}
